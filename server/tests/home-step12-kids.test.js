// Home step 12 (dossier 25): a child made without a sex has none, and percentiles say what is missing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lensRun, depthCtx } from "./depth/_harness.js";

test("child created without sex has none; growth says to choose", async () => {
  const ctx = await depthCtx("home-s12");
  const c = (await lensRun("parenting", "child-add", { params: { name: "TEST Kid", birthDate: "2025-06-01" } }, ctx)).result.child;
  assert.equal(c.sex, "");
  await lensRun("parenting", "growth-add", { params: { childId: c.id, weightKg: 9.5, date: "2026-12-01" } }, ctx);
  const g = await lensRun("parenting", "growth-chart", { params: { childId: c.id, metric: "weight" } }, ctx);
  assert.equal(g.result.needsSex, true);
  assert.deepEqual(g.result.curve, []);
  const u = await lensRun("parenting", "child-update", { params: { id: c.id, sex: "girl" } }, ctx);
  assert.equal(u.result.child.sex, "girl");
  const g2 = await lensRun("parenting", "growth-chart", { params: { childId: c.id, metric: "weight" } }, ctx);
  assert.ok(g2.result.curve.length > 0);
});
