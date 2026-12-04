// server/lib/conkay/sheetmetal/bend.js
//
// Sheet-metal bend geometry: bend allowance, setbacks, bend deduction, the
// K-factor a shop measures from a test bend, and the flat pattern (blank) of a
// part with any number of bends.
//
// Every result carries its inputs, the formulas used, the units, the
// assumptions, and a `validation` block with three levels, each stated as it
// actually stands — never stronger:
//   mathematical       the equations: checked in tests against an independent
//                      computation (the bent part's neutral fibre, sampled
//                      point by point from the geometry), not against themselves.
//   publishedReference whether a published worked example has been matched.
//                      "not_yet" until a case read from its source is added to
//                      the benchmark suite; never claimed from memory.
//   shop               whether the K-factor used came from this shop's own
//                      measured test bend ("shop_measured_k", with the record)
//                      or not ("not_confirmed").
// None of this certifies a part. A flat pattern is a prediction to check with
// a test bend before production.
//
// Geometry (one bend, all lengths in the caller's unit):
//   T  sheet thickness            R  inside bend radius
//   A  bend angle in degrees: how far the flange is turned from flat
//      (90 for a right-angle bend). An included angle B is accepted and
//      converted, A = 180 − B.
//   K  K-factor: the neutral axis sits K·T from the inside surface (0 < K ≤ 0.5).
//   BA   = A·π/180 · (R + K·T)            length of the neutral fibre in the bend
//   OSSB = tan(A/2) · (R + T)              outside setback (to the outside mold line)
//   ISSB = tan(A/2) · R                    inside setback (to the inside mold line)
//   BD   = 2·OSSB − BA                     bend deduction (outside dimensions)
//   Flat length from outside dimensions = Σ flanges − Σ BD
//   Flat length from inside dimensions  = Σ flanges − Σ (2·ISSB − BA)
// The mold line is the intersection of the flat surfaces extended; for bends
// over 90° it lies outside the part (tan grows without bound near 180°).

const DEG = Math.PI / 180;

export const BEND_FORMULAS = Object.freeze({
  bendAllowance: "BA = A·π/180 · (R + K·T)",
  outsideSetback: "OSSB = tan(A/2) · (R + T)",
  insideSetback: "ISSB = tan(A/2) · R",
  bendDeduction: "BD = 2·OSSB − BA",
  flatFromOutside: "L = Σ outside flange lengths − Σ BD",
  flatFromInside: "L = Σ inside flange lengths − Σ (2·ISSB − BA)",
  kFromTestBend: "K = (BA_measured / (A·π/180) − R) / T, BA_measured = 2·OSSB − (a + b − L_measured)",
});

export const BEND_ASSUMPTIONS = Object.freeze([
  "air or press-brake bend to a constant inside radius; the flange stays flat outside the bend",
  "the neutral fibre keeps its length, so the blank length equals the bent neutral fibre's length",
  "the neutral axis sits at K·T from the inside surface, constant through the bend",
  "springback is not modelled: the angle and radius are the formed (after-springback) values",
  "no thinning, edge relief, or grain-direction effect is modelled",
]);

export class BendInputError extends Error {
  constructor(code, message) { super(message); this.name = "BendInputError"; this.code = code; }
}

const fail = (code, message) => { throw new BendInputError(code, message); };
const num = (v) => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);

/** The bend angle A (degrees of bend) from { bendAngleDeg } or { includedAngleDeg }. */
export function bendAngleOf(b) {
  const hasBend = b?.bendAngleDeg !== undefined, hasIncl = b?.includedAngleDeg !== undefined;
  if (hasBend && hasIncl) fail("ambiguous_angle", "give bendAngleDeg (how far the flange turns from flat) or includedAngleDeg (the angle between the flanges), not both");
  if (!hasBend && !hasIncl) fail("angle_required", "give bendAngleDeg (90 for a right-angle bend) or includedAngleDeg");
  const A = hasBend ? num(b.bendAngleDeg) : 180 - num(b.includedAngleDeg);
  if (!Number.isFinite(A) || A <= 0 || A >= 180) fail("angle_out_of_range", `the bend angle must be between 0° and 180° (exclusive); got ${A}`);
  return A;
}

function checkSheet({ thickness, insideRadius, kFactor }) {
  const T = num(thickness), R = num(insideRadius), K = num(kFactor);
  if (!Number.isFinite(T) || T <= 0) fail("thickness_required", "thickness must be a positive number");
  if (!Number.isFinite(R) || R < 0) fail("radius_required", "insideRadius must be zero or positive");
  if (kFactor === undefined || kFactor === null) {
    fail("k_factor_required", "a K-factor is required: from your shop's test bend (calibrate-k), your gauge table, or your press-brake tooling data. ConKay does not guess one");
  }
  if (!Number.isFinite(K) || K <= 0 || K > 0.5) fail("k_factor_out_of_range", `K must be in (0, 0.5]: the neutral axis cannot sit outside the mid-thickness in bending; got ${kFactor}`);
  return { T, R, K };
}

