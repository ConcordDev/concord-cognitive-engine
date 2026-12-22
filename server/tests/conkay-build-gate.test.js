// The Proving Ground gate in the build report (build/gate.js): a checked
// PASS on a part built at the wrong scale, with an impossible mass, or
// modelled by the checker at a length the part does not have is a
// MISMATCH verdict naming the discrepancy — never passes_checked.
// Synthetic sessions: the spec is plan.ir geometry as written, the built
// side is the compiled graph (SI metres) and mass.part outputs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildReport } from "../lib/conkay/build/report.js";
import { buildGate, massCheck, scaleCheck } from "../lib/conkay/build/gate.js";

const graphOf = (nodes) => {
  const map = new Map(nodes.map((n) => [n.id, n]));
  return { nodes: map, node: (id) => map.get(id) || null, children: () => [] };
};
const sessionOf = (graph, env) => ({ graph, results: () => env, coverage: () => [] });
const passCheck = (target) => ({
  solver: { id: "structure.frame", method: "test" }, target, status: "PASS",
  margins: [{ check: "stress", demand: 100, capacity: 250, unit: "MPa", basis: "yield / 2" }],
});
const massEnv = (target, kg) => ({
  solver: { id: "mass.part" }, target, status: "PASS",
  outputs: { mass: { value: kg, unit: "kg" } },
});
const plateSpec = { nodes: [{ id: "PLATE", kind: "Part", name: "plate", material: "steel-a36", geometry: { shape: "box", length: "200 mm", width: "100 mm", height: "6 mm" } }] };
const plateBuilt = (length, width = 0.1, height = 0.006) => graphOf([
  { id: "PLATE", kind: "Part", name: "plate", material: "steel-a36", geometry: { shape: "box", length, width, height } },
]);

test("gate ports: scaleCheck and massCheck mirror the frontend logic", () => {
  assert.equal(scaleCheck({ length: 200 }, { length: 200000 }).ok, false);
  assert.match(scaleCheck({ length: 200 }, { length: 200000 }).notes[0], /built 200000 mm where the spec said 200 mm \(1000× scale\)/);
  assert.equal(scaleCheck({ length: 200 }, { length: 200 }).ok, true);
  assert.equal(massCheck(942000, [200, 100, 6]).ok, false);
  assert.equal(massCheck(0.942, [200, 100, 6]).ok, true);
});

test("200 mm spec built at 200000 mm: verdict mismatch, PASS check cannot make it pass", () => {
  const report = buildReport(sessionOf(plateBuilt(200), [passCheck("PLATE")]), { text: "a 200 mm plate", plan: { ir: plateSpec } });
  assert.equal(report.checked[0].pass, true, "the check itself passed");
  assert.equal(report.verdict, "mismatch");
  assert.match(report.headline, /built 200000 mm where the spec said 200 mm/);
  assert.equal(report.gate.verdict, "mismatch");
  assert.ok(report.gate.scaleNotes.some((n) => /1000× scale/.test(n)), JSON.stringify(report.gate));
  assert.equal(report.partStatus.PLATE, "mismatch");
  // backward-compatible fields still ride along
  for (const k of ["headline", "units", "parts", "masses", "partStatus", "parameters", "checked", "computed", "gaps", "questions", "assumptions", "sources"]) {
    assert.ok(k in report, k);
  }
});

test("impossible mass for the stated box: verdict mismatch naming the density", () => {
  // Built to spec, but the mass solver says 942 t for a 200×100×6 mm plate.
  const report = buildReport(sessionOf(plateBuilt(0.2), [passCheck("PLATE"), massEnv("PLATE", 942000)]), { plan: { ir: plateSpec } });
  assert.equal(report.verdict, "mismatch");
  assert.match(report.headline, /denser than any material/);
  assert.ok(report.gate.scaleNotes.some((n) => /942000 kg/.test(n)), JSON.stringify(report.gate.scaleNotes));
  assert.equal(report.partStatus.PLATE, "mismatch");
});

test("frame member modelled at 100 mm against a 10 mm part: geometry mismatch", () => {
  const graph = graphOf([
    { id: "FRAME", kind: "Assembly", name: "frame", props: { frameModel: {
      nodes: [{ id: "A", x: 0, y: 0, z: 0 }, { id: "B", x: 0.1, y: 0, z: 0 }],
      members: [{ id: "M1", i: "A", j: "B", part: "BOARD" }],
    } } },
    { id: "BOARD", kind: "Part", name: "board", geometry: { shape: "box", length: 0.01, width: 0.05, height: 0.005 } },
  ]);
  const spec = { nodes: [{ id: "BOARD", kind: "Part", name: "board", geometry: { shape: "box", length: "10 mm", width: "50 mm", height: "5 mm" } }] };
  const report = buildReport(sessionOf(graph, [passCheck("FRAME")]), { plan: { ir: spec } });
  assert.equal(report.verdict, "mismatch");
  assert.deepEqual(report.gate.geometry, { checkerMm: 100, partMm: 10, label: "member M1 length" });
  assert.match(report.headline, /checker modelled member M1 length as 100 mm, but the part is 10 mm/);
  assert.equal(report.partStatus.BOARD, "mismatch");
  assert.ok(report.gaps.some((g) => /frame check models member M1/.test(g.reason)), "the gap entry stays for compatibility");
});

test("mismatch outranks a failing check: the checker modelled the wrong thing", () => {
  const fail = { ...passCheck("PLATE"), status: "FAIL", margins: [{ check: "stress", demand: 300, capacity: 250, unit: "MPa" }] };
  const report = buildReport(sessionOf(plateBuilt(200), [fail]), { plan: { ir: plateSpec } });
  assert.equal(report.verdict, "mismatch");
});

test("normal build still passes: spec, built geometry and mass agree", () => {
  const report = buildReport(sessionOf(plateBuilt(0.2), [passCheck("PLATE"), massEnv("PLATE", 0.942)]), { plan: { ir: plateSpec } });
  assert.equal(report.verdict, "passes_checked");
  assert.equal(report.gate.verdict, "ok");
  assert.deepEqual(report.gate.reasons, []);
  assert.equal(report.gate.recomputeAgrees, true, "mass recomputes independently and agrees");
  assert.equal(report.partStatus.PLATE, "pass");
  assert.match(report.headline, /all 1 checks pass/);
});

test("no stated spec, no invented comparison: gate stays ok where nothing is available", () => {
  const gate = buildGate({ planIr: null, graph: plateBuilt(200), env: [], memberMismatches: [] });
  assert.equal(gate.verdict, "ok");
  const report = buildReport(sessionOf(plateBuilt(0.2), [passCheck("PLATE")]), { plan: {} });
  assert.equal(report.verdict, "passes_checked");
  assert.equal(report.gate.verdict, "ok");
});
