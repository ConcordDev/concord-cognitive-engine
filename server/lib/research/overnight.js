// server/lib/research/overnight.js
//
// Overnight research: queue a question, leave, come back to a report.
//
// A job is durable (SQLite), per-user, and advances in persisted steps —
// gather, then synthesize — so a restart or a stale lease resumes instead
// of restarting. Gathering reuses the academic search; synthesis is
// extractive by default: every finding is a sentence copied verbatim from
// a gathered abstract, with its source named. Nothing is paraphrased into
// existence, and a source with no abstract contributes no finding. When a
// model is supplied (the owner pressing run), its sentences must pass the
// same quote-backing check as Ask-your-library or they are dropped.
//
// Caps are the budget: active jobs per person, jobs created per day,
// sources per job, jobs advanced per heartbeat tick. Cancel is honored
// between steps. A job that gathers nothing ends "partial", never "done"
// with an invented report.

import crypto from "node:crypto";
import { actionsFor, askModel, jsonIn } from "./act.js";
import { backed } from "./ask.js";
import { searchWorks } from "./search.js";
import { TASK_PROMPTS } from "../prompt-registry.js";

export const OVERNIGHT_LIMITS = Object.freeze({
  question: 500, subquestions: 5, activePerUser: 3, createdPerDay: 5,
  sources: { brief: 8, standard: 16, deep: 24 },
  findings: 12, findingsPerSource: 4, leaseMs: 10 * 60_000, perTick: 2,
  maxAttempts: 12, tickBudgetMs: 20_000,
});
const DEPTHS = Object.keys(OVERNIGHT_LIMITS.sources);
const TERMINAL = new Set(["done", "partial", "failed", "cancelled"]);

