// Overnight research: durable per-user jobs, extractive cited reports,
// caps, lease, cancel, and honest partial states. Search and model mocked.
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import registerResearchActions from "../domains/research.js";
import { up, down } from "../migrations/594_overnight_research.js";
import {
  advanceOvernightJob, createOvernightJob, extractiveReport,
  runOvernightResearchDue, OVERNIGHT_LIMITS,
} from "../lib/research/overnight.js";

const actions = new Map(); registerResearchActions((d, n, f) => actions.set(n, f));
let db; let llm;
const run = (name, params = {}, who = "a") =>
  actions.get(name)({ actor: { userId: who }, userId: who, db, llm }, { data: {} }, params);

const WORKS = [
  { title: "Naps and memory", authors: ["A One"], year: 2024, doi: "10.1/a",
    abstract: "Short naps improved memory consolidation in adults by a clear margin. Long naps did not improve memory and left people groggy." },
  { title: "Sleep stages", authors: ["B Two"], year: 2023, doi: "10.1/b",
    abstract: "Memory consolidation depends on slow wave sleep stages during the night. Caffeine late in the day reduced slow wave sleep." },
  { title: "No abstract here", authors: ["C Three"], year: 2022, doi: "10.1/c", abstract: null },
];
const search = async () => ({ ok: true, result: { results: WORKS } });
const Q = "How do naps affect memory consolidation in adults?";

beforeEach(() => {
  db = new Database(":memory:"); up(db); llm = null;
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});

