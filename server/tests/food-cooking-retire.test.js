// The old Cooking lens folds into Food: moving recipes + pantry across,
// reading a recipe off a photo, and honest USDA nutrition (no guessed
// weights). Offline: feed transport + vision fetch are stubbed.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { setupFoodFeedTest, teardownFoodFeedTest, res, loadActions } from "./lib/food-feed-test-kit.js";

const ctx = { actor: { userId: "u_cook" } };
let A;
async function call(name, params, c = ctx) { return A.get(`food.${name}`)(c, null, params); }

beforeEach(async () => {
  globalThis._concordSTATE = {};
  A = A || await loadActions("../domains/food.js");
});
afterEach(() => { teardownFoodFeedTest(); delete globalThis._concordSTATE; });

describe("food.cooking-import", () => {
  it("copies Cooking recipes and pantry once, mapping name→item", async () => {
    globalThis._concordSTATE.cookingLens = {
      recipes: new Map([["u_cook", [
        { id: "ck1", title: "Dal", servings: 4, prepMin: 10, cookMin: 30, tags: ["photo-import", "lentils"], steps: ["Rinse", "Simmer"],
          ingredients: [{ name: "red lentils", qty: 200, unit: "g" }, { name: "onion", qty: 1, unit: "" }], notes: "Mum's" },
        { id: "ck2", title: "", ingredients: [] },
      ]]]),
      pantry: new Map([["u_cook", [{ name: "Rice", qty: 2, unit: "kg" }, { name: "salt", qty: null, unit: "" }]]]),
    };
    await call("pantry-add", { itemName: "salt" });
    const peek = await call("cooking-import", { dryRun: true });
    assert.equal(peek.result.waiting, 2);
    assert.equal((await call("recipe-list", {})).result.recipes?.length ?? 0, 0, "dry run saves nothing");

    const r = await call("cooking-import", {});
    assert.equal(r.ok, true);
    assert.deepEqual([r.result.recipesCopied, r.result.recipesSkipped, r.result.pantryCopied, r.result.pantrySkipped], [1, 1, 1, 1]);
    const list = globalThis._concordSTATE.foodLens.recipes.get("u_cook");
    assert.equal(list.length, 1);
    const dal = list[0];
    assert.equal(dal.title, "Dal");
    assert.equal(dal.importedFrom, "ck1");
    assert.deepEqual(dal.ingredients.map((i) => [i.item, i.qty, i.unit]), [["red lentils", 200, "g"], ["onion", 1, "item"]]);
    assert.deepEqual(dal.steps, ["Rinse", "Simmer"]);
    assert.deepEqual(dal.tags, ["lentils"]);
    assert.equal(dal.cookMin, 30);
    const pantry = globalThis._concordSTATE.foodLens.pantry.get("u_cook");
    assert.deepEqual(pantry.map((p) => [p.itemName, p.qty, p.unit]), [["salt", 1, "item"], ["Rice", 2, "kg"]]);

    const again = await call("cooking-import", {});
    assert.equal(again.result.recipesCopied, 0);
    assert.equal(again.result.pantryCopied, 0);
    assert.equal(globalThis._concordSTATE.foodLens.recipes.get("u_cook").length, 1, "never doubled");
  });

  it("with no Cooking data there is nothing waiting", async () => {
    const r = await call("cooking-import", { dryRun: true });
    assert.equal(r.ok, true);
    assert.equal(r.result.waiting, 0);
  });
});

