// Final pass pins: Kay cheap-brain propose + turn recording (mock
// brain, no live LLM), continuous optimizer + linked vary, correlated
// UQ analytic pins, true-shape nesting, drag-part edit, and the
// durable domain actions end to end.
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up } from "../migrations/541_conkay_nextgen_blockers.js";
import { makeCheapPropose, recordKayTurn, receiptIdsFromReport } from "../lib/conkay/nextgen/kay-turn.js";
import { researchSourcedValue } from "../lib/conkay/nextgen/research-wiring.js";
import { openstaxEvidenceDoc } from "../lib/conkay/knowledge/connectors/openstax.js";
import { verifyTurn, listTurns } from "../lib/conkay/nextgen/turn-ledger.js";
import { optimizeChain, optimizeContinuous, runUQ } from "../lib/conkay/optimize/index.js";
import { nestPolygons, polygonsSeparated } from "../lib/conkay/phase3/cam.js";
import { dragEdit } from "../lib/conkay/build/drag.js";
import { deterministicPlan } from "../lib/conkay/build/deterministic.js";
import register from "../domains/conkay-design.js";

const DOC = openstaxEvidenceDoc({
  book: "University Physics Volume 1", section: "12.3 Stress, Strain, and Elastic Modulus",
  url: "https://openstax.org/x",
  passage: "Young's modulus for aluminum is about 69 GPa, varying little with composition.",
}, "2026-12-20");

test("cheap propose: mock brain proposals shape-validated, hallucinated locator dropped", async () => {
  const chat = async () => ({ ok: true, text: JSON.stringify([
    { value: 69, unit: "GPa", locator: DOC.locator },
    { value: 71, unit: "GPa", locator: "Invented Source p.1" },
    { value: "not-a-number", unit: "GPa", locator: DOC.locator },
    { value: 69, locator: DOC.locator },
  ]) });
  const propose = makeCheapPropose({ chat, subject: "aluminum", property: "youngs_modulus", unit: "GPa" });
  const out = await propose([DOC]);
  assert.deepEqual(out, [{ value: 69, unit: "GPa", locator: DOC.locator }]);
  const dead = makeCheapPropose({ chat: async () => ({ ok: false, error: "model unavailable" }) });
  assert.deepEqual(await dead([DOC]), []);
  assert.equal(dead.lastError, "model unavailable");
  const garbage = makeCheapPropose({ chat: async () => ({ ok: true, text: "I think it is 69" }) });
  assert.deepEqual(await garbage([DOC]), []);
  assert.equal(garbage.lastError, "unparseable_reply");
});

test("cheap propose through research runner: printed value sourced+gated, hallucination dies at refind", async () => {
  const db = new Database(":memory:"); up(db);
  const chat = async () => ({ ok: true, text: JSON.stringify([
    { value: 71, unit: "GPa", locator: DOC.locator },
    { value: 69, unit: "GPa", locator: DOC.locator },
  ]) });
  const propose = makeCheapPropose({ chat, subject: "aluminum", property: "youngs_modulus", unit: "GPa" });
  const r = await researchSourcedValue({ db, userId: "u1", subject: "aluminum",
    property: "youngs_modulus", unit: "GPa", materialClass: "metal",
    retrieve: async () => [DOC], propose });
  assert.equal(r.claim.status, "sourced");
  assert.equal(r.claim.value, 69);
  assert.equal(r.gate.ok, true);
  assert.ok(r.persistedId);
});

test("recordKayTurn: ledger entry verifies, prompt never stored, failure labelled not thrown", () => {
  const db = new Database(":memory:"); up(db);
  const r = recordKayTurn(db, { userId: "u1", designId: "d1",
    prompt: "build a secret bracket 200 mm", brain: null,
    toolCalls: [{ tool: "conkay.build", route: "deterministic" }],
    receiptIds: receiptIdsFromReport({ a: { signature: { digest: "b".repeat(64) } } }) });
  assert.equal(r.recorded, true, JSON.stringify(r));
  const row = db.prepare("SELECT * FROM conkay_turn_ledger WHERE id = ?").get(r.turnId);
  assert.equal(JSON.stringify(row).includes("secret bracket"), false, "prompt text must not be stored");
  assert.equal(verifyTurn(row).valid, true);
  assert.equal(listTurns(db, { userId: "u1" }).length, 1);
  assert.equal(recordKayTurn(null, { userId: "u1", prompt: "x" }).recorded, false);
  assert.equal(recordKayTurn(db, { userId: "anon", prompt: "x" }).recorded, false);
});

