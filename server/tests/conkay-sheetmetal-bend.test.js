// tests/conkay-sheetmetal-bend.test.js
//
// Level 1 (mathematical) validation of the bend engine. The expected values
// here are NOT computed with the bend-allowance / setback formulas the engine
// uses. Each part is built as formed geometry from first principles: the
// neutral fibre is walked as straight segments and circular arcs (sampled
// point by point), and the outside / inside mold-line flange lengths are found
// by intersecting the extended flat surfaces. The engine is then given only
// those mold-line lengths and must return a blank as long as the sampled
// neutral fibre (the fibre that keeps its length when the sheet bends).
//
// What this does NOT show: that a K-factor matches any real material or press
// brake (that is the shop level, calibrate-k), or that results match a
// published worked example (level 2: not yet; no case has been read from its
// source). Run:
//   NODE_ENV=test node --test --import=./tests/preload/no-egress.mjs tests/conkay-sheetmetal-bend.test.js
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { computeBend, flatPattern, kFromTestBend, bendGeometry, BendInputError } from "../lib/conkay/sheetmetal/bend.js";
import registerConkaySheetmetalActions from "../domains/conkay-sheetmetal.js";

const DEG = Math.PI / 180;

/**
 * The formed part, independently: straights s[i] (flat lengths, equal on every
 * surface) and left-hand bends { A (deg), R } of a sheet T thick whose neutral
 * fibre sits K·T from the inside (left) surface. Returns the sampled neutral
 * fibre length and the flange lengths to the outside and inside mold lines.
 */
function formedPart({ T, K, straights, bends, samples = 20000 }) {
  let p = [0, 0], h = 0; // neutral fibre point and heading (radians)
  const fibre = [p];
  const lines = []; // per straight: its neutral start/end and heading
  const left = (ang) => [-Math.sin(ang), Math.cos(ang)];
  for (let i = 0; i < straights.length; i++) {
    const start = p;
    p = [p[0] + straights[i] * Math.cos(h), p[1] + straights[i] * Math.sin(h)];
    fibre.push(p);
    lines.push({ start, end: p, h });
    if (i < bends.length) {
      const { A, R } = bends[i];
      const rn = R + K * T; // neutral radius
      const n = left(h);
      const c = [p[0] + n[0] * rn, p[1] + n[1] * rn];
      const a0 = Math.atan2(p[1] - c[1], p[0] - c[0]);
      for (let k = 1; k <= samples; k++) {
        const a = a0 + (A * DEG * k) / samples;
        fibre.push([c[0] + rn * Math.cos(a), c[1] + rn * Math.sin(a)]);
      }
      p = fibre[fibre.length - 1];
      h += A * DEG;
    }
  }
  let neutral = 0;
  for (let i = 1; i < fibre.length; i++) neutral += Math.hypot(fibre[i][0] - fibre[i - 1][0], fibre[i][1] - fibre[i - 1][1]);
  // A surface line: the straight's neutral line shifted `off` along its left normal.
  const surf = (ln, off) => { const n = left(ln.h); return { a: [ln.start[0] + n[0] * off, ln.start[1] + n[1] * off], b: [ln.end[0] + n[0] * off, ln.end[1] + n[1] * off], d: [Math.cos(ln.h), Math.sin(ln.h)] }; };
  const meet = (l1, l2) => { // intersection of two infinite lines
    const [x1, y1] = l1.a, [dx1, dy1] = l1.d, [x2, y2] = l2.a, [dx2, dy2] = l2.d;
    const den = dx1 * dy2 - dy1 * dx2;
    const t = ((x2 - x1) * dy2 - (y2 - y1) * dx2) / den;
    return [x1 + t * dx1, y1 + t * dy1];
  };
  const moldLengths = (off) => {
    const ls = lines.map((ln) => surf(ln, off));
    const corners = ls.slice(0, -1).map((l, i) => meet(l, ls[i + 1]));
    const pts = [ls[0].a, ...corners, ls[ls.length - 1].b];
    return pts.slice(1).map((q, i) => Math.hypot(q[0] - pts[i][0], q[1] - pts[i][1]));
  };
  return { neutral, outside: moldLengths(-(1 - K) * T), inside: moldLengths(K * T) };
}

