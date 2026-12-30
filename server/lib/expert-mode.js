// server/lib/expert-mode.js
//
// Sprint 10B+C — Perplexity-style "expert mode" + the revolving-door
// global-DTU pull.
//
// Two parts that compose:
//
//   1. EXPERT MODE PROMPT — a citation-disciplined system prompt that
//      forces the brain to cite every factual claim against a numbered
//      source list. Sources include:
//        - DTUs from the user's own corpus
//        - Global DTUs (public/published, including frontier-tier-
//          minted ones from other users — this is the revolving door)
//        - Optional web search results
//
//   2. REVOLVING DOOR — when answering a free-tier user's question,
//      the substrate searches the global DTU corpus and surfaces the
//      best matches. DTUs minted by power users with frontier-tier
//      API keys (Claude/GPT/Grok) are AUTOMATICALLY included. The
//      free user gets frontier-quality synthesis without paying for
//      it; the frontier-tier creator gets royalty cascade credits
//      when their DTU is cited.
//
// Concretely the cascade fires through the EXISTING royalty-cascade
// substrate — every DTU we cite in an expert-mode answer is recorded
// as a citation via registerCitation(). That's the entire economic
// loop. We don't add new economics; we wire the new chat mode INTO
// the existing economics.

import { brainChat, provenanceFrom } from "./byo-router.js";
import { TASK_PROMPTS } from "./prompt-registry.js";
import {
  privateDtuHiddenFrom, realRequesterId, dtuMarkerProjection,
  dtuScanBudget, dtuMarkerBytes, normalizeMarkerValues,
  dtuScanSuspectLevel,
  DTU_VERIFY_WORK_BYTES, dtuVerifyWorkBudget,
  dtuStructuralWorkExpr, dtuEstimatedVerifyWork, dtuAllocationWork,
  dtuFairAllocationOrder,
  ensureDtuStructuralFunction,
} from "./dtu-read-access.js";

// System prompt centralized in prompt-registry.js. Edit there.
const EXPERT_SYSTEM_PROMPT = TASK_PROMPTS.expertMode();

// Per-source text handed to the brain. Wikipedia's search blurb is the first
// sentence of the lead (~160 chars) and often omits the fact (the Eiffel
// Tower's height sits ~980 chars into the lead). The plain-text extract is
// what the answer must see. 2000 matches the extract already fetched by
// webSearchForChat: 4 sources stay near ~2k tokens on the 9B pod brain.
export const EXPERT_SOURCE_TEXT_CAP = 2000;

const HONEST_NO_SOURCES =
  "The sources do not address this question. No factual claim can be made from the retrieved sources.";

function sourceTextForPrompt(source) {
  const content = String(source?.content || "").trim();
  const snippet = String(source?.snippet || "").trim();
  return (content || snippet).slice(0, EXPERT_SOURCE_TEXT_CAP);
}

function sourceAttribution(source) {
  if (source?.origin === "web" || source?.scope === "web") {
    return `    — ${source.url || source.source_name || "web"}`;
  }
  let line = `    — by ${source?.creator_id || "unknown"}`;
  if (source?.minted_by_provider && source.minted_by_provider !== "concord_default") {
    line += ` (minted with ${source.minted_by_model || source.minted_by_provider})`;
  }
  return line;
}

function splitSentences(text) {
  return String(text || "").split(/(?<=[.!?])\s+(?=[A-Z])/).map((s) => s.trim()).filter(Boolean);
}

function isHonestRefusal(sentence) {
  return /sources do not (address|contain)|do not contain information to answer|no factual claim can be made/i.test(sentence);
}

