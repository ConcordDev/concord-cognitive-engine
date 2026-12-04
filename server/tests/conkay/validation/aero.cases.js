// server/tests/conkay/validation/aero.cases.js
//
// Published cases for the 2-D panel method (lib/conkay/aero/panel2d.js
// solvePanels, Hess–Smith source panels + vortex + Kutta condition) and the
// grid-convergence index (lib/conkay/cfd/gci.js gci, the ASME V&V procedure
// that ConKay's CFD results are reported through). Dimensionless.
//
// Sources:
//   [A]  J. D. Anderson, Fundamentals of Aerodynamics (McGraw-Hill), §3.13:
//        non-lifting flow over a circular cylinder, surface pressure
//        coefficient Cp = 1 − 4 sin²θ.
//   [KP] J. Katz, A. Plotkin, Low-Speed Aerodynamics, 2nd ed. (Cambridge,
//        2001), §6.6: the Joukowski airfoil, Kutta circulation
//        Γ = 4π V R sin(α + β), lift coefficient Cl = 2Γ / (V c).
//   [C]  I. B. Celik, U. Ghia, P. J. Roache, C. J. Freitas, H. Coleman,
//        P. E. Raad, "Procedure for Estimation and Reporting of Uncertainty
//        Due to Discretization in CFD Applications", J. Fluids Eng. 130(7)
//        078001 (2008), Table 1, columns 1 and 2 (2-D grids, h = N^(-1/2)).
//        The tolerance on each Table 1 entry is half a unit in the last digit
//        printed, expressed relative to the value.
//
// The cylinder and airfoil geometry are inputs chosen for the case; the
// panel counts are the solver's own convergence-test settings.

import { solvePanels } from "../../../lib/conkay/aero/panel2d.js";
import { gci } from "../../../lib/conkay/cfd/gci.js";

const PANEL = "aero.panel2d (aero/panel2d.js solvePanels)";
const GCI = "cfd.gci (cfd/gci.js gci)";

// Unit cylinder, clockwise nodes (the solver's orientation), N panels.
const N_CYL = 128;
const cylNodes = () => {
  const nodes = [];
  for (let k = 0; k < N_CYL; k++) { const th = (-2 * Math.PI * k) / N_CYL; nodes.push([Math.cos(th), Math.sin(th)]); }
  nodes.push(nodes[0]);
  return nodes;
};
// The panel whose midpoint is nearest the top of the cylinder (θ ≈ 90°).
const topPanel = () => {
  const n = cylNodes();
  let best = 0;
  for (let k = 1; k < N_CYL; k++) if ((n[k][1] + n[k + 1][1]) > (n[best][1] + n[best + 1][1])) best = k;
  const mid = [(n[best][0] + n[best + 1][0]) / 2, (n[best][1] + n[best + 1][1]) / 2];
  return { index: best, theta: Math.atan2(mid[1], mid[0]) };
};

// Joukowski airfoil, map z = ζ + 1/ζ, circle centre (−ε, μ) through ζ = 1.
const J = { eps: 0.1, mu: 0.05, alphaDeg: 5, n: 512 };
function joukowski() {
  const R = Math.hypot(1 + J.eps, J.mu), beta = Math.asin(J.mu / R), a = (J.alphaDeg * Math.PI) / 180;
  const pts = [];
  for (let k = 0; k < J.n; k++) {
    const t = (-2 * Math.PI * k) / J.n - beta;
    const zr = -J.eps + R * Math.cos(t), zi = J.mu + R * Math.sin(t), d = zr * zr + zi * zi;
    pts.push([zr + zr / d, zi - zi / d]);
  }
  pts.push(pts[0]);
  const xs = pts.map((p) => p[0]);
  const chord = Math.max(...xs) - Math.min(...xs);
  return { pts, clExact: (2 * 4 * Math.PI * R * Math.sin(a + beta)) / chord };
}

