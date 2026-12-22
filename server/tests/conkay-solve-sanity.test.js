// Lane C pins (audit 2026-12-19): conkay_design.solve honours stated
// width/thickness/span/load/material/support instead of assuming 80x8,
// contradictory specs refuse by name with nothing invented, the beam API
// refuses absurd span/load pairings instead of PASSing SF in the millions,
// and no material default is ever silent.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  parseDesignIntent, solveDesignText, summarizeDesignSolve,
} from "../lib/conkay/nlp-design-intent.js";
import { buildBeamStudy, cleanBeamDims } from "../lib/conkay/beam-study.js";
import { solveBeamStudy, solveBeamSweep } from "../domains/engineering.js";
import registerConkayDesignActions from "../domains/conkay-design.js";

const solve = (t) => summarizeDesignSolve(solveDesignText(t));
const rel = (a, b) => Math.abs(a - b) / Math.abs(b);

describe("stated plate dims are honoured (6 vs 10 mm differ correctly)", () => {
  const plate = (t) => solve(`steel bracket 120 mm long, 60 mm wide, ${t} mm thick, leg 80 mm, 500 N at tip`);
  it("thickness changes stress by (10/6)^2 and deflection by (10/6)^3", () => {
    const a = plate(6), b = plate(10);
    assert.equal(a.ok, true); assert.equal(b.ok, true);
    assert.equal(a.section.thickness, 0.006);
    assert.equal(b.section.thickness, 0.01);
    assert.equal(a.section.width, 0.06);
    assert.ok(rel(a.hand.maxStressPa / b.hand.maxStressPa, (10 / 6) ** 2) < 1e-9);
    assert.ok(rel(a.hand.maxDeflectionM / b.hand.maxDeflectionM, (10 / 6) ** 3) < 1e-9);
    // Textbook: sigma = 6PL/(b t^2), delta = PL^3/(3EI), I = b t^3/12.
    assert.ok(rel(a.hand.maxStressPa, 6 * 500 * 0.12 / (0.06 * 0.006 ** 2)) < 1e-9);
    assert.ok(rel(a.hand.maxDeflectionM, 500 * 0.12 ** 3 / (3 * 200e9 * (0.06 * 0.006 ** 3 / 12))) < 1e-9);
  });
  it("stated dims are echoed; a complete spec invents no defaults", () => {
    const a = plate(6);
    assert.deepEqual(
      [a.stated.spanM, a.stated.widthM, a.stated.thicknessM, a.stated.legHeightM, a.stated.material, a.stated.loadN],
      [0.12, 0.06, 0.006, 0.08, "steel", 500]);
    assert.deepEqual(a.uncitedDefaults, []);
    assert.equal(a.materialAssumed, false);
  });
  it("NxN groups, colon labels and '6 mm plate' phrasings parse to the same plate", () => {
    for (const t of [
      "steel bracket 120x60x6 mm, leg 80 mm, 500 N tip",
      "steel bracket plate 60 mm x 6 mm, arm 120 mm, leg 80 mm, 500 N",
      "steel bracket, plate thickness: 6 mm, width: 60 mm, length: 120 mm, leg 80 mm, 500 N",
      "6 mm steel bracket 60 mm wide 120 mm long, leg 80 mm, 500 N",
    ]) {
      const r = parseDesignIntent(t);
      assert.equal(r.ok, true, `${t}: ${r.error || ""}`);
      assert.equal(r.intent.section.width, 0.06, t);
      assert.equal(r.intent.section.thickness, 0.006, t);
      assert.equal(r.intent.spans[0], 0.12, t);
    }
  });
  it("verify: checker dims = part dims, deflection reported, holes checked or explicitly not-checked", () => {
    const withHoles = solve("steel bracket 120 mm long, 60 mm wide, 6 mm thick, leg 80 mm, 2 holes dia 9 mm, edge distance 18 mm, hole tolerance 0.1 mm, 500 N at tip");
    assert.deepEqual(withHoles.verify.partDimsMm, { length: 120, width: 60, thickness: 6, legHeight: 80 });
    assert.deepEqual(withHoles.verify.checkerDimsMm, withHoles.verify.partDimsMm);
    assert.equal(withHoles.verify.dimsMatch, true);
    assert.ok(Math.abs(withHoles.verify.deflectionMm - 1.333) < 0.001);
    assert.equal(withHoles.verify.holeCheck.status, "checked");
    assert.equal(withHoles.verify.holeCheck.diameterMm, 9);
    assert.equal(withHoles.verify.holeCheck.edgeDistanceStatus, "pass");
    assert.equal(withHoles.verify.holeCheck.toleranceMm, 0.1);
    const bare = plate(6);
    assert.equal(bare.verify.holeCheck.status, "not-checked");
    assert.match(bare.verify.holeCheck.reason, /no hole tolerance or edge-distance/);
    assert.match(bare.verify.deflectionLimitStatus, /not-checked/);
  });
});

