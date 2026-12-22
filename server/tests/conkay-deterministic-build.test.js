// Deterministic build route + the plate-scale guard.
//
// Live failure pinned here: a 200x100x6 mm bracket with 4x 10 mm holes built
// as 200000x6x100000 mm, 942 t, PASS. Root cause: the planner wrote the
// extrude profile with bare coordinates ([[0,0],[200,0],...]) beside length
// "6 mm"; parseAmount reads a bare number as SI, so 200 became 200 m while
// the thickness stayed 6 mm (volume 120 m3, x 7850 kg/m3 = 942 t). The
// catalogue invited it ("a closed outline, any units").
//
// Fixes pinned: bare nonzero profile/hole coordinates are refused with the
// unit named as missing (0 stays bare; explicit "0.2 m" is how metres are
// written — no repo test/demo/catalogue example used bare nonzero coords),
// and plate/bracket, box and I-beam briefs stated in full build
// deterministically from the brief before the planner, brains off included.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compileProfileShape } from "../lib/conkay/geometry/shapes.js";
import { catalogueText, selectFamilies } from "../lib/conkay/build/catalogue.js";
import { deterministicPlan } from "../lib/conkay/build/deterministic.js";
import { buildFromBrief } from "../lib/conkay/build/index.js";

const massKg = (report, id) => {
  const m = report.masses.find((x) => x.id === id);
  assert.ok(m?.mass, `mass for ${id}: ${JSON.stringify(report.masses)}`);
  const [, v, unit] = /^([\d.]+)\s*(kg|g|lb)$/.exec(m.mass);
  return Number(v) * (unit === "g" ? 1e-3 : unit === "lb" ? 0.45359237 : 1);
};
const sortedExtents = (artifact) => [artifact.extents_mm.x, artifact.extents_mm.y, artifact.extents_mm.z].sort((a, b) => a - b);

// ── the bare-coordinate guard ────────────────────────────────────────────────

test("bare profile coordinates beside a mm thickness are refused, not read as metres", () => {
  // The exact live shape: profile numbers meant as mm, thickness "6 mm".
  const r = compileProfileShape({ shape: "extrude", length: "6 mm",
    profile: [[0, 0], [200, 0], [200, 100], [0, 100]],
    holes: [{ circle: { at: [25, 25], diameter: "10 mm" } }] });
  assert.ok(r.errors, "bare coordinates must not compile");
  assert.match(r.errors.join(" "), /bare coordinate 200 has no unit/);
  assert.match(r.errors.join(" "), /profile points need units/);
  assert.match(r.errors.join(" "), /not read as metres/);
});

test("bare hole coordinates and bare numeric strings are refused too", () => {
  const holeAt = compileProfileShape({ shape: "extrude", length: "6 mm",
    profile: [[0, 0], ["200 mm", 0], ["200 mm", "100 mm"], [0, "100 mm"]],
    holes: [{ circle: { at: [25, "25 mm"], diameter: "10 mm" } }] });
  assert.match(holeAt.errors.join(" "), /holes\[0\]\.circle\.at\[0\]: bare coordinate 25/);
  const asString = compileProfileShape({ shape: "extrude", length: "6 mm",
    profile: [[0, 0], ["200", 0], ["200 mm", "100 mm"], [0, "100 mm"]] });
  assert.ok(asString.errors, "a numeric string is still bare");
});

test("unit-string coordinates compile at the stated size; 0 and explicit metres stay legal", () => {
  const mm = compileProfileShape({ shape: "extrude", length: "6 mm",
    profile: [[0, 0], ["200 mm", 0], ["200 mm", "100 mm"], [0, "100 mm"]],
    holes: [{ circle: { at: ["25 mm", "25 mm"], diameter: "10 mm" } }] });
  assert.ok(!mm.errors, JSON.stringify(mm.errors));
  // (200x100 - pi*5^2) mm2 x 6 mm, in m3
  const expected = (200 * 100 - Math.PI * 25) * 6 * 1e-9;
  assert.ok(Math.abs(mm.geometry.derived.volume - expected) < 1e-12, `${mm.geometry.derived.volume} vs ${expected}`);
  const metres = compileProfileShape({ shape: "extrude", length: "6 mm",
    profile: [[0, 0], ["0.2 m", 0], ["0.2 m", "0.1 m"], [0, "0.1 m"]] });
  assert.ok(!metres.errors, JSON.stringify(metres.errors));
  assert.ok(Math.abs(metres.geometry.derived.volume - 0.2 * 0.1 * 0.006) < 1e-15);
});

