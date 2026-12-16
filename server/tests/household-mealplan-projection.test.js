// FIX-household planner-display cure — MealPlan DTUs are canonical.
//
// Lead ruling (a), 2026-12-04: MealPlan DTUs in the corpus are the source
// of truth for planned meals; the planner projects them by date+slot;
// STATE.householdLens.meals retires as a source of truth. Legacy
// weekday-only DTUs project by weekday onto the displayed Monday-start
// week; mealType normalizes to slot (snack included). Existing co-state
// meals migrate to MealPlan DTUs, or are named held when a mapping would
// lose date/slot or collide — never silently dropped.

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerHouseholdActions from "../domains/household.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
async function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`household.${name}`);
  assert.ok(fn, `household.${name} not registered`);
  return await fn(ctx, { id: null, data: {}, meta: {} }, params);
}

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const ctxB = { actor: { userId: "user_b" }, userId: "user_b" };

function seedMealPlanArtifact(id, ownerId, data, title = data.recipe || data.name || "Meal") {
  globalThis._concordSTATE.lensArtifacts.set(id, {
    id,
    domain: "household",
    type: "MealPlan",
    ownerId,
    title,
    data,
    meta: { tags: [], status: "planned", visibility: "private" },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    version: 1,
  });
}

function mealArtifacts() {
  return [...globalThis._concordSTATE.lensArtifacts.values()]
    .filter((a) => a.domain === "household" && a.type === "MealPlan");
}

