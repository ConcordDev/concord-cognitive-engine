// CK-RS-09 pin: cross-check + plausibility (Sentinel plan SS2.3).
// Plan pins: 1 tier-A + in-bounds -> SOURCED; 2 sources disagreeing
// -> interval + review entry; out of physical bounds -> rejected.
// On the pre-fix tree neither plausibility.js nor research/
// crosscheck.js exists -- the tests below fail there.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { crossCheck, isTierA } from "../lib/conkay/research/crosscheck.js";
import { checkPlausibility, plausibilityFor } from "../lib/conkay/knowledge/plausibility.js";

const cand = (value, sourceId, locator = "loc") => ({ value, unit: "GPa", sourceId, locator });

describe("CK-RS-09 plausibility table", () => {
  it("holds the plan's cited bounds and answers inside/outside/no-opinion", () => {
    assert.deepEqual([plausibilityFor("density", "metal").min, plausibilityFor("density", "metal").max], [0.5, 23]);
    assert.equal(checkPlausibility(2.70, "g/cm3", "density", "metal").ok, true);
    assert.equal(checkPlausibility(30, "g/cm3", "density", "metal").ok, false);
    assert.equal(checkPlausibility(200, "GPa", "youngs_modulus", "steel").ok, true);
    assert.equal(checkPlausibility(69, "GPa", "youngs_modulus", "steel").ok, false, "69 GPa is a metal value, not a steel value");
    assert.equal(checkPlausibility(69, "GPa", "youngs_modulus", "metal").ok, true);
    assert.equal(checkPlausibility(1, "K", "melting_point").ok, null, "no entry is no opinion, never a pass");
    assert.equal(checkPlausibility(2.70, "kg/m3", "density", "metal").ok, null, "a unit the table does not use is no opinion");
  });
});

describe("CK-RS-09 cross-check", () => {
  it("plan pin: one tier-A source in bounds is SOURCED", () => {
    const out = crossCheck([cand(205, "openstax")], { property: "youngs_modulus", materialClass: "steel" });
    assert.equal(out.status, "sourced");
    assert.equal(out.value, 205);
    assert.equal(isTierA("nist_webbook"), true);
    assert.equal(isTierA("web"), false);
  });

  it("two independent sources agreeing within printed precision are SOURCED", () => {
    const out = crossCheck([cand(69, "web", "a"), cand(69.0, "materials_project", "b")], { property: "youngs_modulus", materialClass: "metal" });
    assert.equal(out.status, "sourced");
  });

  it("plan pin: two sources disagreeing -> conflict with the credible interval + a review entry", () => {
    const out = crossCheck([cand(69, "openstax", "a"), cand(72, "web", "b")], { property: "youngs_modulus", materialClass: "metal" });
    assert.equal(out.status, "conflict");
    assert.deepEqual(out.interval, { min: 69, max: 72 });
    assert.equal(out.review.kind, "conflict");
    assert.equal(out.review.decision, "pending_human_review");
  });

  it("plan pin: out of physical bounds is rejected, and an out-of-bounds candidate cannot corroborate", () => {
    const out = crossCheck([cand(900, "openstax")], { property: "youngs_modulus", materialClass: "metal" });
    assert.equal(out.status, "rejected");
    assert.equal(out.reason, "out_of_physical_bounds");
    const mixed = crossCheck([cand(900, "web", "a"), cand(205, "openstax", "b")], { property: "youngs_modulus", materialClass: "steel" });
    assert.equal(mixed.status, "sourced", "the credible tier-A value stands; the impossible one is set aside");
  });

  it("a single non-tier-A source is UNVERIFIED, never quietly sourced", () => {
    const out = crossCheck([cand(69, "web")], { property: "youngs_modulus", materialClass: "metal" });
    assert.equal(out.status, "unverified_single_source");
    const noTable = crossCheck([cand(1200, "openstax")], { property: "melting_point" });
    assert.equal(noTable.status, "unverified_single_source", "tier-A alone, without the table's corroboration, is not sourced");
  });
});