describe("food.recipe-import-photo", () => {
  const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  let realFetch;
  beforeEach(() => { realFetch = globalThis.fetch; });
  afterEach(() => { globalThis.fetch = realFetch; });

  it("returns a preview and saves nothing", async () => {
    globalThis.fetch = async () => new Response(JSON.stringify({ message: { content: 'Here: {"title":"Scones","servings":8,"prepMin":15,"cookMin":12,"ingredients":["2 cup flour","1 tbsp sugar"],"steps":["Mix","Bake"]}' } }), { status: 200 });
    const r = await call("recipe-import-photo", { imageB64: PNG });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.source, "photo");
    assert.equal(r.result.recipe.title, "Scones");
    assert.equal(r.result.recipe.servings, 8);
    assert.deepEqual(r.result.recipe.ingredients[0], { qty: 2, unit: "cup", item: "flour" });
    assert.deepEqual(r.result.recipe.steps.map((s) => s.instruction), ["Mix", "Bake"]);
    assert.equal(globalThis._concordSTATE.foodLens?.recipes?.get?.("u_cook")?.length ?? 0, 0);
  });

  it("says so when the photo has no recipe or the reader is down", async () => {
    globalThis.fetch = async () => new Response(JSON.stringify({ message: { content: "I see a cat." } }), { status: 200 });
    const a = await call("recipe-import-photo", { imageB64: PNG });
    assert.equal(a.ok, false);
    assert.equal(a.error, "no_recipe_found");
    globalThis.fetch = async () => new Response("down", { status: 503 });
    const b = await call("recipe-import-photo", { imageB64: PNG });
    assert.equal(b.ok, false);
    assert.equal(b.error, "photo_reader_unavailable");
    assert.equal((await call("recipe-import-photo", {})).ok, false);
  });

  it("missing servings and times stay unknown, not made up", async () => {
    globalThis.fetch = async () => new Response(JSON.stringify({ message: { content: '{"title":"Toast","ingredients":["1 slice bread"],"steps":["Toast it"]}' } }), { status: 200 });
    const r = await call("recipe-import-photo", { imageB64: PNG });
    assert.equal(r.result.recipe.servings, null);
    assert.equal(r.result.recipe.totalTimeMin, null);
  });
});

describe("food.recipe-nutrition-usda", () => {
  const FOODS = {
    flour: { fdcId: 1, description: "Wheat flour, white", dataType: "SR Legacy", foodNutrients: [
      { nutrientName: "Energy", unitName: "KCAL", value: 364 }, { nutrientName: "Energy", unitName: "kJ", value: 1520 },
      { nutrientName: "Protein", value: 10 }, { nutrientName: "Total lipid (fat)", value: 1 }, { nutrientName: "Carbohydrate, by difference", value: 76 }] },
    milk: { fdcId: 2, description: "Milk, whole", dataType: "SR Legacy", foodNutrients: [
      { nutrientName: "Energy", unitName: "KCAL", value: 61 }, { nutrientName: "Protein", value: 3.2 }, { nutrientName: "Total lipid (fat)", value: 3.3 }, { nutrientName: "Carbohydrate, by difference", value: 4.8 }] },
  };
  async function makeRecipe(ingredients, servings = 2) {
    return (await call("recipe-add", { title: "Pancakes", servings, ingredients })).result.recipe;
  }

  it("weighs mass exactly, volume as water (approx), and does not guess counts", async () => {
    const kit = setupFoodFeedTest((url) => {
      const q = new URL(url).searchParams.get("query") || "";
      const hit = Object.keys(FOODS).find((k) => q.includes(k));
      return res({ foods: hit ? [FOODS[hit]] : [], totalHits: hit ? 1 : 0 });
    });
    const rec = await makeRecipe([
      { item: "flour", qty: 200, unit: "g" },
      { item: "milk", qty: 1, unit: "cup" },
      { item: "eggs", qty: 2, unit: "" },
      { item: "salt", qty: null, unit: "" },
    ]);
    const r = await call("recipe-nutrition-usda", { id: rec.id });
    assert.equal(r.ok, true, JSON.stringify(r));
    const n = r.result.usdaNutrition;
    // flour 200 g → 728 kcal; milk 1 cup = 236.588 ml ≈ 236.588 g → 144.32 kcal
    assert.equal(n.total.kcal, Math.round(728 + 61 * 2.365882365));
    assert.equal(n.perServing.kcal, Math.round((728 + 61 * 2.365882365) / 2));
    assert.equal(n.total.protein, Math.round((20 + 3.2 * 2.365882365) * 100) / 100);
    assert.equal(n.counted, 2);
    assert.equal(n.notCounted, 2);
    assert.equal(n.partial, true);
    assert.equal(n.hasApprox, true);
    const byName = Object.fromEntries(n.lines.map((l) => [l.ingredient, l]));
    assert.equal(byName.flour.approx, false);
    assert.equal(byName.milk.approx, true);
    assert.equal(byName.eggs.counted, false);
    assert.equal(byName.salt.why, "no amount");
    assert.equal(kit.calls.length, 2, "only weighable lines are looked up");
    assert.equal(kit.bareFetch.length, 0);
    const stored = globalThis._concordSTATE.foodLens.recipes.get("u_cook")[0];
    assert.equal(stored.calories, 0, "the cook's own figures are untouched");
    assert.equal(stored.usdaNutrition.total.kcal, n.total.kcal);
  });

  it("an unreachable USDA is an honest failure", async () => {
    setupFoodFeedTest(() => res({ error: "down" }, { status: 503 }));
    const rec = await makeRecipe([{ item: "flour", qty: 100, unit: "g" }]);
    const r = await call("recipe-nutrition-usda", { id: rec.id });
    assert.equal(r.ok, false);
    assert.equal(r.error, "usda_unavailable");
  });

  it("refuses an unknown recipe or one with no ingredients", async () => {
    assert.equal((await call("recipe-nutrition-usda", { id: "nope" })).ok, false);
    const rec = await makeRecipe([]);
    assert.equal((await call("recipe-nutrition-usda", { id: rec.id })).error, "no_ingredients");
  });
});

