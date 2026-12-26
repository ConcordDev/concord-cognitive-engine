// Hollow-tube briefs: OD / ID / wall, labels before or after the number,
// innerRadius = radius − wall, and a wall that is not thinner than the
// outer radius is refused.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDesignIntent } from "../lib/conkay/nlp-design-intent.js";

test("90 mm OD, 3 mm wall, 250 mm length is a hollow tube", () => {
  const r = parseDesignIntent("90 mm OD, 3 mm wall, 250 mm length");
  assert.equal(r.ok, true, r.error);
  assert.equal(r.intent.part, "tube");
  assert.equal(r.intent.meshKind, "tube");
  assert.equal(r.intent.spans[0], 0.25);
  assert.equal(r.intent.section.radius, 0.045);
  assert.equal(r.intent.section.innerRadius, 0.042);
});

test("OD, ID, and wall labels parse before and after the number", () => {
  const after = parseDesignIntent("steel tube 90 mm outer diameter, 84 mm inner diameter, 250 mm length");
  assert.equal(after.ok, true, after.error);
  assert.equal(after.intent.section.radius, 0.045);
  assert.equal(after.intent.section.innerRadius, 0.042);

  const before = parseDesignIntent("steel tube OD 90 mm, ID 84 mm, length 250 mm");
  assert.equal(before.ok, true, before.error);
  assert.equal(before.intent.section.radius, 0.045);
  assert.equal(before.intent.section.innerRadius, 0.042);

  const wallBefore = parseDesignIntent("steel tube outer diameter 90 mm, wall thickness 3 mm, span 250 mm");
  assert.equal(wallBefore.ok, true, wallBefore.error);
  assert.equal(wallBefore.intent.section.innerRadius, 0.042);
});

test("wall at least as thick as the outer radius is refused", () => {
  const thick = parseDesignIntent("steel tube 90 mm OD, 45 mm wall, 250 mm length");
  assert.equal(thick.ok, false);
  assert.match(thick.error, /wall/i);
  assert.match(thick.error, /radius/i);

  const thicker = parseDesignIntent("steel tube 90 mm OD, 50 mm wall, 250 mm length");
  assert.equal(thicker.ok, false);
});

test("existing labelled dimensions still parse", () => {
  const beam = parseDesignIntent("simply supported steel I-beam 6m, 5kN midspan");
  assert.equal(beam.ok, true, beam.error);
  assert.equal(beam.intent.spans[0], 6);

  const cyl = parseDesignIntent("aluminum cylinder diameter 80 mm length 1.5 m, 500 N at the tip");
  assert.equal(cyl.ok, true, cyl.error);
  assert.equal(cyl.intent.section.radius, 0.04);
  assert.equal(cyl.intent.spans[0], 1.5);
});