const bracket = () => [
  { id: "plate", check: "geometry.plate-mass", material: "steel-a36",
    inputs: { length: "200 mm", width: "100 mm", thickness: "10 mm" } },
  { id: "bend", check: "structural.plate-bending", material: "steel-a36",
    inputs: { load: "2000 N", span: "100 mm", width: "100 mm", thickness: "10 mm" } },
];
// Hand check: sigma = 6PL/(bt^2); P=2000,L=100,b=100 -> sigma=12e6/t_mm^2 Pa... t=6.93mm at 250MPa yield.
// Lightest feasible (PASS, margin>=0) thickness is just above 6.928 mm.

test("continuous optimizer: linked thickness finds lightest feasible, local-only labelled", () => {
  const r = optimizeContinuous({ steps: bracket(),
    vary: [{ step: "plate", port: "thickness", min: "4 mm", max: "16 mm", initial: "14 mm",
      links: [{ step: "bend", port: "thickness" }] }],
    maxEvaluations: 200 });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.local, true);
  assert.equal(r.globalOptimumClaimed, false);
  assert.ok(r.winner, "feasible winner found");
  const t = r.winner.inputs.find((i) => i.step === "plate").si * 1000;
  const tBend = r.winner.inputs.find((i) => i.step === "bend").si * 1000;
  assert.ok(Math.abs(t - tBend) < 1e-9, "linked ports move together");
  assert.ok(t > 6.9 && t < 7.6, `winner thickness ${t} mm near analytic 6.93 mm`);
  assert.equal(r.winner.verdict, "PASS");
  assert.ok(r.evaluations <= 200);
});

test("continuous optimizer: infeasible everywhere claims no winner; budget honoured", () => {
  const r = optimizeContinuous({ steps: bracket(),
    vary: [{ step: "plate", port: "thickness", min: "4 mm", max: "6 mm",
      links: [{ step: "bend", port: "thickness" }] }],
    maxEvaluations: 25 });
  assert.equal(r.ok, true);
  assert.equal(r.winner, null);
  assert.ok(r.bestInfeasible.violations.length);
  assert.ok(r.evaluations <= 25);
  const bad = optimizeContinuous({ steps: bracket(),
    vary: [{ step: "plate", port: "thickness", min: "16 mm", max: "4 mm" }] });
  assert.equal(bad.ok, false);
});

test("grid linked vary: diagonal only, no impossible combinations", () => {
  const r = optimizeChain({ steps: bracket(),
    vary: [{ step: "plate", port: "thickness", values: ["6 mm", "8 mm", "10 mm"],
      links: [{ step: "bend", port: "thickness" }] }],
    objectives: [{ from: "mass" }] });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.candidates.length, 3, "linked sweep is 3 candidates, not 9");
  for (const c of r.candidates) {
    const ts = c.inputs.filter((i) => i.port === "thickness").map((i) => i.si);
    assert.equal(ts.length, 2);
    assert.ok(Math.abs(ts[0] - ts[1]) < 1e-12);
  }
  assert.equal(r.winner.inputs[0].si * 1000, 8, "lightest PASS is 8 mm");
});

test("correlated UQ: rho=0.8 normals realize ~0.8 seeded; non-PSD and rho>1 refused", () => {
  const spec = { steps: bracket(), samples: 2000, seed: 42,
    distributions: [
      { step: "bend", port: "load", kind: "normal", mean: "2000 N", sd: "200 N" },
      { step: "bend", port: "thickness", kind: "normal", mean: "10 mm", sd: "0.3 mm" }],
    correlations: [{ a: "bend.load", b: "bend.thickness", rho: 0.8 }] };
  const r = runUQ(spec);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  const emp = r.empiricalInputCorrelation[0][1];
  assert.ok(Math.abs(emp - 0.8) < 0.05, `empirical correlation ${emp} vs stated 0.8`);
  const again = runUQ(spec);
  assert.equal(again.empiricalInputCorrelation[0][1], emp, "same seed reproduces");
  const indep = runUQ({ ...spec, correlations: undefined });
  assert.ok(Math.abs(indep.empiricalInputCorrelation[0][1]) < 0.08,
    `independent empirical ${indep.empiricalInputCorrelation[0][1]}`);
  const nonPsd = runUQ({ steps: bracket(), samples: 100, seed: 1,
    distributions: [...spec.distributions,
      { step: "plate", port: "thickness", kind: "normal", mean: "10 mm", sd: "0.3 mm" }],
    correlations: [[1, 0.9, 0.9], [0.9, 1, -0.9], [0.9, -0.9, 1]] });
  assert.equal(nonPsd.ok, false);
  assert.match(nonPsd.errors.join(" "), /positive-definite/);
  const badRho = runUQ({ ...spec, correlations: [{ a: "bend.load", b: "bend.thickness", rho: 1.5 }] });
  assert.equal(badRho.ok, false);
});

