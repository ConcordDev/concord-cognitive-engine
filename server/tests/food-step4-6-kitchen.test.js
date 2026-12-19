// Food steps 4-6 (food-walk week plan, one pantry + real shopping list, allergens).
import { test } from "node:test";
import assert from "node:assert/strict";
import { lensRun, depthCtx } from "./depth/_harness.js";

const pancakes = { title: "TEST Pancakes", servings: 4, calories: 400, protein: 10, carbs: 60, fat: 12, slot: "Breakfast",
  ingredients: [{ item: "flour", qty: 2, unit: "cup" }, { item: "milk", qty: 1, unit: "cup" }, { item: "peanut butter", qty: 2, unit: "tbsp" }, "a pinch of salt"], steps: ["Mix."] };
const soup = { title: "TEST Soup", servings: 2, calories: 200, protein: 5, carbs: 20, fat: 4, slot: "Dinner",
  ingredients: [{ item: "carrot", qty: 3, unit: "" }, { item: "flour", qty: 1, unit: "cup" }], steps: ["Boil."] };
const add = async (ctx, p) => (await lensRun("food", "recipe-add", { params: p }, ctx)).result.recipe;

test("plan cell: picks that day and meal, shows the recipe title, totals sum from recipes", async () => {
  const ctx = await depthCtx("food-s4-a");
  const p = await add(ctx, pancakes); const s = await add(ctx, soup);
  const set = await lensRun("food", "meal-plan-set", { params: { date: "2026-12-21", slot: "breakfast", recipeId: p.id, servings: 8 } }, ctx);
  assert.equal(set.ok, true);
  assert.equal(set.result.cell.title, "TEST Pancakes");
  assert.equal(set.result.cell.calories, 800); // 400 per 4 servings × 8/4
  await lensRun("food", "meal-plan-set", { params: { date: "2026-12-21", slot: "Dinner", recipeId: s.id, servings: 2 } }, ctx);
  const wk = await lensRun("food", "meal-plan-week", { params: { startDate: "2026-12-21", days: 7 } }, ctx);
  assert.equal(wk.result.cells.length, 2);
  assert.equal(wk.result.totalsByDay["2026-12-21"].calories, 1000);
  // same cell again replaces rather than duplicates
  await lensRun("food", "meal-plan-set", { params: { date: "2026-12-21", slot: "Breakfast", recipeId: s.id, servings: 2 } }, ctx);
  const wk2 = await lensRun("food", "meal-plan-week", { params: { startDate: "2026-12-21", days: 7 } }, ctx);
  assert.equal(wk2.result.cells.length, 2);
  assert.equal(wk2.result.totalsByDay["2026-12-21"].calories, 400);
});

test("plan cell refuses a missing day, slot or recipe, and clearing a blank cell says so", async () => {
  const ctx = await depthCtx("food-s4-b");
  const p = await add(ctx, pancakes);
  assert.equal((await lensRun("food", "meal-plan-set", { params: { slot: "Lunch", recipeId: p.id } }, ctx)).result?.error ?? (await lensRun("food", "meal-plan-set", { params: { slot: "Lunch", recipeId: p.id } }, ctx)).error, "date_required");
  assert.equal((await lensRun("food", "meal-plan-set", { params: { date: "2026-12-21", slot: "Brunch", recipeId: p.id } }, ctx)).error, "slot_required");
  assert.equal((await lensRun("food", "meal-plan-set", { params: { date: "2026-12-21", slot: "Lunch", recipeId: "nope" } }, ctx)).error, "recipe_not_found");
  assert.equal((await lensRun("food", "meal-plan-clear", { params: { date: "2026-12-21", slot: "Lunch" } }, ctx)).error, "cell_not_found");
});

