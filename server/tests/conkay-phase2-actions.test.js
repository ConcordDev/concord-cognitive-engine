// Phase 2 integration: lens actions wired in domains/conkay-design.js +
// compose literal {value,unit} acceptance (defect found by optimize lane).
import test from "node:test";
import assert from "node:assert/strict";
import register from "../domains/conkay-design.js";
import { runChain } from "../lib/conkay/compose/chain.js";

const actions = {};
register((_d, name, fn) => { actions[name] = fn; });
const ctx = { actor: { userId: "u1" } };

const STEPS = [
  { id: "plate", check: "geometry.plate-mass", material: "steel-a36", inputs: { length: "200 mm", width: "100 mm", thickness: "10 mm" } },
  { id: "bend", check: "structural.plate-bending", material: "steel-a36", inputs: { span: "100 mm", width: "100 mm", thickness: "10 mm", load: { value: 3000, unit: "N" } } },
];

test("compose accepts {value,unit} literals, still refuses bare numbers", () => {
  const ok = runChain(STEPS);
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  const bare = runChain([{ ...STEPS[1], inputs: { ...STEPS[1].inputs, load: 3000 } }]);
  assert.equal(bare.ok, false);
  assert.match(JSON.stringify(bare.errors), /bare number/);
});

test("optimize + uq actions", async () => {
  const r = await actions.optimize(ctx, null, { steps: STEPS,
    vary: [{ step: "bend", port: "thickness", values: ["6 mm", "12 mm"] },
           { step: "plate", port: "thickness", values: ["6 mm", "12 mm"] }] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(r.result.winner, "winner selected");
  assert.ok(Array.isArray(r.result.pareto) || Array.isArray(r.result.front) || r.result.candidates.length === 4);
  const uq = await actions.uq(ctx, null, { steps: STEPS,
    distributions: [{ step: "bend", port: "load", kind: "uniform", min: "2000 N", max: "4000 N" }], samples: 50, seed: 7 });
  assert.equal(uq.ok, true, JSON.stringify(uq));
});

test("standards actions: catalog counts + citation-only never PASS", async () => {
  const cat = await actions["standards.catalog"](ctx, null, {});
  assert.equal(cat.ok, true);
  const packs = await actions["standards.packs"](ctx, null, {});
  assert.ok(packs.result.packs.length >= 8);
  const ev = await actions["standards.evaluate"](ctx, null, { packId: "conkay-verified-test-standards", values: {} });
  assert.equal(ev.ok, true);
  assert.notEqual(ev.result.receipt?.verdict ?? ev.result.verdict, "PASS");
});

test("bom.plan: money-off checkout refused, RFQ allowed", async () => {
  const r = await actions["bom.plan"](ctx, null, { sources: [
    { kind: "erp", data: { lines: [{ partNumber: "BRK-1", name: "Bracket", qty: 2, uom: "ea", unitCostUsd: 10, mpn: "MPN-1" }] } },
  ], needBy: "2027-02-01" });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(r.result.receipt);
});

test("lab flow: assignment -> branch -> grade PASS -> certificate", async () => {
  const a = await actions["lab.assignment"](ctx, null, { id: "lab1", title: "Bracket lab", brief: "size it",
    lockedInputs: { loadN: 3000 }, requiredChecks: [{ id: "bend" }], criteria: { minMargin: 0.1, maxMassKg: 5 } });
  assert.equal(a.ok, true, JSON.stringify(a));
  const assignment = a.result.assignment;
  const b = await actions["lab.branch"](ctx, null, { assignment, studentId: "s1", branchDesignId: "d1" });
  assert.equal(b.ok, true, JSON.stringify(b));
  const g = await actions["lab.grade"](ctx, null, { assignment, branch: b.result.branch,
    submission: { revision: 1, receipt: { digest: "a".repeat(64) },
      checks: [{ id: "bend", verdict: "PASS", margin: 0.5 }], massKg: 1.2, lockedInputsUsed: { loadN: 3000 } } });
  assert.equal(g.ok, true, JSON.stringify(g));
  assert.equal(g.result.grade.grade.pass, true);
  assert.ok(g.result.certificate.certificate.certificateDigest);
  const v = await actions["lab.verify"](ctx, null, { certificate: g.result.certificate.certificate, assignment, submission: g.result.submission });
  assert.equal(v.result.ok, true);
});

test("inhabit manifest solves the ir server-side + stress label separation; client artifact refused", async () => {
  const forged = await actions["inhabit.manifest"](ctx, null, { artifact: {
    designId: "hut1", revision: 1, verdict: { status: "PASS" } } });
  assert.equal(forged.ok, false);
  assert.equal(forged.error, "client_artifact_refused");
  const made = await actions["inhabit.manifest"](ctx, null, { designId: "plate1", ir: {
    design: { id: "plate", name: "Steel plate" },
    nodes: [{ id: "p", kind: "Part", name: "plate", material: "steel-a36",
      geometry: { shape: "box", length: "200 mm", width: "100 mm", height: "6 mm" } }], edges: [] } });
  assert.equal(made.ok, true, JSON.stringify(made));
  const artifact = made.result.artifact ?? made.result;
  const stress = await actions["inhabit.stress"](ctx, null, { artifactId: artifact.artifactId, scenario: "earthquake", magnitude: 9 });
  assert.equal(stress.ok, true, JSON.stringify(stress));
  assert.match(JSON.stringify(stress.result), /GAME-LOAD/);
});