test("true-shape nesting: L parts interlock where shelf rectangles cannot; gap enforced", () => {
  const L = [[0, 0], [100, 0], [100, 40], [40, 40], [40, 100], [0, 100]];
  const r = nestPolygons({ sheet: { width: "140 mm", length: "140 mm" },
    kerf: "0 mm", spacing: "0 mm",
    parts: [{ ref: "L", polygon: L, units: "mm", qty: 2 }] });
  assert.equal(r.status, "PASS", JSON.stringify(r));
  assert.equal(r.sheets, 1, "two 100x100-bbox L parts on one 140 sheet only via interlock");
  assert.equal(r.overlapFree, true);
  assert.ok(polygonsSeparated(r.placements[0].polygon, r.placements[1].polygon, 0));
  assert.match(r.dxf, /CUT/);
  const gapped = nestPolygons({ sheet: { width: "300 mm", length: "300 mm" },
    kerf: "0.2 mm", spacing: "5 mm",
    parts: [{ ref: "sq", polygon: [[0, 0], [50, 0], [50, 50], [0, 50]], units: "mm", qty: 4 }] });
  assert.equal(gapped.status, "PASS");
  for (let i = 0; i < gapped.placements.length; i++) {
    for (let j = i + 1; j < gapped.placements.length; j++) {
      assert.ok(polygonsSeparated(gapped.placements[i].polygon, gapped.placements[j].polygon, 5.2),
        "kerf+spacing gap holds between every pair");
    }
  }
  const bare = nestPolygons({ sheet: { width: "300 mm", length: "300 mm" },
    kerf: "0 mm", spacing: "0 mm", parts: [{ ref: "L", polygon: L, qty: 1 }] });
  assert.equal(bare.status, "REFUSED", "undeclared polygon units refuse");
  const bowtie = nestPolygons({ sheet: { width: "300 mm", length: "300 mm" },
    kerf: "0 mm", spacing: "0 mm",
    parts: [{ ref: "x", units: "mm", polygon: [[0, 0], [100, 100], [100, 0], [0, 100]] }] });
  assert.equal(bowtie.status, "REFUSED", "self-intersecting outline refuses");
});

test("drag edit: typed delta + snap through applyEdits; bounds refuse, bare delta refuses", () => {
  const det = deterministicPlan({ brief: "ASTM A36 plate 8x4x0.25 in with 4 holes of 0.375 in diameter" });
  assert.equal(det.ok, true);
  const r = dragEdit(det.ir, { parameterId: "PLATE:geometry.length",
    delta: "2.65 mm", snap: "0.5 mm", min: "3 mm", max: "16 mm" });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.drag.to, "9 mm", "6.35 + 2.65 = 9.0 on the 0.5 snap grid");
  assert.equal(dragEdit(det.ir, { parameterId: "PLATE:geometry.length", delta: 5 }).ok, false,
    "bare-number delta refused");
  const over = dragEdit(det.ir, { parameterId: "PLATE:geometry.length",
    delta: "20 mm", max: "16 mm" });
  assert.equal(over.ok, false);
  assert.match(over.message, /refused, not clamped/);
  assert.equal(dragEdit(det.ir, { parameterId: "PLATE:material", delta: "1 mm" }).ok, false,
    "non-length parameter cannot be dragged");
  assert.equal(dragEdit(det.ir, { parameterId: "NOPE:x", delta: "1 mm" }).ok, false);
});