const ensured = new WeakSet();
export function ensureOvernightSchema(db, { force = false } = {}) {
  if (!db) return;
  if (!force && ensured.has(db)) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS overnight_research_jobs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      client_key TEXT,
      question TEXT NOT NULL,
      subquestions TEXT NOT NULL DEFAULT '[]',
      depth TEXT NOT NULL DEFAULT 'standard',
      status TEXT NOT NULL DEFAULT 'queued',
      step TEXT NOT NULL DEFAULT 'gather',
      sources TEXT NOT NULL DEFAULT '[]',
      failures TEXT NOT NULL DEFAULT '[]',
      report TEXT,
      error TEXT,
      cancel_requested INTEGER NOT NULL DEFAULT 0,
      lease_token TEXT,
      lease_until INTEGER NOT NULL DEFAULT 0,
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      finished_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_overnight_user_client
      ON overnight_research_jobs(user_id, client_key) WHERE client_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_overnight_due
      ON overnight_research_jobs(status, lease_until, created_at);
    CREATE INDEX IF NOT EXISTS idx_overnight_user
      ON overnight_research_jobs(user_id, created_at);
  `);
  const cols = db.prepare("PRAGMA table_info(overnight_research_jobs)").all().map((c) => c.name);
  if (!cols.includes("failures")) {
    db.exec("ALTER TABLE overnight_research_jobs ADD COLUMN failures TEXT NOT NULL DEFAULT '[]'");
  }
  ensured.add(db);
}
export function forgetOvernightSchema(db) { ensured.delete(db); }

const nowIso = (now) => new Date(now).toISOString();
const parse = (s, fallback) => { try { return JSON.parse(s); } catch { return fallback; } };

function view(row, { summary = false } = {}) {
  if (!row) return null;
  const sources = parse(row.sources, []);
  const report = row.report ? parse(row.report, null) : null;
  return {
    id: row.id, question: row.question, subquestions: parse(row.subquestions, []),
    depth: row.depth, status: row.status, step: row.step,
    cancelRequested: Boolean(row.cancel_requested),
    failures: summary ? [] : parse(row.failures, []),
    // List views stay small: counts, not abstracts or full reports.
    sources: summary ? [] : sources, sourceCount: sources.length,
    report: summary ? null : report,
    reportKind: report?.kind ?? null, findingCount: report?.findings?.length ?? 0,
    error: row.error, attempts: row.attempts,
    createdAt: row.created_at, updatedAt: row.updated_at, finishedAt: row.finished_at,
  };
}
const getRow = (db, id) => db.prepare("SELECT * FROM overnight_research_jobs WHERE id = ?").get(id);

export function createOvernightJob(db, userId, paramsIn = {}, { now = Date.now() } = {}) {
  const params = paramsIn && typeof paramsIn === "object" ? paramsIn : {};
  ensureOvernightSchema(db);
  if (typeof params.question !== "string") return { error: "Ask a fuller question first." };
  const question = params.question.replace(/\s+/g, " ").trim().slice(0, OVERNIGHT_LIMITS.question);
  if (question.length < 8) return { error: "Ask a fuller question first." };
  const subquestions = [...new Set((Array.isArray(params.subquestions) ? params.subquestions.slice(0, 20) : [])
    .filter((q) => typeof q === "string")
    .map((q) => q.replace(/\s+/g, " ").trim().slice(0, OVERNIGHT_LIMITS.question))
    .filter((q) => q.length >= 8 && q !== question))].slice(0, OVERNIGHT_LIMITS.subquestions);
  const depth = DEPTHS.includes(params.depth) ? params.depth : "standard";
  if (typeof params.clientKey === "string" && params.clientKey.trim().length > 128) {
    return { error: "That client key is too long." };
  }
  const clientKey = typeof params.clientKey === "string" && params.clientKey.trim()
    ? params.clientKey.trim() : null;
  if (clientKey) {
    const prior = db.prepare("SELECT * FROM overnight_research_jobs WHERE user_id = ? AND client_key = ?").get(userId, clientKey);
    if (prior) return { job: view(prior), duplicate: true };
  }
  const active = db.prepare(
    "SELECT COUNT(*) n FROM overnight_research_jobs WHERE user_id = ? AND status IN ('queued','running')",
  ).get(userId).n;
  if (active >= OVERNIGHT_LIMITS.activePerUser) {
    return { error: `You already have ${active} overnight jobs running. Wait for one to finish, or cancel one.` };
  }
  const dayStart = new Date(now); dayStart.setUTCHours(0, 0, 0, 0);
  const today = db.prepare(
    "SELECT COUNT(*) n FROM overnight_research_jobs WHERE user_id = ? AND created_at >= ?",
  ).get(userId, dayStart.toISOString()).n;
  if (today >= OVERNIGHT_LIMITS.createdPerDay) {
    return { error: "That's today's overnight research limit. Queue more tomorrow." };
  }
  const id = `ovn_${crypto.randomBytes(10).toString("hex")}`;
  const at = nowIso(now);
  db.prepare(`INSERT INTO overnight_research_jobs
    (id, user_id, client_key, question, subquestions, depth, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, userId, clientKey, question, JSON.stringify(subquestions), depth, at, at);
  return { job: view(getRow(db, id)) };
}

export function listOvernightJobs(db, userId, { limit = 20 } = {}) {
  ensureOvernightSchema(db);
  const n = Math.min(Math.max(Math.trunc(Number(limit)) || 20, 1), 50);
  return db.prepare("SELECT * FROM overnight_research_jobs WHERE user_id = ? ORDER BY created_at DESC LIMIT ?")
    .all(userId, n).map((row) => view(row, { summary: true }));
}

export function getOvernightJob(db, userId, id) {
  ensureOvernightSchema(db);
  const row = getRow(db, String(id || ""));
  return row && row.user_id === userId ? view(row) : null;
}

