// ConKay HVAC duct takeoff (server/lib/conkay/sheetmetal/duct.js): hand-worked
// cases with the arithmetic written out, the needs a takeoff returns instead
// of guessing (no chart, no class, no allowances), and the shop chart's duct
// construction rows (duct-chart.js via gauge.js#validateTable).
//
// FIXTURE is a made-up chart for the arithmetic: its numbers are not any
// shop's or any standard's values.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ductTakeoff, nestRectangles, developPanel, areaFactor, DuctInputError } from "../lib/conkay/sheetmetal/duct.js";
import { constructionFor } from "../lib/conkay/sheetmetal/duct-chart.js";
import { validateTable, GaugeInputError } from "../lib/conkay/sheetmetal/gauge.js";

const near = (a, b, tol = 1e-4, what = "") => assert.ok(Math.abs(a - b) <= tol, `${what} ${a} ≠ ${b} (±${tol})`);

const FIXTURE = {
  name: "Fixture galvanized chart",
  material: "galvanized steel",
  units: { thickness: "in", weightPerArea: "lb/ft²" },
  source: { kind: "shop", citation: "fixture: not real data" },
  rows: [
    { gauge: "24", thickness: 0.025, weightPerArea: 1.156, minInsideRadius: 0.03, kFactor: 0.44 },
    { gauge: "22", thickness: 0.031, weightPerArea: 1.406, minInsideRadius: 0.03, kFactor: 0.44 },
  ],
  ductConstruction: {
    pressureUnits: "in.wg",
    rows: [
      { shape: "rect", pressureClass: 2, maxSize: 26, gauge: "24", reinforcement: { class: "fixture-B", spacing: 48 } },
      { shape: "rect", pressureClass: 2, maxSize: 60, gauge: "22" },
      { shape: "rect", pressureClass: 3, maxSize: 60, gauge: "22" },
      { shape: "round", pressureClass: 2, maxSize: 24, gauge: "24" },
    ],
  },
};
const TABLE = validateTable(FIXTURE);
const JOB = {
  pressureClass: 2,
  seam: { type: "pittsburgh", pocket: 0.75, flange: 0.25 },
  connector: { type: "slip_drive", endAllowance: 0.5, driveExtra: 2 },
  stock: { width: 48, length: 120 },
  goreAllowance: 0.25,
  vaneSpacing: 3.25,
};
const T = 0.025, R = 0.03, K = 0.44, P = 0.75, F = 0.25, E = 0.5, G = 0.25;
const run = (pieces, job = JOB, table = TABLE) => ductTakeoff({ table, job, pieces });
const one = (piece, job) => { const r = run([piece], job); assert.equal(r.status, "complete", JSON.stringify(r.needs)); return r.pieces[0]; };
const polyArea = (pts) => Math.abs(pts.reduce((s, [x1, y1], i) => { const [x2, y2] = pts[(i + 1) % pts.length]; return s + x1 * y2 - x2 * y1; }, 0)) / 2;

describe("the shop chart's duct construction rows", () => {
  it("are kept by validateTable and read at exactly the job's pressure class, smallest covering size", () => {
    assert.equal(TABLE.ductConstruction.rows.length, 4);
    assert.equal(constructionFor(TABLE, { shape: "rect", pressureClass: 2, size: 24 }).row.gauge, "24");
    assert.equal(constructionFor(TABLE, { shape: "rect", pressureClass: 2, size: 26 }).row.gauge, "24");
    assert.equal(constructionFor(TABLE, { shape: "rect", pressureClass: 2, size: 26.5 }).row.gauge, "22");
    assert.deepEqual(constructionFor(TABLE, { shape: "rect", pressureClass: 4, size: 24 }), { status: "pressure_class_not_in_chart", shape: "rect", pressureClass: 4, available: [2, 3] });
    assert.equal(constructionFor(TABLE, { shape: "rect", pressureClass: 2, size: 61 }).status, "size_beyond_chart");
    assert.equal(constructionFor(TABLE, { shape: "round", pressureClass: 3, size: 12 }).status, "pressure_class_not_in_chart");
  });

  it("refuses a row whose gauge the chart does not list, and a duplicate row", () => {
    const bad = (rows) => assert.throws(() => validateTable({ ...FIXTURE, ductConstruction: { pressureUnits: "in.wg", rows } }), (e) => e instanceof GaugeInputError && e.code === "duct_chart");
    bad([{ shape: "rect", pressureClass: 2, maxSize: 26, gauge: "18" }]);
    bad([{ shape: "rect", pressureClass: 2, maxSize: 26, gauge: "24" }, { shape: "rect", pressureClass: 2, maxSize: 26, gauge: "22" }]);
    bad([{ shape: "oval", pressureClass: 2, maxSize: 26, gauge: "24" }]);
  });
});

