// The whole-assembly stress kernel against hand answers, on the real OpenCascade, gmsh and CalculiX.
// Runs where the calculix engine env is installed (CONKAY_ENGINE_CALCULIX_BIN); elsewhere it checks that
// the build says the check was not run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkBuild } from "../lib/conkay/build/index.js";
import { solidStress, solidEngineReady } from "../lib/conkay/build/solid-stress.js";

const cantilever = (geometry, extra = {}) => ({
  design: { id: "c", name: "cantilever" },
  nodes: [
    { id: "ASM", kind: "Assembly", name: "cantilever", props: { frameModel: {
      nodes: [{ id: "A", x: 0, y: 0, z: 0 }, { id: "B", x: "600 mm", y: 0, z: 0 }], members: [{ id: "M", i: "A", j: "B", part: "BAR" }],
      supports: [{ node: "A", fix: "fixed" }], loadCases: [{ id: "tip", nodal: [{ node: "B", F: [0, 0, "-300 N"] }] }], factorOfSafety: { value: 1.5, basis: "design rule" }, ...extra } } },
    { id: "BAR", kind: "Part", name: "bar", material: "steel-a36", position: { x: "300 mm", y: 0, z: 0 }, geometry: { ...geometry, length: "600 mm" } },
  ],
  edges: [{ from: "ASM", to: "BAR", type: "CONTAINS" }],
});
const BOX = { shape: "box", width: "20 mm", height: "30 mm" };

test("without CalculiX the build says the solid check was not run and stays otherwise the same", { skip: solidEngineReady() }, async () => {
  const r = await checkBuild(cantilever(BOX), { text: "", plan: {} });
  assert.equal(r.report.verdict, "passes_checked");
  assert.equal(r.report.deepCheck.status, "not_run");
  assert.match(r.report.deepCheck.reason, /not installed/);
});

test("a cantilever: stress and movement against M c / I and P L^3 / 3 E I", { skip: !solidEngineReady() }, async () => {
  const s = await solidStress((await checkBuild(cantilever(BOX), { text: "", plan: {}, settle: false })).session);
  const [f] = s.frames;
  assert.ok(!f.reason, f.reason);
  // 300 N x 0.6 m over a 20 x 30 mm section is 60 MPa at the wall; the reading starts 22.5 mm out (57.7 MPa)
  assert.ok(Math.abs(s.rows[0].demand / 57.7e6 - 1) < 0.05, `${s.rows[0].demand}`);
  // the joints are 18 mm rigid blocks, so the bar bends over a little less than its length
  assert.ok(f.movement[0].ratio > 0.9 && f.movement[0].ratio < 1.02, `${f.movement[0].ratio}`);
});

test("a part that only floats near the others is refused by name", { skip: !solidEngineReady() }, async () => {
  const { runEngine } = await import("../lib/conkay/engines/index.js");
  const { solidStressJobs } = await import("../lib/conkay/build/solid-stress.js");
  const [job] = solidStressJobs((await checkBuild(cantilever(BOX), { text: "", plan: {}, settle: false })).session);
  const far = { ...job.request.parts[0], id: "FAR", name: "far bar", position: [0.3, 0.5, 0] };
  const r = await runEngine("calculix", "assembly", { ...job.request, parts: [...job.request.parts, far] });
  assert.match(r.outputs.refused, /do not join into one body/);
});
