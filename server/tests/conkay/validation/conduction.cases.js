// server/tests/conkay/validation/conduction.cases.js
//
// Published cases for the heat-conduction solver (lib/conkay/thermal/
// conduction.js, solve1D: finite volume, Crank-Nicolson transient). SI units.
//
// Source [I]: F. P. Incropera, D. P. DeWitt, T. L. Bergman, A. S. Lavine,
// Fundamentals of Heat and Mass Transfer, 7th ed. (Wiley, 2011):
//   §3.5          plane wall with uniform generation, both surfaces at Ts
//   §3.6, Table 3.4  straight fin of uniform cross-section, adiabatic tip
//   §5.5.1        plane wall with convection, exact series solution
//                 θ* = Σ Cₙ exp(−ζₙ² Fo) cos(ζₙ x*), Cₙ = 4 sin ζₙ / (2ζₙ + sin 2ζₙ),
//                 ζₙ tan ζₙ = Bi
//   §5.7          semi-infinite solid: constant surface temperature
//                 (T − Ts)/(Ti − Ts) = erf(x / 2√(αt)); constant surface flux
//                 T(0, t) − Ti = 2 q₀ √(αt/π) / k
// The error function in `expected` is ConKay's own erf, which is pinned
// separately against Abramowitz & Stegun Table 7.1 in
// tests/conkay-heat-transfer.test.js; Math has no erf.
//
// Inputs (chosen for the case, not reference data): cast-iron-like k = 46 W/m·K,
// ρ = 7500 kg/m³, cp = 490 J/kg·K for the semi-infinite cases.

import { solve1D, erf, CONDUCTION_VERSION } from "../../../lib/conkay/thermal/conduction.js";

const SOLVER = `thermal.conduction (conduction ${CONDUCTION_VERSION})`;
const IRON = { k: 46, rho: 7500, cp: 490 };
const alpha = IRON.k / (IRON.rho * IRON.cp);
// slab depth 0.16 m ≥ 20√(αt) at t = 5 s (0.158 m): the adiabatic far face sees erfc(10) ≈ 2e-45 of the disturbance
const DEPTH = 0.16;
const SEMI_ASSUMPTIONS = ["constant properties, 1D conduction", "the semi-infinite body is a 0.16 m slab (≥ 20√(αt)) with an adiabatic far face; 800 cells (0.2 mm), 2000 time steps"];