describe("hand-worked pieces (gauge 24 from the chart: T = 0.025, R = 0.03, K = 0.44)", () => {
  it("rectangular straight 24 × 12 × 60, two L halves", () => {
    const p = one({ kind: "rect_straight", width: 24, height: 12, length: 60 });
    // BA(90°) = π/2 · (R + K·T) = π/2 · (0.03 + 0.011) = 0.0644026
    const BA = (Math.PI / 2) * (R + K * T);
    near(BA, 0.0644026, 1e-6);
    // inside mold lines: ISSB(90°) = R = 0.03 per bend side → flats 24 − 0.03 = 23.97 and 12 − 0.03 = 11.97
    // blank = 23.97 + 11.97 + 0.0644026 = 36.0044026; across = blank + pocket 0.75 + flange 0.25 = 37.0044026
    // along = 60 + 2 · 0.5 = 61
    const [half] = p.parts;
    assert.equal(half.name, "L-half");
    assert.equal(half.qty, 2);
    near(half.flatPattern.blankLength, 36.0044026, 1e-6);
    near(half.blank.width, 37.0044026, 1e-6);
    assert.equal(half.blank.length, 61);
    near(half.area, 37.0044026 * 61, 1e-4);
    assert.equal(p.gauge.gauge, "24");
    assert.equal(p.gauge.radiusFrom, "chart minInsideRadius");
    // chart reinforcement spacing 48: intermediate members = ⌈60/48⌉ − 1 = 1
    assert.equal(p.reinforcement.class, "fixture-B");
    assert.equal(p.reinforcement.intermediateMembers, 1);
  });

  it("one-piece wrap: three bends on [W, H, W, H]", () => {
    const p = one({ kind: "rect_straight", width: 24, height: 12, length: 60 }, { ...JOB, construction: "one_piece" });
    // flats: 24 − 0.03 = 23.97, 12 − 0.06 = 11.94, 24 − 0.06 = 23.94, 12 − 0.03 = 11.97; + 3 · BA
    const BA = (Math.PI / 2) * (R + K * T);
    near(p.parts[0].flatPattern.blankLength, 23.97 + 11.94 + 23.94 + 11.97 + 3 * BA, 1e-6);
    near(p.parts[0].blank.width, 71.82 + 3 * BA + P + F, 1e-6);
  });

  it("outside sizes are converted to inside by subtracting 2T", () => {
    const p = one({ kind: "rect_straight", width: 24, height: 12, length: 60 }, { ...JOB, sizeBasis: "outside" });
    // 23.95 and 11.95 inside → flats 23.92 + 11.92 + BA
    near(p.parts[0].flatPattern.blankLength, 23.92 + 11.92 + (Math.PI / 2) * (R + K * T), 1e-6);
  });

  it("round straight 18 × 60", () => {
    const p = one({ kind: "round_straight", diameter: 18, length: 60 }, { ...JOB, stock: { width: 60, length: 120 } });
    // C = 4 · BA(90°, R = 9, K_roll 0.5) = 2π · (9 + 0.5 · 0.025) = 2π · 9.0125 = 56.627208
    near(p.parts[0].circumference, 2 * Math.PI * 9.0125, 1e-5);
    near(p.parts[0].blank.width, 2 * Math.PI * 9.0125 + P + F, 1e-5);
    assert.equal(p.parts[0].blank.length, 61);
  });

  it("radius elbow 24 × 12, throat radius 6, 90°", () => {
    const p = one({ kind: "rect_elbow", style: "radius", width: 24, height: 12, throatRadius: 6 });
    const [cheek, heel, throat] = p.parts;
    // cheek: ri = 6 − f = 5.75, ro = 6 + 24 + f = 30.25; area = π/4 · (30.25² − 5.75²) + 2 · 0.5 · (30.25 − 5.75)
    //      = π/4 · 882 + 24.5 = 692.72118 + 24.5 = 717.22118
    near(cheek.area, (Math.PI / 4) * (30.25 ** 2 - 5.75 ** 2) + 24.5, 1e-4);
    near(polyArea(cheek.outline.points), cheek.area, 0.05, "cheek outline vs exact area"); // 90-segment arcs
    assert.equal(cheek.qty, 2);
    // heel: π/2 · (30 + 0.5 · 0.025) + 2 · 0.5 = 47.143525 + 1; throat: π/2 · (6 − 0.025 + 0.0125) + 1 = 10.405143
    near(heel.blank.length, (Math.PI / 2) * 30.0125 + 1, 1e-5);
    near(throat.blank.length, (Math.PI / 2) * 5.9875 + 1, 1e-5);
    assert.equal(heel.blank.width, 12 + 2 * P);
  });

  it("square-throat elbow 24 × 12, 2 in legs, vanes at 3.25", () => {
    const p = one({ kind: "rect_elbow", style: "square_throat", width: 24, height: 12, legIn: 2, legOut: 2 });
    const [cheek, heel, throat] = p.parts;
    // cheek: the 26.75 × 26.75 outline less the 2.25 × 2.25 notch past the outlet leg = 715.5625 − 5.0625 = 710.5
    assert.equal(cheek.area, 710.5);
    assert.equal(polyArea(cheek.outline.points), 710.5);
    // heel: bend engine, flanges [26, 26] to the inside: 25.97 + 25.97 + BA = 52.0044026; + 2e = 53.0044026
    const BA = (Math.PI / 2) * (R + K * T);
    near(heel.flatPattern.blankLength, 51.94 + BA, 1e-6);
    near(heel.blank.length, 51.94 + BA + 1, 1e-6);
    // throat: flanges [2, 2] to the outside: OSSB = R + T = 0.055 → 1.945 · 2 + BA = 3.9544026; + 1
    near(throat.flatPattern.blankLength, 3.89 + BA, 1e-6);
    // vanes: ⌊24√2 / 3.25⌋ = ⌊33.941 / 3.25⌋ = ⌊10.44⌋ = 10, each 12 long; 2 rails of 33.941
    assert.equal(p.vanes.count, 10);
    assert.equal(p.vanes.length, 12);
    near(p.vanes.rails.length, 24 * Math.SQRT2, 1e-5);
  });

  it("gored round elbow 18, 90°, centreline radius 27, 5 gores", () => {
    const p = one({ kind: "round_elbow", diameter: 18, angleDeg: 90, centerlineRadius: 27, gores: 5 });
    const [ends, mids] = p.parts;
    // α = 90 / (5 − 1) = 22.5°, t = tan(11.25°) = 0.198912; r = 9.0125; W = C + p + f = 57.627208
    const t = Math.tan((11.25 * Math.PI) / 180), C = 2 * Math.PI * 9.0125, W = C + P + F;
    assert.equal(ends.qty, 2);
    assert.equal(mids.qty, 3);
    // full gore: area = W · (2t · 27 + 2g) = 57.627208 · 11.241248 = 647.8029; tallest at the heel: 2t · (27 + 9.0125) + 2g
    near(mids.area, W * (2 * t * 27 + 2 * G), 1e-4);
    near(mids.blank.length, 2 * t * 36.0125 + 2 * G, 1e-5);
    // end gore: W · (t · 27 + g + e)
    near(ends.area, W * (t * 27 + G + E), 1e-4);
    // the developed outlines enclose exactly those areas (the cosine term integrates to zero over the circumference)
    near(polyArea(mids.outline.points), mids.area, 1e-3, "full gore outline");
    near(polyArea(ends.outline.points), ends.area, 1e-3, "end gore outline");
  });

  it("concentric transition 24 × 12 → 12 × 12 over 12", () => {
    const p = one({ kind: "rect_transition", from: { width: 24, height: 12 }, to: { width: 12, height: 12 }, length: 12 });
    const bottom = p.parts.find((x) => x.name === "panel-bottom"), right = p.parts.find((x) => x.name === "panel-right");
    // bottom panel: flat trapezoid, (24 + 12)/2 · 12 = 216
    assert.equal(bottom.panel.areaBeforeAllowances, 216);
    // sides: each moves in 6 over 12 → slant height √(12² + 6²) = 13.416408; rectangle 12 × 13.416408
    near(right.panel.height, Math.hypot(12, 6), 1e-6);
    near(right.blank.length, Math.hypot(12, 6) + 2 * E, 1e-5);
    near(right.blank.width, 12 + 2 * F, 1e-6);
    assert.deepEqual(right.panel.cornerTrueLengths, [13.416408, 13.416408]);
  });

  it("a developed panel keeps the true lengths of all four edges", () => {
    // a skewed panel: inlet edge (0,0,0)→(10,0,0), outlet edge (3,4,12)→(9,4,12)
    const dp = developPanel([0, 0, 0], [10, 0, 0], [3, 4, 12], [9, 4, 12]);
    const q = dp.quad, d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    near(d(q[0], q[1]), 10, 1e-9);
    near(d(q[3], q[2]), 6, 1e-9);
    near(d(q[0], q[3]), Math.hypot(3, 4, 12), 1e-9);
    near(d(q[1], q[2]), Math.hypot(1, 4, 12), 1e-9);
  });

  it("rectangle-to-round 24 × 12 → 18 over 18: true lengths and area from the 3D surface", () => {
    const p = one({ kind: "rect_round_transition", from: { width: 24, height: 12 }, toDiameter: 18, length: 18 });
    const [part] = p.parts, dev = part.development;
    // seam: middle of the bottom edge (0, −6, 0) to the circle point above it (0, −9, 18): √(9 + 324) = √333
    near(dev.seamLength, Math.sqrt(333), 1e-5);
    // corner B (12, −6, 0) to that circle point: √(144 + 9 + 324) = √477 = 21.840330
    near(dev.cornerLines.find((c) => c.corner === "B").trueLengths[0], Math.sqrt(477), 1e-5);
    // independent sum of the 3D triangles: 4 corner fans of 6 + 4 flat triangles (bottom split by the seam)
    const n = 6, Q = (k) => { const a = (2 * Math.PI * k) / (4 * n); return [9 * Math.cos(a), 9 * Math.sin(a), 18]; };
    const tri = (a, b, c) => { const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2; };
    const A = [-12, -6, 0], B = [12, -6, 0], Cc = [12, 6, 0], D = [-12, 6, 0];
    let area = 0;
    for (const [corner, k0] of [[B, 3 * n], [Cc, 0], [D, n], [A, 2 * n]]) for (let k = k0; k < k0 + n; k++) area += tri(corner, Q(k), Q(k + 1));
    area += tri(A, B, Q(3 * n)) + tri(B, Cc, Q(0)) + tri(Cc, D, Q(n)) + tri(D, A, Q(2 * n));
    near(dev.triangulatedArea, area, 1e-4);
    // the flat outline encloses the same area: the triangles unfold without overlapping
    near(polyArea(part.outline.points), area, 1e-3);
    // and the rectangle edges keep their lengths in the flat: 12, 12, 24, 12, 12 from seam to seam
    const o = part.outline.points, d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    [12, 12, 24, 12, 12].forEach((L, i) => near(d(o[i], o[i + 1]), L, 1e-4, `rect edge ${i}`));
  });

  it("round offset 12 over 48 with centreline radius 18 elbows", () => {
    const p = one({ kind: "round_offset", diameter: 12, offset: 12, length: 48, centerlineRadius: 18, gores: 3 });
    // β = atan2(48, 24) − acos(36 / √2880) = 63.43495° − 47.86959° = 15.56536°
    near(p.solution.elbowAngleDeg, 15.5654, 1e-4);
    const b = (p.solution.elbowAngleDeg * Math.PI) / 180, S = p.solution.straightLength;
    // closure: across 2R(1 − cos β) + S sin β = 12; along 2R sin β + S cos β = 48
    near(36 * (1 - Math.cos(b)) + S * Math.sin(b), 12, 1e-3);
    near(36 * Math.sin(b) + S * Math.cos(b), 48, 1e-3);
    assert.equal(p.parts.find((x) => x.name === "offset-elbow-end-gore").qty, 4); // two elbows, two end gores each
  });

  it("refuses an offset the elbows cannot make", () => {
    assert.throws(() => run([{ kind: "round_offset", diameter: 12, offset: 40, length: 10, centerlineRadius: 18, gores: 3 }]), (e) => e instanceof DuctInputError && e.code === "offset_infeasible");
  });
});