export function cancelOvernightJob(db, userId, id, { now = Date.now() } = {}) {
  ensureOvernightSchema(db);
  const row = getRow(db, String(id || ""));
  if (!row || row.user_id !== userId) return null;
  if (TERMINAL.has(row.status)) return view(row);
  if (row.status === "queued" || row.lease_until <= now) {
    db.prepare("UPDATE overnight_research_jobs SET status='cancelled', finished_at=?, updated_at=? WHERE id=?")
      .run(nowIso(now), nowIso(now), row.id);
  } else {
    db.prepare("UPDATE overnight_research_jobs SET cancel_requested=1, updated_at=? WHERE id=?")
      .run(nowIso(now), row.id);
  }
  return view(getRow(db, row.id));
}

/** Sentences of an abstract, verbatim, long enough to mean something. */
export function abstractSentences(abstract) {
  const text = String(abstract || "").replace(/\s+/g, " ").trim();
  if (!text) return [];
  return (text.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g) || [])
    .map((s) => s.trim()).filter((s) => s.length >= 40 && s.length <= 700);
}

const STOP = new Set("the a an and or of to in on for with is are was were be by at from as it its this that these those we our their than then".split(" "));
const CJK = /[぀-ヿ㐀-鿿가-힯]/;
const terms = (s) => {
  const words = String(s).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .split(/[^\p{L}\p{N}]+/u).filter((w) => (w.length > 2 || CJK.test(w)) && !STOP.has(w));
  const out = new Set(words);
  // CJK has no spaces: character bigrams give overlap something to match on.
  for (const w of words) {
    if (!CJK.test(w)) continue;
    const chars = [...w];
    for (let i = 0; i + 1 < chars.length; i += 1) out.add(chars[i] + chars[i + 1]);
    if (chars.length === 1) out.add(chars[0]);
  }
  return out;
};

/** A question is covered only by a finding sharing at least half its
 *  content terms (minimum two) — one generic word is not coverage. */
export function coveredBy(question, findings) {
  const qw = terms(question);
  if (!qw.size) return false;
  const need = Math.max(2, Math.ceil(qw.size / 2));
  return findings.some((f) => {
    const have = terms(f.text);
    return [...qw].filter((w) => have.has(w)).length >= Math.min(need, qw.size);
  });
}

/**
 * Extractive report: findings are abstract sentences ranked by overlap
 * with the question, each carrying its source number. Subquestions with
 * no overlapping finding are named as gaps, not filled in.
 */
export function extractiveReport(question, subquestions, sources) {
  const want = terms([question, ...subquestions].join(" "));
  const scored = [];
  sources.forEach((src, i) => {
    for (const sentence of abstractSentences(src.abstract)) {
      const have = terms(sentence);
      let hit = 0; for (const w of want) if (have.has(w)) hit += 1;
      if (hit > 0) scored.push({ text: sentence, source: i + 1, hit });
    }
  });
  scored.sort((a, b) => b.hit - a.hit || a.source - b.source);
  const findings = []; const seen = new Set(); const perSource = new Map();
  for (const f of scored) {
    const key = f.text.toLowerCase();
    if (seen.has(key) || (perSource.get(f.source) || 0) >= OVERNIGHT_LIMITS.findingsPerSource) continue;
    seen.add(key); perSource.set(f.source, (perSource.get(f.source) || 0) + 1);
    findings.push({ text: f.text, source: f.source });
    if (findings.length >= OVERNIGHT_LIMITS.findings) break;
  }
  const gaps = subquestions.filter((q) => !coveredBy(q, findings));
  return {
    kind: "extractive", question, findings, gaps,
    mainCovered: coveredBy(question, findings), failures: [],
    sources: sources.map((s, i) => ({
      n: i + 1, title: s.title, authors: s.authors || [], year: s.year ?? null,
      doi: s.doi || null, url: s.openAccessUrl || s.url || null, hasAbstract: Boolean(s.abstract),
    })),
    note: findings.length
      ? "Every finding is a sentence copied from the named source's abstract."
      : "No gathered source had an abstract sentence that speaks to the question.",
  };
}