test("the catalogue tells the planner profile points need units", () => {
  const text = catalogueText(selectFamilies("a steel bracket plate with holes"));
  assert.match(text, /Profile, hole and revolve points need units/);
  assert.match(text, /bare nonzero coordinate .* is rejected, never read as metres/);
  assert.doesNotMatch(text, /closed outline, any units/);
});

// ── deterministic plate/bracket ──────────────────────────────────────────────

test("brains off: the live bracket brief builds at 200x100x6 mm, ~0.93 kg, holes in the mesh", async () => {
  let chatCalls = 0;
  const chat = async () => { chatCalls++; return { ok: false, error: "brains off" }; };
  const r = await buildFromBrief({
    brief: "steel bracket 200x100x6 mm with 4 holes of 10 mm diameter",
    chat, lookup: null, settle: false,
  });
  assert.equal(r.ok, true, JSON.stringify(r.errors || r.message));
  assert.equal(chatCalls, 0, "the planner/model is never called for a stated bracket");
  assert.equal(r.plan.deterministic, true);
  assert.deepEqual(sortedExtents(r.artifact), [6, 100, 200]);
  // (200x100x6 - 4 x pi x 5^2 x 6) mm3 of A36 at 7850 kg/m3 = 0.927 kg, not 942 t
  const expectedKg = (200 * 100 * 6 - 4 * Math.PI * 25 * 6) * 1e-9 * 7850;
  assert.ok(Math.abs(massKg(r.report, "PLATE") - expectedKg) < 0.005, `${massKg(r.report, "PLATE")} vs ${expectedKg}`);
  const plate = r.ir.nodes.find((n) => n.id === "PLATE");
  assert.equal(plate.material, "steel-a36");
  assert.equal(plate.geometry.holes.length, 4);
  assert.ok(plate.geometry.profile.flat().every((c) => typeof c === "string" && / mm$/.test(c)), "profile points carry units");
  assert.ok(r.artifact.triangleCount > 200, "the holes are in the mesh, not just the IR");
  assert.ok(r.report.computed.some((c) => c.solver === "mass.part"), "mass is computed in the report");
});

test("chat=null also builds; cm/inches and named grades parse with their units", async () => {
  const al = await buildFromBrief({ brief: "aluminum plate 20x10 cm, 6 mm thick, four 10 mm holes", chat: null, lookup: null, settle: false });
  assert.equal(al.ok, true, JSON.stringify(al.errors || al.message));
  assert.deepEqual(sortedExtents(al.artifact), [6, 100, 200]);
  assert.ok(Math.abs(massKg(al.report, "PLATE") - (200 * 100 * 6 - 4 * Math.PI * 25 * 6) * 1e-9 * 2700) < 0.005);
  const a36 = deterministicPlan({ brief: "ASTM A36 plate 8x4x0.25 in with 4 holes of 0.375 in diameter" });
  assert.equal(a36.ok, true);
  assert.equal(a36.ir.nodes.find((n) => n.id === "PLATE").material, "steel-a36");
  assert.match(a36.summary, /8 in x 4 in x 0\.25 in/);
});

// ── deterministic box ────────────────────────────────────────────────────────

test("brains off: an open-top box builds to its outside dimensions with no lid", async () => {
  const r = await buildFromBrief({ brief: "open-top steel box 300x200x150 mm with 3 mm walls", chat: null, lookup: null, settle: false });
  assert.equal(r.ok, true, JSON.stringify(r.errors || r.message));
  assert.deepEqual(sortedExtents(r.artifact), [150, 200, 300]);
  assert.deepEqual(r.artifact.partRanges.map((p) => p.id), ["BOTTOM", "FRONT", "BACK", "LEFT", "RIGHT"]);
  // bottom 300x200x3 + 2 walls 300x3x147 + 2 ends 194x3x147, A36
  const expectedKg = (300 * 200 * 3 + 2 * 300 * 3 * 147 + 2 * 194 * 3 * 147) * 1e-9 * 7850;
  const total = r.report.masses.reduce((s, m) => s + massKg(r.report, m.id), 0);
  assert.ok(Math.abs(total - expectedKg) < 0.01, `${total} vs ${expectedKg}`);
  const closed = deterministicPlan({ brief: "steel box 300x200x150 mm, wall thickness 3 mm, with a lid" });
  assert.equal(closed.ir.nodes.filter((n) => n.kind === "Part").length, 6, "a stated lid is built");
});