describe("food.food-recalls", () => {
  const ROWS = [
    { recall_number: "F-0001-2027", product_description: "Organic Peanut Butter, 16 oz jars", reason_for_recall: "Possible Salmonella", recalling_firm: "Acme Foods", classification: "Class I", status: "Ongoing", distribution_pattern: "Nationwide", report_date: "20261210" },
    { recall_number: "F-0002-2027", product_description: "Frozen spinach, 12 oz bag", reason_for_recall: "Listeria", recalling_firm: "Green Co", classification: "Class II", status: "Ongoing", distribution_pattern: "CA, NV", report_date: "20261208" },
  ];

  it("returns FDA recall records and notes pantry names they mention (as a prompt only)", async () => {
    const kit = setupFoodFeedTest((url) => {
      assert.match(url, /^https:\/\/api\.fda\.gov\/food\/enforcement\.json/);
      return res({ meta: { last_updated: "2026-12-17" }, results: ROWS });
    });
    await call("pantry-add", { itemName: "peanut butter" });
    await call("pantry-add", { itemName: "rice" });
    const r = await call("food-recalls", {});
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.recalls.length, 2);
    const [a, b] = r.result.recalls;
    assert.equal(a.id, "F-0001-2027");
    assert.equal(a.reportDate, "2026-12-10");
    assert.equal(a.classification, "Class I");
    assert.deepEqual(a.pantryHits, ["peanut butter"]);
    assert.deepEqual(b.pantryHits, [], "only whole pantry names found in the product text count");
    assert.match(r.result.source, /FDA/);
    assert.equal(kit.bareFetch.length, 0);
  });

  it("an unreachable feed is an honest failure; 'no matches' is an empty list", async () => {
    setupFoodFeedTest(() => res({ error: "x" }, { status: 503 }));
    const r = await call("food-recalls", {});
    assert.equal(r.ok, false);
    assert.equal(r.error, "recalls_unavailable");
    teardownFoodFeedTest();
    setupFoodFeedTest(() => res({ error: { code: "NOT_FOUND" } }, { status: 404 }));
    const e = await call("food-recalls", {});
    assert.equal(e.ok, true);
    assert.deepEqual(e.result.recalls, []);
  });
});

describe("food.food-recalls — name-only matching", () => {
  it("a pantry name in a product's ingredient list doesn't count", async () => {
    setupFoodFeedTest(() => res({ results: [
      { recall_number: "F-9", product_description: "a.) FAMILY FARMSTEAD brand RAW CHEDDAR; 8oz; INGREDIENTS: UNPASTEURIZED MILK, SALT", reason_for_recall: "Listeria", classification: "Class I", report_date: "20261201" },
      { recall_number: "F-10", product_description: "Whole Milk, 1 gallon; Ingredients: milk, vitamin D", reason_for_recall: "Undeclared", classification: "Class II", report_date: "20261202" },
    ] }));
    await call("pantry-add", { itemName: "milk" });
    const r = await call("food-recalls", {});
    assert.deepEqual(r.result.recalls.map((x) => x.pantryHits), [[], ["milk"]]);
  });
});