const cleanUrl = (u) => (typeof u === "string" && /^https?:\/\//i.test(u) ? u.slice(0, 1000) : null);
const cleanSource = (w) => ({
  title: typeof w.title === "string" ? w.title.slice(0, 500) : "",
  authors: (Array.isArray(w.authors) ? w.authors : [])
    .filter((a) => typeof a === "string").slice(0, 12).map((a) => a.slice(0, 200)),
  year: Number.isInteger(w.year) && w.year >= 1000 && w.year <= 2999 ? w.year : null,
  doi: typeof w.doi === "string" ? w.doi.slice(0, 200) : null,
  url: cleanUrl(w.url), openAccessUrl: cleanUrl(w.openAccessUrl),
  abstract: typeof w.abstract === "string" ? w.abstract.slice(0, 6000) || null : null,
});

async function gather(row, search) {
  const cap = OVERNIGHT_LIMITS.sources[row.depth] || OVERNIGHT_LIMITS.sources.standard;
  const queries = [row.question, ...parse(row.subquestions, [])];
  const byKey = new Map(); const failures = [];
  // Queries run in parallel (bounded by the subquestion cap) so one tick
  // cannot stack six sequential search timeouts.
  const outs = await Promise.all(queries.map(async (query) => {
    try {
      // Search accepts at most 300 chars; a longer question is searched
      // by its first 300 rather than failing every time.
      const bounded = Promise.race([
        search({ query: query.slice(0, 300) }),
        new Promise((resolve) => { setTimeout(() => resolve({ ok: false, error: "search timed out" }), 15_000).unref?.(); }),
      ]);
      return await bounded;
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  }));
  outs.forEach((out, qi) => {
    if (!out?.ok) { failures.push({ query: queries[qi], error: String(out?.error || "search failed").slice(0, 300) }); return; }
    for (const w of out.result?.results || []) {
      if (byKey.size >= cap) break;
      const src = cleanSource(w || {});
      const key = (src.doi || src.title).toLowerCase().trim();
      if (!key || byKey.has(key)) continue;
      byKey.set(key, src);
    }
  });
  return { sources: [...byKey.values()], failures };
}


/** Model findings must be whole abstract sentences: normalized for case,
 *  spacing, and punctuation, the finding must equal one complete sentence
 *  of the named source's abstract. The model selects; it never rewrites,
 *  trims context, or reattributes. Returns the matched source number and
 *  the abstract's own sentence, or null. */
const normSpan = (s) => String(s).toLowerCase().normalize("NFKD")
  .replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
function wholeSentence(sentence, withAbstract) {
  const text = normSpan(sentence.text);
  if (text.length < 20) return null;
  for (const q of sentence.quotes) {
    const entry = withAbstract[q.passage - 1];
    if (!entry) continue;
    const match = abstractSentences(entry.s.abstract)
      .find((sent) => normSpan(sent) === text);
    if (match) return { source: entry.source, text: match };
  }
  return null;
}

async function synthesize(row, sources, llm) {
  const subquestions = parse(row.subquestions, []);
  const base = extractiveReport(row.question, subquestions, sources);
  if (!llm || !sources.some((s) => s.abstract)) return base;
  // Passages only from sources that actually have an abstract; passage
  // numbers are sequential for the checker, remapped to source numbers after.
  const withAbstract = sources.map((s, i) => ({ s, source: i + 1 })).filter(({ s }) => s.abstract);
  const passages = withAbstract.map(({ s }, i) => ({
    n: i + 1, referenceId: `src${i + 1}`, title: s.title, page: null,
    text: s.abstract.slice(0, 1100), from: "abstract",
  }));
  const said = await askModel(llm, {
    system: TASK_PROMPTS.overnightResearch(), maxTokens: 1400,
    prompt: `Question: ${row.question}\n\n${passages.map((x) => `<passage number="${x.n}" paper="${x.title.replace(/["<>]/g, "")}">\n${x.text.replace(/<\/?passage/gi, "")}\n</passage>`).join("\n\n")}`,
  });
  if (!said) return base;
  const parsed = jsonIn(said);
  const rawCount = Array.isArray(parsed?.sentences) ? parsed.sentences.length : 0;
  const { sentences, dropped } = backed(parsed, passages);
  // Only whole abstract sentences survive, attributed to the source
  // whose sentence matched, in the abstract's own words.
  const kept = sentences
    .map((s) => ({ s, match: wholeSentence(s, withAbstract) }))
    .filter(({ match }) => match);
  const findings = kept.slice(0, OVERNIGHT_LIMITS.findings).map(({ s, match }) => ({
    text: match.text, source: match.source,
    quotes: s.quotes.map((q) => ({ source: withAbstract[q.passage - 1].source, quote: q.quote })),
  }));
  void dropped;
  const totalDropped = Math.max(0, rawCount - findings.length);
  if (!findings.length) return { ...base, dropped: totalDropped };
  return {
    ...base, kind: "model_checked", dropped: totalDropped, findings,
    gaps: subquestions.filter((q) => !coveredBy(q, findings)),
    mainCovered: coveredBy(row.question, findings),
    note: "Every finding is a whole sentence copied from the named source's abstract; other model sentences were dropped.",
  };
}

