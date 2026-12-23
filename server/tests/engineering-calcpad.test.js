// The Calc Pad's sheet. Strengths are held to the AISC Manual's own tables, so a
// slip in a formula or a unit fails here before it reaches anyone's beam.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerEngineeringActions from "../domains/engineering.js";
import { SHAPES, axialStrength, momentStrength, sectionOf, shearStrength } from "../lib/compute/beam-sheet.js";
import { steelColumnStrength } from "../lib/compute/engineering-compute.js";

const actions = new Map();
registerEngineeringActions((d, n, h) => actions.set(n, h));
const call = (name, params = {}, userId = "ada") => actions.get(name)({ userId, actor: { userId } }, { data: {} }, params);
beforeEach(() => { globalThis._concordSTATE = {}; });

const BEAM = { shape: "W12x26", spanMm: 6000, support: "simply-supported", material: "steel-a992", pointKn: 50 };
const sheet = (extra = {}) => { const r = call("padCheck", { ...BEAM, ...extra }); assert.equal(r.ok, true, r.error); return r.result; };
const check = (r, id) => r.checks.find((c) => c.id === id);
const near = (got, want, pct, what) => assert.ok(Math.abs(got / want - 1) <= pct / 100, `${what}: got ${got}, expected ${want}`);
const E = 200000, FY = 345, KIP = 4448.2216, KIP_FT = 1355817.9, FT = 304.8;

test("strengths match the AISC Manual (Tables 3-2 and 6-2) for A992", () => {
  // shape: allowable moment kip-ft, Lp ft, Lr ft, allowable shear kips
  const book = { W12x26: [92.8, 5.33, 14.9, 56.1], W18x50: [252, 5.83, 16.9, 128], W8x31: [75.8, 7.18, 24.8, 45.6], W24x76: [499, 6.78, 19.5, 210] };
  for (const [id, [m, lp, lr, v]] of Object.entries(book)) {
    const s = sectionOf(SHAPES.find((x) => x.id === id)), got = momentStrength(s, E, FY, 1), shear = shearStrength(s, E, FY, true);
    near(got.Mn / 1.67 / KIP_FT, m, 2, `${id} moment`); near(got.Lp / FT, lp, 2, `${id} Lp`); near(got.Lr / FT, lr, 2, `${id} Lr`); near(shear.Vn / shear.omega / KIP, v, 1, `${id} shear`);
  }
});

test("every table section weighs what its name says", () => {
  assert.ok(SHAPES.length >= 25);
  for (const s of SHAPES) near(sectionOf(s).A / 645.16 * 3.4, s.lbPerFt, 3, s.id);
});

test("an axial load is checked sideways, where the section is weakest", () => {
  // Before: the strong axis was used and 800 kN read as a comfortable pass at 0.18.
  const r = sheet({ shape: "custom", height: 300, flangeWidth: 150, flangeThickness: 10.7, webThickness: 7.1, axialKn: 800, K: 1 });
  const a = check(r, "axial");
  assert.ok(a.eta > 4, `got ${a.eta}`);
  assert.match(a.note, /weak axis/);
  assert.equal(r.verdict, "FAIL");
  assert.ok(check(r, "combined").eta > a.eta, "bending on top can only make it worse");
  // a stocky section agrees with the shared column formula
  const d = SHAPES.find((x) => x.id === "W8x31"), s = sectionOf(d), KL = 12 * FT;
  const shared = steelColumnStrength({ lengthFt: 12, modulusE: E / 0.00689475729, momentI: s.Iy / 25.4 ** 4, area: s.A / 645.16, yieldKsi: FY / 6.89475729 });
  near(axialStrength(s, d, E, FY, KL).Pn / 1.67 / KIP, shared.allowableKips, 0.1, "W8x31 column");
});

test("a long beam with no side braces is checked for side buckling, and braces help", () => {
  const loose = check(sheet({ pointKn: 60 }), "bending"), braced = check(sheet({ pointKn: 60, braceMm: 1500 }), "bending");
  assert.equal(loose.values.limit, "side buckling");
  assert.equal(loose.values.Lb, 6000); assert.equal(loose.values.braced, false);
  assert.equal(braced.values.limit, "full plastic strength");
  assert.ok(loose.eta > 1.8 * braced.eta);
});

test("the worst check decides, and nothing reads as a pass while one fails", () => {
  const r = sheet({ pointKn: 20, braceMm: 1000, boltDiaIn: 0.75, boltCount: 2, boltGrade: "a325", boltPlanes: "single", boltKn: 200 });
  assert.equal(check(r, "bending").pass, true);
  assert.equal(r.governing, "bolts"); assert.equal(r.verdict, "FAIL");
  near(check(r, "bolts").values.perBolt / KIP, 11.9, 1, "3/4 in A325-N bolt"); // AISC Table 7-1
});

