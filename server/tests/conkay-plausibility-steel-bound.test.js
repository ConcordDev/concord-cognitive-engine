// Desk note (GB-1664), followed up: the plausibility table's steel bound
// (190-215 GPa) was the typical cluster, not a physical envelope — a real
// austenitic stainless value near 185 GPa would have been rejected as not
// credible before it ever gated a claim. The bound is now 180-220 GPa with
// the fuller citation in the table itself (carbon/alloy 200-210, AISC's
// 200 design value, stainless down to ~180 per ASM, nothing published
// above ~215). Values that are not steel still reject.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPlausibility, plausibilityFor } from "../lib/conkay/knowledge/plausibility.js";

test("the steel bound is 180-220 with its citation in the table", () => {
  const b = plausibilityFor("youngs_modulus", "steel");
  assert.equal(b.min, 180);
  assert.equal(b.max, 220);
  assert.match(b.citation, /ASM/);
  assert.match(b.citation, /AISC/);
});

test("real steel values the old bound rejected now pass; non-steel still fails", () => {
  assert.equal(checkPlausibility(185, "GPa", "youngs_modulus", "steel").ok, true, "austenitic stainless territory");
  assert.equal(checkPlausibility(200, "GPa", "youngs_modulus", "steel").ok, true);
  assert.equal(checkPlausibility(218, "GPa", "youngs_modulus", "steel").ok, true);
  assert.equal(checkPlausibility(175, "GPa", "youngs_modulus", "steel").ok, false);
  assert.equal(checkPlausibility(225, "GPa", "youngs_modulus", "steel").ok, false);
  assert.equal(checkPlausibility(69, "GPa", "youngs_modulus", "steel").ok, false, "aluminium is not steel");
  assert.equal(checkPlausibility(400, "GPa", "youngs_modulus", "steel").ok, false, "tungsten is not steel");
});