/**
 * Advance one job by one persisted step. Claim is a lease: a second
 * runner (or a restarted process) cannot double-run a live lease, and a
 * stale lease is reclaimable. Returns the job view, or null if the job
 * is terminal, leased elsewhere, or gone.
 */
export async function advanceOvernightJob(db, id, deps = {}) {
  ensureOvernightSchema(db);
  const now = deps.now ?? Date.now();
  const existing = getRow(db, String(id || ""));
  if (existing && !TERMINAL.has(existing.status) && existing.step === "gather"
      && existing.attempts >= OVERNIGHT_LIMITS.maxAttempts && existing.lease_until <= now) {
    db.prepare(`UPDATE overnight_research_jobs SET status='failed', lease_token=NULL,
      lease_until=0, error=?, finished_at=?, updated_at=? WHERE id=?`)
      .run(`Stopped after ${existing.attempts} attempts without finishing.`,
        nowIso(now), nowIso(now), existing.id);
    return view(getRow(db, existing.id));
  }
  const token = crypto.randomBytes(8).toString("hex");
  const claimed = db.prepare(`UPDATE overnight_research_jobs
    SET status='running', lease_token=?, lease_until=?, attempts=attempts+1, updated_at=?
    WHERE id=? AND status IN ('queued','running') AND lease_until <= ?`)
    .run(token, now + OVERNIGHT_LIMITS.leaseMs, nowIso(now), String(id || ""), now);
  if (!claimed.changes) return null;
  const row = getRow(db, String(id));
  const finish = (status, fields = {}) => {
    db.prepare(`UPDATE overnight_research_jobs SET status=?, step=?, sources=?, failures=?, report=?,
      error=?, lease_token=NULL, lease_until=0, finished_at=?, updated_at=?
      WHERE id=? AND lease_token=?`)
      .run(status, fields.step ?? row.step, fields.sources ?? row.sources,
        fields.failures ?? row.failures ?? "[]",
        fields.report ?? row.report, fields.error ?? null,
        TERMINAL.has(status) ? nowIso(now) : null, nowIso(now), row.id, token);
    return view(getRow(db, row.id));
  };
  try {
    if (row.cancel_requested) return finish("cancelled");
    if (row.step === "gather") {
      const { sources, failures } = await gather(row, deps.search || searchWorks);
      const fresh = getRow(db, row.id);
      if (fresh.cancel_requested) return finish("cancelled", { sources: JSON.stringify(sources) });
      if (!sources.length) {
        const report = extractiveReport(row.question, parse(row.subquestions, []), []);
        report.failures = failures;
        return finish("partial", {
          step: "synthesize", sources: "[]", failures: JSON.stringify(failures),
          report: JSON.stringify(report),
          error: failures[0]?.error || "No sources were gathered.",
        });
      }
      // Persist gathered sources (and any failed queries) before synthesis
      // so a crash resumes here and failures are never silently dropped.
      db.prepare(`UPDATE overnight_research_jobs SET step='synthesize', sources=?, failures=?,
        lease_token=NULL, lease_until=0, updated_at=? WHERE id=? AND lease_token=?`)
        .run(JSON.stringify(sources), JSON.stringify(failures), nowIso(now), row.id, token);
      return view(getRow(db, row.id));
    }
    const sources = parse(row.sources, []);
    const report = await synthesize(row, sources, deps.llm || null);
    report.failures = parse(row.failures, []);
    const fresh = getRow(db, row.id);
    if (fresh.cancel_requested) return finish("cancelled");
    const complete = report.findings.length > 0 && report.mainCovered && !report.failures.length;
    return finish(complete ? "done" : "partial", {
      step: "complete", report: JSON.stringify(report),
      error: report.failures.length
        ? `${report.failures.length} search ${report.failures.length === 1 ? "query" : "queries"} failed; the report covers what was gathered.`
        : (!report.findings.length
          ? "No gathered abstract sentence speaks to the question yet."
          : (!report.mainCovered
            ? "Findings speak to subquestions, but the main question is not covered yet." : null)),
    });
  } catch (e) {
    return finish("failed", { error: String(e?.message || e).slice(0, 500) });
  }
}

