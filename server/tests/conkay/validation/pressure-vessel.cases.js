// server/tests/conkay/validation/pressure-vessel.cases.js
//
// Published cases for the vessel wall-stress model (lib/conkay/knowledge/
// pressure-vessel.js wallStress, the function the registered solvers
// vessel.hoop-stress and vessel.burst-margin call). SI units (Pa, m).
//
// wallStress uses the thin-wall formulas (mean radius) when t/r ≤ 0.1 and
// Lamé's thick-wall solution above it. The reference here is Lamé's exact
// solution for a closed cylinder under internal pressure, at the bore:
//   σθ = p a²/(b² − a²) · (1 + b²/a²),   σz = p a²/(b² − a²)
// Sources:
//   [S] R. G. Budynas, J. K. Nisbett, Shigley's Mechanical Engineering Design,
//       10th ed. (McGraw-Hill, 2015), §3-13 (pressurized cylinders: tangential
//       and longitudinal stress, internal pressure only, closed ends).
//   [H] R. C. Hibbeler, Mechanics of Materials (Pearson), §8.1 (thin-walled
//       pressure vessels): for r/t ≥ 10 the thin-wall results are within about
//       4 % of the actual maximum stress. That 4 % is the tolerance used for
//       every thin-wall case below; the thick-wall branch is compared at 0.1 %.
//
// Inputs: p = 10 MPa, inner radius a = 100 mm; t chosen per case.

import { wallStress, lame } from "../../../lib/conkay/knowledge/pressure-vessel.js";

const SOLVER = "vessel.hoop-stress / vessel.burst-margin (knowledge/pressure-vessel.js wallStress)";
const p = 10e6, a = 0.1;
const lameBore = (t) => { const b = a + t, k = (p * a * a) / (b * b - a * a); return { hoop: k * (1 + (b * b) / (a * a)), axial: k }; };
const SRC = "Shigley's Mechanical Engineering Design, 10th ed., §3-13 (Lamé, closed cylinder, internal pressure)";
const ASSUME = ["closed-end cylinder, internal pressure only, linear elastic isotropic wall; stress at the bore, away from the ends"];

const vesselCase = (o) => ({ family: "pressure-vessel", solver: SOLVER, units: "Pa", assumptions: ASSUME, ...o });

export const PRESSURE_VESSEL_CASES = [
  vesselCase({
    id: "vessel.thin-wall.t-over-r-0.05.hoop",
    title: "Thin wall t/r = 0.05: hoop stress vs Lamé exact at the bore",
    source: `${SRC}; band from Hibbeler, Mechanics of Materials, §8.1 (r/t ≥ 10: thin-wall within ~4 %)`,
    tolerance: { rel: 0.04 },
    expected: () => lameBore(0.005).hoop,
    run: () => wallStress({ p, innerRadius: a, thickness: 0.005 }).hoop,
  }),
  vesselCase({
    id: "vessel.thin-wall.t-over-r-0.10.hoop",
    title: "Thin wall at its limit t/r = 0.10: hoop stress vs Lamé exact at the bore",
    source: `${SRC}; band from Hibbeler, Mechanics of Materials, §8.1`,
    tolerance: { rel: 0.04 },
    expected: () => lameBore(0.01).hoop,
    run: () => wallStress({ p, innerRadius: a, thickness: 0.01 }).hoop,
  }),
  vesselCase({
    id: "vessel.thin-wall.t-over-r-0.05.axial",
    title: "Thin wall t/r = 0.05, closed ends: axial stress vs Lamé exact",
    source: `${SRC}; band from Hibbeler, Mechanics of Materials, §8.1`,
    tolerance: { rel: 0.04 },
    expected: () => lameBore(0.005).axial,
    run: () => wallStress({ p, innerRadius: a, thickness: 0.005 }).axial,
  }),
  vesselCase({
    id: "vessel.thin-wall.t-over-r-0.10.axial",
    title: "Thin wall at its limit t/r = 0.10, closed ends: axial stress vs Lamé exact",
    source: `${SRC}; band from Hibbeler, Mechanics of Materials, §8.1`,
    tolerance: { rel: 0.04 },
    expected: () => lameBore(0.01).axial,
    run: () => wallStress({ p, innerRadius: a, thickness: 0.01 }).axial,
  }),
  vesselCase({
    id: "vessel.thick-wall.t-over-r-0.25.hoop",
    title: "Thick wall t/r = 0.25: bore hoop stress (Lamé branch)",
    source: SRC,
    tolerance: { rel: 0.001 },
    expected: () => lameBore(0.025).hoop,
    run: () => wallStress({ p, innerRadius: a, thickness: 0.025 }).hoop,
  }),
  vesselCase({
    id: "vessel.thick-wall.t-over-r-0.25.outer-hoop",
    title: "Thick wall t/r = 0.25: hoop stress at the outer surface, σθ(b) = 2p a²/(b² − a²)",
    source: SRC,
    tolerance: { rel: 0.001 },
    expected: () => { const b = a + 0.025; return (2 * p * a * a) / (b * b - a * a); },
    run: () => lame({ p, a, b: a + 0.025 }, a + 0.025).hoop,
  }),
];