const close = (got, want, tolRel, msg) => assert.ok(Math.abs(got - want) <= tolRel * Math.abs(want), `${msg}: got ${got}, want ${want}`);

describe("bend engine: flat length equals the formed part's neutral fibre (independent geometry)", () => {
  const parts = [
    { name: "one 90° bend", T: 0.040, K: 0.45, straights: [1.2, 0.8], bends: [{ A: 90, R: 0.16 }] },
    { name: "U-channel, two 90° bends", T: 0.050, K: 0.33, straights: [0.75, 1.5, 0.75], bends: [{ A: 90, R: 0.125 }, { A: 90, R: 0.125 }] },
    { name: "open 45° bend", T: 1.5, K: 0.4, straights: [40, 60], bends: [{ A: 45, R: 3 }] },
    { name: "closed 135° hem-like bend", T: 0.8, K: 0.5, straights: [30, 25], bends: [{ A: 135, R: 1.6 }] },
    { name: "zero inside radius (sharp)", T: 1.0, K: 0.3, straights: [20, 20], bends: [{ A: 90, R: 0 }] },
    { name: "Z with mixed bends", T: 0.0598, K: 0.42, straights: [1, 2, 1.5], bends: [{ A: 60, R: 0.0625 }, { A: 120, R: 0.25 }] },
  ];
  for (const part of parts) {
    it(part.name, () => {
      const g = formedPart(part);
      const bends = part.bends.map((b) => ({ bendAngleDeg: b.A, insideRadius: b.R }));
      const out = flatPattern({ thickness: part.T, kFactor: part.K, dimensionedTo: "outside", flanges: g.outside, bends });
      const ins = flatPattern({ thickness: part.T, kFactor: part.K, dimensionedTo: "inside", flanges: g.inside, bends });
      close(out.results.blankLength, g.neutral, 1e-6, "outside-dimensioned blank");
      close(ins.results.blankLength, g.neutral, 1e-6, "inside-dimensioned blank");
      // The flats are the straights, on either basis.
      out.results.flats.forEach((f, i) => close(f, part.straights[i], 1e-6, `flat ${i + 1}`));
      // The last bend line ends where the last flat begins.
      const last = out.results.bendLines.at(-1);
      close(out.results.blankLength - last.end, part.straights.at(-1), 1e-6, "last bend line");
    });
  }
});

describe("bend engine: one bend, its terms and its record", () => {
  it("an included angle is the same bend as its supplement", () => {
    const a = bendGeometry({ thickness: 1, insideRadius: 2, kFactor: 0.4, bendAngleDeg: 45 });
    const b = bendGeometry({ thickness: 1, insideRadius: 2, kFactor: 0.4, includedAngleDeg: 135 });
    assert.equal(a.BA, b.BA);
    assert.equal(a.BD, b.BD);
  });

  it("every result shows inputs, formulas, units, assumptions and where its validation stands", () => {
    const r = computeBend({ thickness: 0.04, insideRadius: 0.16, kFactor: 0.45, bendAngleDeg: 90, units: "in" });
    assert.deepEqual(r.inputs, { thickness: 0.04, insideRadius: 0.16, kFactor: 0.45, bendAngleDeg: 90, units: "in" });
    assert.equal(r.units, "in");
    assert.match(r.formulas.bendAllowance, /BA = A·π\/180 · \(R \+ K·T\)/);
    assert.ok(r.assumptions.some((a) => /springback is not modelled/.test(a)));
    assert.equal(r.validation.mathematical.status, "checked");
    assert.equal(r.validation.publishedReference.status, "not_yet", "never claimed without a case read from its source");
    assert.equal(r.validation.shop.status, "not_confirmed", "an entered K is not a shop measurement");
  });

  it("refuses rather than guesses: no K, a bad K, no angle, both angles, a flange shorter than its setback", () => {
    const code = (fn) => { try { fn(); } catch (e) { assert.ok(e instanceof BendInputError); return e.code; } return null; };
    assert.equal(code(() => computeBend({ thickness: 1, insideRadius: 1, bendAngleDeg: 90 })), "k_factor_required");
    assert.equal(code(() => computeBend({ thickness: 1, insideRadius: 1, kFactor: 0.7, bendAngleDeg: 90 })), "k_factor_out_of_range");
    assert.equal(code(() => computeBend({ thickness: 1, insideRadius: 1, kFactor: 0.4 })), "angle_required");
    assert.equal(code(() => computeBend({ thickness: 1, insideRadius: 1, kFactor: 0.4, bendAngleDeg: 90, includedAngleDeg: 90 })), "ambiguous_angle");
    assert.equal(code(() => computeBend({ thickness: 1, insideRadius: 1, kFactor: 0.4, bendAngleDeg: 180 })), "angle_out_of_range");
    assert.equal(code(() => flatPattern({ thickness: 1, kFactor: 0.4, insideRadius: 5, dimensionedTo: "outside", flanges: [3, 20], bends: [{ bendAngleDeg: 90 }] })), "flange_shorter_than_setback");
    assert.equal(code(() => flatPattern({ thickness: 1, kFactor: 0.4, insideRadius: 1, flanges: [10, 20], bends: [{ bendAngleDeg: 90 }] })), "dimension_basis_required");
    assert.equal(code(() => flatPattern({ thickness: 1, kFactor: 0.4, insideRadius: 1, dimensionedTo: "outside", flanges: [10, 20, 30], bends: [{ bendAngleDeg: 90 }] })), "flanges_bends_mismatch");
  });

  it("gives the blank size when the width is known", () => {
    const r = flatPattern({ thickness: 1, kFactor: 0.4, insideRadius: 1, dimensionedTo: "outside", width: 50, units: "mm", flanges: [20, 30], bends: [{ bendAngleDeg: 90 }] });
    assert.equal(r.results.blank.width, 50);
    close(r.results.blank.area, r.results.blankLength * 50, 1e-6, "area");
    assert.ok(r.assumptions.includes("flange lengths are measured to the outside mold lines"));
  });
});