/** One bend's numbers. Pure; throws BendInputError on bad input. */
export function bendGeometry(input) {
  const { T, R, K } = checkSheet(input);
  const A = bendAngleOf(input);
  const t = Math.tan((A * DEG) / 2);
  const BA = A * DEG * (R + K * T);
  const OSSB = t * (R + T);
  const ISSB = t * R;
  return { A, T, R, K, BA, OSSB, ISSB, BD: 2 * OSSB - BA, insideDeduction: 2 * ISSB - BA };
}

/** The validation block every result carries. */
export function validationBlock({ kSource } = {}) {
  return {
    mathematical: {
      status: "checked",
      by: "server/tests/conkay-sheetmetal-bend.test.js",
      what: "flat length equals the length of the bent part's neutral fibre, computed independently by sampling the formed geometry; outside- and inside-dimensioned parts give the same blank; a shop's test bend round-trips to its K",
    },
    publishedReference: {
      status: "not_yet",
      reason: "no published worked example has been read from its source and added to the ConKay benchmark suite yet; a case is added only with values read from the cited source",
    },
    shop: kSource?.kind === "shop_test_bend"
      ? { status: "shop_measured_k", record: kSource.record }
      : { status: "not_confirmed", reason: "the K-factor was entered, not measured on this shop's test bend; bend a test piece and use calibrate-k" },
  };
}

const round = (x, d = 6) => Math.round(x * 10 ** d) / 10 ** d;

/** A single bend with its formulas, units, assumptions and validation. */
export function computeBend(input) {
  const g = bendGeometry(input);
  const units = typeof input.units === "string" && input.units ? input.units : "length unit as entered";
  return {
    inputs: { thickness: g.T, insideRadius: g.R, kFactor: g.K, bendAngleDeg: g.A, ...(input.includedAngleDeg !== undefined ? { includedAngleDeg: num(input.includedAngleDeg) } : {}), units },
    results: { bendAllowance: round(g.BA), outsideSetback: round(g.OSSB), insideSetback: round(g.ISSB), bendDeduction: round(g.BD) },
    formulas: { bendAllowance: BEND_FORMULAS.bendAllowance, outsideSetback: BEND_FORMULAS.outsideSetback, insideSetback: BEND_FORMULAS.insideSetback, bendDeduction: BEND_FORMULAS.bendDeduction },
    units,
    assumptions: [...BEND_ASSUMPTIONS],
    kSource: input.kSource ?? { kind: "entered" },
    validation: validationBlock({ kSource: input.kSource }),
  };
}

/**
 * The flat pattern of a part: flanges and the bends between them.
 * input: { thickness, units, width?, dimensionedTo: "outside" | "inside",
 *          flanges: [len, ...] (n+1), bends: [{ bendAngleDeg | includedAngleDeg, insideRadius, kFactor }] (n),
 *          kSource? }
 * Each bend may omit insideRadius / kFactor to use the part's top-level ones.
 * Returns the blank length (and size with width), the straight length of each
 * flat, the bend-line positions measured from the blank's first edge, and per-bend numbers.
 */