test("textbook, solver and self-weight agree for every way of holding the beam", () => {
  const w = (r) => r.loads.selfKnM + 4, I = (r) => r.section.Ix;
  const want = {
    "simply-supported": [(L, P, q) => P * L / 4 + q * L ** 2 / 8, (L, P, q, EI) => P * L ** 3 / 48 / EI + 5 * q * L ** 4 / 384 / EI],
    cantilever: [(L, P, q) => P * L + q * L ** 2 / 2, (L, P, q, EI) => P * L ** 3 / 3 / EI + q * L ** 4 / 8 / EI],
    fixed: [(L, P, q) => P * L / 8 + q * L ** 2 / 12, (L, P, q, EI) => P * L ** 3 / 192 / EI + q * L ** 4 / 384 / EI],
  };
  for (const [support, [M, d]] of Object.entries(want)) {
    const r = sheet({ support, spreadKnM: 4 });
    near(r.loads.M, M(6000, 50000, w(r)), 0.01, `${support} moment`); near(r.loads.deflection, d(6000, 50000, w(r), E * I(r)), 0.01, `${support} deflection`);
    assert.equal(r.solver.agrees, true, `${support} ${r.solver.differencePct}%`);
    const jump = Math.max(...r.diagram.slice(1).map((p, i) => (p.x === r.diagram[i].x ? r.diagram[i].V - p.V : 0)));
    near(jump + 1, support === "cantilever" ? 1 : 50001, 0.001, `${support} shear steps by the load`);
  }
  near(sheet().loads.selfKnM, 26 * 14.5939 / 1000, 2, "W12x26 weighs 26 lb/ft");
});

test("a metal with no code behind it is never a plain pass", () => {
  const r = sheet({ material: "aluminum-6061-t6" });
  assert.equal(r.verdict, "YIELD_ONLY");
  assert.match(r.notChecked[0] + r.notChecked[1], /Side buckling/);
  assert.match(call("padCheck", { ...BEAM, material: "concrete-30mpa" }).error, /not checked here/);
  assert.match(call("padCheck", { ...BEAM, material: "aluminum-6061-t6", axialKn: 10, K: 1 }).error, /A36 and A992/);
});

test("anything half stated is refused by name, never skipped", () => {
  const no = (extra, field) => { const r = call("padCheck", { ...BEAM, ...extra }); assert.equal(r.ok, false, JSON.stringify(extra)); assert.equal(r.field, field); assert.ok(r.error); };
  no({ axialKn: 100 }, "K"); no({ boltDiaIn: 0.75 }, "boltCount"); no({ boltDiaIn: 0.75, boltCount: 4 }, "boltKn");
  no({ boltDiaIn: 0.75, boltCount: 4, boltKn: 10 }, "boltGrade"); no({ pointKn: "" }, "pointKn"); no({ spanMm: 6 }, "spanMm"); no({ spanMm: 500 }, "spanMm");
  no({ material: "" }, "material"); no({ support: "" }, "support"); no({ shape: "W1x1" }, "shape"); no({ shape: "" }, "shape"); no({ shape: "custom", height: 300 }, "flangeWidth"); no({ pointKn: -5 }, "pointKn"); no({ spanMm: "", material: "", shape: "" }, "spanMm");
  assert.ok(sheet().notChecked.some((x) => /Deflection: you gave no limit/.test(x)));
  assert.equal(check(sheet({ deflectionRatio: 2000 }), "deflection").pass, false);
});

test("the lightest section passes the same sheet, and the one below it does not", () => {
  const ask = { ...BEAM, shape: "", pointKn: 90, braceMm: 2000, deflectionRatio: 360 };
  const r = call("padLightest", ask).result;
  assert.equal(sheet({ ...ask, shape: r.pick.id }).verdict, "PASS");
  assert.equal(sheet({ ...ask, shape: r.lighter[0].id }).verdict, "FAIL");
  const none = call("padLightest", { ...ask, pointKn: 90000 }).result;
  assert.equal(none.pick, null); assert.match(none.reason, /No section/);
  assert.match(call("padLightest", { ...ask, boltDiaIn: 0.5, boltCount: 1, boltGrade: "a307", boltPlanes: "single", boltKn: 5000 }).result.reason, /bolts/);
});

test("sheets are kept per person, and a check is logged only for whoever ran it", () => {
  assert.equal(call("workspace-save", { key: "calcpad.sheets", state: { sheets: [{ id: "a" }] } }).ok, true);
  assert.deepEqual(call("workspace-get", { key: "calcpad.sheets" }).result.state.sheets, [{ id: "a" }]);
  assert.equal(call("workspace-get", { key: "calcpad.sheets" }, "ben").result.state, null);
  sheet();
  assert.equal(call("listSimJobs").result.jobs[0].type, "calc-pad");
  assert.equal(call("listSimJobs", {}, "ben").result.jobs.length, 0);
});
