// server/tests/conkay/validation/frame-fe.cases.js
//
// Published cases for structure.frame (lib/conkay/structural/frame-fe.js,
// analyzeFrame): beam statics and Euler buckling. SI units (m, N, Pa).
//
// Sources:
//   [R] W. C. Young, R. G. Budynas, A. M. Sadegh, Roark's Formulas for Stress
//       and Strain, 8th ed. (McGraw-Hill, 2012), Table 8.1 (shear, moment, slope
//       and deflection formulas for elastic straight beams). The same closed
//       forms are in the AISC Steel Construction Manual, Table 3-23.
//   [T] S. P. Timoshenko, J. M. Gere, Theory of Elastic Stability, 2nd ed.
//       (McGraw-Hill, 1961), ch. 2: P_cr = C·EI/L² with C = π² (pinned-pinned),
//       π²/4 (fixed-free), 4π² (fixed-fixed), x₁² (fixed-pinned, x₁ the first
//       positive root of tan x = x, ≈ 4.4934).
//
// Inputs (chosen for the case, not reference data): steel-like E = 200 GPa,
// ν = 0.3; solid rectangle 50 mm wide × 100 mm deep; L = 2 m. Buckling: an
// aluminium-like round tube OD 50 mm, wall 3 mm, E = 69 GPa, L = 3 m.

import { analyzeFrame, sectionProps, FRAME_FE_VERSION } from "../../../lib/conkay/structural/frame-fe.js";

const SOLVER = `structure.frame (frame-fe ${FRAME_FE_VERSION})`;
const E = 200e9, G = E / (2 * 1.3), L = 2;
const RECT = { shape: "rect", width: 0.05, height: 0.1 };
const I = (0.05 * 0.1 ** 3) / 12; // b h³ / 12, bending about the strong axis
const P = 1000, w = 1000;
const member = (id, i, j) => ({ id, i, j, section: RECT, E, G });

const BEAM_ASSUMPTIONS = [
  "linear elastic, small displacement, Euler-Bernoulli (no shear deformation); L/h = 20",
  "the solver's members are cubic Hermite elements, 8 per member",
];

function solve(model, opts) {
  const r = analyzeFrame(model, opts);
  if (!r.ok) throw new Error(`${r.error}: ${r.detail || ""}`);
  return r.cases[0];
}

const cantilever = (load) => solve({
  nodes: [{ id: "a", x: 0, y: 0 }, { id: "b", x: L, y: 0 }],
  members: [member("m", "a", "b")],
  supports: [{ node: "a", fix: "fixed" }],
  loadCases: [{ id: "lc", ...load }],
});
const simplySupported = (load) => solve({
  nodes: [{ id: "a", x: 0, y: 0 }, { id: "c", x: L / 2, y: 0 }, { id: "b", x: L, y: 0 }],
  members: [member("m1", "a", "c"), member("m2", "c", "b")],
  supports: [{ node: "a", fix: ["x", "y", "z", "rx", "ry"] }, { node: "b", fix: ["y", "z", "rx", "ry"] }],
  loadCases: [{ id: "lc", ...load }],
});
const UDL_SS = { udl: [{ member: "m1", w: [0, -w, 0] }, { member: "m2", w: [0, -w, 0] }] };

const beam = (o) => ({ family: "frame-fe", solver: SOLVER, assumptions: BEAM_ASSUMPTIONS, tolerance: { rel: 0.001 }, ...o });

