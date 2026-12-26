// Lab notebook (wild sweep F4): Concord's own solver tries, read honestly.
// Fixtures are TEST claims seeded in the real claims table shape; the
// private plant proves nothing private becomes public, and failed tries
// are never shown as refuted.
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as m541 } from "../migrations/541_conkay_nextgen_blockers.js";
import { up as m558, down as m558down } from "../migrations/558_lab_notebook_questions.js";
import {
  NOTEBOOK_LIMITS, hasNotebookTables, listNotebook, getNotebookEntry,
  suggestQuestion, listMyQuestions, checkMyself, normalizeQuestion,
} from "../lib/conkay/research/notebook.js";
import { RESEARCHER, pickNextIdea, avoidRepeat } from "../emergent/solver-research-cycle.js";
import { askFirst } from "../lib/ask-first.js";

const H = { experiment: "grid-losses", inputs: { load: 1.6 }, comparedTo: { load: 0.8 }, prediction: { output: "losses", is: "above", value: 3 } };
const SHA = "a".repeat(64);
const SECRET = /SECRETmodel|SECRETprovider|SECRETseed|\/home\/secret/;

function setup() {
  const db = new Database(":memory:");
  m541(db); m558(db);
  const ins = db.prepare(`INSERT INTO conkay_research_claims
    (id, user_id, subject, property, value, unit, locator, tier, evidence_sha, status, detail_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const row = (id, status, detail = {}, over = {}) => ins.run(
    id, over.userId || RESEARCHER, over.subject || `TEST subject ${id}`, over.property || "losses",
    over.value ?? null, over.unit ?? "MW", over.locator ?? "conkay-engine:pandapower/load-flow",
    null, over.evidenceSha ?? null, status, JSON.stringify(detail), over.at || "2026-12-25T00:00:00.000Z");
  row("c-supported", "supported",
    { key: "k1", hypothesis: H, measured: 7.36969, engine: { engine: "pandapower", version: "3.1.2", kernelHash: "abc" }, model: "SECRETmodel", seed: "SECRETseed", path: "/home/secret/x", provider: "SECRETprovider", dtuId: "dtu_theory_test1" },
    { value: 39.87, evidenceSha: SHA, subject: "TEST supported subject /home/secret/leak" });
  row("c-refuted", "refuted",
    { key: "k2", hypothesis: { ...H, prediction: { output: "losses", is: "below", value: 2 } }, measured: 7.36969, engine: { engine: "pandapower", version: "3.1.2" }, model: "SECRETmodel", dtuId: null, reason: "dtu_refused:duplicate_title" },
    { value: 39.87, evidenceSha: SHA, at: "2026-12-24T00:00:00.000Z" });
  row("c-notcomputed", "not_computed",
    { hypothesis: H, model: "SECRETmodel", reason: "engine_not_converged:pandapower", dtuId: "dtu_theory_planted" },
    { at: "2026-12-23T00:00:00.000Z" });
  row("c-failed", "failed", { reason: "boom /home/secret SECRETmodel" }, { at: "2026-12-22T00:00:00.000Z" });
  row("c-nohyp", "no_hypothesis", { reason: "already_tested", model: "SECRETmodel" },
    { subject: "no hypothesis", property: "none", unit: null, locator: null, at: "2026-12-21T00:00:00.000Z" });
  row("c-private", "supported",
    { hypothesis: H, measured: 1, model: "SECRETmodel", dtuId: "dtu_private_plant" },
    { userId: "person-a", subject: "TEST PRIVATE PLANT subject", value: 1, evidenceSha: SHA });
  return db;
}
const claimsCount = (db) => db.prepare("SELECT COUNT(*) n FROM conkay_research_claims").get().n;

test("migration 558 up/down/up, 558 was free after 557", () => {
  const db = new Database(":memory:");
  m558(db);
  assert.ok(hasNotebookTables(db));
  m558down(db);
  assert.equal(hasNotebookTables(db), false);
  m558(db);
  assert.ok(hasNotebookTables(db));
  assert.equal(NOTEBOOK_LIMITS.questionMax, 280);
});

test("list maps five statuses, counts reconcile, failed is never refuted", () => {
  const db = setup();
  const all = listNotebook(db, {});
  assert.equal(all.ok, true);
  assert.deepEqual(all.counts, { total: 5, supported: 1, refuted: 1, couldnt: 3,
    byStatus: { supported: 1, refuted: 1, not_computed: 1, failed: 1, no_hypothesis: 1 } });
  assert.equal(all.total, 5);
  assert.equal(all.entries.length, 5);
  const refuted = listNotebook(db, { filter: "refuted" });
  assert.deepEqual(refuted.entries.map((e) => e.id), ["c-refuted"]);
  const couldnt = listNotebook(db, { filter: "couldnt" });
  assert.deepEqual(couldnt.entries.map((e) => e.id).sort(), ["c-failed", "c-nohyp", "c-notcomputed"]);
  assert.ok(couldnt.entries.every((e) => e.group === "couldnt" && /Couldn't be tested/.test(e.label)));
  const labels = Object.fromEntries(couldnt.entries.map((e) => [e.id, e.label]));
  assert.match(labels["c-notcomputed"], /solver gave no answer/);
  assert.match(labels["c-failed"], /try failed/);
  assert.match(labels["c-nohyp"], /no testable idea/);
  assert.equal(listNotebook(db, { filter: "nonsense" }).ok, false);
  // Pagination: total is the filtered total, pages do not overlap.
  const p1 = listNotebook(db, { limit: 2, offset: 0 });
  const p2 = listNotebook(db, { limit: 2, offset: 2 });
  assert.equal(p1.hasMore, true);
  assert.equal(new Set([...p1.entries, ...p2.entries].map((e) => e.id)).size, 4);
  assert.equal(listNotebook(db, { limit: 9999 }).limit, NOTEBOOK_LIMITS.pageMax);
});

test("nothing private becomes public; model/seed/path/provider stripped deep", () => {
  const db = setup();
  const all = listNotebook(db, {});
  assert.doesNotMatch(JSON.stringify(all), /PRIVATE PLANT|dtu_private_plant/);
  assert.doesNotMatch(JSON.stringify(all), SECRET);
  assert.equal(getNotebookEntry(db, { id: "c-private" }).ok, false);
  assert.equal(getNotebookEntry(db, { id: "c-private" }).error, "not_found");
  const got = getNotebookEntry(db, { id: "c-supported" });
  assert.equal(got.ok, true);
  assert.doesNotMatch(JSON.stringify(got), SECRET);
  assert.equal(got.entry.dtuId, "dtu_theory_test1");
  assert.equal(got.entry.evidenceSha, SHA);
  assert.equal(got.entry.engine.name, "pandapower");
  assert.equal(got.entry.engine.op, "load-flow");
  assert.equal(got.entry.measured, 7.36969);
  assert.match(got.entry.idea, /power lost in lines/);
  assert.equal(got.entry.canCheck, true);
  // Refused DTU and planted DTU on a couldn't-test entry never link.
  assert.equal(getNotebookEntry(db, { id: "c-refuted" }).entry.dtuId, null);
  assert.equal(getNotebookEntry(db, { id: "c-notcomputed" }).entry.dtuId, null);
  assert.equal(getNotebookEntry(db, { id: "c-nohyp" }).entry.canCheck, false);
});

test("suggest: saved pending, duplicate normalized is one, cross-person separate", () => {
  const db = setup();
  const before = claimsCount(db);
  const a = suggestQuestion(db, { userId: "person-a", question: "Does a hotter cell run for less time?" });
  assert.equal(a.ok, true);
  assert.equal(a.question.status, "pending");
  assert.equal(a.alreadySuggested, false);
  const dup = suggestQuestion(db, { userId: "person-a", question: "  does a HOTTER cell run for less time!! " });
  assert.equal(dup.question.id, a.question.id);
  assert.equal(dup.alreadySuggested, true);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM lab_notebook_questions").get().n, 1);
  const other = suggestQuestion(db, { userId: "person-b", question: "Does a hotter cell run for less time?" });
  assert.notEqual(other.question.id, a.question.id, "another person's same words are their own row, never revealed");
  assert.deepEqual(listMyQuestions(db, { userId: "person-a" }).questions.map((q) => q.id), [a.question.id]);
  assert.deepEqual(listMyQuestions(db, { userId: "person-b" }).questions.map((q) => q.id), [other.question.id]);
  assert.equal(claimsCount(db), before, "suggesting triggers no run and writes no claim");
  assert.equal(normalizeQuestion("  Héllo,   WORLD?! "), "hello world");
});

test("suggest: length, link-only and empty declined with reason; rate cap counts declined", () => {
  const db = setup();
  const long = suggestQuestion(db, { userId: "person-a", question: `Why ${"x".repeat(300)}?` });
  assert.equal(long.ok, true);
  assert.equal(long.question.status, "declined");
  assert.match(long.question.reason, /280/);
  const link = suggestQuestion(db, { userId: "person-a", question: "https://example.com/secret-question" });
  assert.equal(link.question.status, "declined");
  assert.match(link.question.reason, /link/i);
  const short = suggestQuestion(db, { userId: "person-a", question: "Why?" });
  assert.equal(short.question.status, "declined");
  assert.equal(suggestQuestion(db, { userId: "person-a", question: "   " }).ok, false);
  assert.equal(suggestQuestion(db, { userId: "anon", question: "Does heat change runtime at all?" }).error, "auth_required");
  // Two more valid reach the daily cap of five rows (declined counted).
  suggestQuestion(db, { userId: "person-a", question: "Does wind cool a battery pack down?" });
  suggestQuestion(db, { userId: "person-a", question: "Does load change grid losses much?" });
  const over = suggestQuestion(db, { userId: "person-a", question: "Does sunlight warm the whole Earth?" });
  assert.equal(over.ok, false);
  assert.equal(over.error, "rate_limited");
  assert.match(over.message, /5/);
  // Duplicate of an existing question still returns it at the cap.
  const dup = suggestQuestion(db, { userId: "person-a", question: "Does wind cool a battery pack down?" });
  assert.equal(dup.ok, true);
  assert.equal(dup.alreadySuggested, true);
  // Declined reason is the suggester's own: person-b sees none of it.
  assert.equal(listMyQuestions(db, { userId: "person-b" }).questions.length, 0);
});

test("suggest concurrent across processes makes one row, no raw throws", async () => {
  const { spawn } = await import("node:child_process");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "f4-notebook-"));
  const dbPath = join(dir, "test.db");
  try {
    const db = new Database(dbPath);
    db.pragma("journal_mode = WAL");
    m541(db); m558(db); db.close();
    const libUrl = new URL("../lib/conkay/research/notebook.js", import.meta.url).href;
    const script = `
      import Database from "better-sqlite3";
      import { suggestQuestion } from ${JSON.stringify(libUrl)};
      const db = new Database(${JSON.stringify(dbPath)});
      db.pragma("journal_mode = WAL"); db.pragma("busy_timeout = 5000");
      try {
        const r = suggestQuestion(db, { userId: "person-a", question: "Does a hotter cell run for less time?" });
        console.log(JSON.stringify({ ok: r.ok, id: r.question?.id || null, already: !!r.alreadySuggested }));
      } catch (e) { console.log(JSON.stringify({ ok: false, threw: String(e.code || e.message) })); }
      db.close();`;
    const runChild = () => new Promise((resolve) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", script],
        { cwd: new URL("..", import.meta.url).pathname });
      let out = "";
      child.stdout.on("data", (d) => { out += d; });
      child.stderr.on("data", (d) => { out += d; });
      child.on("close", () => {
        const lines = out.trim().split("\n").map((l) => { try { return JSON.parse(l); } catch { return null; } })
          .filter((x) => x && (x.ok !== undefined || x.threw));
        resolve(lines[0] || { ok: false, threw: out.slice(0, 300) });
      });
    });
    const results = await Promise.all([runChild(), runChild(), runChild(), runChild()]);
    assert.ok(results.every((r) => r.ok && !r.threw), JSON.stringify(results));
    assert.equal(new Set(results.map((r) => r.id)).size, 1, "one question across processes");
    const check = new Database(dbPath, { readonly: true });
    assert.equal(check.prepare("SELECT COUNT(*) n FROM lab_notebook_questions").get().n, 1);
    check.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

const solver = (outputs) => {
  const calls = [];
  const run = async (engine, op, request, opts) => {
    calls.push({ engine, op, request, opts });
    const scale = request.scaleLoad;
    return { status: "PASS", provenance: { engine, version: "3.1.2", kernelHash: "abc", path: "/home/secret" },
      outputs: outputs ? outputs(scale) : { totalLossMW: scale > 1 ? 39.87 : 5.41, minVmPu: 0.98 } };
  };
  return { run, calls };
};

test("check myself: same test, same inputs, verdict compared, claim untouched", async () => {
  const db = setup();
  const { run, calls } = solver();
  const before = claimsCount(db);
  const r = await checkMyself(db, { userId: "person-a", claimId: "c-supported", run });
  assert.equal(r.ok, true);
  assert.deepEqual(calls.map((c) => [c.engine, c.op, c.request]),
    [["pandapower", "load-flow", { scaleLoad: 1.6 }], ["pandapower", "load-flow", { scaleLoad: 0.8 }]]);
  assert.ok(calls.every((c) => c.opts.fresh === true));
  assert.equal(r.check.status, "checked");
  assert.equal(r.check.verdict, "supported");
  assert.equal(r.check.sameVerdict, true);
  assert.equal(r.check.recorded.status, "supported");
  assert.doesNotMatch(JSON.stringify(r), SECRET);
  assert.equal(claimsCount(db), before, "check writes no claim");
  assert.equal(db.prepare("SELECT status FROM conkay_research_claims WHERE id='c-supported'").get().status, "supported");
  const row = db.prepare("SELECT * FROM lab_notebook_checks").get();
  assert.equal(row.status, "checked");
  assert.equal(row.verdict, "supported");
});

test("check myself: changed result shown both ways; unavailable is couldn't-test now", async () => {
  const db = setup();
  const changed = solver(() => ({ totalLossMW: 1, minVmPu: 0.98 }));
  const r = await checkMyself(db, { userId: "person-a", claimId: "c-supported", run: changed.run });
  assert.equal(r.check.verdict, "refuted", "1/1 is not above 3");
  assert.equal(r.check.sameVerdict, false);
  assert.equal(r.check.recorded.status, "supported", "recorded verdict unchanged");
  assert.equal(db.prepare("SELECT status FROM conkay_research_claims WHERE id='c-supported'").get().status, "supported");

  const down = async () => ({ status: "NOT_COMPUTED", reason: "engine_unavailable:pandapower", provenance: { engine: "pandapower", version: null } });
  const u = await checkMyself(db, { userId: "person-a", claimId: "c-supported", run: down });
  assert.equal(u.ok, true);
  assert.equal(u.check.status, "couldnt_test_now");
  assert.equal(u.check.verdict, null);
  assert.match(u.check.reason, /not available/);
  assert.equal(u.check.recorded.status, "supported");

  const boom = async () => { throw new Error("lost /home/secret SECRETmodel"); };
  const b = await checkMyself(db, { userId: "person-a", claimId: "c-supported", run: boom });
  assert.equal(b.check.status, "couldnt_test_now");
  assert.doesNotMatch(JSON.stringify(b), SECRET);

  const fail = async () => ({ status: "FAIL", reason: "engine_failed:pandapower:timeout", provenance: { engine: "pandapower", version: "3.1.2" } });
  const f = await checkMyself(db, { userId: "person-a", claimId: "c-supported", run: fail });
  assert.equal(f.check.status, "couldnt_test_now", "engine FAIL is not a refuted hypothesis");
  assert.equal(f.check.verdict, null);
});

test("check myself: unavailable or unhealthy solver is couldnt-test-now, run never called", async () => {
  const db = setup();
  const { run, calls } = solver();
  const away = await checkMyself(db, { userId: "person-a", claimId: "c-supported", run, reachable: async () => [] });
  assert.equal(away.check.status, "couldnt_test_now");
  assert.match(away.check.reason, /isn't available here/);
  const sick = await checkMyself(db, {
    userId: "person-a", claimId: "c-supported", run,
    reachable: async (ids) => ids, well: async () => ({ ok: false, reason: "engine_failed" }),
  });
  assert.equal(sick.check.status, "couldnt_test_now");
  assert.match(sick.check.reason, /reference case/);
  assert.equal(calls.length, 0, "gates run before any engine run");
  const rows = db.prepare("SELECT status FROM lab_notebook_checks ORDER BY created_at, rowid").all();
  assert.deepEqual(rows.map((r) => r.status), ["couldnt_test_now", "couldnt_test_now"]);
});

test("check myself: no recorded test refused, private not found, guest refused, rate cap", async () => {
  const db = setup();
  const { run, calls } = solver();
  assert.equal((await checkMyself(db, { userId: "person-a", claimId: "c-nohyp", run })).error, "no_test_recorded");
  assert.equal((await checkMyself(db, { userId: "person-a", claimId: "c-private", run })).error, "not_found");
  assert.equal((await checkMyself(db, { userId: "anon", claimId: "c-supported", run })).error, "auth_required");
  assert.equal(calls.length, 0, "refusals run no engine");
  for (let i = 0; i < NOTEBOOK_LIMITS.checksPerDay; i++) {
    assert.equal((await checkMyself(db, { userId: "person-a", claimId: "c-supported", run })).ok, true);
  }
  const over = await checkMyself(db, { userId: "person-a", claimId: "c-supported", run });
  assert.equal(over.ok, false);
  assert.equal(over.error, "rate_limited");
});

test("migration 558 repairs partial and duplicate shapes, rows preserved", () => {
  const partial = new Database(":memory:");
  partial.exec("CREATE TABLE lab_notebook_questions (id TEXT PRIMARY KEY, user_id TEXT, question TEXT)");
  m558(partial);
  assert.ok(hasNotebookTables(partial));
  m558(partial);

  const dup = new Database(":memory:");
  dup.exec(`CREATE TABLE lab_notebook_questions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL DEFAULT '',
    question TEXT NOT NULL DEFAULT '', normalized_hash TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending', reason TEXT, claim_id TEXT,
    created_at INTEGER NOT NULL DEFAULT 0, decided_at INTEGER)`);
  const ins = dup.prepare("INSERT INTO lab_notebook_questions (id, user_id, question, normalized_hash, created_at) VALUES (?, 'u1', ?, 'samehash', ?)");
  ins.run("q_a", "TEST first question?", 100);
  ins.run("q_b", "TEST second question?", 200);
  m558(dup); // must not throw UNIQUE
  m558(dup);
  const rows = dup.prepare("SELECT id, normalized_hash FROM lab_notebook_questions ORDER BY created_at").all();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].normalized_hash, "samehash");
  assert.equal(rows[1].normalized_hash, "");
  assert.ok(hasNotebookTables(dup));
});

test("Claude seams pickNextIdea and avoidRepeat keep today's behaviour", async () => {
  const past = [
    { subject: "TEST earlier one", status: "supported", key: "k1" },
    { subject: "TEST no key", status: "failed", key: null },
    ...Array.from({ length: 25 }, (_, i) => ({ subject: `TEST past ${i}`, status: "refuted", key: `k${i + 2}` })),
  ];
  const guard = avoidRepeat(past);
  assert.equal(guard.alreadyTested("k1"), true);
  assert.equal(guard.alreadyTested("nope"), false);
  assert.equal(guard.promptPast.length, 20, "prompt lists at most 20 tested");
  assert.ok(guard.promptPast.every((p) => p.key));
  let promptSeen = null;
  const said = await pickNextIdea({ names: ["grid-losses"], past, think: async (p) => { promptSeen = p; return { finalText: "{}" }; } });
  assert.equal(said.finalText, "{}");
  assert.match(promptSeen, /grid-losses/);
  assert.match(promptSeen, /Already tested, so choose something different/);
  assert.match(promptSeen, /TEST earlier one \(supported\)/);
  assert.doesNotMatch(promptSeen, /TEST no key/);
});

test("ask-first: suggest and check are the person's press, reading is not", async () => {
  assert.ok(askFirst("research", "notebook-suggest"));
  assert.ok(askFirst("research", "notebook-check"));
  assert.equal(askFirst("research", "notebook-list"), null);
  assert.equal(askFirst("research", "notebook-get"), null);
  const { classifyLensActionRisk, BRIDGE_RISK } = await import("../lib/mcp-hermes-identity.js");
  assert.equal(classifyLensActionRisk("research", "notebook-suggest"), BRIDGE_RISK.HIGH);
  assert.equal(classifyLensActionRisk("research", "notebook-check"), BRIDGE_RISK.HIGH);
});

test("intensity copy is honest and suggesting never runs anything", () => {
  const db = setup();
  const prev = process.env.CONCORD_AI_INTENSITY;
  try {
    process.env.CONCORD_AI_INTENSITY = "off";
    const off = listNotebook(db, {});
    assert.equal(off.intensity, "off");
    assert.match(off.note, /autonomy setting/);
    assert.doesNotMatch(off.note, /every day|daily/i);
    const before = claimsCount(db);
    assert.equal(suggestQuestion(db, { userId: "person-a", question: "Does heat change runtime at all?" }).ok, true);
    assert.equal(claimsCount(db), before);
  } finally {
    if (prev === undefined) delete process.env.CONCORD_AI_INTENSITY;
    else process.env.CONCORD_AI_INTENSITY = prev;
  }
});

test("pass2 sanitizer: corrupt status/version/subject never launder tokens", () => {
  const db = setup();
  const ins = db.prepare(`INSERT INTO conkay_research_claims
    (id, user_id, subject, property, value, unit, locator, tier, evidence_sha, status, detail_json, created_at)
    VALUES (?, ?, ?, 'losses', NULL, 'MW', NULL, NULL, NULL, ?, ?, ?)`);
  ins.run("c-corrupt", RESEARCHER, "/SECRETpath C:\\SECRETwin\\file example.com SECRETmodel words",
    "SECRETstatus", JSON.stringify({ hypothesis: H, engine: { version: "SECRETmodel-v9" } }),
    "2026-12-26T00:00:00.000Z");
  ins.run("c-corrupt2", RESEARCHER, "\\\\SECRETserver\\share ~/SECRETtilde ./SECRETdot file:///SECRETfile",
    "anotherSECRETstatus", JSON.stringify({ reason: "boom" }), "2026-12-26T01:00:00.000Z");
  const all = listNotebook(db, { limit: 50 });
  const text = JSON.stringify(all);
  assert.doesNotMatch(text, /SECRET|example\.com/);
  assert.equal(all.counts.byStatus.unknown, 2);
  assert.equal(all.counts.byStatus.SECRETstatus, undefined);
  const corrupt = all.entries.find((e) => e.id === "c-corrupt");
  assert.equal(corrupt.status, "unknown");
  assert.equal(corrupt.group, "couldnt");
  assert.equal(corrupt.engine.version, null);
  assert.equal(getNotebookEntry(db, { id: "c-supported" }).entry.engine.version, "3.1.2");
});

test("pass2 suggest edges: bare domain, ß folding, full hash, emoji code points", () => {
  const db = setup();
  const bare = suggestQuestion(db, { userId: "person-a", question: "What does example.com say about heat?" });
  assert.equal(bare.question.status, "declined");
  assert.match(bare.question.reason, /link/i);
  const sharp = suggestQuestion(db, { userId: "person-a", question: "Does Straße heat change runtime?" });
  const folded = suggestQuestion(db, { userId: "person-a", question: "Does STRASSE heat change runtime?" });
  assert.equal(folded.question.id, sharp.question.id);
  assert.equal(folded.alreadySuggested, true);
  assert.equal(normalizeQuestion("Straße"), normalizeQuestion("STRASSE"));
  const prefix = `Why ${"x".repeat(6000)}`;
  const longA = suggestQuestion(db, { userId: "person-b", question: `${prefix} alpha?` });
  const longB = suggestQuestion(db, { userId: "person-b", question: `${prefix} beta?` });
  assert.equal(longA.question.status, "declined");
  assert.equal(longB.question.status, "declined");
  assert.notEqual(longB.question.id, longA.question.id);
  assert.equal(longB.alreadySuggested, false);
  assert.ok([...longA.question.question].length > 5000, "stored declined text is not silently truncated");
  assert.match(longA.question.question, /alpha\?$/);
  const emoji = suggestQuestion(db, { userId: "person-c", question: `${"🔥".repeat(200)} does heat change runtime?` });
  assert.equal(emoji.question.status, "pending", "200 emoji + words is within 280 code points");
  const huge = suggestQuestion(db, { userId: "person-c", question: `Why ${"y".repeat(20000)}?` });
  assert.equal(huge.ok, false);
  assert.equal(huge.error, "question_too_long");
});

test("pass3 version suffix vocabulary drops tokens, keeps prerelease shapes", () => {
  const db = setup();
  const ins = db.prepare(`INSERT INTO conkay_research_claims
    (id, user_id, subject, property, value, unit, locator, tier, evidence_sha, status, detail_json, created_at)
    VALUES (?, ?, 'TEST version shape', 'losses', NULL, 'MW', NULL, NULL, NULL, 'supported', ?, ?)`);
  const versions = [
    ["v-secret-dash", "1.0-SECRETmodel", null],
    ["v-secret-build", "1.0+SECRETbuild", null],
    ["v-secret-short", "v2-SECRET", null],
    ["v-rc", "17.4.0-rc1", "17.4.0-rc1"],
    ["v-alpha", "2.0.0-alpha.2", "2.0.0-alpha.2"],
    ["v-beta-build", "2.0.0-beta+build.7", "2.0.0-beta+build.7"],
    ["v-dev", "2.0-dev20261225", "2.0-dev20261225"],
    ["v-preview", "2.0-preview3", "2.0-preview3"],
  ];
  versions.forEach(([id, version], i) => ins.run(id, RESEARCHER,
    JSON.stringify({ hypothesis: H, engine: { version } }), `2026-12-27T0${i}:00:00.000Z`));
  const all = listNotebook(db, { limit: 50 });
  assert.doesNotMatch(JSON.stringify(all), /SECRET/);
  for (const [id, , want] of versions) {
    assert.equal(all.entries.find((e) => e.id === id).engine.version, want, id);
  }
});

test("pass3 suggest structural host, email and path shapes declined", () => {
  const db = setup();
  const declined = [
    "What does secret.technology say about heat?",
    "What does secret.museum say about heat?",
    "What does example . com say about heat?",
    "Can secret@host explain heat runtime?",
    "What is in /etc/passwd about heat?",
    String.raw`What is in C:\secret\file about heat?`,
    String.raw`What is on \\secretserver\share about heat?`,
    "What does localhost:3000 say about heat?",
    "What does 127.0.0.1 say about heat?",
  ];
  declined.forEach((question, i) => {
    const r = suggestQuestion(db, { userId: `person-link-${i}`, question });
    assert.equal(r.question.status, "declined", question);
    assert.match(r.question.reason, /link/i, question);
  });
  const decimal = suggestQuestion(db, { userId: "person-decimal", question: "Is 1.6 versus 0.8 load hotter?" });
  assert.equal(decimal.question.status, "pending");
  const version = suggestQuestion(db, { userId: "person-version", question: "Does version 3.1.2 change heat runtime?" });
  assert.equal(version.question.status, "pending");
});

test("pass4 suggest scheme, drive, home, relative and defanged shapes declined", () => {
  const db = setup();
  const declined = [
    "What is in file:///etc/passwd about heat?",
    "What does gopher://secret.example say about heat?",
    "What is in C:/secret/file about heat?",
    "What does secret[.]technology say about heat?",
    "What does secret(.)technology say about heat?",
    "What does secret [.] technology say about heat?",
    "What does secret。technology say about heat?",
    "What does secret．technology say about heat?",
    "What is in ~/secret/file about heat?",
    "What is in ../secret/file about heat?",
    "What is in ./secret/file about heat?",
  ];
  declined.forEach((question, i) => {
    const r = suggestQuestion(db, { userId: `person-pass4-${i}`, question });
    assert.equal(r.question.status, "declined", question);
    assert.match(r.question.reason, /link/i, question);
  });
  const pending = [
    "Is 1.6 versus 0.8 load hotter?",
    "Does version 3.1.2 change heat runtime?",
    "Does a 1/2 load heat faster than full load?",
    "Does heating and/or cooling change runtime?",
    "Did the 2026-12-25 run change heat runtime?",
    "Did the 12/25/2026 run change heat runtime?",
    "Does e.g. heating change runtime at all?",
    "Does the U.S. grid lose more heat at peak?",
    "Is a 3:2 ratio hotter than a 2:1 ratio?",
  ];
  pending.forEach((question, i) => {
    const r = suggestQuestion(db, { userId: `person-pass4-ok-${i}`, question });
    assert.equal(r.question.status, "pending", question);
  });
});

test("pass5 suggest scheme-colon, defanged, IP and path-start shapes declined; titles pending", () => {
  const db = setup();
  const declined = [
    "What does javascript:alert(1) do to heat?",
    "What does data:text/plain;base64,aGVhdA== say about heat?",
    "Can tel:+15551234567 explain heat runtime?",
    "What does magnet:?xt=urn:btih:secret say about heat?",
    "What does https:secret say about heat runtime?",
    "What does secret dot technology say about heat?",
    "Can secret at host dot technology explain heat?",
    "What does secret·technology say about heat?",
    "What does secret•technology say about heat?",
    "What does secret_host.technology say about heat?",
    "What does [::1] say about heat runtime?",
    "What does [2001:db8::1] say about heat?",
    "What does 0x7f000001 say about heat runtime?",
    "What does 2130706433 say about heat runtime?",
    "What is in ~secret/file about heat runtime?",
    "What is in /secret about heat runtime today?",
    String.raw`What is in C:secret\file about heat?`,
    "What is in C:secret/file about heat runtime?",
    String.raw`What is in \secret\file about heat runtime?`,
    String.raw`What is in %USERPROFILE%\secret about heat?`,
    "What is in $HOME/secret about heat runtime?",
    "What is in ${HOME}/secret about heat runtime?",
  ];
  declined.forEach((question, i) => {
    const r = suggestQuestion(db, { userId: `person-pass5-${i}`, question });
    assert.equal(r.question.status, "declined", question);
    assert.match(r.question.reason, /link/i, question);
  });
  const pending = [
    "Does Dr. Smith heating change runtime?",
    "Does Prof. Johnson heating change runtime?",
    "Does St. Louis heating change runtime?",
    "Does Mr. Carter heating change runtime?",
    "Does Mrs. Lee heating change runtime?",
    "Does Ms. Park heating change runtime?",
    "Note: heating changes runtime at peak load?",
    "Does a 12:30 schedule change heat runtime?",
    "Is a 3:2 ratio hotter than a 2:1 ratio?",
    "Is 1.6 versus 0.8 load hotter at peak?",
    "Does version 3.1.2 change heat runtime?",
    "Does a 1/2 load heat faster than full load?",
    "Does heating and/or cooling change runtime?",
    "Did the 2026-12-25 run change heat runtime?",
    "Does e.g. heating change runtime at all?",
    "Does the U.S. grid lose more heat at peak?",
    "Does kg/m3 density change heat runtime?",
    "Does 50/50 heating change runtime at peak?",
    "Does heat/cooling balance change runtime?",
    "Does approx. heating change runtime at peak?",
    "Does No. 5 heating change runtime at peak?",
    "Does AC/DC heating change runtime at peak?",
    "Does W/m2K heating change runtime at peak?",
    "Does 3 N·m torque change heat runtime?",
    "Does 3.5kW/2.5kW heating change runtime?",
    "Does kg·m/s momentum change heat runtime?",
  ];
  pending.forEach((question, i) => {
    const r = suggestQuestion(db, { userId: `person-pass5-ok-${i}`, question });
    assert.equal(r.question.status, "pending", question);
  });
});

test("pass6 suggest normalization holes declined; legit numbers pending", () => {
  const db = setup();
  const declined = [
    "What does ｓｅｃｒｅｔ．ｔｅｃｈｎｏｌｏｇｙ say about heat?",
    "What does ::1 say about heat runtime today?",
    "What does 2001:db8:85a3:8d3:1319:8a2e:370:7348 say about heat?",
    "What does 0177.0.0.1 say about heat runtime?",
    "What does 127.1 say about heat runtime today?",
    "What does 0x7f.0.0.1 say about heat runtime?",
    "What does 192.168.1 say about heat runtime?",
    "What is in ..%2fsecret/file about heat runtime?",
    "What is in %2e%2e/secret/file about heat runtime?",
    "What is in %2e%2e%2fsecret about heat runtime?",
    "What is in ..;/secret/file about heat runtime?",
    "What is in ....//secret/file about heat runtime?",
    "What is in $(HOME)/secret about heat runtime?",
    "What does secret%2etechnology say about heat?",
    "What does ｈｔｔｐｓ：／／secret say about heat?",
    String.raw`What is in ..%5csecret\file about heat?`,
    "What is in %252e%252e%252fsecret about heat?",
    "What is in ..%c0%afsecret about heat runtime?",
  ];
  declined.forEach((question, i) => {
    const r = suggestQuestion(db, { userId: `person-pass6-${i}`, question });
    assert.equal(r.question.status, "declined", question);
    assert.match(r.question.reason, /link/i, question);
  });
  const pending = [
    "Is 1.6 versus 0.8 load hotter at peak?",
    "Does version 3.1.2 change heat runtime?",
    "Does version 17.4.0-rc1 change heat runtime?",
    "Does version 127.1 change heat runtime at all?",
    "Is 100.5 degrees hotter than 99.9 degrees?",
    "Does a 1/2 load heat faster than full load?",
    "Does Dr. Smith heating change runtime?",
    "Does a 12:30 schedule change heat runtime?",
    "Is a 3:2 ratio hotter than a 2:1 ratio?",
    "Wait... does heating change runtime at peak?",
    "Does 50% of heating change runtime at peak?",
    "Did the 2026.12.25 run change heat runtime?",
    "Does a ½ load heat faster than full load?",
  ];
  pending.forEach((question, i) => {
    const r = suggestQuestion(db, { userId: `person-pass6-ok-${i}`, question });
    assert.equal(r.question.status, "pending", question);
  });
});

test("pass7 suggest invisible-format declines; version/date/measurement pending", () => {
  const db = setup();
  const declined = [
    "What does secret\u200b.technology say about heat?",
    "What does secret.\u200btechnology say about heat?",
    "What does secret\u200d.technology say about heat?",
    "What does secret\u00ad.technology say about heat?",
    "What does secret\u2060.technology say about heat?",
    "What is in .. \u200b/secret/file about heat runtime?",
    "What is in $( HOME )/secret about heat runtime?",
    "What does 127.1 say about heat runtime today?",
    "What does 192.168.1 say about heat runtime?",
    "What does 0177.0.0.1 say about heat runtime?",
    "What does 0x7f.0.0.1 say about heat runtime?",
    "What does 0x7f.1 say about heat runtime today?",
    "What does 10.0.0.5 say about heat runtime today?",
  ];
  declined.forEach((question, i) => {
    const r = suggestQuestion(db, { userId: `person-pass7-${i}`, question });
    assert.equal(r.question.status, "declined", question);
    assert.match(r.question.reason, /link/i, question);
  });
  const pending = [
    "Does version 1.2.3.4 change heat runtime?",
    "Is 10.0.0.5 degrees hotter than 9.9 degrees?",
    "Did the 31.12.2026 run change heat runtime?",
    "Did the 12.25.2026 run change heat runtime?",
    "Did the 2026.12.25 run change heat runtime?",
    "Is 100.200 hotter than 99.100 at peak load?",
    "Does a 192.168 change alter heat runtime?",
    "Does Dr. Smith heating change runtime?",
    "Does version 3.1.2 change heat runtime?",
    "Does version 127.1 change heat runtime at all?",
    "Is 100.5 degrees hotter than 99.9 degrees?",
    "Does a 12:30 schedule change heat runtime?",
    "Is a 3:2 ratio hotter than a 2:1 ratio?",
    "Is 1.6 versus 0.8 load hotter at peak?",
    "Does e.g. heating change runtime at peak?",
  ];
  pending.forEach((question, i) => {
    const r = suggestQuestion(db, { userId: `person-pass7-ok-${i}`, question });
    assert.equal(r.question.status, "pending", question);
  });
});

test("pass8 suggest Mn-invisible/cmd-subst declines; version-colon pending", () => {
  const db = setup();
  const declined = [
    "What does secret\ufe0f.technology say about heat?",
    "What does secret\u034f.technology say about heat?",
    "What does secret.\ufe0ftechnology say about heat?",
    "What does secret\u{E0100}.technology say about heat?",
    "What is in $(echo HOME)/secret about heat runtime?",
    "What is in $(printf %s HOME)/secret about heat?",
    "What does 10.0.0.5 say about heat runtime today?",
    "What does 10.0.0.5:8080 say about heat runtime?",
  ];
  declined.forEach((question, i) => {
    const r = suggestQuestion(db, { userId: `person-pass8-${i}`, question });
    assert.equal(r.question.status, "declined", question);
    assert.match(r.question.reason, /link/i, question);
    // Stripping is normalizer-only: stored text byte-identical.
    assert.equal(r.question.question, question);
  });
  const pending = [
    "Does the version: 1.2.3.4 change heat runtime?",
    "Does version = 1.2.3.4 change heat runtime?",
    "Does Version: 127.1 change heat runtime at all?",
    "Does version 1.2.3.4 change heat runtime?",
    "Does cafe\u0301 heating change runtime at peak?",
    "Does \u{1f525}\ufe0f heating change runtime at peak?",
    "Does (heat + load) / runtime change at peak?",
    "Does $(heat) change runtime at peak load?",
    "Note: heating changes runtime at peak load?",
    "Does a 12:30 schedule change heat runtime?",
    "Is a 3:2 ratio hotter than a 2:1 ratio?",
    "Does Dr. Smith heating change runtime?",
  ];
  pending.forEach((question, i) => {
    const r = suggestQuestion(db, { userId: `person-pass8-ok-${i}`, question });
    assert.equal(r.question.status, "pending", question);
  });
});

test("pass3 migration 558 verifies all indexes and drops name squats anywhere", () => {
  const shapes = [
    ["idx_notebook_questions_user", "CREATE UNIQUE INDEX idx_notebook_questions_user ON lab_notebook_questions (user_id, created_at)"],
    ["idx_notebook_checks_user", "CREATE INDEX idx_notebook_checks_user ON lab_notebook_checks (created_at)"],
    ["idx_notebook_checks_claim", "CREATE UNIQUE INDEX idx_notebook_checks_claim ON lab_notebook_checks (claim_id, status, created_at)"],
  ];
  for (const [name, squat] of shapes) {
    const db = new Database(":memory:");
    m558(db);
    db.exec(`DROP INDEX ${name}`);
    db.exec(squat);
    assert.equal(hasNotebookTables(db), false, squat);
    m558(db);
    assert.ok(hasNotebookTables(db), squat);
    m558(db);
    assert.ok(hasNotebookTables(db), squat);
  }
  for (const name of [
    "idx_notebook_questions_user", "idx_notebook_questions_hash",
    "idx_notebook_checks_user", "idx_notebook_checks_claim",
  ]) {
    const db = new Database(":memory:");
    m558(db);
    db.exec(`DROP INDEX ${name}`);
    db.exec("CREATE TABLE squatter (id TEXT, other TEXT)");
    db.exec(`CREATE INDEX ${name} ON squatter (other)`);
    assert.equal(hasNotebookTables(db), false, name);
    m558(db);
    assert.ok(hasNotebookTables(db), name);
    const row = db.prepare("SELECT tbl_name FROM sqlite_master WHERE type='index' AND name=?").get(name);
    assert.notEqual(row.tbl_name, "squatter", name);
    m558(db);
    assert.ok(hasNotebookTables(db), name);
  }
});

test("pass2 migration 558 repairs wrong-shape named indexes, idempotent", () => {
  for (const squat of [
    "CREATE INDEX idx_notebook_questions_hash ON lab_notebook_questions (user_id, normalized_hash)",
    "CREATE UNIQUE INDEX idx_notebook_questions_hash ON lab_notebook_questions (question)",
    "CREATE UNIQUE INDEX idx_notebook_questions_hash ON lab_notebook_questions (user_id, normalized_hash)",
    "CREATE INDEX idx_notebook_questions_hash ON lab_notebook_questions (normalized_hash)",
  ]) {
    const db = new Database(":memory:");
    m558(db);
    db.exec("DROP INDEX idx_notebook_questions_hash");
    db.exec(squat);
    assert.equal(hasNotebookTables(db), false, squat);
    m558(db);
    assert.ok(hasNotebookTables(db), squat);
    const idx = db.prepare("SELECT \"unique\" AS uniq, partial FROM pragma_index_list('lab_notebook_questions') WHERE name='idx_notebook_questions_hash'").get();
    assert.deepEqual(idx, { uniq: 1, partial: 1 });
    m558(db);
    assert.ok(hasNotebookTables(db));
  }
});

test("pass9 suggest nested/arithmetic/glued/long cmd-subst declines; prose pending", () => {
  const db = setup();
  const declined = [
    "What is in $(echo $(HOME))/secret about heat?",
    "What is in $((HOME))/secret about heat runtime?",
    "What is in x$(echo HOME)/secret about heat?",
    "What is in x$HOME/secret about heat runtime?",
    "What is in x${HOME}/secret about heat runtime?",
    `What is in $(echo ${"a".repeat(90)})/secret about heat?`,
    "What is in $(echo $(echo $(HOME)))/secret heat?",
    "What is in $((HOME + 1))/secret about heat?",
    "What is in $(echo \")\")/secret about heat?",
    "What is in x$(echo HOME)\\secret about heat?",
    "What is in x%HOME%/secret about heat runtime?",
  ];
  declined.forEach((question, i) => {
    const r = suggestQuestion(db, { userId: `person-pass9-${i}`, question });
    assert.equal(r.question.status, "declined", question);
    assert.match(r.question.reason, /link/i, question);
    assert.equal(r.question.question, question);
  });
  const pending = [
    "Does $(heat + load) / runtime change at peak?",
    "Does $(heat) change runtime at peak load?",
    "Does (heat + load) / runtime change at peak?",
    "Does $(load) / (runtime) change at peak?",
    "Does x$(heat) change runtime at peak load?",
    "Does the version: 1.2.3.4 change heat runtime?",
    "Does Dr. Smith heating change runtime?",
    "Does cafe\u0301 heating change runtime at peak?",
  ];
  pending.forEach((question, i) => {
    const r = suggestQuestion(db, { userId: `person-pass9-ok-${i}`, question });
    assert.equal(r.question.status, "pending", question);
  });
});

test("pass10 suggest env suffix/process/special/expansion declines; prose pending", () => {
  const db = setup();
  const declined = [
    "What is in $HOME-suffix/secret about heat?",
    "What is in ${HOME}suffix/secret about heat?",
    "What is in ${HOME}.txt/secret about heat?",
    "What is in $(echo HOME)suffix/secret about heat?",
    "What is in $(echo HOME)-suffix/secret about heat?",
    "What is in %HOME%suffix\\secret about heat?",
    "What is in x$HOME-suffix/secret about heat?",
    "What is in <(echo HOME)/secret about heat?",
    "What is in >(cat)/secret about heat runtime?",
    "What is in $9/secret about heat runtime?",
    "What is in $0/secret about heat runtime?",
    "What is in $*/secret about heat runtime?",
    "What is in $$/secret about heat runtime?",
    "What is in $?/secret about heat runtime?",
    "What is in $!/secret about heat runtime?",
    "What is in $-/secret about heat runtime?",
    "What is in ${!HOME}/secret about heat?",
    "What is in ${#HOME}/secret about heat?",
    "What is in ${HOME^^}/secret about heat?",
    "What is in ${HOME/foo/bar}/secret about heat?",
    "What is in $'HOME'/secret about heat?",
    "What is in $(echo don't)/secret about heat?",
    "What is in <(echo don't)/secret about heat?",
    "What is in $heat-load/runtime about peak?",
  ];
  declined.forEach((question, i) => {
    const r = suggestQuestion(db, { userId: `person-pass10-${i}`, question });
    assert.equal(r.question.status, "declined", question);
    assert.match(r.question.reason, /link/i, question);
    assert.equal(r.question.question, question);
  });
  const pending = [
    "Does $5/unit change heat runtime at peak?",
    "Does $10-20/unit change heat runtime?",
    "Does $5/hour change heat runtime at peak?",
    "Does $(heat) change runtime at peak load?",
    "Does $(heat + load) / runtime change at peak?",
    "Does <(heat) change runtime at peak load?",
    "Does $HOME-suffix change heat runtime?",
    "Does ${HOME}suffix change heat runtime?",
    "Doesn't heating change runtime at peak?",
    "Does $(don't) change runtime at peak?",
    "Does Dr. Smith heating change runtime?",
  ];
  pending.forEach((question, i) => {
    const r = suggestQuestion(db, { userId: `person-pass10-ok-${i}`, question });
    assert.equal(r.question.status, "pending", question);
  });
});

test("pass11 suggest suffix separators/tilde-stack/price-depth declines; prose pending", () => {
  const db = setup();
  const declined = [
    "What is in $HOME+suffix/secret about heat?",
    "What is in $HOME~suffix/secret about heat?",
    "What is in $HOME#suffix/secret about heat?",
    "What is in $HOME=suffix/secret about heat?",
    "What is in $HOME;suffix/secret about heat?",
    "What is in $HOME,suffix/secret about heat?",
    "What is in ${HOME}+suffix/secret about heat?",
    "What is in ${HOME}~suffix/secret about heat?",
    "What is in $(echo HOME)+suffix/secret about heat?",
    "What is in %HOME%+suffix\\secret about heat?",
    "What is in <(cat)+suffix/secret about heat?",
    "What is in $'HOME'+suffix/secret about heat?",
    "What is in $*+suffix/secret about heat?",
    "What is in $9+suffix/secret about heat?",
    "What is in ~+/secret about heat runtime?",
    "What is in ~+1/secret about heat runtime?",
    "What is in ~+suffix/secret about heat?",
    "What is in $5/unit/secret about heat?",
    "What is in $9/unit/secret about heat?",
    "What is in $10-20/unit/secret about heat?",
    "What is in $5/hour/secret about heat?",
    "What is in $5.50/unit/secret about heat?",
    "What is in $5/kWh/secret about heat?",
    "What is in $5/unit/x/y about heat runtime?",
  ];
  declined.forEach((question, i) => {
    const r = suggestQuestion(db, { userId: `person-pass11-${i}`, question });
    assert.equal(r.question.status, "declined", question);
    assert.match(r.question.reason, /link/i, question);
    assert.equal(r.question.question, question);
  });
  const pending = [
    "Does $5/unit change heat runtime at peak?",
    "Does $5/unit-change change heat runtime?",
    "Does $10-20/unit change heat runtime?",
    "Does a+b/c change heat runtime at peak?",
    "Does x~y/z change heat runtime at peak?",
    "Does $(heat) change runtime at peak load?",
    "Does $HOME+suffix change heat runtime?",
    "Does $5/unit, heat/load change runtime?",
  ];
  pending.forEach((question, i) => {
    const r = suggestQuestion(db, { userId: `person-pass11-ok-${i}`, question });
    assert.equal(r.question.status, "pending", question);
  });
});

test("pass12 suggest glued suffix any non-space run declines; prose pending", () => {
  const db = setup();
  const declined = [
    // Remaining punctuation after a bare env token: the glued suffix is
    // any non-space, non-slash run, not a separator list.
    "What is in $HOME!suffix/secret about heat?",
    "What is in $HOME?suffix/secret about heat?",
    "What is in $HOME%suffix/secret about heat?",
    "What is in $HOME^suffix/secret about heat?",
    "What is in $HOME&suffix/secret about heat?",
    "What is in $HOME*suffix/secret about heat?",
    "What is in $HOME(suffix)/secret about heat?",
    "What is in $HOME[suffix]/secret about heat?",
    "What is in $HOME|suffix/secret about heat?",
    "What is in $HOME<suffix/secret about heat?",
    "What is in $HOME>suffix/secret about heat?",
    "What is in $HOME'suffix'/secret about heat?",
    'What is in $HOME"suffix"/secret about heat?',
    "What is in $HOME`suffix`/secret about heat?",
    // Every other env token kind takes the same glued run.
    "What is in ${HOME}!suffix/secret about heat?",
    "What is in ${HOME}?suffix/secret about heat?",
    "What is in $(echo HOME)!suffix/secret about heat?",
    "What is in %HOME%!suffix\\secret about heat?",
    "What is in <(cat)!suffix/secret about heat?",
    "What is in $'HOME'!suffix/secret about heat?",
    "What is in $*!suffix/secret about heat?",
    "What is in $9!suffix/secret about heat?",
    "What is in $-!suffix/secret about heat?",
    // Punctuation outside every earlier list proves the structural rule.
    "What is in $HOME§suffix/secret about heat?",
    "What is in $HOME!/secret about heat runtime?",
    "What is in $HOME!suffix\\secret about heat?",
    // Tilde dir-stack segment takes the same glued run.
    "What is in ~+a+b/secret about heat runtime?",
    "What is in ~+#suffix/secret about heat?",
    "What is in ~+a!b/secret about heat runtime?",
    "What is in ~+a#b/secret about heat runtime?",
    "What is in ~+a=b/secret about heat runtime?",
    "What is in ~+a;b/secret about heat runtime?",
    "What is in ~+a,b/secret about heat runtime?",
    "What is in ~+a~b/secret about heat runtime?",
    "What is in ~+a§b/secret about heat runtime?",
    "What is in ~+!/secret about heat runtime?",
    // Price second segment: glued run then a further slash is depth.
    "What is in $5/unit!foo/secret about heat?",
    "What is in $5/unit?foo/secret about heat?",
    "What is in $5/unit%foo/secret about heat?",
    "What is in $5/unit^foo/secret about heat?",
    "What is in $5/unit&foo/secret about heat?",
    "What is in $5/unit*foo/secret about heat?",
    "What is in $5/unit(foo)/secret about heat?",
    "What is in $5/unit[foo]/secret about heat?",
    "What is in $5/unit|foo/secret about heat?",
    "What is in $5/unit§foo/secret about heat?",
    "What is in $5/unit!/secret about heat runtime?",
    "What is in $5/unit!foo\\secret about heat?",
  ];
  declined.forEach((question, i) => {
    const r = suggestQuestion(db, { userId: `person-pass12-${i}`, question });
    assert.equal(r.question.status, "declined", question);
    assert.match(r.question.reason, /link/i, question);
    assert.equal(r.question.question, question);
  });
  const pending = [
    // A space breaks the glued run: these stay prose.
    "Does $HOME! change heat runtime at peak?",
    "Does $HOME? change heat runtime at peak?",
    "Does $HOME+suffix change heat runtime?",
    "Does a!b/c change heat runtime at peak?",
    "Does x|y/z change heat runtime at peak?",
    "Does $5/unit! change heat runtime at peak?",
    "Does $5/unit!foo change heat runtime?",
    "Does $5/unit-change change heat runtime?",
    "Does $5/unit, heat/load change runtime?",
    "Does x~y/z change heat runtime at peak?",
    "Does ~+a!b change heat runtime at peak?",
    "Does $(heat) change runtime at peak load?",
    "Does $-5/unit change heat runtime at peak?",
  ];
  pending.forEach((question, i) => {
    const r = suggestQuestion(db, { userId: `person-pass12-ok-${i}`, question });
    assert.equal(r.question.status, "pending", question);
  });
});

test("pass13 suggest encoded-whitespace and quoted glued runs decline; prose pending", () => {
  const db = setup();
  const declined = [
    // Percent-encoded whitespace inside the glued run, every token kind:
    // decoding must not invent a prose break the raw text never had.
    "What is in $HOME%20suffix/secret about heat?",
    "What is in $HOME%09suffix/secret about heat?",
    "What is in $HOME%0asuffix/secret about heat?",
    "What is in ${HOME}%20suffix/secret about heat?",
    "What is in $(echo HOME)%20suffix/secret about heat?",
    "What is in ~+a%20b/secret about heat runtime?",
    "What is in $5/unit%20foo/secret about heat?",
    "What is in $5/unit%09foo/secret about heat?",
    // Double-encoded space and encoded NBSP meet the same grammar.
    "What is in $HOME%2520suffix/secret about heat?",
    "What is in $HOME%c2%a0suffix/secret about heat?",
    // A quoted suffix segment may carry a space inside the run.
    'What is in $HOME"a b"/secret about heat runtime?',
    "What is in $HOME'a b'/secret about heat runtime?",
    'What is in $HOME"a b"c/secret about heat runtime?',
    'What is in ~+"a b"/secret about heat runtime?',
    'What is in $5/unit"a b"/secret about heat runtime?',
  ];
  declined.forEach((question, i) => {
    const r = suggestQuestion(db, { userId: `person-pass13-${i}`, question });
    assert.equal(r.question.status, "declined", question);
    assert.match(r.question.reason, /link/i, question);
    assert.equal(r.question.question, question);
  });
  const pending = [
    // A literal space still breaks the run: prose stays prose.
    "Does $HOME suffix/secret change heat runtime?",
    "Does $HOME! change heat runtime at peak?",
    // Encoded space with no slash after the run is not a path.
    "Does $5/unit%20 change heat runtime at peak?",
    "Does $HOME%20 change heat runtime at peak?",
    "Does 50%20 of load change heat runtime?",
    "Does $5/unit%20-change change heat runtime?",
    // A quoted segment with no slash after it is prose too.
    'Does $HOME"a b" change heat runtime at peak?',
    "Does $5/unit change heat runtime at peak?",
  ];
  pending.forEach((question, i) => {
    const r = suggestQuestion(db, { userId: `person-pass13-ok-${i}`, question });
    assert.equal(r.question.status, "pending", question);
  });
});

test("a crafted question never stalls the server", () => {
  // Each of these took exponential time in the first link check: about 20
  // quote pairs held the only event loop for seconds, 100 for ever.
  const shapes = ["$a" + "\"\"".repeat(110), "~" + "''".repeat(110), "$1" + "\"\"".repeat(110),
    "$(a)" + "\"''\"".repeat(50), "%a%" + "'\"\"'".repeat(50)];
  const db = setup();
  shapes.forEach((shape, i) => {
    const t = performance.now();
    const r = suggestQuestion(db, { userId: `crafted-${i}`, question: `${shape} does heat rise` });
    assert.equal(r.ok, true);
    assert.ok(performance.now() - t < 1000, `shape ${i} took too long`);
  });
});