describe("sheets, weight, scrap and cleats", () => {
  it("nests bounding rectangles in shelves, rotating when that fits", () => {
    // two 37 × 61 L-halves on 48 × 120: 61 along the length, 37 across; 37 + 37 > 48 and 61 + 61 > 120 → 2 sheets
    assert.equal(nestRectangles([{ ref: "a", w: 37, l: 61 }, { ref: "b", w: 37, l: 61 }], { width: 48, length: 120 }).sheets, 2);
    // four 20 × 50: two to a shelf (100 ≤ 120), two shelves (40 ≤ 48) → 1 sheet
    const four = nestRectangles([1, 2, 3, 4].map((i) => ({ ref: `p${i}`, w: 20, l: 50 })), { width: 48, length: 120 });
    assert.equal(four.sheets, 1);
    // a 50 × 130 part fits neither way
    assert.deepEqual(nestRectangles([{ ref: "big", w: 50, l: 130 }], { width: 48, length: 120 }).doesNotFit, ["big"]);
  });

  it("totals for 24 × 12 × 60: 2 sheets, weight from the chart, scrap", () => {
    const r = run([{ kind: "rect_straight", width: 24, height: 12, length: 60 }]);
    const area = 2 * 37.0044026 * 61; // 4514.537
    near(r.totals.partArea, area, 1e-3);
    assert.equal(r.totals.sheets, 2);
    // scrap = 1 − 4514.537 / (2 · 48 · 120) = 60.81 %
    near(r.totals.scrapPercent, (1 - area / 11520) * 100, 0.01);
    // weight = area / 144 · 1.156 lb/ft² (in² → ft²): 36.241 lb of parts; sheets 11520 / 144 · 1.156 = 92.48 lb
    near(r.totals.weight.parts, (area / 144) * 1.156, 1e-3);
    near(r.totals.weight.sheets, 92.48, 1e-6);
    assert.equal(r.totals.weight.units, "lb");
    // cleats: two rectangular ends → 2 S-slips of 24, 2 drives of 12 + 2
    assert.deepEqual([r.cleats.sSlip.count, r.cleats.sSlip.totalLength, r.cleats.drive.count, r.cleats.drive.totalLength], [2, 48, 2, 28]);
  });

  it("area units convert in² → ft² and mm² → m²", () => {
    assert.equal(areaFactor("in", "lb/ft²"), 1 / 144);
    assert.equal(areaFactor("mm", "kg/m²"), 1e-6);
    assert.equal(areaFactor("in", "stones/acre"), null);
  });

  it("a chart without weights still nests; the weight says it is unavailable rather than guessing", () => {
    const noWeight = validateTable({ ...FIXTURE, units: { thickness: "in" }, rows: FIXTURE.rows.map(({ weightPerArea: _w, ...r }) => r) });
    const r = run([{ kind: "rect_straight", width: 24, height: 12, length: 60 }], JOB, noWeight);
    assert.equal(r.status, "complete");
    assert.equal(r.totals.sheets, 2);
    assert.equal(r.totals.weight.unavailable, true);
    assert.equal(r.nesting[0].weight.unavailable, true);
  });
});

