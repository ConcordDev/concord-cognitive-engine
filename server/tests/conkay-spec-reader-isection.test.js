// The walk's two I-beam specs read as written: "9 mm web", "150 mm wide
// flanges 15 mm thick" and "100 × 12 mm flanges" are section sizes, never
// a second span (Dec 25 walk: both were refused as contradictory).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDesignIntent } from "../lib/conkay/nlp-design-intent.js";

test("1.2 m I-beam with 150 mm wide flanges 15 mm thick and a 9 mm web", () => {
  const r = parseDesignIntent("Check an I-beam: 1.2 m span, 200 kN point load at midspan, 300 mm deep, 150 mm wide flanges 15 mm thick, 9 mm web, A992 steel");
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.intent.spans, [1.2]);
  const s = r.intent.section;
  assert.equal(s.flangeWidth, 0.15);
  assert.equal(s.flangeThickness, 0.015);
  assert.equal(s.webThickness, 0.009);
  assert.equal(s.height, 0.3);
  // I = 1.062e8 mm^4 by hand (walk dossier).
  assert.ok(Math.abs(s.momentI - 1.0622e-4) < 1e-7);
  assert.equal(r.intent.assumed.section, false);
});

test("100 × 12 mm flanges is flange width × thickness, not span × width", () => {
  const r = parseDesignIntent("I-beam 4 m span, 200 mm deep, 100 × 12 mm flanges, 9 mm web, 20 kN at midspan, steel");
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.intent.spans, [4]);
  assert.equal(r.intent.section.flangeWidth, 0.1);
  assert.equal(r.intent.section.flangeThickness, 0.012);
  assert.equal(r.intent.section.webThickness, 0.009);
});

test("a real second span still contradicts", () => {
  const r = parseDesignIntent("I-beam 4 m span and 6 m long, 20 kN at midspan, steel");
  assert.equal(r.ok, false);
  assert.equal(r.code, "contradictory_spec");
});

test("a UDL beam check returns checked numbers (closed form), no refusal", async () => {
  const { solveDistributedBeam } = await import("../lib/conkay/nlp-design-intent.js");
  const r = solveDistributedBeam("Beam check: 4 m span, 200 mm deep, 100 × 12 mm flanges, 9 mm web, 10 kN/m UDL. Just the numbers, no 3D model");
  assert.equal(r.ok, true);
  // I = (0.1·0.2³ − 0.091·0.176³)/12 = 2.5324e-5 m⁴ by hand.
  assert.ok(Math.abs(r.section.momentIMm4 - 2.5324e7) < 1e4);
  assert.equal(r.maxMomentKNm, 20);                        // w L²/8 = 10·16/8
  assert.ok(Math.abs(r.sigmaMPa - 78.98) < 0.05);          // M c / I
  assert.ok(Math.abs(r.deflectionMm - 6.581) < 0.005);     // 5wL⁴/(384EI)
  assert.equal(r.pass, true);
  assert.ok(r.notChecked.includes("lateral-torsional buckling"));
  assert.ok(r.assumed.some((a) => /Support assumed/.test(a)));
});

test("a cantilever UDL uses w L²/2 and w L⁴/(8 E I); a point load as well is left to the parser", async () => {
  const { solveDistributedBeam } = await import("../lib/conkay/nlp-design-intent.js");
  const r = solveDistributedBeam("steel cantilever I-beam 2 m long, 200 mm deep, 100 × 12 mm flanges, 9 mm web, 5 kN/m");
  assert.equal(r.ok, true);
  assert.equal(r.maxMomentKNm, 10);
  assert.equal(solveDistributedBeam("I-beam 4 m span, 10 kN/m UDL and 5 kN point load at midspan"), null);
  assert.equal(solveDistributedBeam("I-beam 4 m span, 20 kN at midspan"), null);
});
