// Food step 1 (food-walk B5, S12): a failed photo identify says so, and a calorie goal has a floor.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lensRun, depthCtx } from "./depth/_harness.js";

test("vision-identify without an image refuses, and never answers with a made-up dish", async () => {
  const ctx = await depthCtx("food-s1-v");
  const r = await lensRun("food", "vision-identify", { params: {} }, ctx);
  assert.equal(r.ok, false);
});

test("a vision failure is ok:false with a message, never ok:true with 0 kcal", async () => {
  const ctx = await depthCtx("food-s1-v2");
  // 1x1 png; no vision brain exists in the test box so the call fails
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  const r = await lensRun("food", "vision-identify", { params: { imageDataUrl: png } }, ctx);
  assert.equal(r.ok, false);
  assert.ok(r.error === "vision_unavailable" || r.error === "vision_no_dish", `got ${r.error}`);
  assert.ok(!r.result?.dish, "no fabricated dish");
});

test("the plate prompt has no example number to anchor on", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../domains/food.js", import.meta.url), "utf8");
  assert.ok(!/estimatedCalories":350/.test(src));
});

test("calorie goal: refused below the floor, warned below the soft floor, saved otherwise", async () => {
  const ctx = await depthCtx("food-s1-g");
  const low = await lensRun("food", "nutrition-goal-set", { params: { calories: 400 } }, ctx);
  assert.equal(low.ok, false);
  assert.equal(low.error, "calorie_goal_too_low");
  assert.match(low.message, /1000 kcal/);
  const none = await lensRun("food", "nutrition-goal-get", { params: {} }, ctx);
  assert.equal(none.result.goal, null);
  const warn = await lensRun("food", "nutrition-goal-set", { params: { calories: 1100 } }, ctx);
  assert.equal(warn.ok, true);
  assert.equal(warn.result.warnings.length, 1);
  const fine = await lensRun("food", "nutrition-goal-set", { params: { calories: 2000, protein_g: 90 } }, ctx);
  assert.equal(fine.result.warnings.length, 0);
  const protOnly = await lensRun("food", "nutrition-goal-set", { params: { protein_g: 80 } }, ctx);
  assert.equal(protOnly.ok, true);
});

test("goals are off by default and can be cleared", async () => {
  const ctx = await depthCtx("food-s1-c");
  assert.equal((await lensRun("food", "nutrition-goal-get", { params: {} }, ctx)).result.goal, null);
  await lensRun("food", "nutrition-goal-set", { params: { calories: 2200 } }, ctx);
  const c = await lensRun("food", "nutrition-goal-clear", { params: {} }, ctx);
  assert.equal(c.result.cleared, true);
  assert.equal((await lensRun("food", "nutrition-goal-get", { params: {} }, ctx)).result.goal, null);
});
