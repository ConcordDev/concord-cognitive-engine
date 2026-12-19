// Food step 2 (food-walk B1/B2/B3, FIX-005, FIX-food-002): one recipe store. A recipe keeps its
// steps and source; the week plan and the shopping list read the same recipes; it survives a list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lensRun, depthCtx } from "./depth/_harness.js";

const pancakes = {
  title: "TEST Pancakes", servings: 4, prepMin: 10, cookMin: 15, slot: "Breakfast",
  sourceUrl: "https://www.allrecipes.com/recipe/21014/pancakes/",
  ingredients: [{ item: "flour", qty: 2, unit: "cup", aisle: "Baking" }, { item: "milk", qty: 1.5, unit: "cup", aisle: "Dairy" }, "a pinch of salt"],
  steps: ["Whisk the flour and milk.", "1. Heat a pan.", { order: 3, instruction: "Cook 2 minutes each side." }],
};

test("an imported recipe keeps ingredients and steps, and shows in the list", async () => {
  const ctx = await depthCtx("food-s2-a");
  const add = await lensRun("food", "recipe-add", { params: pancakes }, ctx);
  assert.equal(add.ok, true);
  const rec = add.result.recipe;
  assert.deepEqual(rec.steps, ["Whisk the flour and milk.", "Heat a pan.", "Cook 2 minutes each side."]);
  assert.equal(rec.sourceDomain, "allrecipes.com");
  assert.equal(rec.prepMin, 10);
  const list = await lensRun("food", "recipe-list", { params: {} }, ctx);
  const got = list.result.recipes.find((r) => r.id === rec.id);
  assert.equal(got.steps.length, 3);
  assert.equal(got.ingredients.length, 3);
});

test("'a pinch of salt' stays as written, not '1 ea'", async () => {
  const ctx = await depthCtx("food-s2-b");
  const add = await lensRun("food", "recipe-add", { params: pancakes }, ctx);
  const salt = add.result.recipe.ingredients.find((i) => /salt/.test(i.item));
  assert.equal(salt.qty, null);
  assert.equal(salt.raw, "a pinch of salt");
});

test("the week plan and the shopping list read the recipes that were imported", async () => {
  const ctx = await depthCtx("food-s2-c");
  await lensRun("food", "recipe-add", { params: pancakes }, ctx);
  const plan = await lensRun("food", "meal-plan-auto", { params: { startDate: "2026-12-21", days: 1, mealsPerDay: 1 } }, ctx);
  assert.equal(plan.ok, true, plan.error);
  assert.equal(plan.result.meals[0].title, "TEST Pancakes");
  const shop = await lensRun("food", "shopping-list-grouped", { params: { startDate: "2026-12-21", days: 1 } }, ctx);
  const names = JSON.stringify(shop.result);
  assert.match(names, /flour/);
  assert.match(names, /milk/);
});

test("recipe-update edits in place and keeps the id; a blank title is refused", async () => {
  const ctx = await depthCtx("food-s2-d");
  const rec = (await lensRun("food", "recipe-add", { params: pancakes }, ctx)).result.recipe;
  const up = await lensRun("food", "recipe-update", { params: { id: rec.id, steps: "Mix\nCook\nEat", servings: 6 } }, ctx);
  assert.equal(up.result.recipe.id, rec.id);
  assert.deepEqual(up.result.recipe.steps, ["Mix", "Cook", "Eat"]);
  assert.equal(up.result.recipe.servings, 6);
  assert.equal(up.result.recipe.title, "TEST Pancakes");
  assert.equal((await lensRun("food", "recipe-update", { params: { id: rec.id, title: " " } }, ctx)).ok, false);
  assert.equal((await lensRun("food", "recipe-update", { params: { id: "nope", title: "x" } }, ctx)).ok, false);
});

test("a recipe is private to the account that made it", async () => {
  const a = await depthCtx("food-s2-e1"); const b = await depthCtx("food-s2-e2");
  await lensRun("food", "recipe-add", { params: { ...pancakes, title: "TEST Only mine" } }, a);
  const list = await lensRun("food", "recipe-list", { params: {} }, b);
  assert.equal(list.result.recipes.some((r) => r.title === "TEST Only mine"), false);
});