describe("overnight research jobs", () => {
  it("queues, gathers, and synthesizes a cited extractive report", async () => {
    const { job } = createOvernightJob(db, "a", { question: Q, subquestions: ["What about caffeine timing effects?"] });
    assert.equal(job.status, "queued");
    const gathered = await advanceOvernightJob(db, job.id, { search });
    assert.equal(gathered.step, "synthesize");
    assert.equal(gathered.sources.length, 3);
    const done = await advanceOvernightJob(db, job.id, { search });
    assert.equal(done.status, "done");
    assert.equal(done.report.kind, "extractive");
    assert.ok(done.report.findings.length >= 2);
    for (const f of done.report.findings) {
      const src = WORKS[f.source - 1];
      assert.ok(src.abstract.includes(f.text), "finding is verbatim from its source");
    }
    assert.equal(done.report.sources[2].hasAbstract, false);
    // One shared word ("caffeine") is not coverage: the subquestion is a gap.
    assert.deepEqual(done.report.gaps, ["What about caffeine timing effects?"]);
  });

  it("is per-user: others cannot read, cancel, or run a job", async () => {
    const created = await run("overnight-create", { question: Q });
    const id = created.result.job.id;
    assert.equal((await run("overnight-get", { id }, "b")).ok, false);
    assert.equal((await run("overnight-cancel", { id }, "b")).ok, false);
    assert.equal((await run("overnight-run", { id }, "b")).ok, false);
    assert.deepEqual((await run("overnight-list", {}, "b")).result.jobs, []);
    assert.equal((await run("overnight-list")).result.jobs.length, 1);
    assert.equal((await run("overnight-create", { question: Q }, "anon")).ok, false);
  });

  it("create is idempotent on clientKey and capped per user", () => {
    const one = createOvernightJob(db, "a", { question: Q, clientKey: "k1" });
    const two = createOvernightJob(db, "a", { question: Q, clientKey: "k1" });
    assert.equal(two.duplicate, true);
    assert.equal(two.job.id, one.job.id);
    for (let i = 0; i < OVERNIGHT_LIMITS.activePerUser - 1; i += 1) {
      assert.ok(createOvernightJob(db, "a", { question: `${Q} (${i})` }).job);
    }
    assert.match(createOvernightJob(db, "a", { question: Q }).error, /already have/);
    assert.match(createOvernightJob(db, "a", { question: "short" }).error, /fuller/);
  });

  it("a live lease blocks a second runner; a stale lease resumes", async () => {
    const { job } = createOvernightJob(db, "a", { question: Q });
    db.prepare("UPDATE overnight_research_jobs SET status='running', lease_until=? WHERE id=?")
      .run(Date.now() + 60_000, job.id);
    assert.equal(await advanceOvernightJob(db, job.id, { search }), null);
    db.prepare("UPDATE overnight_research_jobs SET lease_until=? WHERE id=?").run(Date.now() - 1, job.id);
    const resumed = await advanceOvernightJob(db, job.id, { search });
    assert.equal(resumed.step, "synthesize");
  });

  it("cancel queued is terminal; cancel running is honored between steps", async () => {
    const a = createOvernightJob(db, "a", { question: Q }).job;
    assert.equal((await run("overnight-cancel", { id: a.id })).result.job.status, "cancelled");
    assert.equal(await advanceOvernightJob(db, a.id, { search }), null);
    const b = createOvernightJob(db, "a", { question: `${Q} again` }).job;
    await advanceOvernightJob(db, b.id, { search });
    db.prepare("UPDATE overnight_research_jobs SET status='running', lease_until=? WHERE id=?")
      .run(Date.now() - 1, b.id);
    const cancelled = (await run("overnight-cancel", { id: b.id })).result.job;
    assert.equal(cancelled.status, "cancelled"); // expired lease: finalizes at once
    assert.equal(await advanceOvernightJob(db, b.id, { search }), null);
    const out = cancelled;
    assert.equal(out.report, null);
  });

  it("gathering nothing ends partial with an honest empty report", async () => {
    const { job } = createOvernightJob(db, "a", { question: Q });
    const downSearch = async () => ({ ok: false, error: "source down" });
    const out = await advanceOvernightJob(db, job.id, { search: downSearch });
    assert.equal(out.status, "partial");
    assert.deepEqual(out.report.findings, []);
    assert.match(out.error, /source down/);
  });

  it("model sentences must be quote-backed or they are dropped", async () => {
    const { job } = createOvernightJob(db, "a", { question: Q });
    await advanceOvernightJob(db, job.id, { search });
    llm = { chat: async () => ({ ok: true, content: JSON.stringify({ sentences: [
      { text: "Short naps improved memory consolidation in adults by a clear margin.", quotes: [{ passage: 1, quote: "Short naps improved memory consolidation in adults" }] },
      { text: "Memory consolidation in adults by a clear margin.", quotes: [{ passage: 1, quote: "Short naps improved memory consolidation in adults by a clear margin" }] },
      { text: "Naps cure everything forever.", quotes: [{ passage: 1, quote: "naps cure everything forever and ever" }] },
    ] }) }) };
    const done = await advanceOvernightJob(db, job.id, { search, llm });
    assert.equal(done.report.kind, "model_checked");
    assert.equal(done.report.findings.length, 1);
    assert.equal(done.report.dropped, 2);
  });

  it("heartbeat advances a bounded number and never throws", async () => {
    for (let i = 0; i < 3; i += 1) createOvernightJob(db, `u${i}`, { question: Q });
    const out = await runOvernightResearchDue({ db, search, limit: 2 });
    assert.equal(out.advanced, 4); // 2 jobs x 2 steps
    assert.equal(db.prepare("SELECT COUNT(*) n FROM overnight_research_jobs WHERE status='done'").get().n, 2);
    assert.deepEqual(await runOvernightResearchDue({ db: null }), { advanced: 0 });
    process.env.CONCORD_OVERNIGHT_RESEARCH = "0";
    try { assert.deepEqual(await runOvernightResearchDue({ db, search }), { advanced: 0 }); }
    finally { delete process.env.CONCORD_OVERNIGHT_RESEARCH; }
  });

  it("extractive report names gaps instead of filling them", () => {
    const report = extractiveReport(Q, ["What is the effect on quantum tunnelling rates?"],
      WORKS.map((w) => ({ ...w })));
    assert.deepEqual(report.gaps, ["What is the effect on quantum tunnelling rates?"]);
    assert.ok(report.findings.every((f) => WORKS[f.source - 1].abstract.includes(f.text)));
  });

  it("a failed main search ends partial, never done with failures hidden", async () => {
    const { job } = createOvernightJob(db, "a", {
      question: Q, subquestions: ["How does caffeine affect slow wave sleep stages?"],
    });
    const flaky = async ({ query }) => (query === Q
      ? { ok: false, error: "main search down" }
      : { ok: true, result: { results: WORKS } });
    await advanceOvernightJob(db, job.id, { search: flaky });
    const out = await advanceOvernightJob(db, job.id, { search: flaky });
    assert.equal(out.status, "partial");
    assert.equal(out.report.failures.length, 1);
    assert.match(out.error, /failed/);
  });

  it("gap coverage needs real overlap, and list views carry no abstracts", async () => {
    const created = await run("overnight-create", { question: Q });
    await advanceOvernightJob(db, created.result.job.id, { search });
    const listed = (await run("overnight-list")).result.jobs[0];
    assert.deepEqual(listed.sources, []);
    assert.equal(listed.sourceCount, 3);
    assert.equal(JSON.stringify(listed).includes("groggy"), false);
    const report = extractiveReport(Q, ["What are the effects on quantum tunnelling rates?"], WORKS);
    assert.deepEqual(report.gaps, ["What are the effects on quantum tunnelling rates?"]);
  });

  it("model quotes come from abstracts only and polarity flips drop", async () => {
    const { job } = createOvernightJob(db, "a", { question: Q });
    await advanceOvernightJob(db, job.id, { search });
    llm = { chat: async () => ({ ok: true, content: JSON.stringify({ sentences: [
      { text: "Naps severely damage memory.", quotes: [{ passage: 1, quote: "Short naps improved memory consolidation in adults" }] },
      { text: "There is no abstract here.", quotes: [{ passage: 3, quote: "No abstract here" }] },
    ] }) }) };
    const out = await advanceOvernightJob(db, job.id, { search, llm });
    assert.equal(out.report.kind, "extractive"); // both model sentences dropped
    assert.equal(out.report.dropped, 2);
  });

  it("attempts cap dead-letters, inputs are type-checked, sources sanitized", async () => {
    assert.match(createOvernightJob(db, "a", { question: {} }).error, /fuller/);
    assert.match(createOvernightJob(db, "a", { question: Q, clientKey: "x".repeat(200) }).error, /too long/);
    const { job } = createOvernightJob(db, "a", { question: Q });
    db.prepare("UPDATE overnight_research_jobs SET attempts=?, lease_until=0 WHERE id=?")
      .run(OVERNIGHT_LIMITS.maxAttempts, job.id);
    const dead = await advanceOvernightJob(db, job.id, { search });
    assert.equal(dead.status, "failed");
    const dirty = async () => ({ ok: true, result: { results: [{
      title: "Dirty source title here", authors: [{ evil: 1 }, "Real Author"], year: "soon",
      doi: 42, url: "javascript:alert(1)", openAccessUrl: "data:text/html,x",
      abstract: "Memory consolidation improved after short naps in this study of adults.",
    }] } });
    const second = createOvernightJob(db, "a", { question: `${Q} dirty` }).job;
    const gathered = await advanceOvernightJob(db, second.id, { search: dirty });
    assert.deepEqual(gathered.sources[0].authors, ["Real Author"]);
    assert.equal(gathered.sources[0].year, null);
    assert.equal(gathered.sources[0].url, null);
    assert.equal(gathered.sources[0].openAccessUrl, null);
    assert.equal(gathered.sources[0].doi, null);
  });

  it("reverse, synonym, and multi-quote polarity flips all drop", async () => {
    const { job } = createOvernightJob(db, "a", { question: Q });
    await advanceOvernightJob(db, job.id, { search });
    llm = { chat: async () => ({ ok: true, content: JSON.stringify({ sentences: [
      { text: "Long naps improve memory and alertness greatly.", quotes: [{ passage: 1, quote: "Long naps did not improve memory and left people groggy" }] },
      { text: "Naps prevent memory consolidation in adults.", quotes: [{ passage: 1, quote: "Short naps improved memory consolidation in adults" }] },
      { text: "Short naps damage memory consolidation.", quotes: [
        { passage: 1, quote: "Short naps improved memory consolidation in adults" },
        { passage: 2, quote: "Caffeine late in the day reduced slow wave sleep" }] },
      { text: "Short naps are detrimental to memory consolidation in adults.", quotes: [{ passage: 1, quote: "Short naps improved memory consolidation in adults" }] },
      { text: "Long naps strengthen memory consolidation greatly.", quotes: [{ passage: 1, quote: "Long naps did not improve memory and left people groggy" }] },
      { text: "Short naps improved memory consolidation by ninety percent.", quotes: [{ passage: 1, quote: "Short naps improved memory consolidation in adults by a clear margin" }] },
      { text: "Long naps improve memory and left people groggy.", quotes: [{ passage: 1, quote: "Long naps did not improve memory and left people groggy" }] },
      { text: "No short naps improved memory consolidation in adults.", quotes: [{ passage: 1, quote: "Short naps improved memory consolidation in adults" }] },
    ] }) }) };
    const out = await advanceOvernightJob(db, job.id, { search, llm });
    assert.equal(out.report.kind, "extractive");
    assert.equal(out.report.dropped, 8);
  });

  it("long questions search by their first 300 chars; CJK terms match", async () => {
    const longQ = `${Q} ${"with detailed context about adults and memory ".repeat(12)}`.slice(0, 470);
    const seen = [];
    const spy = async ({ query }) => { seen.push(query.length); return search(); };
    const { job } = createOvernightJob(db, "a", { question: longQ });
    await advanceOvernightJob(db, job.id, { search: spy });
    assert.ok(seen.every((n) => n <= 300));
    const report = extractiveReport("昼寝は記憶の定着にどう影響しますか", [], [{
      title: "昼寝と記憶", authors: [], year: 2024, doi: null,
      abstract: "昼寝は記憶の定着を改善することが分かりました。長い昼寝は記憶の定着に影響しませんでした。",
    }]);
    assert.ok(report.findings.length >= 1);
    assert.equal(report.mainCovered, true);
  });

  it("migration down drops the table", () => {
    down(db);
    assert.equal(db.prepare(
      "SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name='overnight_research_jobs'",
    ).get().n, 0);
  });
});
