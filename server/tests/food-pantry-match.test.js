// Food "What can I cook" (product sheet, Cook · use up): pantry-match ranks the caller's own
// recipes by how much of each is already in the caller's own pantry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lensRun, depthCtx } from "./depth/_harness.js";

const iso = (d) => d.toISOString().slice(0, 10);
const inDays = (n) => iso(new Date(Date.now() + n * 86400000));
const add = async (ctx, p) => (await lensRun("food", "recipe-add", { params: p }, ctx)).result.recipe;
const pantry = (ctx, p) => lensRun("food", "pantry-add", { params: { qty: 1, unit: "item", location: "pantry", ...p } }, ctx);

test("ranks by share of ingredients in the pantry; salt, pepper and water are assumed", async () => {
  const ctx = await depthCtx("food-match-a");
  const omelette = await add(ctx, { title: "TEST Omelette", ingredients: [{ item: "eggs", qty: 3, unit: "" }, { item: "butter", qty: 1, unit: "tbsp" }, "salt", { item: "water", qty: 1, unit: "tbsp" }] });
  const curry = await add(ctx, { title: "TEST Curry", ingredients: [{ item: "chickpeas", qty: 1, unit: "can" }, { item: "onion", qty: 1, unit: "" }, { item: "coconut milk", qty: 1, unit: "can" }, { item: "spinach", qty: 100, unit: "g" }] });
  await add(ctx, { title: "TEST Nothing listed", ingredients: ["salt", "pepper"] });
  await pantry(ctx, { itemName: "Eggs" });
  await pantry(ctx, { itemName: "butter" });
  await pantry(ctx, { itemName: "onion" });

  const r = await lensRun("food", "pantry-match", { params: {} }, ctx);
  assert.equal(r.ok, true);
  const [first, second] = r.result.matches;
  assert.equal(first.recipeId, omelette.id);
  assert.equal(first.total, 2);           // eggs + butter; salt and water assumed
  assert.equal(first.matchPct, 100);
  assert.deepEqual(first.missing, []);
  assert.equal(second.recipeId, curry.id);
  assert.equal(second.matchPct, 25);      // 1 of 4: onion
  assert.deepEqual(second.missing, ["chickpeas", "coconut milk", "spinach"]);
  assert.equal(r.result.skipped, 1);      // the recipe with only staples
  assert.equal(r.result.count, 2);
  assert.deepEqual(r.result.staplesAssumed, ["salt", "pepper", "water"]);
});

test("an item past its date does not count as have; one due soon is named as use soon", async () => {
  const ctx = await depthCtx("food-match-b");
  const r1 = await add(ctx, { title: "TEST Yogurt bowl", ingredients: [{ item: "yogurt", qty: 1, unit: "cup" }, { item: "berries", qty: 1, unit: "cup" }] });
  await pantry(ctx, { itemName: "yogurt", expirationDate: inDays(-2) });
  await pantry(ctx, { itemName: "berries", expirationDate: inDays(1) });
  const r = await lensRun("food", "pantry-match", { params: {} }, ctx);
  const m = r.result.matches.find((x) => x.recipeId === r1.id);
  assert.equal(m.matchPct, 50);
  assert.deepEqual(m.expired, ["yogurt"]);
  assert.deepEqual(m.missing, ["yogurt"]);
  assert.deepEqual(m.useSoon, ["berries"]);
});

test("ties on match go to the recipe that uses up more soon-to-expire food", async () => {
  const ctx = await depthCtx("food-match-c");
  await add(ctx, { title: "TEST A", ingredients: [{ item: "rice", qty: 1, unit: "cup" }] });
  const b = await add(ctx, { title: "TEST B", ingredients: [{ item: "cream", qty: 1, unit: "cup" }] });
  await pantry(ctx, { itemName: "rice" });
  await pantry(ctx, { itemName: "cream", expirationDate: inDays(2) });
  const r = await lensRun("food", "pantry-match", { params: {} }, ctx);
  assert.equal(r.result.matches[0].recipeId, b.id);
});

test("only the caller's own recipes and pantry are read", async () => {
  const a = await depthCtx("food-match-owner");
  const b = await depthCtx("food-match-other");
  await add(a, { title: "TEST Mine", ingredients: [{ item: "lentils", qty: 1, unit: "cup" }] });
  await pantry(b, { itemName: "lentils" });
  const ra = await lensRun("food", "pantry-match", { params: {} }, a);
  assert.equal(ra.result.matches[0].matchPct, 0);   // b's pantry does not help a
  const rb = await lensRun("food", "pantry-match", { params: {} }, b);
  assert.equal(rb.result.count, 0);                  // a's recipes are not b's
  assert.equal(rb.result.pantryItems, 1);
});

test("garbage limits fall back to the default and never exceed 100", async () => {
  const ctx = await depthCtx("food-match-d");
  for (let i = 0; i < 3; i++) await add(ctx, { title: `TEST R${i}`, ingredients: [{ item: `thing${i}`, qty: 1, unit: "" }] });
  // NaN, Infinity and "1e999" never reach the handler: the platform's input guard refuses them.
  for (const limit of [NaN, Infinity, "1e999"]) {
    const r = await lensRun("food", "pantry-match", { params: { limit } }, ctx);
    assert.equal(r.ok, false, String(limit));
    assert.equal(r.error, "invalid_input", String(limit));
  }
  for (const limit of [-5, 0, true, "abc"]) {
    const r = await lensRun("food", "pantry-match", { params: { limit } }, ctx);
    assert.equal(r.ok, true, String(limit));
    assert.equal(r.result.matches.length, 3, String(limit));
  }
  const one = await lensRun("food", "pantry-match", { params: { limit: 1 } }, ctx);
  assert.equal(one.result.matches.length, 1);
});
