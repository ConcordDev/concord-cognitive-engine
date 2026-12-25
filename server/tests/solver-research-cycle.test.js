// Concord proposes a hypothesis, a solver tests it, and the numbers it
// publishes are the solver's (emergent/solver-research-cycle.js).
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";

process.env.CONCORD_AI_INTENSITY = "low";
const { runSolverResearch } = await import("../emergent/solver-research-cycle.js").catch(() => ({ runSolverResearch: async () => assert.fail("no solver research cycle") }));
const { createDtuQualityService } = await import("../lib/dtu-quality/service.js");
const { shouldBlockByQuality } = await import("../lib/dtu-write-guard.js");
const { EvidenceStore } = await import("../lib/conkay/knowledge/connectors/fetcher.js");

let db, dtus, evidence, asked, runs;
after(() => { delete process.env.CONCORD_AI_INTENSITY; });
beforeEach(async () => {
  process.env.CONCORD_AI_INTENSITY = "low";
  db = new Database(":memory:");
  await runMigrations(db);
  dtus = []; asked = 0; runs = [];
  evidence = new EvidenceStore(null, { db });
});

const HYPOTHESIS = { experiment: "grid-losses", inputs: { load: 1.6 }, comparedTo: { load: 0.8 }, prediction: { output: "losses", is: "above", value: 3 } };
const provenance = { engine: "pandapower", version: "3.1.2", kernelHash: "abc" };
// Losses 5.41 MW at 0.8 and 39.87 MW at 1.6: a ratio of 7.36969.
const solver = async (id, op, request) => {
  runs.push({ id, op, request });
  if (op === "health") return { status: "PASS", outputs: { maxVmError: 0.001 }, provenance };
  return { status: "PASS", provenance, outputs: { totalLossMW: request.scaleLoad > 1 ? 39.87 : 5.41, minVmPu: 0.98, maxVmPu: 1.09, converged: true } };
};
const go = (over = {}) => runSolverResearch({
  db, evidence,
  think: async () => { asked++; return { finalText: "Here it is:\n" + JSON.stringify(over.says || HYPOTHESIS), modelUsed: "test-model" }; },
  remote: async () => ({ engines: new Set(["pandapower"]) }),
  run: solver, saveDtu: (d) => { dtus.push(d); return d; }, ...over,
});
const claims = () => db.prepare("SELECT * FROM conkay_research_claims").all();
const proofs = () => db.prepare("SELECT * FROM conkay_evidence").all();

test("a result leaves evidence, a claim and one DTU that cites the solver's output", async () => {
  const r = await go();
  assert.equal(r.status, "supported");
  const [proof] = proofs(), [claim] = claims();
  assert.deepEqual([proofs().length, claims().length, dtus.length], [1, 1, 1]);
  const kept = await evidence.get(proof.sha256);
  assert.equal(createHash("sha256").update(kept.body).digest("hex"), proof.sha256, "the hash is of the stored output");
  assert.deepEqual(JSON.parse(kept.body).runs.map((x) => x.outputs.totalLossMW), [39.87, 5.41]);
  assert.deepEqual([claim.status, claim.value, claim.unit, claim.evidence_sha], ["supported", 39.87, "MW", proof.sha256]);

  const [d] = dtus;
  assert.equal(d.machine.evidenceSha256, proof.sha256);
  assert.equal(d.machine.claimId, claim.id);
  assert.equal(d.machine.engine, "pandapower 3.1.2");
  assert.deepEqual(d.machine.runs.map((x) => x.request), [{ scaleLoad: 1.6 }, { scaleLoad: 0.8 }]);
  assert.equal(d.machine.verdict, "supported");
  assert.equal(d.minted_by_model, "test-model");
  const quality = createDtuQualityService({ store: {} });
  assert.deepEqual(shouldBlockByQuality(d, quality.annotateInPlace(d)), { block: false }, "the store's own quality gate takes it");
  // Every number a reader sees was an input, the prediction, or what the solver returned.
  const known = new Set(["1.6", "0.8", "3", "14", "39.87", "5.41", "7.36969"]);
  for (const n of `${d.title} ${d.human.summary} ${d.core.claims.join(" ")}`.match(/\d+(?:\.\d+)?/g)) assert.ok(known.has(n), `${n} came from nowhere`);
});