export const FRAME_FE_CASES = [
  beam({
    id: "beam.cantilever.end-load.tip-deflection",
    title: "Cantilever, end load P: tip deflection δ = PL³/3EI",
    source: "Roark's Formulas for Stress and Strain, 8th ed., Table 8.1 (cantilever, concentrated end load); AISC Manual Table 3-23",
    units: "m",
    expected: () => (P * L ** 3) / (3 * E * I),
    run: () => -cantilever({ nodal: [{ node: "b", F: [0, -P, 0] }] }).nodeDisplacement("b")[1],
  }),
  beam({
    id: "beam.cantilever.end-load.root-moment",
    title: "Cantilever, end load P: root moment M = PL",
    source: "Roark's Formulas for Stress and Strain, 8th ed., Table 8.1 (cantilever, concentrated end load)",
    units: "N·m",
    expected: () => P * L,
    run: () => Math.abs(cantilever({ nodal: [{ node: "b", F: [0, -P, 0] }] }).members[0].worst.Mz),
  }),
  beam({
    id: "beam.cantilever.udl.tip-deflection",
    title: "Cantilever, uniform load w: tip deflection δ = wL⁴/8EI",
    source: "Roark's Formulas for Stress and Strain, 8th ed., Table 8.1 (cantilever, uniformly distributed load over the span); AISC Manual Table 3-23",
    units: "m",
    expected: () => (w * L ** 4) / (8 * E * I),
    run: () => -cantilever({ udl: [{ member: "m", w: [0, -w, 0] }] }).nodeDisplacement("b")[1],
  }),
  beam({
    id: "beam.simply-supported.udl.midspan-deflection",
    title: "Simply supported, uniform load w: midspan deflection δ = 5wL⁴/384EI",
    source: "Roark's Formulas for Stress and Strain, 8th ed., Table 8.1 (both ends simply supported, uniformly distributed load); AISC Manual Table 3-23",
    units: "m",
    expected: () => (5 * w * L ** 4) / (384 * E * I),
    run: () => -simplySupported(UDL_SS).nodeDisplacement("c")[1],
  }),
  beam({
    id: "beam.simply-supported.udl.max-moment",
    title: "Simply supported, uniform load w: midspan moment M = wL²/8",
    source: "Roark's Formulas for Stress and Strain, 8th ed., Table 8.1 (both ends simply supported, uniformly distributed load); AISC Manual Table 3-23",
    units: "N·m",
    expected: () => (w * L ** 2) / 8,
    run: () => Math.max(...simplySupported(UDL_SS).members.map((m) => Math.abs(m.worst.Mz))),
  }),
  beam({
    id: "beam.simply-supported.centre-load.midspan-deflection",
    title: "Simply supported, centre load P: midspan deflection δ = PL³/48EI",
    source: "Roark's Formulas for Stress and Strain, 8th ed., Table 8.1 (both ends simply supported, concentrated load at the centre); AISC Manual Table 3-23",
    units: "m",
    expected: () => (P * L ** 3) / (48 * E * I),
    run: () => -simplySupported({ nodal: [{ node: "c", F: [0, -P, 0] }] }).nodeDisplacement("c")[1],
  }),
  beam({
    id: "beam.fixed-fixed.udl.end-moment",
    title: "Both ends fixed, uniform load w: end moment M = wL²/12",
    source: "Roark's Formulas for Stress and Strain, 8th ed., Table 8.1 (both ends fixed, uniformly distributed load); AISC Manual Table 3-23",
    units: "N·m",
    expected: () => (w * L ** 2) / 12,
    run: () => Math.abs(solve({
      nodes: [{ id: "a", x: 0, y: 0 }, { id: "b", x: L, y: 0 }],
      members: [member("m", "a", "b")],
      supports: [{ node: "a", fix: "fixed" }, { node: "b", fix: "fixed" }],
      loadCases: [{ id: "lc", udl: [{ member: "m", w: [0, -w, 0] }] }],
    }).members[0].along[0].Mz),
  }),
];

// ── Euler buckling [T] ─────────────────────────────────────────────────────
const Lc = 3, Ea = 69e9, Ga = Ea / (2 * 1.33);
const TUBE = { shape: "round-tube", od: 0.05, wall: 0.003 };
const Itube = () => sectionProps(TUBE).Iz; // π (D⁴ − d⁴) / 64; the section formula is not under test here

function firstRootTanXEqualsX() {
  let lo = Math.PI + 1e-9, hi = 1.5 * Math.PI - 1e-9;
  const f = (x) => Math.sin(x) - x * Math.cos(x);
  for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; (f(lo) * f(m) <= 0) ? (hi = m) : (lo = m); }
  return (lo + hi) / 2;
}

const column = (supports) => {
  const c = solve({
    nodes: [{ id: "a", x: 0, y: 0 }, { id: "b", x: Lc, y: 0 }],
    members: [{ id: "c", i: "a", j: "b", section: TUBE, E: Ea, G: Ga }],
    supports,
    loadCases: [{ id: "lc", nodal: [{ node: "b", F: [-1000, 0, 0] }] }],
  }, { segments: 8, buckling: ["lc"] });
  if (!c.buckling?.ok) throw new Error(c.buckling?.error || "no buckling result");
  return c.buckling.factor * 1000;
};

const BUCKLING = [
  ["pinned-pinned", "π²", Math.PI ** 2, [{ node: "a", fix: ["x", "y", "z", "rx"] }, { node: "b", fix: ["y", "z"] }]],
  ["fixed-free", "π²/4", Math.PI ** 2 / 4, [{ node: "a", fix: "fixed" }]],
  ["fixed-fixed", "4π²", 4 * Math.PI ** 2, [{ node: "a", fix: "fixed" }, { node: "b", fix: ["y", "z", "rx", "ry", "rz"] }]],
  ["fixed-pinned", "x₁² (tan x = x)", null, [{ node: "a", fix: "fixed" }, { node: "b", fix: ["y", "z", "rx"] }]],
];

for (const [name, label, coef, supports] of BUCKLING) {
  FRAME_FE_CASES.push({
    id: `buckling.euler.${name}`,
    family: "frame-fe",
    solver: SOLVER,
    title: `Euler column, ${name}: P_cr = ${label}·EI/L²`,
    source: "Timoshenko & Gere, Theory of Elastic Stability, 2nd ed. (1961), ch. 2 (Euler loads for the four classical end conditions)",
    units: "N",
    assumptions: ["linear (eigenvalue) buckling, perfectly straight elastic column, axial load only", "round tube so both bending axes are equal; 8 elements; consistent geometric stiffness"],
    tolerance: { rel: 0.005 },
    expected: () => ((coef ?? firstRootTanXEqualsX() ** 2) * Ea * Itube()) / Lc ** 2,
    run: () => column(supports),
  });
}