// Celik et al. 2008 Table 1.
const h2d = (N) => N.map((x) => x ** -0.5);
const COL1 = { N: [18000, 8000, 4500], phi: [6.063, 5.972, 5.863] };
const COL2 = { N: [18000, 4500, 980], phi: [10.7880, 10.7250, 10.6050] };
const runGci = (c) => {
  const g = gci({ phi: c.phi, h: h2d(c.N) });
  if (g.status !== "COMPUTED") throw new Error(g.reason || g.status);
  return g;
};
const printed = (value, halfUnit) => ({ rel: halfUnit / Math.abs(value) });
const CELIK = "Celik et al., J. Fluids Eng. 130(7) 078001 (2008), Table 1";
const CELIK_ASSUME = ["three 2-D grids, representative size h = N^(-1/2); Fs = 1.25"];

export const AERO_CASES = [
  {
    id: "aero.panel2d.cylinder.cp-top",
    family: "aero",
    solver: PANEL,
    title: `Circular cylinder, potential flow, ${N_CYL} panels: Cp at the top panel = 1 − 4 sin²θ (≈ −3)`,
    source: "Anderson, Fundamentals of Aerodynamics, §3.13 (non-lifting flow over a circular cylinder)",
    units: "dimensionless",
    assumptions: ["inviscid, incompressible, no circulation (no Kutta condition); θ is the panel midpoint angle"],
    tolerance: { rel: 1e-6 },
    expected: () => 1 - 4 * Math.sin(topPanel().theta) ** 2,
    run: () => solvePanels(cylNodes(), { kutta: false }).panels[topPanel().index].cp,
  },
  {
    id: "aero.panel2d.joukowski.cl",
    family: "aero",
    solver: PANEL,
    title: "Joukowski airfoil (ε 0.1, μ 0.05, α 5°), 512 panels: Cl = 2Γ / (V c), Γ = 4π V R sin(α + β)",
    source: "Katz & Plotkin, Low-Speed Aerodynamics, 2nd ed. (2001), §6.6 (the Joukowski airfoil)",
    units: "dimensionless",
    assumptions: ["inviscid, incompressible, Kutta condition at the cusp", "tolerance 1.5 %: the discretisation allowance at 512 panels (the cusp is not resolved exactly by flat panels)"],
    tolerance: { rel: 0.015 },
    expected: () => joukowski().clExact,
    run: () => solvePanels(joukowski().pts, { alphaDeg: J.alphaDeg }).cl,
  },
  { id: "cfd.gci.celik-col1.p", title: "Celik Table 1 col. 1 (monotonic): observed order p = 1.53", expected: () => 1.53, tolerance: printed(1.53, 0.005), run: () => runGci(COL1).p },
  { id: "cfd.gci.celik-col1.phi-ext", title: "Celik Table 1 col. 1: extrapolated value φext21 = 6.1685", expected: () => 6.1685, tolerance: printed(6.1685, 0.00005), run: () => runGci(COL1).phiExt21 },
  { id: "cfd.gci.celik-col1.gci", title: "Celik Table 1 col. 1: GCIfine21 = 2.2 %", expected: () => 2.2, tolerance: printed(2.2, 0.05), run: () => 100 * runGci(COL1).gciFine21 },
  { id: "cfd.gci.celik-col2.p", title: "Celik Table 1 col. 2 (p < 1): observed order p = 0.75", expected: () => 0.75, tolerance: printed(0.75, 0.005), run: () => runGci(COL2).p },
  { id: "cfd.gci.celik-col2.phi-ext", title: "Celik Table 1 col. 2: extrapolated value φext21 = 10.8801", expected: () => 10.8801, tolerance: printed(10.8801, 0.00005), run: () => runGci(COL2).phiExt21 },
  { id: "cfd.gci.celik-col2.gci", title: "Celik Table 1 col. 2: GCIfine21 = 1.1 %", expected: () => 1.1, tolerance: printed(1.1, 0.05), run: () => 100 * runGci(COL2).gciFine21 },
].map((c) => (c.family ? c : { family: "cfd", solver: GCI, source: CELIK, units: c.id.endsWith(".gci") ? "%" : "dimensionless", assumptions: CELIK_ASSUME, ...c }));
