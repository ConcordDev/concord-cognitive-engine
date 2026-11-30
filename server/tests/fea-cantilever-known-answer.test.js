// FEA against a hand-solved model (FIX-engineering-010): a steel cantilever,
// fixed at the root, tip load P. Closed form (Euler–Bernoulli):
//   root moment       M = P·L
//   tip deflection    δ = P·L³ / (3·E·I)
//   extreme fibre     c = sqrt(3·I/A)  (the rectangle consistent with the stated A and I)
//   bending stress    σ = M·c / I
// The audit's section (A = 8.25 in², I = 82.8 in⁴): the old c = sqrt(A)/2 gave 1.436 in
// and a bending stress ~3.8× too low. Expected values are computed here from the
// formulas, never pasted from the solver's own output.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runFEA } from "../lib/simulation/fea-solver.js";

const P = 1000;        // lb, downward at the tip
const L = 120;         // in
const A = 8.25;        // in²
const I = 82.8;        // in⁴
const E = 29e6;        // psi
const model = (extra = {}) => ({
  nodes: [{ id: "root", x: 0, y: 0, z: 0 }, { id: "tip", x: L, y: 0, z: 0 }],
  members: [{ id: "beam", nodeI: "root", nodeJ: "tip", area: A, momentI: I, elasticModulus: E, allowableStress: 21600, ...extra }],
  loads: [{ nodeId: "tip", Fy: -P }],
  supports: [{ nodeId: "root", type: "fixed" }],
});
const close = (got, want, rel, what) => assert.ok(Math.abs(got - want) <= Math.abs(want) * rel, `${what}: got ${got}, want ${want} (±${rel * 100}%)`);

test("cantilever: tip deflection matches P·L³/(3EI)", () => {
  const r = runFEA(model());
  assert.equal(r.ok !== false, true, JSON.stringify(r).slice(0, 300));
  const tip = r.displacements.find((d) => d.nodeId === "tip");
  close(Math.abs(tip.dy), (P * L ** 3) / (3 * E * I), 0.005, "tip deflection");
  assert.ok(tip.dy < 0, "a downward load deflects the tip down");
});

test("cantilever: bending stress is M·c/I with c from the section's own A and I", () => {
  const r = runFEA(model());
  const s = r.stresses.find((x) => x.id === "beam");
  const M = P * L;
  const c = Math.sqrt(3 * I / A);
  close(s.cIn, c, 1e-9, "extreme-fibre distance");
  close(s.bendingStress, (M * c) / I, 0.005, "bending stress");
  // The square-section assumption this replaced would report ~3.8x less.
  const oldStress = (M * (Math.sqrt(A) / 2)) / I;
  assert.ok(s.bendingStress > 3.5 * oldStress, `stress ${s.bendingStress} should be ~3.8x the old ${oldStress}`);
});

test("cantilever: an explicit member depth governs c", () => {
  const r = runFEA(model({ depthIn: 10 }));
  const s = r.stresses.find((x) => x.id === "beam");
  close(s.cIn, 5, 1e-12, "c = depth / 2");
  close(s.bendingStress, (P * L * 5) / I, 0.005, "bending stress with depth");
  assert.equal(s.cBasis, "member depth");
});

test("a true square section is unchanged by the fix (identity reduces to sqrt(A)/2)", () => {
  const b = 3; const Asq = b * b; const Isq = b ** 4 / 12;
  const r = runFEA({ ...model(), members: [{ id: "beam", nodeI: "root", nodeJ: "tip", area: Asq, momentI: Isq, elasticModulus: E, allowableStress: 21600 }] });
  const s = r.stresses.find((x) => x.id === "beam");
  close(s.cIn, Math.sqrt(Asq) / 2, 1e-12, "square c");
  close(s.bendingStress, (P * L * (b / 2)) / Isq, 0.005, "square bending stress");
});
