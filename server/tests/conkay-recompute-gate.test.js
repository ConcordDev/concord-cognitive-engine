// Independent recompute in the Proving Ground gate (build/gate.js):
// frame/beam member checks and mass recomputed from the stated dims,
// load and material by a closed-form path that shares no solver code,
// compared with the solver outputs at a stated 5% tolerance.
// Agreeing → recomputeAgrees true; tampered solver output → false and
// the verdict is mismatch however the solver's own check came out;
// unsupported → null with the reason labelled, never a silent true.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildReport } from "../lib/conkay/build/report.js";
import { buildGate, recomputeCheck, RECOMPUTE_TOLERANCE } from "../lib/conkay/build/gate.js";

const graphOf = (nodes, loadCases = []) => {
  const map = new Map(nodes.map((n) => [n.id, n]));
  return { nodes: map, node: (id) => map.get(id) || null, children: () => [], loadCases };
};
const sessionOf = (graph, env) => ({ graph, results: () => env, coverage: () => [] });

// A steel board 50 mm wide × 100 mm deep as frame member M1.
// Hand section: A = 0.05·0.1 = 0.005 m², Iz = 0.05·0.1³/12, cy = 0.05 m.
const boardSpec = { nodes: [{ id: "BOARD", kind: "Part", name: "board", material: "steel-a36", geometry: { shape: "box", length: "1000 mm", width: "50 mm", height: "100 mm" } }] };
const frameGraph = () => graphOf([
  { id: "FRAME", kind: "Assembly", name: "frame", props: { frameModel: {
    nodes: [{ id: "A", x: 0, y: 0, z: 0 }, { id: "B", x: 1, y: 0, z: 0 }],
    members: [{ id: "M1", i: "A", j: "B", part: "BOARD" }],
    factorOfSafety: { value: 1.5, basis: "test" },
  } } },
  { id: "BOARD", kind: "Part", name: "board", material: "steel-a36", geometry: { shape: "box", length: 1, width: 0.05, height: 0.1 } },
]);
const frameEnv = (vonMisesPa) => [{
  solver: { id: "structure.frame", method: "test" }, target: "FRAME", status: "PASS",
  outputs: { "load.members": { value: [{ id: "M1", vonMisesPa, N: -10000, Mz: 500, My: 0, T: 0 }] } },
  margins: [{ check: "load: M1 von Mises ≤ Fy / 1.5", demand: vonMisesPa, capacity: 250e6 / 1.5, unit: "Pa" }],
}];
// σ = |N|/A + |Mz|·cy/Iz = 10000/0.005 + 500·0.05/(0.05·0.1³/12) = 2 MPa + 60 MPa.
const EXPECTED_VM = 10000 / 0.005 + (500 * 0.05) / ((0.05 * 0.1 ** 3) / 12);

test("frame member check recomputed from stated dims/material agrees: recomputeAgrees true", () => {
  assert.equal(RECOMPUTE_TOLERANCE, 0.05);
  const gate = buildGate({ planIr: boardSpec, graph: frameGraph(), env: frameEnv(EXPECTED_VM), memberMismatches: [] });
  assert.equal(gate.recomputeAgrees, true, JSON.stringify(gate.recompute));
  assert.equal(gate.verdict, "ok");
  assert.equal(gate.recompute.tolerance, 0.05);
  const vm = gate.recompute.checks.find((c) => /von Mises/.test(c.check));
  assert.ok(Math.abs(vm.recomputedValue - EXPECTED_VM) / EXPECTED_VM < 1e-9);
  assert.ok(gate.recompute.checks.some((c) => /capacity Fy\/FS/.test(c.check)), "capacity recomputed from material yield");
  const report = buildReport(sessionOf(frameGraph(), frameEnv(EXPECTED_VM)), { plan: { ir: boardSpec } });
  assert.equal(report.verdict, "passes_checked");
  assert.match(report.headline, /independent recompute agrees/);
});

test("tampered solver output: recomputeAgrees false and mismatch outranks the solver PASS", () => {
  const tampered = EXPECTED_VM / 10; // solver claims a tenth of the real stress: PASS
  const report = buildReport(sessionOf(frameGraph(), frameEnv(tampered)), { plan: { ir: boardSpec } });
  assert.equal(report.checked[0].pass, true, "the solver's own check passed");
  assert.equal(report.gate.recomputeAgrees, false);
  assert.equal(report.verdict, "mismatch");
  assert.match(report.headline, /independent recompute disagrees with structure\.frame/);
  assert.match(report.gate.reasons.join(" "), /tolerance 5%/);
  assert.equal(report.partStatus.BOARD, "mismatch");
});