test("domain actions: durable lab/bom/twin/tool/inhabit/store through ctx.state", async () => {
  const actions = {};
  register((d, n, fn) => { actions[n] = fn; });
  const STATE = {};
  const ctx = { actor: { userId: "alice" }, state: STATE };
  const a = await actions["lab.assignment"](ctx, null, { id: "lab-dom", title: "Bracket lab",
    brief: "size it", lockedInputs: { loadN: 2000 }, requiredChecks: [{ id: "bend" }],
    criteria: { minMargin: 0.1, maxMassKg: 5 } });
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.equal(a.result.stored, true);
  assert.equal(a.result.assignment.instructorId, "alice");
  const b = await actions["lab.branch"](ctx, null, { assignmentId: "lab-dom", branchDesignId: "d1" });
  assert.equal(b.ok, true, JSON.stringify(b));
  assert.equal(b.result.branch.studentId, "alice");
  const g = await actions["lab.grade"](ctx, null, { assignmentId: "lab-dom", studentId: "alice",
    submission: { revision: 1, receipt: { signature: { digest: "c".repeat(64) } },
      checks: [{ id: "bend", verdict: "PASS", margin: 0.5 }], massKg: 1.2,
      lockedInputsUsed: { loadN: 2000 } } });
  assert.equal(g.ok, true, JSON.stringify(g));
  assert.equal(g.result.stored.submission, true);
  assert.equal(g.result.stored.certificate, true);
  const cohort = await actions["lab.cohort"](ctx, null, { assignmentId: "lab-dom" });
  assert.equal(cohort.result.submissions, 1);
  const bom = await actions["bom.plan"](ctx, null, { sources: [{ kind: "erp", data: { lines: [
    { partNumber: "BRK-1", name: "Bracket", qty: 2, uom: "ea", unitCostUsd: 10, mpn: "MPN-1" }] } }],
    needBy: "2027-02-01" });
  assert.equal(bom.ok, true, JSON.stringify(bom));
  assert.ok(bom.result.planRecord.id);
  const bomGet = await actions["bom.get"](ctx, null, { id: bom.result.planRecord.id });
  assert.equal(bomGet.ok, true);
  const bomOther = await actions["bom.get"]({ actor: { userId: "mallory" }, state: STATE },
    null, { id: bom.result.planRecord.id });
  assert.equal(bomOther.ok, false, "another user's plan reads as not found");
  const twin = await actions["twin.ingest"](ctx, null, { designId: "d1", points: [
    { sensorId: "temp", unit: "degC", value: 20, ts: 1000, quality: "good" }] });
  assert.equal(twin.ok, true, JSON.stringify(twin));
  const latest = await actions["twin.latest"](ctx, null, { designId: "d1" });
  assert.equal(latest.result.latest[0].value, 20);
  const decl = { id: "custom.dom", title: "Dom", reference: "fixture", author: "mallory",
    inputs: [{ name: "area", dim: "area", unit: "mm2", required: true }],
    outputs: [{ name: "doubled", dim: "area", unit: "mm2" }],
    expressions: { doubled: "area * 2" } };
  assert.equal((await actions["tool.declare"](ctx, null, decl)).ok, true);
  await actions["tool.review"](ctx, null, { id: "custom.dom", op: "submit" });
  const approved = await actions["tool.review"]({ actor: { userId: "bob" }, state: STATE },
    null, { id: "custom.dom", op: "approve" });
  assert.equal(approved.ok, true, JSON.stringify(approved));
  // Fresh register (restart shape): approval survives via STATE.
  const actions2 = {};
  register((d, n, fn) => { actions2[n] = fn; });
  const run = await actions2["tool.run"](ctx, null, { id: "custom.dom", values: { area: "10 mm2" } });
  assert.equal(run.ok, true, JSON.stringify(run));
  assert.equal(run.result.outputs.doubled.value, 20);
  const status = await actions2["store.status"](ctx, null, {});
  assert.equal(status.result.durable, true);
  assert.equal(status.result.counts.assignments, 1);
  assert.equal(status.result.counts.tools, 1);
  const cont = await actions2["optimize.continuous"](ctx, null, { steps: bracket(),
    vary: [{ step: "plate", port: "thickness", min: "4 mm", max: "16 mm",
      links: [{ step: "bend", port: "thickness" }] }] });
  assert.equal(cont.ok, true, JSON.stringify(cont));
  assert.ok(cont.result.winner);
});
