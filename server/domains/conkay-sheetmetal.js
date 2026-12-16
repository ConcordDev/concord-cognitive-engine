// server/domains/conkay-sheetmetal.js
//
// ConKay sheet-metal fabrication macros (domain "conkay_sheetmetal").
//   bend          { thickness, insideRadius, kFactor, bendAngleDeg | includedAngleDeg, units? }
//                 → bend allowance, setbacks, bend deduction
//   flat-pattern  { thickness, units?, width?, dimensionedTo: "outside"|"inside", flanges: [..],
//                   bends: [{ bendAngleDeg | includedAngleDeg, insideRadius?, kFactor? }], insideRadius?, kFactor? }
//                 → blank length / size, flat lengths, bend lines
//   calibrate-k   { thickness, insideRadius, bendAngleDeg | includedAngleDeg, flangeA, flangeB, blankLength,
//                   units?, material?, tooling?, measuredBy?, measuredAt? }
//                 → the shop's K-factor from one measured test bend
// Every result carries its inputs, formulas, units, assumptions and a
// three-level validation block (lib/conkay/sheetmetal/bend.js). A refusal
// carries a code and a plain reason; nothing is guessed in its place.

import { computeBend, flatPattern, kFromTestBend, BendInputError } from "../lib/conkay/sheetmetal/bend.js";

const DOMAIN = "conkay_sheetmetal";

const wrap = (fn) => (_ctx, _artifact, params) => {
  try {
    return { ok: true, result: fn(params || {}) };
  } catch (e) {
    if (e instanceof BendInputError) return { ok: false, error: e.code, message: e.message };
    return { ok: false, error: "sheetmetal_failed", message: String(e?.message || e) };
  }
};

export default function registerConkaySheetmetalActions(registerLensAction) {
  registerLensAction(DOMAIN, "bend", wrap(computeBend));
  registerLensAction(DOMAIN, "flat-pattern", wrap(flatPattern));
  registerLensAction(DOMAIN, "calibrate-k", wrap(kFromTestBend));
}
