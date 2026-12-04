// server/tests/conkay/validation/truss2d.cases.js
//
// Published cases for the planar truss solver (lib/conkay/structural/truss2d.js,
// solveTruss: direct stiffness method, axial bars). SI units (m, N).
//
// Sources:
//   [H] R. C. Hibbeler, Engineering Mechanics: Statics (Pearson), ch. 6: the
//       method of joints (§6.2) and the method of sections (§6.4). For a
//       statically determinate truss the bar forces follow from equilibrium
//       alone; the expected values below are those equilibrium results.
//   [G] J. M. Gere, B. J. Goodno, Mechanics of Materials (Cengage), ch. 2:
//       change in length of an axially loaded bar, δ = NL/EA, and the
//       displacement of a truss joint from the bar elongations.
//   [T] S. Timoshenko, Strength of Materials, Part I, 3rd ed. (Van Nostrand,
//       1955), ch. I, statically indeterminate problems in tension and
//       compression: three bars meeting at one joint, the middle one vertical
//       and the outer two at angle α to it, equal EA, load P on the joint:
//       N_mid = P / (1 + 2 cos³α),  N_side = P cos²α / (1 + 2 cos³α).
//
// Inputs (chosen for the case, not reference data): EA = 2e8 N (steel-like,
// 1000 mm² bar), loads of 10 kN.

import { solveTruss, trussGeometry, TRUSS2D_VERSION } from "../../../lib/conkay/structural/truss2d.js";

const SOLVER = `structure.truss2d (truss2d ${TRUSS2D_VERSION})`;
const EA = 2e8, P = 10e3;
const ASSUME = ["linear elastic, small displacement, pin joints, loads at joints only; member buckling not checked"];

function solve(model) {
  const r = solveTruss(model);
  if (!r.ok) throw new Error((r.errors || []).join("; "));
  return r;
}
const force = (r, id) => {
  const f = r.forces.find((x) => x.id === id);
  if (!f) throw new Error(`no bar ${id}`);
  return f.N;
};

// Two-bar symmetric truss: supports A (0,0), B (4,0); apex C (2,1.5). Bars 2.5 m, sin θ = 0.6.
const b = 2, h = 1.5, Lbar = Math.hypot(b, h), sinT = h / Lbar;
const twoBar = () => solve({
  joints: [{ id: "A", x: 0, y: 0 }, { id: "B", x: 2 * b, y: 0 }, { id: "C", x: b, y: h }],
  bars: [{ id: "AC", i: "A", j: "C", EA }, { id: "BC", i: "B", j: "C", EA }],
  supports: [{ joint: "A", fix: ["x", "y"] }, { joint: "B", fix: ["x", "y"] }],
  loads: [{ joint: "C", Fx: 0, Fy: -P }],
});

// Three-bar indeterminate truss [T]: supports on y = 0, the joint D at (0, -L), α = 30°.
const alpha = Math.PI / 6, Lm = 1;
const threeBar = () => solve({
  joints: [{ id: "S1", x: -Lm * Math.tan(alpha), y: 0 }, { id: "S2", x: 0, y: 0 }, { id: "S3", x: Lm * Math.tan(alpha), y: 0 }, { id: "D", x: 0, y: -Lm }],
  bars: [{ id: "side1", i: "S1", j: "D", EA }, { id: "mid", i: "S2", j: "D", EA }, { id: "side2", i: "S3", j: "D", EA }],
  supports: ["S1", "S2", "S3"].map((joint) => ({ joint, fix: ["x", "y"] })),
  loads: [{ joint: "D", Fx: 0, Fy: -P }],
});