before(() => { registerHouseholdActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { lensArtifacts: new Map(), lensDomainIndex: new Map(), dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});

describe("household meal planner — MealPlan DTU projection", () => {
  it("projects an editor-created weekday-only MealPlan DTU onto the displayed week and aggregates its groceries", async () => {
    seedMealPlanArtifact("lart_editor", "user_a", {
      name: "Taco night", day: "Monday", mealType: "dinner", recipe: "Tacos",
      servings: 4, ingredients: ["beef", "tortilla"], assignedCook: "Sam",
    });

    const list = await call("meal-plan-list", ctxA, { from: "2026-06-01", to: "2026-06-07" });
    assert.equal(list.ok, true);
    assert.equal(list.result.count, 1);
    assert.equal(list.result.meals[0].id, "lart_editor");
    assert.equal(list.result.meals[0].date, "2026-06-01"); // Monday of the displayed week
    assert.equal(list.result.meals[0].slot, "dinner");
    assert.equal(list.result.meals[0].recipe, "Tacos");
    assert.equal(list.result.meals[0].cook, "Sam");

    const grocery = await call("meal-grocery-list", ctxA, { from: "2026-06-01", to: "2026-06-07" });
    assert.equal(grocery.result.mealsCovered, 1);
    assert.deepEqual(grocery.result.list.map((x) => x.name).sort(), ["beef", "tortilla"]);
  });

  it("projects dated DTUs only in their week and normalizes mealType Snack to the snack slot", async () => {
    seedMealPlanArtifact("lart_dated", "user_a", {
      name: "Trail mix", date: "2026-06-03", mealType: "Snack", recipe: "Trail mix",
      servings: 2, ingredients: ["nuts"],
    });

    const inWeek = await call("meal-plan-list", ctxA, { from: "2026-06-01", to: "2026-06-07" });
    assert.equal(inWeek.result.count, 1);
    assert.equal(inWeek.result.meals[0].slot, "snack");
    assert.equal(inWeek.result.meals[0].date, "2026-06-03");

    const otherWeek = await call("meal-plan-list", ctxA, { from: "2026-06-08", to: "2026-06-14" });
    assert.equal(otherWeek.result.count, 0);
  });

  it("meal-plan-set creates a dated MealPlan DTU (not a co-state meal) and re-setting the cell updates it", async () => {
    const set = await call("meal-plan-set", ctxA, {
      date: "2026-06-02", slot: "lunch", recipe: "Soup", ingredients: ["stock"], servings: 3, cook: "Ana",
    });
    assert.equal(set.ok, true);
    assert.equal(mealArtifacts().length, 1);
    const art = mealArtifacts()[0];
    assert.equal(art.data.date, "2026-06-02");
    assert.equal(art.data.slot, "lunch");
    assert.equal(art.data.day, "Tuesday");
    assert.equal(art.data.mealType, "lunch");
    assert.equal(set.result.meal.id, art.id);
    assert.equal(globalThis._concordSTATE.householdLens?.meals?.get("user_a")?.length || 0, 0);

    const reset = await call("meal-plan-set", ctxA, {
      date: "2026-06-02", slot: "lunch", recipe: "Salad", ingredients: ["greens"], servings: 2,
    });
    assert.equal(reset.ok, true);
    assert.equal(mealArtifacts().length, 1);
    assert.equal(mealArtifacts()[0].data.recipe, "Salad");
    assert.equal(mealArtifacts()[0].data.assignedCook, "Ana"); // omitted cook preserves
  });

  it("meal-plan-delete removes the MealPlan DTU and owner scope hides other users' meals", async () => {
    const set = await call("meal-plan-set", ctxA, { date: "2026-06-03", slot: "breakfast", recipe: "Eggs" });
    assert.equal((await call("meal-plan-list", ctxB, {})).result.count, 0);
    const del = await call("meal-plan-delete", ctxA, { id: set.result.meal.id });
    assert.equal(del.ok, true);
    assert.equal(mealArtifacts().length, 0);
    assert.equal((await call("meal-plan-list", ctxA, {})).result.count, 0);
  });

  it("migrates a legacy co-state meal to a MealPlan DTU on first planner read", async () => {
    globalThis._concordSTATE.householdLens = {
      meals: new Map([["user_a", [{
        id: "ml_legacy1", date: "2026-06-04", slot: "dinner", recipe: "Stew",
        ingredients: ["beef", "carrot"], servings: 5, cook: "Ben", createdAt: "2026-01-01T00:00:00.000Z",
      }]]]),
    };

    const list = await call("meal-plan-list", ctxA, { from: "2026-06-01", to: "2026-06-07" });
    assert.equal(list.result.count, 1);
    assert.equal(list.result.meals[0].recipe, "Stew");
    assert.equal(mealArtifacts().length, 1);
    assert.equal(mealArtifacts()[0].data.legacyMealId, "ml_legacy1");
    assert.equal(globalThis._concordSTATE.householdLens.meals.get("user_a").length, 0);
    assert.deepEqual(list.result.migrationHeld, []);
  });

  it("names a colliding co-state meal held instead of dropping or overwriting it", async () => {
    seedMealPlanArtifact("lart_existing", "user_a", {
      name: "Pasta", date: "2026-06-05", slot: "dinner", mealType: "dinner", recipe: "Pasta",
      servings: 2, ingredients: ["pasta"],
    });
    globalThis._concordSTATE.householdLens = {
      meals: new Map([["user_a", [{
        id: "ml_collide", date: "2026-06-05", slot: "dinner", recipe: "Curry",
        ingredients: ["rice"], servings: 2, cook: null, createdAt: "2026-01-01T00:00:00.000Z",
      }]]]),
    };

    const list = await call("meal-plan-list", ctxA, { from: "2026-06-01", to: "2026-06-07" });
    assert.equal(list.result.count, 1);
    assert.equal(list.result.meals[0].recipe, "Pasta");
    assert.equal(mealArtifacts().length, 1);
    assert.equal(list.result.migrationHeld.length, 1);
    assert.equal(list.result.migrationHeld[0].id, "ml_collide");
    assert.equal(list.result.migrationHeld[0].reason, "collision");
    assert.equal(list.result.migrationHeld[0].artifactId, "lart_existing");
    assert.equal(globalThis._concordSTATE.householdLens.meals.get("user_a").length, 1);
  });

  it("names an unmigratable co-state meal held when its slot cannot map", async () => {
    globalThis._concordSTATE.householdLens = {
      meals: new Map([["user_a", [{
        id: "ml_badslot", date: "2026-06-06", slot: "brunch", recipe: "Brunch",
        ingredients: [], servings: 1, cook: null, createdAt: "2026-01-01T00:00:00.000Z",
      }]]]),
    };

    const list = await call("meal-plan-list", ctxA, { from: "2026-06-01", to: "2026-06-07" });
    assert.equal(list.result.count, 0);
    assert.equal(list.result.migrationHeld.length, 1);
    assert.equal(list.result.migrationHeld[0].reason, "invalid_slot");
  });

  it("refuses an ambiguous cell write when two DTUs project to it, and accepts a targeted write by id", async () => {
    seedMealPlanArtifact("lart_one", "user_a", {
      name: "One", date: "2026-06-01", slot: "dinner", recipe: "One", ingredients: [],
    });
    seedMealPlanArtifact("lart_two", "user_a", {
      name: "Two", day: "Monday", mealType: "dinner", recipe: "Two", ingredients: [],
    });

    const list = await call("meal-plan-list", ctxA, { from: "2026-06-01", to: "2026-06-07" });
    assert.equal(list.result.count, 2); // both project; neither is silently overwritten in the read

    const ambiguous = await call("meal-plan-set", ctxA, { date: "2026-06-01", slot: "dinner", recipe: "Three" });
    assert.equal(ambiguous.ok, false);
    assert.match(ambiguous.error, /collision|multiple/i);

    const targeted = await call("meal-plan-set", ctxA, { id: "lart_two", date: "2026-06-01", slot: "dinner", recipe: "Two updated" });
    assert.equal(targeted.ok, true);
    const two = globalThis._concordSTATE.lensArtifacts.get("lart_two");
    assert.equal(two.data.recipe, "Two updated");
    assert.equal(two.data.date, "2026-06-01"); // legacy template materializes its date on planner edit
  });
});