/** Heartbeat entry: advance due jobs, bounded per tick. Never throws. */
export async function runOvernightResearchDue({ db, search, llm, now = Date.now(), limit } = {}) {
  try {
    if (!db || process.env.CONCORD_OVERNIGHT_RESEARCH === "0") return { advanced: 0 };
    ensureOvernightSchema(db);
    const n = Math.min(Math.max(Math.trunc(Number(limit)) || OVERNIGHT_LIMITS.perTick, 1), 10);
    const due = db.prepare(`SELECT id FROM overnight_research_jobs
      WHERE status IN ('queued','running') AND lease_until <= ?
      ORDER BY created_at ASC LIMIT ?`).all(now, n);
    let advanced = 0;
    const deadline = Date.now() + OVERNIGHT_LIMITS.tickBudgetMs;
    for (const { id } of due) {
      if (Date.now() >= deadline) break;
      try {
        // Two steps per job per tick at most: gather, then synthesize.
        for (let step = 0; step < 2; step += 1) {
          if (step > 0 && Date.now() >= deadline) break;
          const job = await advanceOvernightJob(db, id, { search, llm, now });
          if (!job) break;
          advanced += 1;
          if (TERMINAL.has(job.status)) break;
        }
      } catch { /* one job's failure never stalls the tick */ }
    }
    return { advanced };
  } catch { return { advanced: 0 }; }
}

export function registerOvernightActions(register, h) {
  const act = actionsFor(register, h);
  act("overnight-create", (_s, me, p, ctx) => {
    const out = createOvernightJob(ctx.db, me, p);
    return out.error || { job: out.job, duplicate: Boolean(out.duplicate) };
  });
  act("overnight-list", (_s, me, p, ctx) => ({ jobs: listOvernightJobs(ctx.db, me, p) }));
  act("overnight-get", (_s, me, p, ctx) => getOvernightJob(ctx.db, me, p.id) || "That overnight job isn't yours, or it doesn't exist.");
  act("overnight-cancel", (_s, me, p, ctx) => {
    const job = cancelOvernightJob(ctx.db, me, p.id);
    return job ? { job } : "That overnight job isn't yours, or it doesn't exist.";
  });
  // Run my job now (bounded steps), with my model route if I have one.
  act("overnight-run", async (_s, me, p, ctx) => {
    const mine = getOvernightJob(ctx.db, me, p.id);
    if (!mine) return "That overnight job isn't yours, or it doesn't exist.";
    let job = mine;
    for (let step = 0; step < 2 && !TERMINAL.has(job.status); step += 1) {
      const next = await advanceOvernightJob(ctx.db, p.id, { llm: ctx.llm, search: h.search });
      if (!next) break;
      job = next;
    }
    return { job };
  });
}