export function flatPattern(input) {
  const flanges = Array.isArray(input?.flanges) ? input.flanges.map(num) : null;
  const bends = Array.isArray(input?.bends) ? input.bends : null;
  if (!flanges || !bends) fail("part_required", "give flanges: [length, …] and bends: [{ bendAngleDeg, insideRadius?, kFactor? }, …], one bend between each pair of flanges");
  if (flanges.length !== bends.length + 1) fail("flanges_bends_mismatch", `a part with ${bends.length} bend(s) has ${bends.length + 1} flanges; got ${flanges.length}`);
  if (flanges.some((f) => !Number.isFinite(f) || f <= 0)) fail("flange_length", "every flange length must be a positive number");
  const dim = input.dimensionedTo;
  if (dim !== "outside" && dim !== "inside") fail("dimension_basis_required", 'say whether the flange lengths are to the outside or inside mold lines: dimensionedTo "outside" | "inside"');
  const units = typeof input.units === "string" && input.units ? input.units : "length unit as entered";

  const g = bends.map((b) => bendGeometry({ thickness: input.thickness, insideRadius: b.insideRadius ?? input.insideRadius, kFactor: b.kFactor ?? input.kFactor, ...b }));
  // Setback from each mold-line corner to the tangent line, on the basis used.
  const setback = (x) => (dim === "outside" ? x.OSSB : x.ISSB);
  const straights = flanges.map((f, i) => f - (i > 0 ? setback(g[i - 1]) : 0) - (i < g.length ? setback(g[i]) : 0));
  const tooShort = straights.map((s, i) => (s < 0 ? i : -1)).filter((i) => i >= 0);
  if (tooShort.length) fail("flange_shorter_than_setback", `flange ${tooShort.map((i) => i + 1).join(", ")} is shorter than its bend setback(s): it cannot be formed at this radius and angle`);
  const length = straights.reduce((s, x) => s + x, 0) + g.reduce((s, x) => s + x.BA, 0);

  // Bend lines: the start and end tangent of each bend along the blank, and its centre line.
  const bendLines = [];
  let at = 0;
  for (let i = 0; i < g.length; i++) {
    at += straights[i];
    bendLines.push({ bend: i + 1, start: round(at), centre: round(at + g[i].BA / 2), end: round(at + g[i].BA) });
    at += g[i].BA;
  }
  const width = input.width === undefined ? null : num(input.width);
  if (width !== null && (!Number.isFinite(width) || width <= 0)) fail("width", "width must be a positive number");
  const kSource = input.kSource ?? { kind: "entered" };
  return {
    inputs: { thickness: g[0]?.T ?? num(input.thickness), dimensionedTo: dim, flanges, bends: g.map((x) => ({ bendAngleDeg: x.A, insideRadius: x.R, kFactor: x.K })), width, units },
    results: {
      blankLength: round(length),
      ...(width !== null ? { blank: { length: round(length), width: round(width), area: round(length * width) } } : {}),
      flats: straights.map((x) => round(x)),
      bendLines,
      bends: g.map((x, i) => ({ bend: i + 1, bendAllowance: round(x.BA), outsideSetback: round(x.OSSB), insideSetback: round(x.ISSB), bendDeduction: round(x.BD) })),
    },
    formulas: { ...BEND_FORMULAS, used: dim === "outside" ? BEND_FORMULAS.flatFromOutside : BEND_FORMULAS.flatFromInside },
    units,
    assumptions: [...BEND_ASSUMPTIONS, `flange lengths are measured to the ${dim} mold lines`],
    kSource,
    validation: validationBlock({ kSource }),
  };
}

/**
 * A shop's K-factor from one test bend: two flanges a and b, measured to the
 * outside mold lines after forming, and the measured length L of the blank
 * they were bent from (same material, thickness, tooling, radius and angle).
 *   BD_measured = a + b − L,  BA = 2·OSSB − BD_measured,  K = (BA/(A·π/180) − R)/T
 */
export function kFromTestBend(input) {
  const T = num(input?.thickness), R = num(input?.insideRadius);
  if (!Number.isFinite(T) || T <= 0) fail("thickness_required", "thickness must be a positive number");
  if (!Number.isFinite(R) || R < 0) fail("radius_required", "insideRadius (as formed, measured) must be zero or positive");
  const A = bendAngleOf(input);
  const a = num(input.flangeA), b = num(input.flangeB), L = num(input.blankLength);
  if (![a, b, L].every((x) => Number.isFinite(x) && x > 0)) fail("measurements_required", "give flangeA and flangeB (outside, after bending) and blankLength (before bending), all positive");
  const OSSB = Math.tan((A * DEG) / 2) * (R + T);
  const BD = a + b - L;
  const BA = 2 * OSSB - BD;
  const K = (BA / (A * DEG) - R) / T;
  if (!(K > 0 && K <= 0.5)) {
    fail("k_out_of_range", `these measurements give K = ${round(K, 4)}, outside (0, 0.5]: re-measure the flanges (outside, after forming), the blank, the formed angle and the inside radius`);
  }
  const units = typeof input.units === "string" && input.units ? input.units : "length unit as entered";
  const record = {
    material: typeof input.material === "string" ? input.material : null,
    thickness: T, insideRadius: R, bendAngleDeg: A, flangeA: a, flangeB: b, blankLength: L, units,
    tooling: typeof input.tooling === "string" ? input.tooling : null,
    measuredBy: typeof input.measuredBy === "string" ? input.measuredBy : null,
    measuredAt: typeof input.measuredAt === "string" ? input.measuredAt : null,
  };
  return {
    inputs: record,
    results: { kFactor: round(K, 4), bendAllowance: round(BA), bendDeduction: round(BD), outsideSetback: round(OSSB) },
    formulas: { kFromTestBend: BEND_FORMULAS.kFromTestBend },
    units,
    assumptions: [
      "the flanges are measured to the outside mold lines after forming, the blank before forming",
      "the formed angle and inside radius are measured on the test piece, not taken from the tooling nominal",
      "the K found applies to this material, thickness, tooling and radius; use it only for the same setup",
    ],
    kSource: { kind: "shop_test_bend", record },
    validation: {
      mathematical: { status: "checked", by: "server/tests/conkay-sheetmetal-bend.test.js", what: "a part computed with K, then measured, gives the same K back" },
      publishedReference: { status: "not_applicable", reason: "this is the shop's own measurement" },
      shop: { status: "shop_measured_k", record },
    },
  };
}
