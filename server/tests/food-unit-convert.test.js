// Pantry amounts are compared with recipe amounts across units of one family
// (mass or volume); counts like "bottle" are never guessed at.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lensRun, depthCtx } from "./depth/_harness.js";

const pasta = { title: "TEST Unit Pasta", servings: 2, slot: "Dinner",
  ingredients: [{ item: "pasta", qty: 200, unit: "g" }, { item: "olive oil", qty: 2, unit: "tbsp" }, { item: "milk", qty: 2, unit: "cup" }], steps: ["Cook."] };

async function setup(name) {
  const ctx = await depthCtx(name);
  const r = (await lensRun("food", "recipe-add", { params: pasta }, ctx)).result.recipe;
  await lensRun("food", "meal-plan-set", { params: { date: "2027-01-04", slot: "Dinner", recipeId: r.id, servings: 2 } }, ctx);
  return { ctx, r };
}
const list = async (ctx) => (await lensRun("food", "shopping-list-grouped", { params: { startDate: "2027-01-04", days: 1 } }, ctx)).result;
const find = (l, name) => l.byAisle.flatMap((a) => a.items).find((i) => i.name === name);

test("1 lb of pasta covers 200 g; 1 quart of milk covers 2 cups", async () => {
  const { ctx } = await setup("food-unit-a");
  await lensRun("food", "pantry-add", { params: { itemName: "pasta", qty: 1, unit: "lb" } }, ctx);
  await lensRun("food", "pantry-add", { params: { itemName: "milk", qty: 1, unit: "quart" } }, ctx);
  const l = await list(ctx);
  assert.equal(find(l, "pasta").status, "have");
  assert.match(find(l, "pasta").pantryNote, /1 lb \(453\.59 g\)/);
  assert.equal(find(l, "milk").status, "have");
});

test("short across units buys the difference in the recipe's unit", async () => {
  const { ctx } = await setup("food-unit-b");
  await lensRun("food", "pantry-add", { params: { itemName: "pasta", qty: 4, unit: "oz" } }, ctx); // 113.4 g
  const it = find(await list(ctx), "pasta");
  assert.equal(it.status, "buy");
  assert.equal(it.qty, 86.6); // 200 − 113.40 g
  assert.equal(it.unit, "g");
});

test("a bottle can't be compared with tablespoons: marked check, not have, and not counted as bought", async () => {
  const { ctx } = await setup("food-unit-c");
  await lensRun("food", "pantry-add", { params: { itemName: "olive oil", qty: 1, unit: "bottle" } }, ctx);
  const l = await list(ctx);
  const oil = find(l, "olive oil");
  assert.equal(oil.status, "check");
  assert.equal(oil.haveInPantry, false);
  assert.match(oil.pantryNote, /can't be compared/);
  assert.equal(l.toCheck, 1);
  assert.equal(l.totalToBuy + l.alreadyHave + l.toCheck, l.totalItems);
});

test("mass never converts to volume", async () => {
  const { ctx } = await setup("food-unit-d");
  await lensRun("food", "pantry-add", { params: { itemName: "milk", qty: 500, unit: "g" } }, ctx);
  assert.equal(find(await list(ctx), "milk").status, "check");
});

test("cooking takes converted amounts off the pantry and leaves bottles alone", async () => {
  const { ctx, r } = await setup("food-unit-e");
  await lensRun("food", "pantry-add", { params: { itemName: "pasta", qty: 1, unit: "kg" } }, ctx);
  await lensRun("food", "pantry-add", { params: { itemName: "olive oil", qty: 1, unit: "bottle" } }, ctx);
  const c = await lensRun("food", "recipe-cooked", { params: { recipeId: r.id, servings: 2, usePantry: true } }, ctx);
  assert.deepEqual(c.result.pantryUsed, [{ item: "pasta", used: 0.2, left: 0.8, unit: "kg" }]);
});