export const CONDUCTION_CASES = [
  {
    id: "heat.semi-infinite.step-temperature.theta-5mm",
    family: "conduction",
    solver: SOLVER,
    title: "Semi-infinite solid, sudden surface temperature: θ = erf(x/2√αt) at x = 5 mm, t = 5 s",
    source: "Incropera et al., Fundamentals of Heat and Mass Transfer, 7th ed., §5.7 (semi-infinite solid, constant surface temperature)",
    units: "dimensionless",
    assumptions: SEMI_ASSUMPTIONS,
    tolerance: { rel: 0.005 },
    expected: () => erf(0.005 / (2 * Math.sqrt(alpha * 5))),
    run: () => {
      const t = 5, n = 800, Ts = 500, Ti = 20;
      const r = solve1D({ L: DEPTH, n, ...IRON, left: { type: "T", T: Ts }, right: { type: "adiabatic" }, transient: { tEnd: t, dt: t / 2000, T0: Ti } });
      const i = 25; // x = 25 × 0.2 mm = 5 mm exactly
      if (Math.abs(r.x[i] - 0.005) > 1e-12) throw new Error(`probe at ${r.x[i]} m, not 5 mm`);
      return (r.T[i] - Ts) / (Ti - Ts);
    },
  },
  {
    id: "heat.semi-infinite.step-flux.surface-rise",
    family: "conduction",
    solver: SOLVER,
    title: "Semi-infinite solid, constant surface flux q₀ = 2 MW/m²: surface rise 2q₀√(αt/π)/k at t = 5 s",
    source: "Incropera et al., Fundamentals of Heat and Mass Transfer, 7th ed., §5.7 (semi-infinite solid, constant surface heat flux)",
    units: "K",
    assumptions: SEMI_ASSUMPTIONS,
    tolerance: { rel: 0.005 },
    expected: () => (2 * 2e6 * Math.sqrt((alpha * 5) / Math.PI)) / IRON.k,
    run: () => {
      const t = 5;
      const r = solve1D({ L: DEPTH, n: 800, ...IRON, left: { type: "q", q: 2e6 }, right: { type: "adiabatic" }, transient: { tEnd: t, dt: t / 2000, T0: 20 } });
      return r.T[0] - 20;
    },
  },
  {
    id: "heat.plane-wall.convection.centre-theta",
    family: "conduction",
    solver: SOLVER,
    title: "Plane wall cooled by convection, Bi = 1, Fo = 0.5: centre θ* from the exact series",
    source: "Incropera et al., Fundamentals of Heat and Mass Transfer, 7th ed., §5.5.1 (plane wall with convection, exact solution)",
    units: "dimensionless",
    assumptions: ["constant properties; symmetric wall modelled from the mid-plane (adiabatic) to the cooled face", "40 cells, 2000 time steps; series summed to 60 terms"],
    tolerance: { rel: 0.005 },
    expected: () => {
      const Bi = 1, Fo = 0.5;
      let s = 0;
      for (let n = 0; n < 60; n++) {
        let lo = n * Math.PI + 1e-12, hi = n * Math.PI + Math.PI / 2 - 1e-12;
        const f = (z) => z * Math.sin(z) - Bi * Math.cos(z);
        for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; (f(lo) * f(m) <= 0) ? (hi = m) : (lo = m); }
        const z = (lo + hi) / 2;
        s += ((4 * Math.sin(z)) / (2 * z + Math.sin(2 * z))) * Math.exp(-z * z * Fo);
      }
      return s;
    },
    run: () => {
      const k = 10, rho = 1000, cp = 1000, L = 0.1, h = 100; // Bi = hL/k = 1
      const a = k / (rho * cp), t = (0.5 * L * L) / a; // Fo = 0.5
      const r = solve1D({ L, n: 40, k, rho, cp, left: { type: "adiabatic" }, right: { type: "conv", h, Tinf: 0 }, transient: { tEnd: t, dt: t / 2000, T0: 1 } });
      return r.T[0];
    },
  },
  {
    id: "heat.plane-wall.generation.centre-rise",
    family: "conduction",
    solver: SOLVER,
    title: "Plane wall, uniform generation q̇, both faces at Ts: centre rise q̇L²/2k",
    source: "Incropera et al., Fundamentals of Heat and Mass Transfer, 7th ed., §3.5 (plane wall with uniform generation, symmetric surface conditions)",
    units: "K",
    assumptions: ["steady, constant k; half-wall modelled from the mid-plane (adiabatic) to the face; 50 cells"],
    tolerance: { rel: 0.001 },
    expected: () => (5e7 * 0.01 ** 2) / (2 * 15),
    run: () => {
      const r = solve1D({ L: 0.01, n: 50, k: 15, generation: 5e7, left: { type: "adiabatic" }, right: { type: "T", T: 50 }, steady: true });
      return r.T[0] - 50;
    },
  },
  {
    id: "heat.fin.adiabatic-tip.heat-rate",
    family: "conduction",
    solver: SOLVER,
    title: "Pin fin, adiabatic tip: heat rate q = M tanh(mL)",
    source: "Incropera et al., Fundamentals of Heat and Mass Transfer, 7th ed., §3.6, Table 3.4 (fin of uniform cross-section, adiabatic tip)",
    units: "W",
    assumptions: ["steady, constant k and h, 1D fin (Bi across the pin ≪ 1); D = 5 mm, L = 50 mm, k = 200 W/m·K, h = 100 W/m²·K, θb = 75 K; 400 cells"],
    tolerance: { rel: 0.001 },
    expected: () => {
      const D = 0.005, A = (Math.PI * D * D) / 4, P = Math.PI * D;
      const m = Math.sqrt((100 * P) / (200 * A)), M = Math.sqrt(100 * P * 200 * A) * 75;
      return M * Math.tanh(m * 0.05);
    },
    run: () => {
      const D = 0.005, A = (Math.PI * D * D) / 4, P = Math.PI * D;
      return solve1D({ L: 0.05, n: 400, k: 200, area: A, perimeter: P, hLateral: 100, TinfLateral: 25, left: { type: "T", T: 100 }, right: { type: "adiabatic" }, steady: true }).heatIn.left;
    },
  },
];