describe("contradictory specs refuse by name, nothing invented", () => {
  const cases = [
    ["steel bracket 120 mm long, 60 mm wide, 6 mm thick and 10 mm thick, 500 N", /thickness stated as both 6 mm and 10 mm/],
    ["steel bracket 120 mm long and 200 mm long, 60 mm wide, 6 mm thick, 500 N", /span\/length stated as both 120 mm and 200 mm/],
    ["bracket 50 mm wide, hole 80 mm diameter, 500 N", /hole diameter 80 mm does not fit the 50 mm width/],
    ["concrete steel beam 3 m, 10 kN midspan", /material stated as both/],
    ["cantilever simply supported steel beam 3 m, 10 kN", /support stated as both/],
    ["steel bracket 120 mm long, 60 mm wide, 6 mm thick", null], // no load: labelled assumption, not a refusal
  ];
  for (const [t, re] of cases) {
    it(t, () => {
      const r = solve(t);
      if (!re) {
        assert.equal(r.ok, true);
        assert.ok(r.uncitedDefaults.some((d) => d.field === "load"));
        return;
      }
      assert.equal(r.ok, false, JSON.stringify(r));
      assert.equal(r.code, "contradictory_spec");
      assert.match(r.error, re);
      assert.match(r.error, /no load or material was invented/);
      assert.ok(Array.isArray(r.conflicts) && r.conflicts.length >= 1);
      assert.equal(r.pass, undefined);
    });
  }
  it("bare span number refuses as ambiguous unit", () => {
    const r = solve("steel beam span 3, 5 kN");
    assert.equal(r.ok, false);
    assert.equal(r.code, "ambiguous_unit");
  });
  it("unknown named material refuses with near matches", () => {
    const r = solve("bracket made of unobtainium, 120 mm long, 500 N");
    assert.equal(r.ok, false);
    assert.equal(r.code, "unknown_material");
    assert.match(r.error, /Near matches:/);
  });
});

describe("beam API sanity (mm/N contract kept, absurd refused)", () => {
  const DIMS = { length: 3000, height: 300, flangeWidth: 150, flangeThickness: 15, webThickness: 9 };
  it("length=3 loadN=5 is refused, not PASS SF 13,988,444", () => {
    const r = solveBeamStudy({ dims: { ...DIMS, length: 3 }, loadN: 5 });
    assert.equal(r.ok, false);
    assert.equal(r.code, "absurd_dimension");
    assert.match(r.error, /if you meant 3 m, send 3000/);
  });
  it("tiny load on a structural section is refused as absurd SF", () => {
    const r = solveBeamStudy({ dims: DIMS, loadN: 5, material: "steel-a992" });
    assert.equal(r.ok, false);
    assert.equal(r.code, "absurd_safety_factor");
    assert.match(r.error, /Refused rather than reported as PASS/);
  });
  it("extreme dims and span<2xdepth refuse; sane dims still solve", () => {
    assert.equal(cleanBeamDims({ ...DIMS, height: 9000 }).ok, false);
    assert.equal(cleanBeamDims({ ...DIMS, length: 400 }).ok, false); // < 2*300
    assert.equal(buildBeamStudy({ dims: DIMS, material: { E: 200000, yield: 345 }, loadN: 10000 }).ok, true);
    const ok = solveBeamStudy({ dims: DIMS, loadN: 10000, material: "steel-a992" });
    assert.equal(ok.ok, true);
    assert.equal(ok.result.safetyCheck.pass, true);
  });
  it("text solve with absurd SF withholds the verdict (pass null, flagged)", () => {
    const r = solve("steel beam 3 m span, 5 N, simply supported");
    assert.equal(r.ok, true);
    assert.equal(r.pass, null);
    assert.equal(r.sanity.ok, false);
    assert.match(r.sanity.flags[0], /absurd/);
  });
});