test("shopping list: grouped by aisle, pantry marked, pinch kept as text, ticked items move to the bottom", async () => {
  const ctx = await depthCtx("food-s5-a");
  const p = await add(ctx, pancakes);
  await lensRun("food", "meal-plan-set", { params: { date: "2026-12-21", slot: "Breakfast", recipeId: p.id, servings: 4 } }, ctx);
  await lensRun("food", "pantry-add", { params: { itemName: "flour", qty: 5, unit: "cup" } }, ctx);
  const r = await lensRun("food", "shopping-list-grouped", { params: { startDate: "2026-12-21", days: 7 } }, ctx);
  const all = r.result.byAisle.flatMap((a) => a.items);
  const by = (n) => all.find((i) => i.name === n);
  assert.equal(by("flour").status, "have");
  assert.equal(by("milk").status, "buy");
  assert.equal(by("milk").aisle, "Dairy and eggs");
  const pinch = all.find((i) => /pinch of salt/.test(i.text || i.name));
  assert.equal(pinch.qty, null);
  assert.equal(r.result.alreadyHave, 1);
  await lensRun("food", "shopping-tick", { params: { key: by("milk").key } }, ctx);
  const r2 = await lensRun("food", "shopping-list-grouped", { params: { startDate: "2026-12-21", days: 7 } }, ctx);
  const dairy = r2.result.byAisle.find((a) => a.aisle === "Dairy and eggs").items;
  assert.equal(dairy.find((i) => i.name === "milk").got, true);
});

test("an expired pantry item is flagged replace; a short pantry shows only what is missing", async () => {
  const ctx = await depthCtx("food-s5-b");
  const p = await add(ctx, pancakes);
  await lensRun("food", "meal-plan-set", { params: { date: "2026-12-21", slot: "Breakfast", recipeId: p.id, servings: 4 } }, ctx);
  await lensRun("food", "pantry-add", { params: { itemName: "milk", qty: 1, unit: "cup", expirationDate: "2020-01-01" } }, ctx);
  await lensRun("food", "pantry-add", { params: { itemName: "flour", qty: 0.5, unit: "cup" } }, ctx);
  const r = await lensRun("food", "shopping-list-grouped", { params: { startDate: "2026-12-21", days: 7 } }, ctx);
  const all = r.result.byAisle.flatMap((a) => a.items);
  assert.equal(all.find((i) => i.name === "milk").status, "replace");
  assert.equal(all.find((i) => i.name === "flour").qty, 1.5);
  const pl = await lensRun("food", "pantry-list", { params: {} }, ctx);
  assert.equal(pl.result.items.find((i) => i.itemName === "milk").state, "expired");
});

test("cooking with usePantry subtracts what the recipe used", async () => {
  const ctx = await depthCtx("food-s5-c");
  const p = await add(ctx, pancakes);
  await lensRun("food", "pantry-add", { params: { itemName: "flour", qty: 5, unit: "cup" } }, ctx);
  const c = await lensRun("food", "recipe-cooked", { params: { recipeId: p.id, servings: 4, usePantry: true } }, ctx);
  assert.equal(c.result.pantryUsed[0].left, 3);
  const none = await lensRun("food", "recipe-cooked", { params: { recipeId: p.id, servings: 4 } }, ctx);
  assert.deepEqual(none.result.pantryUsed, []);
});

test("allergens: groundnut matches peanut; flagged recipes are marked and skipped by Plan my week", async () => {
  const ctx = await depthCtx("food-s6-a");
  const p = await add(ctx, { ...pancakes, ingredients: [{ item: "groundnut oil", qty: 1, unit: "tbsp" }] });
  const s = await add(ctx, { ...soup, slot: "Breakfast" });
  const set = await lensRun("food", "household-allergens-set", { params: { allergens: ["Groundnut", "peanut"] } }, ctx);
  assert.deepEqual(set.result.allergens, ["peanut"]);
  const chk = await lensRun("food", "allergen-check", { params: {} }, ctx);
  assert.equal(chk.result.flagged.length, 1);
  assert.equal(chk.result.flagged[0].recipeId, p.id);
  const cell = await lensRun("food", "meal-plan-set", { params: { date: "2026-12-21", slot: "Breakfast", recipeId: p.id } }, ctx);
  assert.equal(cell.result.allergenHits.length, 1);
  const auto = await lensRun("food", "meal-plan-auto", { params: { startDate: "2026-12-22", days: 2, mealsPerDay: 1 } }, ctx);
  assert.equal(auto.ok, true);
  assert.ok(auto.result.meals.every((m) => m.recipeId === s.id));
  assert.equal(auto.result.skippedForAllergen, 1);
});

