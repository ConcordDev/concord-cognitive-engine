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
