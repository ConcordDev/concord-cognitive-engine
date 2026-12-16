// server/lib/receipts/vessel-stress.js
//
// Wall stresses of a closed cylinder under internal pressure, for the no-login
// vessel demo (GET /api/conkay/demo/vessel) and its calc receipt. The numbers
// come from the registered solver's own function (knowledge/pressure-vessel.js
// wallStress, solver vessel.hoop-stress), the one the validation corpus checks
// (tests/conkay/validation/pressure-vessel.cases.js):
//   t/r ≤ 0.1: σθ = p·r_m/t with r_m = a + t/2; else Lamé at the bore
//   σz = p·a²/(b² − a²) (end-cap force balance, exact for any wall)
// Each result is compared with Lamé's exact bore hoop stress. The thin-wall
// band is Hibbeler §8.1 (r/t ≥ 10: within about 4 %).

import { wallStress, lame, THIN_WALL_LIMIT } from "../conkay/knowledge/pressure-vessel.js";
import { roundTo } from "./calc-receipt.js";

/** Hibbeler §8.1 thin-wall band, in percent. */
export const VESSEL_TOLERANCE_PCT = 4;

export const VESSEL_CITATION = "R. G. Budynas, J. K. Nisbett, Shigley's Mechanical Engineering Design, 10th ed., McGraw-Hill, 2015, §3-13 (pressurized cylinders, closed ends, internal pressure); thin-wall band from R. C. Hibbeler, Mechanics of Materials, §8.1 (r/t ≥ 10: within about 4 %)";

export const VESSEL_REFERENCE = {
  case: "Hoop stress of a closed cylinder under internal pressure (thin-wall mean-radius formula for t/r ≤ 0.1, else Lamé) compared with Lamé's exact hoop stress at the bore",
  value: 0, unit: "% disagreement", tolerance: VESSEL_TOLERANCE_PCT,
  inputs: { strengthMPa: 250, innerRadiusMm: 100, thicknessMm: 5, nwpMPa: 10 },
  source: {
    kind: "book",
    citation: "Budynas, R. G., Nisbett, J. K., Shigley's Mechanical Engineering Design, 10th ed., McGraw-Hill, 2015",
    locator: "§3-13 Pressurized Cylinders (tangential and longitudinal stress, internal pressure only, closed ends)",
    isbn: "9780073398204",
    locatorVerified: false,
    locatorNote: "section title only; the page was not checked against the book. The 4 % band is Hibbeler, Mechanics of Materials, §8.1, also not checked page by page",
  },
};

export const VESSEL_ASSUMPTIONS = [
  "Closed-end cylinder under internal pressure p = NWP only; linear elastic, isotropic, homogeneous wall",
  "Stresses at the bore, away from the end closures, nozzles and supports",
];
export const VESSEL_OUT_OF_SCOPE = [
  "End-closure, nozzle and discontinuity stresses; external loads; temperature",
  "Composite overwraps and liners; fatigue, creep, fracture",
  "Any design-code compliance (ASME VIII, EN 13445) or certification: this is a screening calculation",
];

/** Stresses in MPa from MPa / mm inputs. */
export function computeVesselStresses({ innerRadiusMm, thicknessMm, nwpMPa }) {
  const s = wallStress({ p: nwpMPa, innerRadius: innerRadiusMm, thickness: thicknessMm });
  const exact = lame({ p: nwpMPa, a: innerRadiusMm, b: innerRadiusMm + thicknessMm });
  const percentDiff = (Math.abs(s.hoop - exact.hoop) / exact.hoop) * 100;
  const thin = s.ratio <= THIN_WALL_LIMIT;
  return {
    hoopMPa: s.hoop,
    axialMPa: s.axial,
    lameHoopMPa: exact.hoop,
    percentDiff,
    thicknessRatio: s.ratio,
    method: thin
      ? "thin wall (t/r ≤ 0.1): σθ = p·r_m/t, r_m = a + t/2; σz = p·a²/(b² − a²) (end-cap force balance)"
      : "Lamé thick wall (t/r > 0.1) at the bore: σθ = p·a²/(b² − a²)·(1 + b²/a²); σz = p·a²/(b² − a²)",
  };
}

/** The calc-receipt parts for one vessel computation (inputs in MPa / mm). */
export function vesselReceiptParts(inputs, s) {
  const within = s.percentDiff <= VESSEL_TOLERANCE_PCT;
  return {
    solver: { id: "vessel.hoop-stress", version: "1.0.0" },
    inputs: {
      strength: { value: inputs.strengthMPa, unit: "MPa" },
      innerRadius: { value: inputs.innerRadiusMm, unit: "mm" },
      thickness: { value: inputs.thicknessMm, unit: "mm" },
      nwp: { value: inputs.nwpMPa, unit: "MPa" },
    },
    units: "MPa, mm",
    method: s.method,
    designBasis: {
      code: "none — textbook closed-form comparison only",
      loadFactors: "n/a",
      checksPerformed: [`Hoop stress against Lamé's exact bore hoop stress, within ${VESSEL_TOLERANCE_PCT} % (Hibbeler §8.1 thin-wall band)`],
      checksNotPerformed: ["Burst qualification (by test: UN R134 / ISO 19881 / SAE J2579)", "Design-code allowable stresses", "Safety of the vessel"],
    },
    assumptions: VESSEL_ASSUMPTIONS,
    outOfScope: VESSEL_OUT_OF_SCOPE,
    results: {
      hoopStress: { value: roundTo(s.hoopMPa, 3), unit: "MPa" },
      axialStress: { value: roundTo(s.axialMPa, 3), unit: "MPa" },
      lameHoopStressAtBore: { value: roundTo(s.lameHoopMPa, 3), unit: "MPa" },
      percentDiff: { value: roundTo(s.percentDiff, 3), unit: "%" },
      thicknessRatio: { value: roundTo(s.thicknessRatio, 4), unit: "t/a" },
      citation: VESSEL_CITATION,
      tolerance: { value: VESSEL_TOLERANCE_PCT, unit: "%", source: "Hibbeler, Mechanics of Materials, §8.1" },
    },
    verdict: {
      status: within ? "PASS" : "FAIL",
      governing: "reference comparison",
      text: `${within ? "PASS" : "FAIL"}: hoop stress ${roundTo(s.hoopMPa, 3)} MPa against Lamé's exact ${roundTo(s.lameHoopMPa, 3)} MPa at the bore, ${roundTo(s.percentDiff, 3)} % apart (band ${VESSEL_TOLERANCE_PCT} %). This checks the formula, not the vessel: no safety or code claim.`,
    },
    reference: VESSEL_REFERENCE,
  };
}