describe("material is never a silent default", () => {
  const DIMS = { length: 3000, height: 300, flangeWidth: 150, flangeThickness: 15, webThickness: 9 };
  it("API: no material -> A992 only as announced assumption", () => {
    const r = solveBeamStudy({ dims: DIMS, loadN: 10000 });
    assert.equal(r.ok, true);
    assert.equal(r.result.material.id, "steel-a992");
    assert.equal(r.result.materialAssumed, true);
    assert.equal(r.result.materialCarried, false);
    assert.match(r.result.materialNote, /not stated; ASTM A992 steel assumed/);
    assert.ok(r.result.warnings.some((w) => /assumed/.test(w)));
  });
  it("API: carried material is used and announced, not replaced by A992", () => {
    const r = solveBeamStudy({ dims: DIMS, loadN: 10000, carriedMaterial: "concrete-30mpa" });
    assert.equal(r.ok, true);
    assert.equal(r.result.material.id, "concrete-30mpa");
    assert.equal(r.result.materialCarried, true);
    assert.equal(r.result.materialAssumed, false);
    assert.match(r.result.materialNote, /carried from the previous study/);
    const flagged = solveBeamStudy({ dims: DIMS, loadN: 10000, material: "concrete-30mpa", materialCarried: true });
    assert.equal(flagged.result.materialCarried, true);
  });
  it("API: explicit material is stated; unknown refuses with near matches", () => {
    const r = solveBeamStudy({ dims: DIMS, loadN: 10000, material: "concrete" });
    assert.equal(r.result.material.id, "concrete-30mpa");
    assert.equal(r.result.materialAssumed, false);
    const bad = solveBeamStudy({ dims: DIMS, loadN: 10000, material: "unobtainium steel" });
    assert.equal(bad.ok, false);
    assert.match(bad.error, /Near matches:/);
  });
  it("sweep carries the same announcement", () => {
    const r = solveBeamSweep({ dims: DIMS, loadN: 10000, param: "length", values: [3000, 4000] });
    assert.equal(r.ok, true);
    assert.equal(r.materialAssumed, true);
    assert.match(r.materialNote, /assumed/);
  });
  it("text solve: unstated material announced; stated is not assumed", () => {
    const assumed = solve("bracket 120 mm long, 60 mm wide, 6 mm thick, 500 N");
    assert.equal(assumed.materialAssumed, true);
    assert.equal(assumed.materialCarried, false);
    assert.match(assumed.materialNote, /not stated/);
    const stated = solve("concrete bracket 120 mm long, 60 mm wide, 6 mm thick, 500 N");
    assert.equal(stated.material, "concrete");
    assert.equal(stated.materialAssumed, false);
  });
});

describe("conkay_design.solve action carries the contract", () => {
  it("contradiction returns code+conflicts; complete spec returns verify+stated", async () => {
    const reg = new Map();
    registerConkayDesignActions((d, n, fn) => reg.set(`${d}.${n}`, fn));
    const bad = await reg.get("conkay_design.solve")({}, null,
      { text: "steel bracket 120 mm long, 60 mm wide, 6 mm thick, 10 mm thick, 500 N" });
    assert.equal(bad.ok, false);
    assert.equal(bad.code, "contradictory_spec");
    assert.ok(bad.conflicts.length >= 1);
    const good = await reg.get("conkay_design.solve")({}, null,
      { text: "steel bracket 120 mm long, 60 mm wide, 6 mm thick, leg 80 mm, 500 N at tip" });
    assert.equal(good.ok, true);
    assert.equal(good.result.verify.dimsMatch, true);
    assert.equal(good.result.stated.thicknessM, 0.006);
    assert.equal(good.result.materialAssumed, false);
  });
});

describe("post-labelled section dims are not spans", () => {
  it("200 mm deep 100 mm flange width parses as section, not contradiction", () => {
    const s = summarizeDesignSolve(solveDesignText("simply supported steel I-beam span 3 m, 5 kN centre load, 200 mm deep 100 mm flange width 10 mm flange thickness 6 mm web thickness, ASTM A36 Structural Steel"));
    assert.equal(s.ok, true, JSON.stringify(s));
    assert.equal(s.stated.flangeWidthM, 0.1);
    assert.equal(s.stated.flangeThicknessM, 0.01);
    assert.equal(s.stated.webThicknessM, 0.006);
  });
});