test("a DTU the store refuses is not reported as published", async () => {
  const r = await go({ saveDtu: (d) => ({ ...d, meta: { ...d.meta, writeBlocked: "duplicate_title" } }) });
  assert.equal(r.dtuId, null);
  assert.equal(r.reason, "dtu_refused:duplicate_title");
  assert.equal(JSON.parse(claims()[0].detail_json).dtuId, null);
});

test("a wrong hypothesis is published as refuted", async () => {
  const r = await go({ says: { ...HYPOTHESIS, prediction: { output: "losses", is: "below", value: 2 } } });
  assert.equal(r.status, "refuted");
  assert.match(dtus[0].title, /^Refuted: /);
});

test("no answer from the solver: the try is recorded and nothing is published", async () => {
  const none = (op1, over) => async (id, op) => (op === op1 ? { status: "PASS", outputs: {}, provenance } : { provenance, failures: [], ...over });
  const cases = [
    [{ run: none("health", { status: "NOT_COMPUTED", reason: "engine_not_converged:pandapower" }) }, "not_computed"],
    [{ run: none("health", { status: "FAIL", reason: "engine_failed:pandapower:timeout" }) }, "failed"],
    [{ run: none("none", { status: "FAIL", reason: "engine_failed:pandapower:no licence" }) }, "not_computed"], // fails its own check
    [{ remote: async () => ({ engines: new Set() }) }, "not_computed"],
    [{ run: async () => { throw new Error("connection lost"); } }, "failed"],
  ];
  for (const [over, status] of cases) assert.equal((await go({ triggered: true, ...over })).status, status);
  assert.equal(claims().length, cases.length);
  assert.ok(claims().every((c) => c.value === null && c.evidence_sha === null));
  assert.deepEqual([dtus.length, proofs().length], [0, 0]);
});

test("nothing runs at idle unless somebody asks, and never at off", async () => {
  for (const level of ["idle", "", "nonsense", "off"]) {
    process.env.CONCORD_AI_INTENSITY = level;
    assert.ok((await go()).skipped);
  }
  assert.ok((await go({ triggered: true })).skipped, "off means off");
  assert.deepEqual([asked, runs.length, claims().length], [0, 0, 0]);
  process.env.CONCORD_AI_INTENSITY = "idle";
  assert.equal((await go({ triggered: true })).status, "supported");
});

test("once a day by itself, and the same hypothesis is not tested twice", async () => {
  await go();
  assert.equal((await go()).skipped, "daily_cap");
  assert.equal(asked, 1);
  assert.equal((await go({ triggered: true })).reason, "already_tested");
  assert.equal(dtus.length, 1);
});

test("a proposal no solver could prove wrong is refused before any run", async () => {
  const bad = [
    "nothing", { ...HYPOTHESIS, experiment: "constructor" }, { ...HYPOTHESIS, inputs: { load: 9 } }, { ...HYPOTHESIS, inputs: {} },
    { ...HYPOTHESIS, comparedTo: { load: 1.6 } }, { ...HYPOTHESIS, prediction: { output: "beauty", is: "above", value: 1 } },
    { ...HYPOTHESIS, prediction: { output: "losses", is: "above", value: 0 } }, { ...HYPOTHESIS, prediction: { output: "losses", is: "between", value: 3, high: 2 } },
  ];
  for (const says of bad) assert.equal((await go({ triggered: true, says })).status, "no_hypothesis");
  assert.deepEqual([runs.length, dtus.length], [0, 0]);
});