describe("shop level: K from a measured test bend", () => {
  it("a part made with K, then measured, gives the same K back, and results using it say so", () => {
    const T = 0.0598, R = 0.0625, K = 0.43, a = 1.5, b = 2.0;
    const part = flatPattern({ thickness: T, kFactor: K, insideRadius: R, dimensionedTo: "outside", flanges: [a, b], bends: [{ bendAngleDeg: 90 }] });
    const cal = kFromTestBend({ thickness: T, insideRadius: R, bendAngleDeg: 90, flangeA: a, flangeB: b, blankLength: part.results.blankLength, units: "in", material: "galvanized steel", measuredBy: "shop lead" });
    close(cal.results.kFactor, K, 1e-3, "K back");
    assert.equal(cal.validation.shop.status, "shop_measured_k");
    const used = computeBend({ thickness: T, insideRadius: R, bendAngleDeg: 90, kFactor: cal.results.kFactor, kSource: cal.kSource });
    assert.equal(used.validation.shop.status, "shop_measured_k");
    assert.equal(used.validation.shop.record.material, "galvanized steel");
  });

  it("measurements that imply an impossible K are refused with what to re-measure", () => {
    assert.throws(() => kFromTestBend({ thickness: 1, insideRadius: 1, bendAngleDeg: 90, flangeA: 20, flangeB: 20, blankLength: 45 }), (e) => e.code === "k_out_of_range" && /re-measure/.test(e.message));
  });
});

describe("conkay_sheetmetal macros", () => {
  const actions = new Map();
  registerConkaySheetmetalActions((domain, name, fn) => actions.set(`${domain}.${name}`, fn));
  it("registers bend, flat-pattern and calibrate-k", () => {
    assert.deepEqual([...actions.keys()].sort(), ["conkay_sheetmetal.bend", "conkay_sheetmetal.calibrate-k", "conkay_sheetmetal.flat-pattern"]);
  });
  it("answers with the result, or a refusal with its code and reason", () => {
    const ok = actions.get("conkay_sheetmetal.flat-pattern")({}, null, { thickness: 1, kFactor: 0.4, insideRadius: 1, dimensionedTo: "outside", flanges: [20, 30], bends: [{ bendAngleDeg: 90 }] });
    assert.equal(ok.ok, true);
    assert.ok(ok.result.results.blankLength > 0);
    const no = actions.get("conkay_sheetmetal.bend")({}, null, { thickness: 1, insideRadius: 1, bendAngleDeg: 90 });
    assert.equal(no.ok, false);
    assert.equal(no.error, "k_factor_required");
    assert.match(no.message, /does not guess/);
  });
});