test("allergens and plans are private to each account", async () => {
  const a = await depthCtx("food-s6-b1"); const b = await depthCtx("food-s6-b2");
  await lensRun("food", "household-allergens-set", { params: { allergens: ["egg"] } }, a);
  assert.deepEqual((await lensRun("food", "household-allergens-get", { params: {} }, b)).result.allergens, []);
});

// ── Step 7: tracking ────────────────────────────────────────────────────────
test("a logged portion count scales the entry; editing portions rescales from one portion; delete removes", async () => {
  const ctx = await depthCtx("food-s7-a");
  const log = await lensRun("food", "nutrition-log", { params: { dish: "Granola bar", calories: 200, macros: { protein_g: 4, carbs_g: 30, fat_g: 7 }, portions: 2, source: "barcode" } }, ctx);
  assert.equal(log.result.entry.calories, 400);
  assert.equal(log.result.entry.macros.protein_g, 8);
  const up = await lensRun("food", "nutrition-entry-update", { params: { id: log.result.entry.id, portions: 0.5 } }, ctx);
  assert.equal(up.result.entry.calories, 100);
  assert.equal(up.result.entry.macros.carbs_g, 15);
  const day = await lensRun("food", "nutrition-day-summary", { params: {} }, ctx);
  assert.equal(day.result.totals.calories, 100);
  const bad = await lensRun("food", "nutrition-entry-update", { params: { id: log.result.entry.id, portions: 0 } }, ctx);
  assert.equal(bad.error, "portions_out_of_range");
  await lensRun("food", "nutrition-entry-delete", { params: { id: log.result.entry.id } }, ctx);
  assert.equal((await lensRun("food", "nutrition-day-summary", { params: {} }, ctx)).result.entryCount, 0);
  assert.equal((await lensRun("food", "nutrition-entry-delete", { params: { id: "nope" } }, ctx)).error, "entry_not_found");
});

test("one account cannot edit another's diary entry", async () => {
  const a = await depthCtx("food-s7-b1"); const b = await depthCtx("food-s7-b2");
  const log = await lensRun("food", "nutrition-log", { params: { dish: "Toast", calories: 90 } }, a);
  assert.equal((await lensRun("food", "nutrition-entry-update", { params: { id: log.result.entry.id, portions: 3 } }, b)).error, "entry_not_found");
});

// ── Step 9: waste report never says "undefined kg" (FIX-food-004) ───────────
test("waste report in pounds gives a null kg total, not undefined; in kg it gives the total", async () => {
  const lb = await lensRun("food", "wasteReport", { data: { wasteLog: [{ item: "Lettuce", quantity: 2, unit: "lb", cost: 4, reason: "spoilage" }] } });
  assert.equal(lb.result.weeklyWasteKg, null);
  assert.equal(lb.result.totalWasteQuantity, 2);
  const kg = await lensRun("food", "wasteReport", { data: { wasteLog: [{ item: "Lettuce", quantity: 2.5, unit: "kg", cost: 4, reason: "spoilage" }] } });
  assert.equal(kg.result.weeklyWasteKg, 2.5);
  const none = await lensRun("food", "wasteReport", { data: { wasteLog: [] } });
  assert.equal(none.result.weeklyWasteKg, 0);
});

test("Plan my week fills the slots it has recipes for and names the ones it left empty", async () => {
  const ctx = await depthCtx("food-s4-c");
  await add(ctx, { ...pancakes, ingredients: [{ item: "flour", qty: 1, unit: "cup" }] });
  await add(ctx, { ...soup });
  const r = await lensRun("food", "meal-plan-auto", { params: { startDate: "2026-12-21", days: 2, mealsPerDay: 3 } }, ctx);
  assert.equal(r.ok, true);
  assert.deepEqual(r.result.emptySlots, ["Lunch"]);
  assert.equal(r.result.meals.length, 4); // 2 days × (Breakfast + Dinner)
  assert.ok(r.result.meals.every((m) => m.slot !== "Lunch"));
  const none = await depthCtx("food-s4-d");
  assert.equal((await lensRun("food", "meal-plan-auto", { params: { days: 1 } }, none)).ok, false);
});