function isCited(sentence) {
  return /\[\s*(?:\d+|U)\b/.test(sentence);
}

/**
 * A grounded model sometimes refuses and then states the fact anyway
 * ("The sources do not address this. The capital of France is Paris.").
 * Drop that uncited tail. If the same answer also cites a source, keep
 * the cited claim and drop the refusal so the two don't contradict.
 * Answers that never refuse are returned unchanged.
 */
export function reconcileGroundedAnswer(text) {
  const raw = String(text || "").trim();
  if (!raw) return raw;
  const sentences = splitSentences(raw);
  if (sentences.length < 2) return raw;
  const firstHonest = sentences.findIndex(isHonestRefusal);
  if (firstHonest === -1) return raw;
  const after = sentences.slice(firstHonest + 1);
  const hasCitedAfter = after.some(isCited);
  const hasUncitedFact = after.some((s) => !isHonestRefusal(s) && !isCited(s));
  if (!hasCitedAfter && !hasUncitedFact) return raw;
  if (hasCitedAfter && !hasUncitedFact) {
    const kept = sentences.filter((s) => !isHonestRefusal(s));
    return kept.join(" ").trim() || raw;
  }
  const kept = sentences.filter((s, i) => i < firstHonest || isHonestRefusal(s) || isCited(s));
  return kept.join(" ").trim() || raw;
}

/**
 * Pull candidate DTUs from the global corpus for a given query.
 * Free-tier users automatically see DTUs minted by paid-tier users
 * (the revolving door). The provenance is preserved so the citation
 * chip in the UI can show "(via Claude-opus-4-7)" etc.
 *
 * @param {object} db
 * @param {object} opts
 * @param {string} opts.query           text to match against
 * @param {string} [opts.userId]        optional — to also surface user's own DTUs
 * @param {number} [opts.limit=8]       max sources to return
 * @param {boolean} [opts.includeUserPrivate=true]
 * @returns {Array<{id, title, snippet, minted_by_provider, minted_by_model, creator_id, scope}>}
 */
/**
 * DTU lens ids a solver result in each family may cite. A math / science / engineering answer must not cite a
 * music or creative DTU just because a word matched: royalty provenance there would be wrong, and so would the claim.
 */
export const SOLVER_CITATION_DOMAINS = Object.freeze({
  math: ["math", "mathematics", "algebra", "calculus", "geometry", "statistics", "probability", "numbers", "logic"],
  science: ["physics", "chem", "chemistry", "bio", "biology", "astronomy", "geology", "earth", "materials", "mechanics", "thermodynamics", "science"],
  engineering: ["engineering", "mechanics", "structural", "civil", "mechanical", "materials", "physics", "statics", "dynamics", "electrical", "manufacturing"],
});

/** Allowed DTU lens ids for a solver family, or null when no family was asked for (creative/music callers: unchanged). Unknown family -> [] (cites nothing). */
export function citationDomainsFor(family) {
  if (family === undefined || family === null || family === "") return null;
  return SOLVER_CITATION_DOMAINS[String(family).toLowerCase()] || [];
}

export function gatherSourcesForQuery(db, opts = {}) {
  if (!db || !opts.query) return [];
  const q = String(opts.query).toLowerCase().slice(0, 200);
  const limit = Math.min(20, opts.limit || 8);
  const userId = realRequesterId(opts.userId);
  const terms = Array.from(new Set(
    q.split(/[^a-z0-9]+/i).filter(w => w.length >= 3).slice(0, 8)
  ));
  if (terms.length === 0) return [];
  const domains = Array.isArray(opts.domains) ? opts.domains : null;
  if (domains && domains.length === 0) return [];

  let cols;
  try { cols = new Set(db.prepare("PRAGMA table_info(dtus)").all().map((c) => c.name)); }
  catch { return []; }
  if (!cols.has("id") || !cols.has("title")) return [];
  const blobCols = ["data", "content", "body_json", "metadata_json"].filter((c) => cols.has(c));
  const projection = dtuMarkerProjection(cols, "");
  const creatorExpr = cols.has("creator_id") ? "substr(creator_id, 1, 256) AS creator_id"
    : cols.has("owner_user_id") ? "substr(owner_user_id, 1, 256) AS creator_id" : "NULL AS creator_id";
  const providerExpr = cols.has("minted_by_provider") ? "substr(minted_by_provider, 1, 256) AS minted_by_provider" : "NULL AS minted_by_provider";
  const modelExpr = cols.has("minted_by_model") ? "substr(minted_by_model, 1, 256) AS minted_by_model" : "NULL AS minted_by_model";
  const lensExpr = cols.has("lens_id") ? "LOWER(COALESCE(lens_id, 'unknown'))" : "'unknown'";

  // Match/score on title + every blob home. SQLite LIKE is ASCII
  // case-insensitive, so no LOWER() copy of a 20KB blob per term.
  // Marker values are projected in SQL; full blobs are fetched only
  // for the visible sources actually returned.
  const textCols = ["title", ...blobCols];
  // Recall/score bounded to the first 64KB of each home.
  const scoreCases = terms.map(() =>
    `(CASE WHEN ${textCols.map((c) => `substr(${c}, 1, 65536) LIKE ?`).join(" OR ")} THEN 1 ELSE 0 END)`
  ).join(" + ");
  const termArgs = terms.flatMap((t) => textCols.map(() => `%${t}%`));
  const domainWhere = domains ? ` AND ${lensExpr} IN (${domains.map(() => "?").join(",")})` : "";
  const domainArgs = domains ? domains.map((d) => String(d).toLowerCase()) : [];
  const viewer = userId && opts.includeUserPrivate !== false ? userId : null;
  const budget = dtuScanBudget({ anon: !viewer, rows: 10000 });
  try {
    const markerSelect = projection.selectExprs.length
      ? ", " + projection.selectExprs.join(", ") : "";
    // No SQL ORDER BY (sorter would evaluate LIKE + extraction
    // for every match before any deadline check): scan lazily,
    // collect scan-visible, rank in JS, raw-verify in rank order.
    // Fixed corpus window (domain filter only): match/score is a
    // computed column, so truncated/timing never oracle whether
    // the query matches hidden rows.
    // Whole-row structural work, same deterministic basis as
    // search: pad-first keys / array elements charge wherever
    // they sit in any home.
    const densityExpr = dtuStructuralWorkExpr(cols, "",
      ensureDtuStructuralFunction(db));
    const stmt = db.prepare(`
      SELECT id, substr(title, 1, 512) AS title, ${creatorExpr}, ${providerExpr}, ${modelExpr},
             ${lensExpr} AS lens_id, ${cols.has("created_at") ? "substr(created_at, 1, 64) AS created_at" : "NULL AS created_at"},
             ${scoreCases} AS score, (${densityExpr}) AS _structural${markerSelect}
      FROM dtus
      ${domainWhere ? "WHERE 1 = 1" + domainWhere : ""}
      LIMIT ?
    `);
    const scanVisible = [];
    const suspects = [];
    let truncated = false;
    let markerBytes = 0;
    let windowBytes = 0;
    let estimatedWork = 0;
    let i = 0;
    for (const r of stmt.iterate(...termArgs, ...domainArgs, budget.rows + 1)) {
      if (i >= budget.rows) { truncated = true; break; }
      if (windowBytes > DTU_VERIFY_WORK_BYTES) { truncated = true; break; }
      // Deterministic scan caps only (rows/bytes/markers):
      // truncated derives from estimated window work below,
      // never wall-clock, and the scan never breaks before
      // a legit row later in the fixed window.
      i++;
      windowBytes += r._blob_bytes || 0;
      estimatedWork += dtuEstimatedVerifyWork(r._structural, r._blob_bytes);
      markerBytes += dtuMarkerBytes(r);
      if (markerBytes > budget.maxMarkerBytes) { truncated = true; break; }
      if (!r.score) continue;
      const cand = projection.candidate(r);
      const display = {
        id: r.id, title: r.title, creator_id: r.creator_id,
        minted_by_provider: r.minted_by_provider,
        minted_by_model: r.minted_by_model, lens_id: r.lens_id,
        created_at: r.created_at, score: r.score,
        _alloc: dtuAllocationWork(r._structural, r._blob_bytes),
      };
      if (!privateDtuHiddenFrom(cand, viewer)) { scanVisible.push(display); continue; }
      const level = dtuScanSuspectLevel(cand, viewer);
      if (level > 0) suspects.push({ row: display, level });
    }
    const rank = (a, b) => b.score - a.score
      || String(b.created_at || "").localeCompare(String(a.created_at || ""))
      || String(b.id).localeCompare(String(a.id));
    scanVisible.sort(rank);
    suspects.sort((a, b) => b.level - a.level || rank(a.row, b.row));
    const picked = [];
    const verifyQueue = [...scanVisible, ...suspects.map((x) => x.row)];
    // Same deterministic truncated basis as search: corpus/
    // window heaviness against the shared work budget.
    if (windowBytes > DTU_VERIFY_WORK_BYTES) truncated = true;
    // Same token budget as search (anon/owner
    // many-keys corpus truncates honestly, shape uniform).
    const workBudget = dtuVerifyWorkBudget();
    workBudget.tokens = viewer ? 1500000 : 600000;
    const tokenBudget = workBudget.tokens;
    // Heavy window: deterministic fair allocation,
    // same basis as search — served count identical cold,
    // cache-warm, and permuted; legit light row always fits.
    let allocation = Infinity;
    let allocationSkipped = false;
    if (estimatedWork > tokenBudget / 8) {
      // Allocated set verifies under a token allowance scaled
      // to the allocation, not the wall clock: a legit oversize
      // row's actual token charge must not starve the next
      // allocated row nondeterministically.
      workBudget.tokens = tokenBudget * 4;
      // Allocation is a deterministic token budget for
      // anon and owner alike (owner allocation is 4x the
      // larger owner budget, so own rows are not starved): no
      // wall deadline ever cuts verification, so served
      // count/truncated are identical cold, cache-warm and
      // under load. Fair order guarantees a legit oversize
      // row (newest/oldest/middle) allocates early.
      allocation = viewer ? tokenBudget * 4 : tokenBudget;
      const fair = dtuFairAllocationOrder(verifyQueue,
        (entry) => entry._alloc);
      verifyQueue.length = 0;
      verifyQueue.push(...fair);
    }
    for (let q = 0; q < verifyQueue.length; q += 16) {
      if (picked.length >= limit) break;
      const chunk = [];
      for (const entry of verifyQueue.slice(q, q + 16)) {
        const charge = entry._alloc || 0;
        if (charge > allocation) { allocationSkipped = true; continue; }
        allocation -= charge;
        chunk.push(entry);
      }
      if (!chunk.length) continue;
      const verifiedMap = projection.verifyMany(
        db, chunk.map((r) => r.id),
        { workBudget,
          // Verification is token-budget bounded and never
          // wall-cut, anon or owner, light or heavy window:
          // served set and truncated are deterministic.
          deadlineMs: Infinity });
      for (const r of chunk) {
        if (picked.length >= limit) break;
        const verified = verifiedMap.get(r.id);
        if (!verified || privateDtuHiddenFrom(verified, viewer)) continue;
        const scopeVals = normalizeMarkerValues(verified.scope);
        const visVals = normalizeMarkerValues(verified.visibility);
        let scope = scopeVals[0] || visVals[0] || "global";
        if (scope === "marketplace" || scope === "published") scope = "public";
        picked.push({ row: r, scope });
      }
    }
    // Deterministic truncated, same basis as search: estimated
    // whole-window work past the token budget, independent of
    // match, cache state, timing, or how many sources picked.
    if (estimatedWork > tokenBudget || allocationSkipped) truncated = true;
    // scanned is corpus-window based, never match-count based.
    let scanned = 0;
    try {
      const row = db.prepare(
        `SELECT COUNT(*) AS c FROM (SELECT 1 FROM dtus ${domainWhere ? "WHERE 1 = 1" + domainWhere : ""} LIMIT ?)`,
      ).get(...domainArgs, budget.rows + 1);
      scanned = Math.min(row?.c ?? 0, budget.rows);
      if ((row?.c ?? 0) > budget.rows) truncated = true;
    } catch { /* scanned stays 0 */ }

    // Snippets for visible sources only, bounded in SQL. A JSON blob
    // home contributes its human summary, not raw JSON.
    const snippetById = new Map();
    if (picked.length && blobCols.length) {
      const snippetExprs = blobCols.map((c) =>
        `(CASE WHEN json_valid(${c}) THEN COALESCE(json_extract(${c}, '$.content'),`
        + ` json_extract(${c}, '$.human.summary'), json_extract(${c}, '$.summary'),`
        + ` json_extract(${c}, '$.text'), SUBSTR(${c}, 1, 240))`
        + ` ELSE SUBSTR(${c}, 1, 240) END)`);
      try {
        const fetched = db.prepare(`
          SELECT id, SUBSTR(COALESCE(${snippetExprs.join(", ")}, ''), 1, 240) AS snippet
          FROM dtus WHERE id IN (${picked.map(() => "?").join(",")})
        `).all(...picked.map((p) => p.row.id));
        for (const f of fetched) snippetById.set(f.id, f.snippet);
      } catch { /* snippet degrades to empty */ }
    }
    const out = picked.map(({ row: r, scope }) => ({
      id: r.id,
      title: r.title,
      snippet: snippetById.get(r.id) || "",
      minted_by_provider: r.minted_by_provider,
      minted_by_model: r.minted_by_model,
      creator_id: r.creator_id,
      scope,
      ...(domains ? { lens_id: r.lens_id } : {}),
      score: r.score,
    }));
    out.truncated = truncated === true;
    out.scanned = scanned;
    return out;
  } catch {
    return [];
  }
}

/**
 * Compose the messages array for an expert-mode chat call.
 * @param {string} query
 * @param {Array} sources    output of gatherSourcesForQuery()
 * @returns {Array<{role,content}>}
 */
export function composeExpertMessages(query, sources) {
  const sourceBlock = sources.length === 0
    ? "(no sources retrieved; say that the sources do not address the question, and do not supply an answer from memory)"
    : sources.map((s, i) =>
        `[${i + 1}] ${s.title || s.id}\n${sourceTextForPrompt(s)}\n` +
        sourceAttribution(s)
      ).join("\n\n");

  return [
    { role: "system", content: EXPERT_SYSTEM_PROMPT },
    {
      role: "user",
      content: `Question: ${query}\n\n--- Numbered sources ---\n\n${sourceBlock}`,
    },
  ];
}

/**
 * Full expert-mode dispatch. Brains it through the brainChat() router
 * (so the user's BYO key, if any, kicks in), records cascade citations
 * for every source actually referenced, and returns the answer + the
 * citation set + provenance for UI rendering.
 *
 * @param {object} args
 * @param {object} args.db
 * @param {string} args.userId
 * @param {string} args.query
 * @param {object} [args.opts]    forwarded to brainChat()
 * @returns {Promise<{ok, answer, sources, provider, model, citationsRecorded, error?}>}
 */
export async function expertAnswer({ db, userId, query, opts = {} }) {
  if (!query) return { ok: false, error: "missing_query" };
  const limit = Math.min(20, Math.max(1, Number(opts.maxSources) || 8));
  // Solver (math / science / engineering) answers cite only domain-matched DTUs; with none that clear the bar they cite none.
  const domains = citationDomainsFor(opts.solverDomain);
  const isWeb = (x) => x && (x.origin === "web" || x.scope === "web" || x.url);
  const extras = (Array.isArray(opts.extraSources) ? opts.extraSources : [])
    .filter((x) => domains === null || isWeb(x) || (x && domains.includes(String(x.lens_id || "").toLowerCase())))
    .slice(0, limit);
  const dtuRoom = limit - extras.length;
  const gathered = dtuRoom > 0
    ? gatherSourcesForQuery(db, { query, userId, limit: dtuRoom, ...(domains !== null ? { domains } : {}) })
    : [];
  const sources = [...gathered, ...extras];

  // Nothing to ground on. A brain call here invents the fact after saying
  // the sources don't have it. ask() opts into the fixed refusal; upload
  // and corpus-only callers still want the brain (their text is in the query).
  if (opts.refuseWhenNoSources && sources.length === 0) {
    return {
      ok: true,
      answer: HONEST_NO_SOURCES,
      sources: [],
      provider: null,
      model: null,
      citationsRecorded: 0,
      truncated: gathered.truncated === true,
    };
  }

  const messages = composeExpertMessages(query, sources);

  const r = await brainChat({
    db,
    userId,
    slot: opts.slot || "conscious",
    messages,
    opts: { temperature: 0.2, maxTokens: opts.maxTokens || 2048 },
  });

  if (!r.ok) {
    return { ok: false, error: r.error || "brain_failed", sources, citationsRecorded: 0,
      ...(gathered.truncated ? { truncated: true } : {}) };
  }

  const answer = reconcileGroundedAnswer(r.text);

  // citationsRecorded is honestly 0: registerCitation requires a real
  // child DTU id + creator ids, and an expert-mode answer is not a DTU.
  // The previous call passed mismatched argument names, so it never
  // recorded anything while implying it might; writing synthetic
  // lineage rows (or any row for an anonymous caller) would be worse.
  const citationsRecorded = 0;

  return {
    ok: true,
    answer,
    sources: sources.map((s, i) => {
      const row = {
        idx: i + 1,
        id: s.id,
        title: s.title,
        creatorId: s.creator_id ?? null,
        scope: s.scope,
        mintedByProvider: s.minted_by_provider ?? null,
        mintedByModel: s.minted_by_model ?? null,
      };
      if (s.origin === "web" || s.scope === "web" || s.url) {
        row.origin = s.origin || "web";
        row.url = s.url || "";
        row.sourceName = s.source_name || null;
        row.snippet = s.snippet || "";
      }
      return row;
    }),
    provider: r.provider,
    model: r.model,
    citationsRecorded,
    truncated: gathered.truncated === true,
    ...provenanceFrom(r),
  };
}

/** Extract [N] or [N, M] citation indices from a text. Dedupes. */
export function extractCitationIndices(text) {
  if (!text) return [];
  const seen = new Set();
  const re = /\[\s*(\d+(?:\s*,\s*\d+)*)\s*\]/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    for (const n of m[1].split(",").map(s => parseInt(s.trim(), 10))) {
      if (Number.isFinite(n) && n > 0) seen.add(n);
    }
  }
  return Array.from(seen).sort((a, b) => a - b);
}

export const EXPERT_MODE_CONSTANTS = Object.freeze({
  EXPERT_SYSTEM_PROMPT,
});