describe("needs instead of guesses", () => {
  const piece = [{ kind: "rect_straight", width: 24, height: 12, length: 60 }];

  it("no chart: the chart is the first need and nothing is computed", () => {
    const r = ductTakeoff({ table: null, job: JOB, pieces: piece });
    assert.equal(r.status, "needs_input");
    assert.deepEqual(r.needs.map((n) => n.field), ["chart"]);
    assert.equal(r.pieces, undefined);
    assert.equal(r.totals, undefined);
  });

  it("a gauge chart with no duct construction rows", () => {
    const { ductConstruction: _d, ...plain } = FIXTURE;
    assert.deepEqual(run(piece, JOB, validateTable(plain)).needs.map((n) => n.field), ["chart.ductConstruction"]);
  });

  it("collects every missing job input at once", () => {
    const r = ductTakeoff({ table: TABLE, job: {}, pieces: [...piece, { kind: "rect_elbow", style: "square_throat", width: 24, height: 12 }, { kind: "round_elbow", diameter: 12, angleDeg: 90, centerlineRadius: 18, gores: 5 }] });
    assert.deepEqual(r.needs.map((n) => n.field), ["job.pressureClass", "job.seam", "job.connector", "job.stock", "job.vaneSpacing", "job.goreAllowance"]);
  });

  it("a pressure class the chart does not list names the classes it does", () => {
    const r = run(piece, { ...JOB, pressureClass: 4 });
    assert.equal(r.status, "needs_input");
    assert.equal(r.needs[0].field, "job.pressureClass");
    assert.match(r.needs[0].why, /lists 2, 3 in\.wg/);
  });

  it("a duct larger than the chart covers", () => {
    const r = run([{ kind: "rect_straight", width: 72, height: 12, length: 60 }]);
    assert.match(r.needs[0].why, /covers rect up to 60/);
  });

  it("no K-factor in the chart and none entered", () => {
    const noK = validateTable({ ...FIXTURE, rows: FIXTURE.rows.map(({ kFactor: _k, ...r }) => r) });
    assert.deepEqual(run(piece, JOB, noK).needs.map((n) => n.field), ["job.bend.kFactor"]);
    assert.equal(run(piece, { ...JOB, bend: { kFactor: 0.4 } }, noK).status, "complete");
  });

  it("job units that differ from the chart are refused", () => {
    assert.throws(() => run(piece, { ...JOB, units: "mm" }), (e) => e instanceof DuctInputError && e.code === "units_mismatch");
  });

  it("every complete result lists its inputs, formulas, units, assumptions and how it was checked", () => {
    const r = run(piece);
    assert.ok(r.inputs.job && r.inputs.pieces.length === 1);
    assert.ok(r.pieces[0].formulas.every((f) => typeof f.formula === "string" && f.formula.length > 0));
    assert.deepEqual(r.units, { length: "in", area: "in²", pressure: "in.wg" });
    assert.ok(r.assumptions.some((a) => /not a check that the duct meets any construction standard/.test(a)));
    assert.equal(r.chart.source.citation, "fixture: not real data");
    assert.equal(r.validation.publishedReference.status, "not_yet");
  });
});