test("beam.fea stress/deflection and Euler buckling recomputed from stated dims and load", () => {
  // I-beam 3 m, 200 deep, 100 flange, 10 flange t, 6 web t, A36 (E 200 GPa, Fy 250 MPa).
  const spec = { nodes: [{ id: "BEAM", kind: "Beam", name: "beam", material: "steel-a36", props: { support: "simply-supported" },
    geometry: { shape: "i-beam", length: "3 m", height: "200 mm", flangeWidth: "100 mm", flangeThickness: "10 mm", webThickness: "6 mm" } }] };
  const graph = graphOf(
    [{ id: "BEAM", kind: "Beam", name: "beam", material: "steel-a36", props: { support: "simply-supported" },
       geometry: { shape: "i-beam", length: 3, height: 0.2, flangeWidth: 0.1, flangeThickness: 0.01, webThickness: 0.006 } }],
    [{ id: "LC1", loads: [{ target: "BEAM", pointLoad: 10000, compression: 50000 }] }],
  );
  const Iz = (0.1 * 0.2 ** 3 - (0.1 - 0.006) * 0.18 ** 3) / 12;
  const Iy = (2 * 0.01 * 0.1 ** 3 + 0.18 * 0.006 ** 3) / 12;
  const sigma = ((10000 * 3) / 4) * 0.1 / Iz; // M = PL/4, σ = M·c/I
  const delta = (10000 * 3 ** 3) / (48 * 200e9 * Iz);
  const pcr = (Math.PI ** 2 * 200e9 * Math.min(Iz, Iy)) / (1.0 * 3) ** 2;
  const env = [
    { solver: { id: "beam.fea" }, target: "BEAM", status: "PASS",
      outputs: { maxStress: { value: sigma, unit: "Pa" }, maxDeflection: { value: delta, unit: "m" } },
      margins: [{ check: "max bending stress ≤ yield (LC1)", demand: sigma, capacity: 250e6, unit: "Pa" }] },
    { solver: { id: "beam.euler-buckling" }, target: "BEAM", status: "PASS",
      outputs: { criticalLoad: { value: pcr, unit: "N" } },
      margins: [{ check: "axial load ≤ Euler critical load (LC1)", demand: 50000, capacity: pcr, unit: "N" }] },
  ];
  const gate = buildGate({ planIr: spec, graph, env, memberMismatches: [] });
  assert.equal(gate.recomputeAgrees, true, JSON.stringify(gate.recompute, null, 1));
  assert.equal(gate.recompute.checks.length, 4); // stress, yield capacity, deflection, Pcr
  // A tampered deflection alone flips it to false.
  const bad = structuredClone(env);
  bad[0].outputs.maxDeflection.value = delta / 100;
  assert.equal(buildGate({ planIr: spec, graph, env: bad, memberMismatches: [] }).recomputeAgrees, false);
});

test("mass recomputed from stated volume × density; a 1000× mass disagrees", () => {
  const spec = { nodes: [{ id: "PLATE", kind: "Part", name: "plate", material: "steel-a36", geometry: { shape: "box", length: "200 mm", width: "100 mm", height: "6 mm" } }] };
  const graph = graphOf([{ id: "PLATE", kind: "Part", name: "plate", material: "steel-a36", geometry: { shape: "box", length: 0.2, width: 0.1, height: 0.006 } }]);
  const massEnv = (kg) => [{ solver: { id: "mass.part" }, target: "PLATE", status: "PASS", outputs: { mass: { value: kg, unit: "kg" } } }];
  assert.equal(buildGate({ planIr: spec, graph, env: massEnv(0.942), memberMismatches: [] }).recomputeAgrees, true); // 0.2·0.1·0.006·7850
  const gate = buildGate({ planIr: spec, graph, env: massEnv(942), memberMismatches: [] });
  assert.equal(gate.recomputeAgrees, false);
  assert.equal(gate.verdict, "mismatch");
});

test("unsupported solver: recomputeAgrees null with the reason labelled, verdict untouched", () => {
  const graph = frameGraph();
  const env = [{ solver: { id: "thermal.conduction" }, target: "BOARD", status: "PASS",
    margins: [{ check: "temperature", demand: 40, capacity: 80, unit: "°C" }] }];
  const gate = buildGate({ planIr: boardSpec, graph, env, memberMismatches: [] });
  assert.equal(gate.recomputeAgrees, null);
  assert.match(gate.recomputeReason, /not recomputed: thermal\.conduction — no independent closed-form recompute/);
  assert.equal(gate.recompute.unsupported[0].solver, "thermal.conduction");
  assert.equal(gate.verdict, "ok", "unsupported is not a mismatch");
  const report = buildReport(sessionOf(graph, env), { plan: { ir: boardSpec } });
  assert.equal(report.verdict, "passes_checked");
  assert.match(report.headline, /not independently recomputed/);
});

test("nothing to recompute: null with reason, and a supported+unsupported mix still reports true honestly", () => {
  const empty = recomputeCheck({ planIr: boardSpec, graph: frameGraph(), env: [] });
  assert.equal(empty.agrees, null);
  assert.match(empty.reason, /no solver outputs/);
  const mixed = buildGate({ planIr: boardSpec, graph: frameGraph(), memberMismatches: [], env: [
    ...frameEnv(EXPECTED_VM),
    { solver: { id: "thermal.conduction" }, target: "BOARD", status: "PASS", margins: [] },
  ] });
  assert.equal(mixed.recomputeAgrees, true);
  assert.match(mixed.recomputeReason, /not recomputed \(thermal\.conduction\)/);
});