// ── deterministic I-beam ─────────────────────────────────────────────────────

test("brains off: an I-beam with span and load is frame-checked at the stated section", async () => {
  const r = await buildFromBrief({
    brief: "steel I-beam 200 mm deep, 100 mm flange width, 8 mm flange thickness, 5 mm web thickness, span 4 m, carrying 10 kN at midspan",
    chat: null, lookup: null, settle: false,
  });
  assert.equal(r.ok, true, JSON.stringify(r.errors || r.message));
  const beam = r.ir.nodes.find((n) => n.id === "BEAM");
  assert.deepEqual(
    [beam.geometry.height, beam.geometry.flangeWidth, beam.geometry.flangeThickness, beam.geometry.webThickness, beam.geometry.length],
    ["200 mm", "100 mm", "8 mm", "5 mm", "4 m"]);
  // A = 2*100*8 + 184*5 = 2520 mm2; x 4 m x 7850 = 79.13 kg
  assert.ok(Math.abs(massKg(r.report, "BEAM") - 2520e-6 * 4 * 7850) < 0.05);
  const frame = r.report.checked.filter((c) => c.solver === "structure.frame");
  assert.ok(frame.length && frame.every((c) => c.pass), JSON.stringify(r.report.checked));
  // hand check: M = PL/4 = 10 kN m; I = (100*200^3 - 95*184^3)/12 mm4; sigma = M c / I
  const I = (100 * 200 ** 3 - 95 * 184 ** 3) / 12 * 1e-12;
  const sigmaMPa = (10000 * 0.1 / I) / 1e6;
  const demandMPa = Number(/^([\d.]+) MPa/.exec(frame[0].demand)[1]);
  assert.ok(Math.abs(demandMPa - sigmaMPa) / sigmaMPa < 0.02, `${demandMPa} vs ${sigmaMPa} MPa`);
  assert.equal(r.report.gaps.length, 0, "no member-length gap for the beam split at its load point");
});

// ── contradictions are refused, nothing invented ─────────────────────────────

test("a thickness stated as both 6 mm and 10 m is refused with the conflict named", async () => {
  let chatCalls = 0;
  const r = await buildFromBrief({
    brief: "steel plate 200x100x6 mm, thickness 10 m, with 4 holes of 10 mm diameter",
    chat: async () => { chatCalls++; return { ok: false, error: "down" }; }, lookup: null, settle: false,
  });
  assert.equal(r.ok, false);
  assert.equal(r.error, "contradictory_spec");
  assert.match(r.message, /thickness is stated as both .*10 m.*6 mm|thickness is stated as both .*6 mm.*10 m/);
  assert.equal(chatCalls, 0, "a contradiction is not handed to the model to paper over");
  assert.equal(r.ir, undefined, "nothing was built");
});

test("a hole wider than the plate is refused, not shrunk to fit", async () => {
  const r = await buildFromBrief({
    brief: "steel plate 200x100x6 mm with 2 holes of 150 mm diameter",
    chat: null, lookup: null, settle: false,
  });
  assert.equal(r.ok, false);
  assert.equal(r.error, "contradictory_spec");
  assert.match(r.message, /hole diameter 150 mm is not smaller than the plate's width 100 mm/);
});

// ── novel / incomplete briefs fall through to the planner unchanged ──────────

test("novel and incomplete briefs are not claimed by the deterministic route", async () => {
  for (const brief of [
    "a dog house for a big dog",
    "a wall shelf 3 ft long that holds 72 lb of books, pine, safety factor 2",
    "steel plate",
    "steel L-bracket 100x100x6 mm with 4 holes of 10 mm",
    "steel I-beam 200 mm deep, span 4 m", // section and load unstated
  ]) assert.equal(deterministicPlan({ brief }), null, brief);
  // and with the brains off they fail honestly through the planner path
  const r = await buildFromBrief({ brief: "a dog house", chat: async () => ({ ok: false, error: "down" }), lookup: null, settle: false });
  assert.equal(r.ok, false);
  assert.equal(r.error, "no_model");
});

test("absurd stated dimensions refuse: 200000 mm plate is not built", async () => {
    const r = await buildFromBrief({ brief: "steel plate 200000 mm long 100 mm wide 6 mm thick", chat: null, lookup: null });
    assert.equal(r.ok, false);
  assert.equal(r.error, "absurd_dimension");
});