// Pratt truss, 6 panels, span 24 m, height 4 m, P at every interior bottom joint [H §6.4].
// In the left half the diagonals run U(i)–L(i+1) (down toward midspan, the Pratt layout).
const PANELS = 6, SPAN = 24, H = 4, d = SPAN / PANELS;
const pratt = () => {
  const g = trussGeometry({ type: "pratt", panels: PANELS, span: SPAN, height: H });
  if (!g.ok) throw new Error(g.errors.join("; "));
  const loads = [];
  for (let i = 1; i < PANELS; i++) loads.push({ joint: `L${i}`, Fx: 0, Fy: -P });
  return solve({ joints: g.joints, bars: g.bars.map((x) => ({ ...x, EA })), supports: g.supports, loads });
};
// Bending moment of the joint loads at x, simply supported span (statics).
const R = ((PANELS - 1) * P) / 2;
const momentAt = (x) => { let m = R * x; for (let i = 1; i < PANELS; i++) if (i * d < x) m -= P * (x - i * d); return m; };

const truss = (o) => ({ family: "truss2d", solver: SOLVER, assumptions: ASSUME, tolerance: { rel: 1e-6 }, ...o });

export const TRUSS2D_CASES = [
  truss({
    id: "truss.two-bar.apex-load.bar-force",
    title: "Symmetric two-bar truss, apex load P: bar force N = −P / (2 sin θ) (compression)",
    source: "Hibbeler, Engineering Mechanics: Statics, ch. 6, §6.2 (method of joints)",
    units: "N",
    expected: () => -P / (2 * sinT),
    run: () => force(twoBar(), "AC"),
  }),
  truss({
    id: "truss.two-bar.apex-load.apex-deflection",
    title: "Symmetric two-bar truss, apex load P: apex deflection δ = P L / (2 EA sin² θ)",
    source: "Gere & Goodno, Mechanics of Materials, ch. 2 (δ = NL/EA and the displacement of a truss joint); bar force from Hibbeler §6.2",
    units: "m",
    expected: () => (P * Lbar) / (2 * EA * sinT ** 2),
    run: () => -twoBar().displacements.find((x) => x.joint === "C").uy,
  }),
  truss({
    id: "truss.three-bar.indeterminate.middle-bar",
    title: "Three-bar indeterminate truss, α = 30°: middle bar N = P / (1 + 2 cos³ α)",
    source: "Timoshenko, Strength of Materials, Part I, 3rd ed. (1955), ch. I (statically indeterminate problems in tension and compression)",
    units: "N",
    assumptions: [...ASSUME, "equal EA in all three bars; the middle bar is vertical, length 1 m"],
    expected: () => P / (1 + 2 * Math.cos(alpha) ** 3),
    run: () => force(threeBar(), "mid"),
  }),
  truss({
    id: "truss.three-bar.indeterminate.side-bar",
    title: "Three-bar indeterminate truss, α = 30°: side bar N = P cos² α / (1 + 2 cos³ α)",
    source: "Timoshenko, Strength of Materials, Part I, 3rd ed. (1955), ch. I (statically indeterminate problems in tension and compression)",
    units: "N",
    assumptions: [...ASSUME, "equal EA in all three bars; the middle bar is vertical, length 1 m"],
    expected: () => (P * Math.cos(alpha) ** 2) / (1 + 2 * Math.cos(alpha) ** 3),
    run: () => force(threeBar(), "side1"),
  }),
  truss({
    id: "truss.pratt.bottom-chord-midspan",
    title: "Pratt truss, 6 panels, joint loads P: bottom chord L2–L3 force = M(8 m) / h (tension)",
    source: "Hibbeler, Engineering Mechanics: Statics, ch. 6, §6.4 (method of sections through panel 3, cutting U2–U3, U2–L3, L2–L3: moments about U2, where the other two cut bars meet)",
    units: "N",
    expected: () => momentAt(2 * d) / H,
    run: () => force(pratt(), "L2-L3"),
  }),
  truss({
    id: "truss.pratt.top-chord",
    title: "Pratt truss, 6 panels, joint loads P: top chord U2–U3 force = −M(12 m) / h (compression)",
    source: "Hibbeler, Engineering Mechanics: Statics, ch. 6, §6.4 (method of sections through panel 3, cutting U2–U3, U2–L3, L2–L3: moments about L3, where the other two cut bars meet)",
    units: "N",
    expected: () => -momentAt(3 * d) / H,
    run: () => force(pratt(), "U2-U3"),
  }),
];
