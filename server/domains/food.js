// server/domains/food.js
// Domain actions for food service: recipe scaling, plate costing, spoilage, pour cost.

import { guardAnonWrites } from "../lib/lens-authz.js";
import { callVision, callVisionUrl, visionPromptForDomain } from "../lib/vision-inference.js";
import { fetchPublicUrl } from "../lib/public-fetch.js";
import { getOffCategory, getSpoonacularMealPlan, getSpoonacularRecipeNutrition, getUsdaSearch, getFdaFoodRecalls, OFF_CATEGORIES } from "../lib/food-feed-sources.js";
import { presentOwnedId } from "../lib/public-actor.js";
import { boundedNum, moneyOrNull, badNumber } from "../lib/finite-input.js";
import { handlerFailure } from "../lib/lens-action-dispatch.js";
import { requireList } from "../lib/lens-inputs.js";

/** Calorie goals are optional. Below the hard floor is refused; below the soft floor is saved with a warning. */
export const CALORIE_GOAL_HARD_FLOOR = 1000;
export const CALORIE_GOAL_SOFT_FLOOR = 1200;

export default function registerFoodActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  registerLensAction("food", "vision", async (ctx, artifact, _params) => {
    const { imageB64, imageUrl } = artifact.data || {};
    if (!imageB64 && !imageUrl) return { ok: false, error: "imageB64 or imageUrl required" };
    const prompt = visionPromptForDomain("food");
    return imageUrl ? callVisionUrl(imageUrl, prompt) : callVision(imageB64, prompt);
  });
  /**
   * scaleRecipe
   * Recalculate ingredients for a different yield.
   * artifact.data.recipe: { name, baseYield, yieldUnit, ingredients: [{ name, quantity, unit }] }
   * params.targetYield — the desired new yield
   */
  registerLensAction("food", "scaleRecipe", (ctx, artifact, params) => {
  try {
    const recipe = artifact.data.recipe || artifact.data;
    const baseYield = parseFloat(recipe.baseYield || recipe.yield) || 1;
    const targetYield = parseFloat(params.targetYield);

    if (!targetYield || targetYield <= 0) {
      return { ok: true, result: { error: "targetYield must be a positive number." } };
    }

    const scaleFactor = targetYield / baseYield;
    const ingredients = recipe.ingredients || [];

    const scaled = ingredients.map((ing) => {
      const origQty = parseFloat(ing.quantity) || 0;
      let newQty = origQty * scaleFactor;

      // Friendly rounding: round to nearest 0.25 for quantities > 1, nearest 0.125 for smaller
      if (newQty >= 1) {
        newQty = Math.round(newQty * 4) / 4;
      } else {
        newQty = Math.round(newQty * 8) / 8;
      }

      return {
        name: ing.name,
        originalQuantity: origQty,
        scaledQuantity: newQty,
        unit: ing.unit || "",
      };
    });

    const result = {
      recipeName: recipe.name || artifact.title,
      baseYield,
      targetYield,
      yieldUnit: recipe.yieldUnit || "servings",
      scaleFactor: Math.round(scaleFactor * 1000) / 1000,
      ingredients: scaled,
    };

    artifact.data.lastScaled = result;

    return { ok: true, result };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * costPlate
   * Calculate food cost percentage for a menu item.
   * artifact.data.menuItems: [{ name, ingredients: [{ name, quantity, unit, costPerUnit }], menuPrice }]
   * params.itemName — which menu item to cost (or cost all if omitted)
   */
  registerLensAction("food", "costPlate", (ctx, artifact, params) => {
  try {
    const menuItems = requireList(artifact.data.menuItems, "menuItems");
    if (!Array.isArray(menuItems)) return menuItems;
    const targetName = params.itemName || null;

    const items = targetName
      ? menuItems.filter((m) => m.name.toLowerCase() === targetName.toLowerCase())
      : menuItems;

    if (items.length === 0) {
      return { ok: false, error: "invalid_input", reason: "no_menu_items" };
    }

    const targetPct = params.targetFoodCostPct || 30;

    const costed = items.map((item) => {
      let totalIngredientCost = 0;
      const ingredientCosts = (item.ingredients || []).map((ing) => {
        const qty = parseFloat(ing.quantity) || 0;
        const cpu = parseFloat(ing.costPerUnit) || 0;
        const cost = Math.round(qty * cpu * 100) / 100;
        totalIngredientCost += cost;
        return { name: ing.name, quantity: qty, unit: ing.unit, costPerUnit: cpu, totalCost: cost };
      });

      totalIngredientCost = Math.round(totalIngredientCost * 100) / 100;
      const menuPrice = parseFloat(item.menuPrice) || 0;
      const foodCostPct = menuPrice > 0 ? Math.round((totalIngredientCost / menuPrice) * 10000) / 100 : 0;
      const suggestedPrice = totalIngredientCost > 0
        ? Math.round((totalIngredientCost / (targetPct / 100)) * 100) / 100
        : 0;

      return {
        name: item.name,
        menuPrice,
        ingredientCost: totalIngredientCost,
        foodCostPct,
        targetFoodCostPct: targetPct,
        suggestedPriceAtTarget: suggestedPrice,
        margin: Math.round((menuPrice - totalIngredientCost) * 100) / 100,
        ingredients: ingredientCosts,
        status: foodCostPct <= targetPct ? "on-target" : "over-target",
      };
    });

    const avgFoodCost =
      costed.length > 0
        ? Math.round((costed.reduce((s, c) => s + c.foodCostPct, 0) / costed.length) * 100) / 100
        : 0;

    artifact.data.plateCostReport = { generatedAt: new Date().toISOString(), items: costed, avgFoodCostPct: avgFoodCost };

    return { ok: true, result: { items: costed, avgFoodCostPct: avgFoodCost } };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * generatePo
   * Generate a purchase order from inventory items at or below reorder point.
   * artifact.data.inventory: [{ item, quantity, unit, reorderPoint, preferredVendor, unitCost }]
   * params.vendorFilter — optional vendor name to limit PO
   */
  registerLensAction("food", "generatePo", (ctx, artifact, params) => {
  try {
    const inventory = artifact.data.inventory || [];
    const vendorFilter = params.vendorFilter || null;

    const needsReorder = inventory.filter(item => {
      const qty = parseFloat(item.quantity) || 0;
      const reorder = parseFloat(item.reorderPoint) || 0;
      if (qty > reorder) return false;
      if (vendorFilter && item.preferredVendor !== vendorFilter) return false;
      return true;
    });

    const lineItems = needsReorder.map(item => {
      const currentQty = parseFloat(item.quantity) || 0;
      const reorderPoint = parseFloat(item.reorderPoint) || 0;
      const orderUpTo = parseFloat(item.parLevel || item.maxLevel) || reorderPoint * 2;
      const orderQty = Math.max(0, Math.ceil(orderUpTo - currentQty));
      const unitCost = parseFloat(item.unitCost) || 0;
      return {
        item: item.item || item.name,
        currentQuantity: currentQty,
        reorderPoint,
        orderQuantity: orderQty,
        unit: item.unit || "ea",
        unitCost,
        lineTotal: Math.round(orderQty * unitCost * 100) / 100,
        vendor: item.preferredVendor || "unspecified",
      };
    });

    const totalCost = Math.round(lineItems.reduce((s, l) => s + l.lineTotal, 0) * 100) / 100;

    const result = {
      generatedAt: new Date().toISOString(),
      poNumber: `PO-${Date.now()}`,
      vendor: vendorFilter || "multiple",
      lineItemCount: lineItems.length,
      lineItems,
      totalEstimatedCost: totalCost,
    };

    artifact.data.lastPurchaseOrder = result;

    return { ok: true, result };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * generatePrepList
   * Create a prep list from menu items with quantities and timing.
   * artifact.data.menuItems: [{ name, prepItems: [{ task, quantity, unit, prepTime, station }] }]
   * params.date — optional date label
   */
  registerLensAction("food", "generatePrepList", (ctx, artifact, params) => {
  try {
    const menuItems = artifact.data.menuItems || [];
    const date = params.date || new Date().toISOString().split("T")[0];

    const allTasks = [];
    for (const item of menuItems) {
      const servings = parseFloat(item.expectedServings || item.quantity) || 1;
      for (const prep of (item.prepItems || item.prep || [])) {
        const baseQty = parseFloat(prep.quantity) || 1;
        allTasks.push({
          menuItem: item.name,
          task: prep.task || prep.name,
          quantity: Math.ceil(baseQty * servings),
          unit: prep.unit || "ea",
          prepTimeMinutes: parseFloat(prep.prepTime) || 0,
          station: prep.station || "general",
        });
      }
    }

    // Group by station
    const byStation = {};
    for (const task of allTasks) {
      if (!byStation[task.station]) byStation[task.station] = [];
      byStation[task.station].push(task);
    }

    const totalPrepTime = allTasks.reduce((s, t) => s + t.prepTimeMinutes, 0);

    const result = {
      generatedAt: new Date().toISOString(),
      date,
      totalTasks: allTasks.length,
      totalPrepTimeMinutes: totalPrepTime,
      totalPrepTimeHours: Math.round((totalPrepTime / 60) * 10) / 10,
      byStation,
      tasks: allTasks,
    };

    artifact.data.prepList = result;

    return { ok: true, result };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * menuAnalysis
   * Analyze menu: item count, avg price, category distribution, margin analysis.
   * artifact.data.menuItems: [{ name, category, menuPrice, ingredients: [{ costPerUnit, quantity }] }]
   */
  registerLensAction("food", "menuAnalysis", (ctx, artifact, _params) => {
  try {
    const menuItems = artifact.data.menuItems || [];
    if (menuItems.length === 0) {
      return { ok: true, result: { itemCount: 0, message: "No menu items to analyze." } };
    }

    const categoryMap = {};
    let totalPrice = 0;
    let totalCost = 0;
    const margins = [];

    for (const item of menuItems) {
      const price = parseFloat(item.menuPrice) || 0;
      totalPrice += price;
      const cat = item.category || "uncategorized";
      if (!categoryMap[cat]) categoryMap[cat] = { count: 0, totalPrice: 0 };
      categoryMap[cat].count++;
      categoryMap[cat].totalPrice += price;

      const cost = (item.ingredients || []).reduce((s, ing) => {
        return s + (parseFloat(ing.quantity) || 0) * (parseFloat(ing.costPerUnit) || 0);
      }, 0);
      totalCost += cost;
      const margin = price - cost;
      const marginPct = price > 0 ? Math.round((margin / price) * 10000) / 100 : 0;
      margins.push({ name: item.name, category: cat, price, cost: Math.round(cost * 100) / 100, margin: Math.round(margin * 100) / 100, marginPct });
    }

    const avgPrice = Math.round((totalPrice / menuItems.length) * 100) / 100;
    const avgMargin = margins.length > 0 ? Math.round((margins.reduce((s, m) => s + m.marginPct, 0) / margins.length) * 100) / 100 : 0;
    const categories = Object.entries(categoryMap).map(([name, data]) => ({
      category: name,
      count: data.count,
      percentage: Math.round((data.count / menuItems.length) * 10000) / 100,
      avgPrice: Math.round((data.totalPrice / data.count) * 100) / 100,
    }));

    margins.sort((a, b) => b.marginPct - a.marginPct);

    const result = {
      itemCount: menuItems.length,
      averagePrice: avgPrice,
      totalRevenuePotential: Math.round(totalPrice * 100) / 100,
      averageMarginPct: avgMargin,
      categories,
      topMarginItems: margins.slice(0, 5),
      lowMarginItems: margins.slice(-5).reverse(),
    };

    return { ok: true, result };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * suggestMeals
   * Suggest meals based on inventory, preferences, and dietary restrictions.
   * artifact.data.inventory: [{ item, quantity, unit }]
   * artifact.data.recipes: [{ name, ingredients: [{ name }], tags: [] }]
   * artifact.data.preferences: [string] — preferred cuisines/styles
   * artifact.data.dietaryRestrictions: [string] — e.g. "vegetarian", "gluten-free"
   */
  registerLensAction("food", "suggestMeals", (ctx, artifact, _params) => {
  try {
    const inventory = artifact.data.inventory || [];
    const recipes = artifact.data.recipes || [];
    const preferences = (artifact.data.preferences || []).map(p => p.toLowerCase());
    const restrictions = (artifact.data.dietaryRestrictions || []).map(r => r.toLowerCase());

    const availableItems = new Set(inventory.map(i => (i.item || i.name || "").toLowerCase()));

    const scored = [];
    for (const recipe of recipes) {
      const tags = (recipe.tags || []).map(t => t.toLowerCase());

      // Skip recipes that violate dietary restrictions
      const violates = restrictions.some(r => {
        if (r === "vegetarian" && tags.includes("meat")) return true;
        if (r === "vegan" && (tags.includes("meat") || tags.includes("dairy"))) return true;
        if (r === "gluten-free" && tags.includes("gluten")) return true;
        return recipe.restrictions && recipe.restrictions.includes(r);
      });
      if (violates) continue;

      // Score by ingredient availability
      const recipeIngredients = (recipe.ingredients || []).map(i => (typeof i === "string" ? i : i.name || "").toLowerCase());
      const matchedCount = recipeIngredients.filter(i => availableItems.has(i)).length;
      const ingredientScore = recipeIngredients.length > 0 ? matchedCount / recipeIngredients.length : 0;

      // Bonus for matching preferences
      const prefBonus = preferences.some(p => tags.includes(p)) ? 0.2 : 0;

      scored.push({
        name: recipe.name,
        score: Math.round((ingredientScore + prefBonus) * 100) / 100,
        ingredientsAvailable: matchedCount,
        ingredientsTotal: recipeIngredients.length,
        missingIngredients: recipeIngredients.filter(i => !availableItems.has(i)),
        tags: recipe.tags || [],
      });
    }

    scored.sort((a, b) => b.score - a.score);

    return {
      ok: true,
      result: {
        suggestedAt: new Date().toISOString(),
        totalRecipesEvaluated: recipes.length,
        suggestionsCount: Math.min(scored.length, 10),
        suggestions: scored.slice(0, 10),
        inventoryItemCount: inventory.length,
        dietaryRestrictions: restrictions,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * wasteReport
   * Calculate food waste metrics from waste log.
   * artifact.data.wasteLog: [{ item, quantity, unit, cost, reason, category, date }]
   */
  registerLensAction("food", "wasteReport", (ctx, artifact, _params) => {
  try {
    const wasteLog = artifact.data.wasteLog || [];
    if (wasteLog.length === 0) {
      return { ok: true, result: { totalEntries: 0, totalWasteCost: 0, totalWasteQuantity: 0, weeklyWasteKg: 0, message: "No waste data recorded." } };
    }

    let totalCost = 0;
    let totalQuantity = 0;
    const byCategory = {};
    const byReason = {};

    for (const entry of wasteLog) {
      const cost = parseFloat(entry.cost) || 0;
      const qty = parseFloat(entry.quantity) || 0;
      totalCost += cost;
      totalQuantity += qty;

      const cat = entry.category || "uncategorized";
      if (!byCategory[cat]) byCategory[cat] = { count: 0, cost: 0, quantity: 0 };
      byCategory[cat].count++;
      byCategory[cat].cost += cost;
      byCategory[cat].quantity += qty;

      const reason = entry.reason || "unspecified";
      if (!byReason[reason]) byReason[reason] = { count: 0, cost: 0 };
      byReason[reason].count++;
      byReason[reason].cost += cost;
    }

    // Round values
    totalCost = Math.round(totalCost * 100) / 100;
    const categories = Object.entries(byCategory).map(([name, data]) => ({
      category: name,
      entries: data.count,
      cost: Math.round(data.cost * 100) / 100,
      quantity: Math.round(data.quantity * 100) / 100,
      pctOfTotalCost: totalCost > 0 ? Math.round((data.cost / totalCost) * 10000) / 100 : 0,
    }));
    categories.sort((a, b) => b.cost - a.cost);

    const reasons = Object.entries(byReason).map(([name, data]) => ({
      reason: name,
      entries: data.count,
      cost: Math.round(data.cost * 100) / 100,
    }));
    reasons.sort((a, b) => b.cost - a.cost);

    const suggestions = [];
    if (reasons.find(r => r.reason === "overproduction")) suggestions.push("Review production forecasting to reduce overproduction waste");
    if (reasons.find(r => r.reason === "spoilage")) suggestions.push("Implement FIFO rotation and improve storage conditions");
    if (reasons.find(r => r.reason === "trim")) suggestions.push("Evaluate trim utilization — stocks, purees, or staff meals");
    if (categories.length > 0) suggestions.push(`Focus on ${categories[0].category} — highest waste cost category`);

    const kgEntries = wasteLog.filter((entry) => String(entry.unit || "kg").toLowerCase() === "kg");
    const weeklyWasteKg = kgEntries.length === wasteLog.length
      ? Math.round(totalQuantity * 100) / 100
      : null;
    const result = {
      generatedAt: new Date().toISOString(),
      totalEntries: wasteLog.length,
      totalWasteCost: totalCost,
      totalWasteQuantity: Math.round(totalQuantity * 100) / 100,
      weeklyWasteKg,
      byCategory: categories,
      byReason: reasons,
      reductionSuggestions: suggestions,
    };

    artifact.data.wasteReport = result;

    return { ok: true, result };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * spoilageCheck
   * Flag inventory items approaching their expiry date.
   * artifact.data.inventory: [{ item, quantity, unit, expiryDate, location }]
   * params.warningDays (default 3) — days before expiry to flag
   */
  registerLensAction("food", "spoilageCheck", (ctx, artifact, params) => {
  try {
    const inventory = artifact.data.inventory || [];
    const warningDays = params.warningDays != null ? params.warningDays : 3;
    const now = new Date();
    const warningCutoff = new Date(now.getTime() + warningDays * 86400000);

    const expired = [];
    const expiringSoon = [];
    const ok = [];

    for (const item of inventory) {
      if (!item.expiryDate) {
        ok.push({ ...item, status: "no-expiry-date" });
        continue;
      }

      const expiry = new Date(item.expiryDate);
      const daysUntil = Math.ceil((expiry - now) / 86400000);

      if (expiry < now) {
        expired.push({ ...item, daysUntilExpiry: daysUntil, status: "expired" });
      } else if (expiry <= warningCutoff) {
        expiringSoon.push({ ...item, daysUntilExpiry: daysUntil, status: "expiring-soon" });
      } else {
        ok.push({ ...item, daysUntilExpiry: daysUntil, status: "ok" });
      }
    }

    // Estimate spoilage cost
    let estimatedLoss = 0;
    for (const item of expired) {
      estimatedLoss += (parseFloat(item.quantity) || 0) * (parseFloat(item.unitCost) || 0);
    }
    estimatedLoss = Math.round(estimatedLoss * 100) / 100;

    const report = {
      checkedAt: new Date().toISOString(),
      warningDays,
      totalItems: inventory.length,
      expiredCount: expired.length,
      expiringSoonCount: expiringSoon.length,
      okCount: ok.length,
      estimatedSpoilageLoss: estimatedLoss,
      expired: expired.sort((a, b) => a.daysUntilExpiry - b.daysUntilExpiry),
      expiringSoon: expiringSoon.sort((a, b) => a.daysUntilExpiry - b.daysUntilExpiry),
    };

    artifact.data.spoilageReport = report;

    return { ok: true, result: report };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * pourCost
   * Calculate beverage cost percentage.
   * artifact.data.beverages: [{ name, costPerOz, pourOz, menuPrice }]
   * params.itemName — optional filter
   */
  registerLensAction("food", "pourCost", (ctx, artifact, params) => {
  try {
    const beverages = requireList(artifact.data.beverages, "beverages");
    if (!Array.isArray(beverages)) return beverages;
    const targetName = params.itemName || null;

    const items = targetName
      ? beverages.filter((b) => b.name.toLowerCase() === targetName.toLowerCase())
      : beverages;

    if (items.length === 0) {
      return { ok: true, result: { error: "No matching beverages found." } };
    }

    const targetPourCost = params.targetPourCostPct || 20;

    const costed = items.map((bev) => {
      const costPerOz = parseFloat(bev.costPerOz) || 0;
      const pourOz = parseFloat(bev.pourOz) || 0;
      const menuPrice = parseFloat(bev.menuPrice) || 0;
      const drinkCost = Math.round(costPerOz * pourOz * 100) / 100;
      const pourCostPct = menuPrice > 0 ? Math.round((drinkCost / menuPrice) * 10000) / 100 : 0;
      const suggestedPrice =
        drinkCost > 0 ? Math.round((drinkCost / (targetPourCost / 100)) * 100) / 100 : 0;

      return {
        name: bev.name,
        costPerOz,
        pourOz,
        drinkCost,
        menuPrice,
        pourCostPct,
        targetPourCostPct: targetPourCost,
        suggestedPriceAtTarget: suggestedPrice,
        profit: Math.round((menuPrice - drinkCost) * 100) / 100,
        status: pourCostPct <= targetPourCost ? "on-target" : "over-target",
      };
    });

    const avgPourCost =
      costed.length > 0
        ? Math.round((costed.reduce((s, c) => s + c.pourCostPct, 0) / costed.length) * 100) / 100
        : 0;

    artifact.data.pourCostReport = { generatedAt: new Date().toISOString(), items: costed, avgPourCostPct: avgPourCost };

    return { ok: true, result: { items: costed, avgPourCostPct: avgPourCost } };
    } catch (e) { return handlerFailure(e); }
});

  // ─── Parity-sprint macros: Paprika/Mealime/Tasty/Lose It! ────────────

  function getFoodState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.foodLens) STATE.foodLens = {};
    const s = STATE.foodLens;
    // Backfill append-only so older persisted STATE upgrades cleanly.
    for (const k of [
      "pantry", "mealPlans", "nutritionLog", "recipes",
      "businesses", "reviews", "photos", "tips", "checkins",
      "collections", "reservations", "waitlist",
      "wasteLog", "floorplanTables", "floorplanWaitlist", "prepLists",
    ]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
    return s;
  }

  function saveStateIfAvailable() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }

  registerLensAction("food", "pantry-list", (ctx, _artifact, _params = {}) => {
    const state = getFoodState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const today = new Date().toISOString().slice(0, 10);
    const items = (state.pantry.get(userId) || []).map((p) => ({ ...p, state: pantryState(p, today) }));
    return { ok: true, result: { items } };
  });

  registerLensAction("food", "pantry-add", (ctx, _artifact, params = {}) => {
    const state = getFoodState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const itemName = String(params.itemName || "").trim();
    if (!itemName) return { ok: false, error: "itemName required" };
    if (boundedNum(params.qty, { min: 0, max: 1e6 }, 1) === null) return badNumber("qty", "must be a finite quantity >= 0");
    if (!state.pantry.has(userId)) state.pantry.set(userId, []);
    const item = {
      id: `pan_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      itemName,
      qty: Number(params.qty) || 1,
      unit: String(params.unit || "item"),
      purchaseDate: params.purchaseDate || new Date().toISOString().slice(0, 10),
      expirationDate: params.expirationDate || null,
      location: ["fridge", "freezer", "pantry", "counter"].includes(params.location) ? params.location : "pantry",
    };
    state.pantry.get(userId).push(item);
    saveStateIfAvailable();
    return { ok: true, result: { item } };
  });

  registerLensAction("food", "pantry-delete", (ctx, _artifact, params = {}) => {
    const state = getFoodState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const list = state.pantry.get(userId) || [];
    const idx = list.findIndex(i => i.id === id);
    if (idx < 0) return { ok: false, error: "item not found" };
    list.splice(idx, 1);
    saveStateIfAvailable();
    return { ok: true, result: { id, deleted: true } };
  });

  // ─── Waste Log — persisted (was pure useState scratch pad on the frontend;
  // mirrors the pantry-add/pantry-list/pantry-delete pattern exactly). ──────
  registerLensAction("food", "waste-log-add", (ctx, _artifact, params = {}) => {
    const state = getFoodState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const itemName = String(params.itemName || "").trim();
    if (!itemName) return { ok: false, error: "itemName required" };
    if (boundedNum(params.qty, { min: 0, max: 1e6 }, 1) === null) return badNumber("qty", "must be a finite quantity >= 0");
    if (moneyOrNull(params.estimatedCostImpact, 0) === null) return badNumber("estimatedCostImpact", "must be a finite amount >= 0");
    if (!state.wasteLog.has(userId)) state.wasteLog.set(userId, []);
    const entry = {
      id: `waste_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      itemName,
      qty: Number(params.qty) || 1,
      unit: String(params.unit || "item"),
      reason: ["spoilage", "overproduction", "prep_waste", "customer_return", "other"].includes(params.reason)
        ? params.reason : "other",
      estimatedCostImpact: params.estimatedCostImpact != null ? Math.max(0, Number(params.estimatedCostImpact) || 0) : 0,
      date: params.date || new Date().toISOString().slice(0, 10),
    };
    state.wasteLog.get(userId).push(entry);
    saveStateIfAvailable();
    return { ok: true, result: { entry } };
  });

  registerLensAction("food", "waste-log-list", (ctx, _artifact, _params = {}) => {
    const state = getFoodState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const items = state.wasteLog.get(userId) || [];
    const totalEstimatedCost = Math.round(items.reduce((sum, i) => sum + (Number(i.estimatedCostImpact) || 0), 0) * 100) / 100;
    return { ok: true, result: { items, count: items.length, totalEstimatedCost } };
  });

  registerLensAction("food", "waste-log-delete", (ctx, _artifact, params = {}) => {
    const state = getFoodState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const list = state.wasteLog.get(userId) || [];
    const idx = list.findIndex(i => i.id === id);
    if (idx < 0) return { ok: false, error: "item not found" };
    list.splice(idx, 1);
    saveStateIfAvailable();
    return { ok: true, result: { id, deleted: true } };
  });

  // ─── Floor Plan & Tables — persisted host-stand seating substrate
  // (replaces the hardcoded 20-table generateTables() fake). ───────────────
  registerLensAction("food", "floorplan-table-add", (ctx, _artifact, params = {}) => {
    const state = getFoodState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const label = String(params.label || "").trim();
    if (!label) return { ok: false, error: "label required" };
    const seatsRaw = Number(params.seats);
    if (!Number.isFinite(seatsRaw) || seatsRaw < 1) return { ok: false, error: "seats required" };
    if (!state.floorplanTables.has(userId)) state.floorplanTables.set(userId, []);
    const table = {
      id: `tbl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      label,
      seats: Math.max(1, Math.round(seatsRaw)),
      section: String(params.section || "").trim() || null,
      status: "available",
    };
    state.floorplanTables.get(userId).push(table);
    saveStateIfAvailable();
    return { ok: true, result: { table } };
  });

  registerLensAction("food", "floorplan-table-list", (ctx, _artifact, _params = {}) => {
    const state = getFoodState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const tables = state.floorplanTables.get(userId) || [];
    const byStatus = {};
    for (const t of tables) byStatus[t.status] = (byStatus[t.status] || 0) + 1;
    return { ok: true, result: { tables, count: tables.length, byStatus } };
  });

  registerLensAction("food", "floorplan-table-update", (ctx, _artifact, params = {}) => {
    const state = getFoodState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const list = state.floorplanTables.get(userId) || [];
    const table = list.find(t => t.id === id);
    if (!table) return { ok: false, error: "table not found" };
    if (params.status !== undefined) {
      if (!["available", "occupied", "reserved", "dirty"].includes(params.status)) {
        return { ok: false, error: "status must be one of available/occupied/reserved/dirty" };
      }
      table.status = params.status;
    }
    if (params.label !== undefined) {
      const label = String(params.label || "").trim();
      if (!label) return { ok: false, error: "label required" };
      table.label = label;
    }
    if (params.seats !== undefined) {
      const seatsRaw = Number(params.seats);
      if (!Number.isFinite(seatsRaw) || seatsRaw < 1) return { ok: false, error: "seats required" };
      table.seats = Math.max(1, Math.round(seatsRaw));
    }
    if (params.section !== undefined) {
      table.section = String(params.section || "").trim() || null;
    }
    saveStateIfAvailable();
    return { ok: true, result: { table } };
  });

  registerLensAction("food", "floorplan-table-delete", (ctx, _artifact, params = {}) => {
    const state = getFoodState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || "");
    const list = state.floorplanTables.get(userId) || [];
    const idx = list.findIndex(t => t.id === id);
    if (idx < 0) return { ok: false, error: "table not found" };
    list.splice(idx, 1);
    saveStateIfAvailable();
    return { ok: true, result: { id, deleted: true } };
  });

  // ─── Floor Plan Waitlist — host-stand walk-in queue. Deliberately SEPARATE
  // from the diner-facing waitlist-join/waitlist-status/waitlist-leave family
  // below (those require an authenticated diner + a real business record and
  // block a user from double-joining; a host logging a walk-in party's name
  // is a different actor and shape entirely — see CLAUDE.md-adjacent capability
  // map notes on this gap). ─────────────────────────────────────────────────
  registerLensAction("food", "floorplan-waitlist-add", (ctx, _artifact, params = {}) => {
    const state = getFoodState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const partyName = String(params.partyName || "").trim();
    if (!partyName) return { ok: false, error: "partyName required" };
    const partySizeRaw = Number(params.partySize);
    if (!Number.isFinite(partySizeRaw) || partySizeRaw < 1) return { ok: false, error: "partySize required" };
    if (!state.floorplanWaitlist.has(userId)) state.floorplanWaitlist.set(userId, []);
    const list = state.floorplanWaitlist.get(userId);
    const position = list.filter(e => e.status === "waiting").length + 1;
    const entry = {
      id: `wlk_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      partyName,
      partySize: Math.max(1, Math.round(partySizeRaw)),
      phone: params.phone ? String(params.phone).trim() : null,
      position,
      estimatedWaitMin: position * 10,
      status: "waiting",
      addedAt: new Date().toISOString(),
    };
    list.push(entry);
    saveStateIfAvailable();
    return { ok: true, result: { entry } };
  });

  registerLensAction("food", "floorplan-waitlist-list", (ctx, _artifact, params = {}) => {
    const state = getFoodState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const all = state.floorplanWaitlist.get(userId) || [];
    const entries = params.includeResolved === true ? all : all.filter(e => e.status === "waiting");
    return { ok: true, result: { entries, count: entries.length } };
  });

  registerLensAction("food", "floorplan-waitlist-remove", (ctx, _artifact, params = {}) => {
    const state = getFoodState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const list = state.floorplanWaitlist.get(userId) || [];
    const entry = list.find(e => e.id === params.id);
    if (!entry) return { ok: false, error: "entry not found" };
    entry.status = params.seated === true ? "seated" : "left";
    saveStateIfAvailable();
    return { ok: true, result: { entry } };
  });

  // ─── Prep List persistence — closes two gaps at once: (1) generatePrepList's
  // real computed result used to be discarded into a generic actionResult
  // display instead of populating the checklist, (2) even once wired, checking
  // off a task never survived reload with no persistence layer. ────────────
  registerLensAction("food", "prep-list-save", (ctx, _artifact, params = {}) => {
    const state = getFoodState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    if (!Array.isArray(params.tasks)) return { ok: false, error: "tasks required" };
    const date = params.date || new Date().toISOString().slice(0, 10);
    const tasks = params.tasks.map(t => ({
      ...(t && typeof t === "object" ? t : {}),
      done: typeof t?.done === "boolean" ? t.done : false,
    }));
    if (!state.prepLists.has(userId)) state.prepLists.set(userId, []);
    const list = state.prepLists.get(userId);
    const idx = list.findIndex(r => r.date === date);
    const record = { date, tasks, generatedAt: new Date().toISOString() };
    if (idx >= 0) list[idx] = record; else list.push(record);
    saveStateIfAvailable();
    return { ok: true, result: { list: record } };
  });

  registerLensAction("food", "prep-list-get", (ctx, _artifact, params = {}) => {
    const state = getFoodState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const date = params.date || new Date().toISOString().slice(0, 10);
    const list = state.prepLists.get(userId) || [];
    const record = list.find(r => r.date === date) || null;
    return { ok: true, result: { list: record } };
  });

  registerLensAction("food", "prep-list-toggle-task", (ctx, _artifact, params = {}) => {
    const state = getFoodState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const date = params.date || new Date().toISOString().slice(0, 10);
    const list = state.prepLists.get(userId) || [];
    const record = list.find(r => r.date === date);
    if (!record) return { ok: false, error: "prep list not found for that date" };
    const taskIndex = Math.round(Number(params.taskIndex));
    if (!Number.isFinite(taskIndex) || taskIndex < 0 || taskIndex >= record.tasks.length) {
      return { ok: false, error: "task index out of range" };
    }
    record.tasks[taskIndex].done = !record.tasks[taskIndex].done;
    saveStateIfAvailable();
    return { ok: true, result: { list: record, taskIndex, done: record.tasks[taskIndex].done } };
  });

  registerLensAction("food", "recipe-scale", (_ctx, _artifact, params = {}) => {
    const baseServings = Math.max(1, Number(params.baseServings) || 1);
    const targetServings = Math.max(1, Number(params.targetServings) || 1);
    const ingredients = Array.isArray(params.ingredients) ? params.ingredients : [];
    const factor = targetServings / baseServings;
    const scaled = ingredients.map(i => {
      const newQty = roundKitchen((Number(i.qty) || 0) * factor);
      return {
        original: i,
        scaled: { qty: newQty, unit: i.unit, item: i.item },
        display: `${formatQty(newQty)} ${i.unit || ""}${i.unit ? " " : ""}${i.item}`.trim(),
      };
    });
    return { ok: true, result: { ingredients: scaled, factor, baseServings, targetServings } };
  });

  registerLensAction("food", "recipe-substitute", async (ctx, _artifact, params = {}) => {
    if (!ctx?.llm?.chat) return { ok: false, error: "llm unavailable" };
    const ingredient = String(params.ingredient || "").trim();
    const excludeAllergens = Array.isArray(params.excludeAllergens) ? params.excludeAllergens : [];
    const mode = ["simpler", "healthier", "surprise", "allergen_swap"].includes(params.mode) ? params.mode : "allergen_swap";
    if (!ingredient) return { ok: false, error: "ingredient required" };
    const sys = `You are a culinary swap engine. Output ONLY JSON: {"substitutes":[{"original":"...","substitute":"...","ratio":"1:1","confidence":0.0-1.0,"caveat":"..."}],"allergenWarning":"Always check labels for cross-contamination — AI cannot read 'may contain traces' warnings."}`;
    const user = `Original: ${ingredient}\nExclude allergens: ${excludeAllergens.join(", ") || "none"}\nMode: ${mode}\nGive 3 substitutes ranked by confidence.`;
    try {
      const llmRes = await ctx.llm.chat({
        messages: [
          { role: "system", content: sys },
          { role: "user", content: user },
        ],
        temperature: 0.3, maxTokens: 512, slot: "subconscious",
      });
      const raw = String(llmRes?.text || llmRes?.content || "").trim();
      const parsed = extractJsonFood(raw);
      if (!parsed?.substitutes) return { ok: false, error: "parse failed" };
      const allergenWarning = parsed.allergenWarning || "Always check product labels for cross-contamination — AI substitution cannot detect 'may contain traces' warnings.";
      return { ok: true, result: { substitutes: parsed.substitutes.slice(0, 5), allergenWarning, mode } };
    } catch (e) {
      return { ok: false, error: e?.message || "llm failed" };
    }
  });

  registerLensAction("food", "vision-identify", async (_ctx, _artifact, params = {}) => {
    const dataUrl = String(params.imageDataUrl || "");
    if (!dataUrl) return { ok: false, error: "imageDataUrl required" };
    const imageB64 = dataUrl.startsWith("data:") ? dataUrl.split(",")[1] : dataUrl;
    if (!imageB64) return { ok: false, error: "image decode failed" };
    try {
      const { callVision } = await import("../lib/vision-inference.js");
      const prompt = `Identify the food in this image. Output ONLY JSON with these keys: dish (string), ingredientsVisible (array of strings), estimatedCalories (number, your own estimate for the portion shown), confidence (number from 0 to 1), macros (object with protein_g, carbs_g, fat_g numbers). If you cannot tell what the food is, set dish to an empty string.`;
      const out = await callVision(imageB64, prompt, { temperature: 0.1, max_tokens: 512 });
      const text = String(out?.text || out?.content || out?.response || "").trim();
      const parsed = extractJsonFood(text);
      if (!parsed?.dish) return { ok: false, error: "vision_no_dish", message: "The photo could not be identified as food. Try a closer, brighter photo." };
      return {
        ok: true,
        result: {
          dish: String(parsed.dish),
          ingredientsVisible: Array.isArray(parsed.ingredientsVisible) ? parsed.ingredientsVisible.slice(0, 10).map(String) : [],
          estimatedCalories: Math.max(0, Number(parsed.estimatedCalories) || 0),
          confidence: Math.max(0, Math.min(1, Number(parsed.confidence) || 0.5)),
          macros: parsed.macros ? {
            protein_g: Math.max(0, Number(parsed.macros.protein_g) || 0),
            carbs_g: Math.max(0, Number(parsed.macros.carbs_g) || 0),
            fat_g: Math.max(0, Number(parsed.macros.fat_g) || 0),
          } : undefined,
          source: "llava-vision",
        },
      };
    } catch (e) {
      return { ok: false, error: "vision_unavailable", message: "Photo identification is not available right now, so nothing was logged. Nothing was guessed." };
    }
  });

  registerLensAction("food", "nutrition-log", (ctx, _artifact, params = {}) => {
    const state = getFoodState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const dish = String(params.dish || "").trim();
    const calories = Math.max(0, Number(params.calories) || 0);
    if (!dish && calories === 0) return { ok: false, error: "dish or calories required" };
    if (!state.nutritionLog.has(userId)) state.nutritionLog.set(userId, []);
    const portions = params.portions == null ? 1 : Number(params.portions);
    if (!Number.isFinite(portions) || portions < 0.25 || portions > 20) return { ok: false, error: "portions_out_of_range", message: "Portions must be between 0.25 and 20." };
    const per = params.macros && typeof params.macros === "object" ? params.macros : null;
    const entry = {
      id: `nut_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      loggedAt: new Date().toISOString(),
      source: ["photo", "barcode", "recipe", "manual"].includes(params.source) ? params.source : "manual",
      dish, portions,
      // One portion's worth is kept so the portion count can be edited later.
      perPortion: { calories, macros: per },
      calories: Math.round(calories * portions * 10) / 10,
      macros: per ? Object.fromEntries(Object.entries(per).map(([k, v]) => [k, Math.round((Number(v) || 0) * portions * 10) / 10])) : null,
    };
    state.nutritionLog.get(userId).push(entry);
    saveStateIfAvailable();
    return { ok: true, result: { entry } };
  });

  registerLensAction("food", "nutrition-entry-update", (ctx, _artifact, params = {}) => {
    const state = getFoodState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const e = (state.nutritionLog.get(userId) || []).find((x) => x.id === String(params.id || ""));
    if (!e) return { ok: false, error: "entry_not_found", message: "That entry is not in your diary." };
    const portions = Number(params.portions);
    if (!Number.isFinite(portions) || portions < 0.25 || portions > 20) return { ok: false, error: "portions_out_of_range", message: "Portions must be between 0.25 and 20." };
    const base = e.perPortion || { calories: e.calories / (e.portions || 1), macros: e.macros };
    e.portions = portions;
    e.calories = Math.round((Number(base.calories) || 0) * portions * 10) / 10;
    e.macros = base.macros ? Object.fromEntries(Object.entries(base.macros).map(([k, v]) => [k, Math.round((Number(v) || 0) * portions * 10) / 10])) : null;
    saveStateIfAvailable();
    return { ok: true, result: { entry: e } };
  });

  registerLensAction("food", "nutrition-entry-delete", (ctx, _artifact, params = {}) => {
    const state = getFoodState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const list = state.nutritionLog.get(userId) || [];
    const idx = list.findIndex((x) => x.id === String(params.id || ""));
    if (idx < 0) return { ok: false, error: "entry_not_found", message: "That entry is not in your diary." };
    list.splice(idx, 1);
    saveStateIfAvailable();
    return { ok: true, result: { id: String(params.id), deleted: true } };
  });

  registerLensAction("food", "meal-plan-list", (ctx, _artifact, params = {}) => {
    const state = getFoodState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const startDate = String(params.startDate || new Date().toISOString().slice(0, 10));
    const days = Math.max(1, Math.min(30, Number(params.days) || 7));
    const all = state.mealPlans.get(userId) || [];
    const start = new Date(startDate).getTime();
    const end = start + days * 86400000;
    const meals = all.filter(m => {
      const t = new Date(m.date).getTime();
      return t >= start && t < end;
    });
    return { ok: true, result: { meals, startDate, days } };
  });

  registerLensAction("food", "meal-plan-generate", async (ctx, _artifact, params = {}) => {
    const state = getFoodState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const startDate = String(params.startDate || new Date().toISOString().slice(0, 10));
    const days = Math.max(1, Math.min(14, Number(params.days) || 7));
    const mealsPerDay = Math.max(1, Math.min(4, Number(params.mealsPerDay) || 3));
    const slots = ["Breakfast", "Lunch", "Dinner", "Snack"].slice(0, mealsPerDay);
    // Per "everything must be real" directive: meal plans come from the
    // user's real recipe library (state.recipes) when available, falling
    // back to the Spoonacular Meal Planner API (free dev tier, requires
    // SPOONACULAR_API_KEY). No hardcoded TEMPLATES table.
    const userRecipes = state.recipes?.get(userId) || [];
    const recipesBySlot = { Breakfast: [], Lunch: [], Dinner: [], Snack: [] };
    for (const r of userRecipes) {
      const slot = r.slot && recipesBySlot[r.slot] ? r.slot : null;
      if (slot) recipesBySlot[slot].push(r);
    }
    const allSlotsHaveRecipes = slots.every((s) => (recipesBySlot[s] || []).length > 0);
    let meals = [];
    if (allSlotsHaveRecipes) {
      for (let d = 0; d < days; d++) {
        const date = new Date(new Date(startDate).getTime() + d * 86400000).toISOString().slice(0, 10);
        for (const slot of slots) {
          const choices = recipesBySlot[slot];
          const idx = hashStringFood(`${userId}_${date}_${slot}`) % choices.length;
          const c = choices[idx];
          meals.push({ date, slot, title: c.title, servings: 1, calories: c.calories, protein: c.protein, carbs: c.carbs, fat: c.fat, recipeId: c.id });
        }
      }
    } else if (process.env.SPOONACULAR_API_KEY) {
      const targetCalories = Number(params.targetCalories) || 2000;
      const diet = params.diet || "";
      try {
        // Server-side cache + budget (feed-cache source "spoonacular-mealplan"):
        // the key travels in an x-api-key header, never the URL, and a repeat
        // of the same (calories, diet) plan within 24h makes no upstream call.
        const plan = await getSpoonacularMealPlan({ targetCalories, diet });
        if (!plan.ok) {
          return { ok: false, status: "unavailable", reason: plan.reason, lastOkAt: plan.lastOkAt, error: `spoonacular unavailable: ${plan.reason}` };
        }
        const data = plan.data;
        const weekDays = data?.week ? Object.entries(data.week) : [];
        for (let d = 0; d < Math.min(days, weekDays.length); d++) {
          const date = new Date(new Date(startDate).getTime() + d * 86400000).toISOString().slice(0, 10);
          const [, dayData] = weekDays[d];
          const apiSlots = ["Breakfast", "Lunch", "Dinner"];
          for (let s = 0; s < Math.min(slots.length, apiSlots.length); s++) {
            const meal = dayData.meals?.[s];
            if (!meal) continue;
            const own = meal.nutrition || {};
            const num = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : null);
            meals.push({
              date, slot: apiSlots[s], title: meal.title, servings: meal.servings || 1,
              calories: num(own.calories ?? meal.calories),
              protein: num(own.protein ?? meal.protein),
              carbs: num(own.carbs ?? own.carbohydrates ?? meal.carbs),
              fat: num(own.fat ?? meal.fat),
              recipeId: meal.id,
              source: "spoonacular",
            });
          }
        }
        // FIX-food-003: the generate response carries no per-meal
        // nutrition (meal.nutrition / meal.calories above are absent in
        // practice, so every meal stored nulls). Enrich from the
        // recipe-information bulk endpoint via the feed cache. A meal
        // the bulk response omits keeps its nulls — honest absence,
        // never an estimate or a split of the day totals. Enrichment
        // failure must not fail the plan.
        try {
          const nutrition = await getSpoonacularRecipeNutrition(meals.map((m) => m.recipeId));
          if (nutrition.ok && nutrition.data) {
            for (const m of meals) {
              const n = nutrition.data[String(m.recipeId)];
              if (!n) continue;
              m.calories = n.calories;
              m.protein = n.protein;
              m.carbs = n.carbs;
              m.fat = n.fat;
            }
          }
        } catch { /* nutrition enrichment is best-effort */ }
      } catch (e) {
        return { ok: false, error: `spoonacular unreachable: ${e instanceof Error ? e.message : String(e)}` };
      }
    } else {
      return {
        ok: false,
        error: "No recipe library configured. Add recipes via food.recipe-add (with slot: Breakfast|Lunch|Dinner|Snack) or set SPOONACULAR_API_KEY for live meal-plan generation. Concord does not ship hardcoded meal templates.",
      };
    }
    if (!state.mealPlans.has(userId)) state.mealPlans.set(userId, []);
    const existing = state.mealPlans.get(userId);
    const start = new Date(startDate).getTime();
    const end = start + days * 86400000;
    const kept = existing.filter(m => {
      const t = new Date(m.date).getTime();
      return !(t >= start && t < end);
    });
    state.mealPlans.set(userId, [...kept, ...meals]);
    saveStateIfAvailable();
    return { ok: true, result: { meals, days } };
  });

  registerLensAction("food", "grocery-list-build", (ctx, _artifact, params = {}) => {
  try {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const r = buildShopping(s, userId, params);
    return { ok: true, result: { byAisle: r.byAisle, meals: r.meals, days: r.days } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("food", "recipe-import-url", async (ctx, _artifact, params = {}) => {
    const url = String(params.url || "").trim();
    if (!url) return { ok: false, error: "url required" };
    if (typeof fetch !== "function") return { ok: false, error: "fetch unavailable" };
    let html = "";
    try {
      const ac = new AbortController();
      const t = setTimeout(() => ac.abort(), 8000);
      // `url` is caller-supplied (highest-priority SSRF surface in this
      // domain) — routed through the SSRF-guarded keyless fetch
      // (public-fetch.js) instead of a bare fetch() so the scheme
      // allowlist/private-IP-block/DNS-rebinding-pin actually protects this
      // user-controlled-URL path. On guard rejection, fetchPublicUrl throws
      // with `.code === "SSRF_BLOCKED"` — caught below as an honest failure
      // without leaking the guard's internal reason.
      const r = await fetchPublicUrl(url, { signal: ac.signal, headers: { "user-agent": "ConcordFoodLens/1.0" } });
      clearTimeout(t);
      if (!r.ok) return { ok: false, error: `HTTP ${r.status}` };
      html = await r.text();
    } catch (e) {
      if (e?.code === "SSRF_BLOCKED") return { ok: false, error: "url not allowed" };
      return { ok: false, error: e?.message || "fetch failed" };
    }
    const jsonldMatch = html.match(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
    if (jsonldMatch) {
      for (const block of jsonldMatch) {
        const body = block.replace(/<script[^>]*>/, "").replace(/<\/script>/, "");
        try {
          const parsed = JSON.parse(body);
          const recipe = findRecipeNode(parsed);
          if (recipe) return { ok: true, result: { recipe: shapeRecipe(recipe, url), source: "jsonld" } };
        } catch { /* try next */ }
      }
    }
    if (!ctx?.llm?.chat) return { ok: false, error: "no JSON-LD and llm unavailable" };
    const stripped = html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 6000);
    const sys = `You are a recipe extraction engine. Output ONLY JSON: {"recipe":{"title":"","servings":4,"totalTimeMin":30,"ingredients":[{"qty":2,"unit":"tbsp","item":"olive oil"}],"steps":[{"order":1,"instruction":"..."}],"nutrition":{"calories":0,"protein_g":0,"carbs_g":0,"fat_g":0}}}. If you cannot find a recipe, output {"recipe":null}.`;
    try {
      const llmRes = await ctx.llm.chat({
        messages: [
          { role: "system", content: sys },
          { role: "user", content: `Page text:\n${stripped}\n\nExtract.` },
        ],
        temperature: 0.1, maxTokens: 2048, slot: "utility",
      });
      const raw = String(llmRes?.text || llmRes?.content || "").trim();
      const parsed = extractJsonFood(raw);
      if (!parsed?.recipe) return { ok: false, error: "extraction failed", raw: raw.slice(0, 200) };
      return { ok: true, result: { recipe: shapeRecipe(parsed.recipe, url), source: "llm" } };
    } catch (e) {
      return { ok: false, error: e?.message || "llm extract failed" };
    }
  });

  // ─── Yelp 2026 parity — restaurant discovery ────────────────────────
  // Businesses, search/filter, reviews + ratings, photos, tips,
  // check-ins, collections, reservations + waitlist. Businesses/reviews
  // are a shared directory; collections/reservations are per-user.

  const yid = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const ynow = () => new Date().toISOString();
  const yaid = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const ylistB = (map, k) => { if (!map.has(k)) map.set(k, []); return map.get(k); };
  const ynum = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  const yclamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const yclean = (v, max = 200) => String(v == null ? "" : v).trim().slice(0, max);
  const GLOBAL_MEAN_RATING = 3.7; // prior for Bayesian ranking

  function hhmmToMin(s) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || ""));
    if (!m) return null;
    return yclamp(Number(m[1]), 0, 23) * 60 + yclamp(Number(m[2]), 0, 59);
  }
  function isOpenNow(biz) {
    if (!biz.hours || !biz.hours.open || !biz.hours.close) return null;
    const o = hhmmToMin(biz.hours.open), c = hhmmToMin(biz.hours.close);
    if (o == null || c == null) return null;
    const now = new Date();
    if (Array.isArray(biz.closedDays) && biz.closedDays.includes(now.getDay())) return false;
    const cur = now.getHours() * 60 + now.getMinutes();
    return c >= o ? (cur >= o && cur < c) : (cur >= o || cur < c); // tolerate past-midnight close
  }
  function bizAggregate(s, bizId) {
    const revs = s.reviews.get(bizId) || [];
    const sum = revs.reduce((a, r) => a + ynum(r.rating), 0);
    return {
      rating: revs.length ? Math.round((sum / revs.length) * 10) / 10 : 0,
      reviewCount: revs.length,
      photoCount: (s.photos.get(bizId) || []).length,
      tipCount: (s.tips.get(bizId) || []).length,
      checkinCount: (s.checkins.get(bizId) || []).length,
    };
  }
  function bizView(s, biz) {
    return { ...biz, ...bizAggregate(s, biz.id), openNow: isOpenNow(biz) };
  }
  function presentBiz(ctx, s, biz) {
    return presentOwnedId(ctx, yaid(ctx), bizView(s, biz), "ownerUserId", { label: "Owner", nameKey: "ownerDisplayName" });
  }
  function presentFoodPerson(ctx, row) {
    const { votes, ...rest } = row || {};
    const presented = presentOwnedId(ctx, yaid(ctx), rest, "userId", { label: "Diner" });
    if (votes && typeof votes === "object" && !presented.voteCounts) {
      presented.voteCounts = {
        useful: (votes.useful || []).length,
        funny: (votes.funny || []).length,
        cool: (votes.cool || []).length,
      };
    }
    return presented;
  }

  // ── Businesses ──────────────────────────────────────────────────────
  registerLensAction("food", "biz-create", (ctx, _a, params = {}) => {
  try {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = yclean(params.name, 120);
    if (!name) return { ok: false, error: "name required" };
    const cuisine = yclean(params.cuisine || params.category, 60).toLowerCase();
    if (!cuisine) return { ok: false, error: "cuisine required" };
    const biz = {
      id: yid("biz"),
      ownerUserId: yaid(ctx),
      name, cuisine,
      priceTier: yclamp(Math.round(ynum(params.priceTier, 2)), 1, 4),
      neighborhood: yclean(params.neighborhood, 80) || null,
      address: yclean(params.address, 160) || null,
      phone: yclean(params.phone, 32) || null,
      lat: Number.isFinite(Number(params.lat)) ? Number(params.lat) : null,
      lng: Number.isFinite(Number(params.lng)) ? Number(params.lng) : null,
      hours: (params.hours && params.hours.open && params.hours.close)
        ? { open: yclean(params.hours.open, 5), close: yclean(params.hours.close, 5) } : null,
      closedDays: Array.isArray(params.closedDays)
        ? params.closedDays.map((d) => yclamp(Math.round(ynum(d)), 0, 6)) : [],
      createdAt: ynow(),
    };
    s.businesses.set(biz.id, biz);
    saveStateIfAvailable();
    return { ok: true, result: { business: presentBiz(ctx, s, biz) } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("food", "biz-list", (ctx, _a, _params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const businesses = [...s.businesses.values()].map((b) => presentBiz(ctx, s, b));
    return { ok: true, result: { businesses, count: businesses.length } };
  });

  registerLensAction("food", "biz-search", (ctx, _a, params = {}) => {
  try {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const q = yclean(params.query, 80).toLowerCase();
    const cuisine = yclean(params.cuisine, 60).toLowerCase();
    const priceTier = params.priceTier != null ? Math.round(ynum(params.priceTier)) : null;
    const minRating = ynum(params.minRating, 0);
    const neighborhood = yclean(params.neighborhood, 80).toLowerCase();
    let rows = [...s.businesses.values()].map((b) => presentBiz(ctx, s, b));
    if (q) rows = rows.filter((b) => b.name.toLowerCase().includes(q) || b.cuisine.includes(q));
    if (cuisine) rows = rows.filter((b) => b.cuisine === cuisine);
    if (priceTier) rows = rows.filter((b) => b.priceTier === priceTier);
    if (minRating > 0) rows = rows.filter((b) => b.rating >= minRating);
    if (neighborhood) rows = rows.filter((b) => (b.neighborhood || "").toLowerCase().includes(neighborhood));
    if (params.openNow === true) rows = rows.filter((b) => b.openNow === true);
    const sort = params.sort === "reviews" ? "reviews" : params.sort === "name" ? "name" : "rating";
    rows.sort((a, b) => sort === "name" ? a.name.localeCompare(b.name)
      : sort === "reviews" ? b.reviewCount - a.reviewCount
      : (b.rating - a.rating) || (b.reviewCount - a.reviewCount));
    return { ok: true, result: { businesses: rows, count: rows.length } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("food", "biz-detail", (ctx, _a, params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const biz = s.businesses.get(String(params.id));
    if (!biz) return { ok: false, error: "business not found" };
    return {
      ok: true,
      result: {
        business: presentBiz(ctx, s, biz),
        reviews: (s.reviews.get(biz.id) || []).slice().reverse().map((r) => presentFoodPerson(ctx, r)),
        photos: (s.photos.get(biz.id) || []).slice().reverse().map((r) => presentFoodPerson(ctx, r)),
        tips: (s.tips.get(biz.id) || []).slice().reverse().map((r) => presentFoodPerson(ctx, r)),
      },
    };
  });

  registerLensAction("food", "biz-delete", (ctx, _a, params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const biz = s.businesses.get(String(params.id));
    if (!biz) return { ok: false, error: "business not found" };
    if (biz.ownerUserId !== yaid(ctx)) return { ok: false, error: "only the owner can delete this business" };
    s.businesses.delete(biz.id);
    s.reviews.delete(biz.id); s.photos.delete(biz.id);
    s.tips.delete(biz.id); s.checkins.delete(biz.id); s.waitlist.delete(biz.id);
    saveStateIfAvailable();
    return { ok: true, result: { deleted: biz.id } };
  });

  // ── Reviews ─────────────────────────────────────────────────────────
  registerLensAction("food", "review-create", (ctx, _a, params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const biz = s.businesses.get(String(params.bizId));
    if (!biz) return { ok: false, error: "business not found" };
    const rating = Math.round(ynum(params.rating));
    if (rating < 1 || rating > 5) return { ok: false, error: "rating must be 1–5" };
    const userId = yaid(ctx);
    const revs = ylistB(s.reviews, biz.id);
    const existing = revs.find((r) => r.userId === userId);
    if (existing) {
      existing.rating = rating;
      existing.text = yclean(params.text, 2000);
      existing.updatedAt = ynow();
      saveStateIfAvailable();
      return { ok: true, result: { review: presentFoodPerson(ctx, existing), updated: true, aggregate: bizAggregate(s, biz.id) } };
    }
    const review = {
      id: yid("rev"), bizId: biz.id, userId, rating,
      text: yclean(params.text, 2000),
      votes: { useful: [], funny: [], cool: [] },
      createdAt: ynow(),
    };
    revs.push(review);
    saveStateIfAvailable();
    return { ok: true, result: { review: presentFoodPerson(ctx, review), updated: false, aggregate: bizAggregate(s, biz.id) } };
  });

  registerLensAction("food", "review-list", (ctx, _a, params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const biz = s.businesses.get(String(params.bizId));
    if (!biz) return { ok: false, error: "business not found" };
    const reviews = (s.reviews.get(biz.id) || []).slice().reverse().map((r) => presentFoodPerson(ctx, {
      ...r,
      voteCounts: { useful: r.votes.useful.length, funny: r.votes.funny.length, cool: r.votes.cool.length },
    }));
    return { ok: true, result: { reviews, aggregate: bizAggregate(s, biz.id) } };
  });

  registerLensAction("food", "review-delete", (ctx, _a, params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const revs = s.reviews.get(String(params.bizId)) || [];
    const i = revs.findIndex((r) => r.id === params.id && r.userId === yaid(ctx));
    if (i < 0) return { ok: false, error: "review not found" };
    revs.splice(i, 1);
    saveStateIfAvailable();
    return { ok: true, result: { deleted: params.id, aggregate: bizAggregate(s, String(params.bizId)) } };
  });

  registerLensAction("food", "review-vote", (ctx, _a, params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const kind = ["useful", "funny", "cool"].includes(params.kind) ? params.kind : null;
    if (!kind) return { ok: false, error: "kind must be useful/funny/cool" };
    const review = (s.reviews.get(String(params.bizId)) || []).find((r) => r.id === params.id);
    if (!review) return { ok: false, error: "review not found" };
    const userId = yaid(ctx);
    const arr = review.votes[kind];
    const had = arr.includes(userId);
    review.votes[kind] = had ? arr.filter((u) => u !== userId) : [...arr, userId];
    saveStateIfAvailable();
    return { ok: true, result: { kind, count: review.votes[kind].length, voted: !had } };
  });

  // ── Photos + tips ───────────────────────────────────────────────────
  registerLensAction("food", "photo-add", (ctx, _a, params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const biz = s.businesses.get(String(params.bizId));
    if (!biz) return { ok: false, error: "business not found" };
    const photo = {
      id: yid("pho"), bizId: biz.id, userId: yaid(ctx),
      caption: yclean(params.caption, 240),
      url: yclean(params.url, 500) || null,
      createdAt: ynow(),
    };
    ylistB(s.photos, biz.id).push(photo);
    saveStateIfAvailable();
    return { ok: true, result: { photo, photoCount: s.photos.get(biz.id).length } };
  });

  registerLensAction("food", "photo-list", (ctx, _a, params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!s.businesses.has(String(params.bizId))) return { ok: false, error: "business not found" };
    return { ok: true, result: { photos: (s.photos.get(String(params.bizId)) || []).slice().reverse() } };
  });

  registerLensAction("food", "tip-add", (ctx, _a, params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const biz = s.businesses.get(String(params.bizId));
    if (!biz) return { ok: false, error: "business not found" };
    const text = yclean(params.text, 280);
    if (!text) return { ok: false, error: "tip text required" };
    const tip = { id: yid("tip"), bizId: biz.id, userId: yaid(ctx), text, createdAt: ynow() };
    ylistB(s.tips, biz.id).push(tip);
    saveStateIfAvailable();
    return { ok: true, result: { tip } };
  });

  registerLensAction("food", "tip-list", (ctx, _a, params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!s.businesses.has(String(params.bizId))) return { ok: false, error: "business not found" };
    return { ok: true, result: { tips: (s.tips.get(String(params.bizId)) || []).slice().reverse() } };
  });

  // ── Check-ins ───────────────────────────────────────────────────────
  registerLensAction("food", "checkin", (ctx, _a, params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const biz = s.businesses.get(String(params.bizId));
    if (!biz) return { ok: false, error: "business not found" };
    const userId = yaid(ctx);
    const entry = { id: yid("chk"), bizId: biz.id, userId, note: yclean(params.note, 200), at: ynow() };
    ylistB(s.checkins, biz.id).push(entry);
    const mine = (s.checkins.get(biz.id) || []).filter((c) => c.userId === userId);
    saveStateIfAvailable();
    return { ok: true, result: { checkin: entry, visitNumber: mine.length, totalCheckins: s.checkins.get(biz.id).length } };
  });

  registerLensAction("food", "checkin-history", (ctx, _a, _params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = yaid(ctx);
    const history = [];
    for (const [bizId, list] of s.checkins.entries()) {
      const biz = s.businesses.get(bizId);
      for (const c of list) {
        if (c.userId === userId) history.push({ ...c, bizName: biz ? biz.name : "(removed)" });
      }
    }
    history.sort((a, b) => b.at.localeCompare(a.at));
    return { ok: true, result: { checkins: history, count: history.length } };
  });

  // ── Collections (curated lists) ─────────────────────────────────────
  registerLensAction("food", "collection-create", (ctx, _a, params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = yclean(params.name, 120);
    if (!name) return { ok: false, error: "name required" };
    const col = {
      id: yid("col"), name,
      description: yclean(params.description, 400) || null,
      bizIds: [], createdAt: ynow(),
    };
    ylistB(s.collections, yaid(ctx)).push(col);
    saveStateIfAvailable();
    return { ok: true, result: { collection: col } };
  });

  registerLensAction("food", "collection-list", (ctx, _a, _params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const cols = (s.collections.get(yaid(ctx)) || []).map((c) => ({ ...c, bizCount: c.bizIds.length }));
    return { ok: true, result: { collections: cols, count: cols.length } };
  });

  registerLensAction("food", "collection-add-biz", (ctx, _a, params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const col = (s.collections.get(yaid(ctx)) || []).find((c) => c.id === params.collectionId);
    if (!col) return { ok: false, error: "collection not found" };
    if (!s.businesses.has(String(params.bizId))) return { ok: false, error: "business not found" };
    const remove = params.remove === true;
    if (remove) col.bizIds = col.bizIds.filter((b) => b !== params.bizId);
    else if (!col.bizIds.includes(params.bizId)) col.bizIds.push(String(params.bizId));
    saveStateIfAvailable();
    return { ok: true, result: { collectionId: col.id, bizCount: col.bizIds.length, added: !remove } };
  });

  registerLensAction("food", "collection-detail", (ctx, _a, params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const col = (s.collections.get(yaid(ctx)) || []).find((c) => c.id === params.id);
    if (!col) return { ok: false, error: "collection not found" };
    const businesses = col.bizIds
      .map((id) => s.businesses.get(id))
      .filter(Boolean)
      .map((b) => presentBiz(ctx, s, b));
    return { ok: true, result: { collection: col, businesses } };
  });

  registerLensAction("food", "collection-delete", (ctx, _a, params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.collections.get(yaid(ctx)) || [];
    const i = arr.findIndex((c) => c.id === params.id);
    if (i < 0) return { ok: false, error: "collection not found" };
    arr.splice(i, 1);
    saveStateIfAvailable();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Reservations + waitlist ─────────────────────────────────────────
  registerLensAction("food", "reservation-create", (ctx, _a, params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const biz = s.businesses.get(String(params.bizId));
    if (!biz) return { ok: false, error: "business not found" };
    const partySize = Math.round(ynum(params.partySize));
    if (partySize < 1 || partySize > 50) return { ok: false, error: "partySize must be 1–50" };
    const dateTime = yclean(params.dateTime, 40);
    if (!dateTime) return { ok: false, error: "dateTime required" };
    const resv = {
      id: yid("res"), bizId: biz.id, bizName: biz.name,
      userId: yaid(ctx), partySize, dateTime,
      notes: yclean(params.notes, 300) || null,
      status: "confirmed", createdAt: ynow(),
    };
    ylistB(s.reservations, yaid(ctx)).push(resv);
    saveStateIfAvailable();
    return { ok: true, result: { reservation: resv } };
  });

  registerLensAction("food", "reservation-list", (ctx, _a, _params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const reservations = [...(s.reservations.get(yaid(ctx)) || [])]
      .sort((a, b) => String(a.dateTime).localeCompare(String(b.dateTime)));
    return { ok: true, result: { reservations, count: reservations.length } };
  });

  registerLensAction("food", "reservation-cancel", (ctx, _a, params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const resv = (s.reservations.get(yaid(ctx)) || []).find((r) => r.id === params.id);
    if (!resv) return { ok: false, error: "reservation not found" };
    resv.status = "cancelled";
    saveStateIfAvailable();
    return { ok: true, result: { reservation: resv } };
  });

  registerLensAction("food", "waitlist-join", (ctx, _a, params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const biz = s.businesses.get(String(params.bizId));
    if (!biz) return { ok: false, error: "business not found" };
    const partySize = Math.round(ynum(params.partySize));
    if (partySize < 1 || partySize > 50) return { ok: false, error: "partySize must be 1–50" };
    const queue = ylistB(s.waitlist, biz.id).filter((e) => e.status === "waiting");
    const userId = yaid(ctx);
    if (queue.some((e) => e.userId === userId)) return { ok: false, error: "already on this waitlist" };
    const position = queue.length + 1;
    // estimate: ~12 min per party ahead + table-turn factor for larger parties
    const estimatedWaitMin = queue.length * 12 + Math.ceil(partySize / 4) * 5;
    const entry = {
      id: yid("wl"), bizId: biz.id, userId, partySize,
      position, estimatedWaitMin, status: "waiting", joinedAt: ynow(),
    };
    s.waitlist.get(biz.id).push(entry);
    saveStateIfAvailable();
    return { ok: true, result: { entry, position, estimatedWaitMin } };
  });

  registerLensAction("food", "waitlist-status", (ctx, _a, _params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = yaid(ctx);
    const entries = [];
    for (const [bizId, list] of s.waitlist.entries()) {
      const biz = s.businesses.get(bizId);
      const waiting = list.filter((e) => e.status === "waiting");
      for (const e of waiting) {
        if (e.userId === userId) {
          const pos = waiting.findIndex((x) => x.id === e.id) + 1;
          entries.push({ ...e, position: pos, estimatedWaitMin: (pos - 1) * 12 + Math.ceil(e.partySize / 4) * 5, bizName: biz ? biz.name : "(removed)" });
        }
      }
    }
    return { ok: true, result: { entries, count: entries.length } };
  });

  registerLensAction("food", "waitlist-leave", (ctx, _a, params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = s.waitlist.get(String(params.bizId)) || [];
    const entry = list.find((e) => e.id === params.id && e.userId === yaid(ctx));
    if (!entry) return { ok: false, error: "waitlist entry not found" };
    entry.status = params.seated === true ? "seated" : "left";
    saveStateIfAvailable();
    return { ok: true, result: { entry } };
  });

  // ── Discovery aggregates ────────────────────────────────────────────
  registerLensAction("food", "top-restaurants", (ctx, _a, params = {}) => {
  try {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const C = 5; // Bayesian prior weight — damps low-review-count outliers
    const ranked = [...s.businesses.values()]
      .map((b) => {
        const agg = bizAggregate(s, b.id);
        const score = (C * GLOBAL_MEAN_RATING + agg.rating * agg.reviewCount) / (C + agg.reviewCount);
        return { ...b, ...agg, openNow: isOpenNow(b), rankScore: Math.round(score * 1000) / 1000 };
      })
      .filter((b) => b.reviewCount > 0)
      .sort((a, b) => b.rankScore - a.rankScore)
      .slice(0, yclamp(Math.round(ynum(params.limit, 25)), 1, 100))
      .map((b, i) => ({ ...b, rank: i + 1 }));
    return { ok: true, result: { restaurants: ranked, count: ranked.length } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("food", "cuisine-facets", (ctx, _a, _params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const counts = new Map();
    for (const b of s.businesses.values()) counts.set(b.cuisine, (counts.get(b.cuisine) || 0) + 1);
    const facets = [...counts.entries()]
      .map(([cuisine, count]) => ({ cuisine, count }))
      .sort((a, b) => b.count - a.count);
    return { ok: true, result: { facets, total: s.businesses.size } };
  });

  registerLensAction("food", "food-discover-dashboard", (ctx, _a, _params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = yaid(ctx);
    let myReviews = 0;
    for (const list of s.reviews.values()) myReviews += list.filter((r) => r.userId === userId).length;
    let myCheckins = 0;
    for (const list of s.checkins.values()) myCheckins += list.filter((c) => c.userId === userId).length;
    const resv = (s.reservations.get(userId) || []).filter((r) => r.status === "confirmed");
    let onWaitlists = 0;
    for (const list of s.waitlist.values()) onWaitlists += list.filter((e) => e.userId === userId && e.status === "waiting").length;
    return {
      ok: true,
      result: {
        businesses: s.businesses.size,
        cuisines: new Set([...s.businesses.values()].map((b) => b.cuisine)).size,
        myReviews,
        myCheckins,
        myCollections: (s.collections.get(userId) || []).length,
        upcomingReservations: resv.length,
        onWaitlists,
      },
    };
  });

  // ─── Parity backlog — barcode, recipe photos/ratings, calorie goals,
  // pantry-aware auto meal-plans, aisle-grouped shopping, restaurant map ──

  function getFoodState2() {
    const s = getFoodState();
    if (!s) return null;
    for (const k of [
      "recipes", "recipePhotos", "recipeRatings", "recipeCooks",
      "nutritionGoals", "storeLayouts",
    ]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
    return s;
  }

  /**
   * barcode-lookup — resolve a product barcode (UPC/EAN) to name +
   * nutrition via the free, keyless Open Food Facts API.
   * params: { barcode }
   */
  registerLensAction("food", "barcode-lookup", async (_ctx, _a, params = {}) => {
    const barcode = String(params.barcode || "").replace(/\D/g, "").trim();
    if (!barcode || barcode.length < 6) {
      return { ok: false, error: "barcode must be at least 6 digits" };
    }
    try {
      const { cachedFetchJson } = await import("../lib/external-fetch.js");
      const data = await cachedFetchJson(
        `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(barcode)}.json?fields=code,product_name,brands,nutriments,serving_size,nutriscore_grade,categories,image_front_small_url`,
        { ttlMs: 24 * 60 * 60 * 1000 },
      );
      if (!data || data.status === 0 || !data.product) {
        return { ok: true, result: { found: false, barcode } };
      }
      const p = data.product;
      const n = p.nutriments || {};
      // raw — the un-rounded per-serving (or per-100g fallback) value in
      // the source unit. per() rounds to 1 decimal for display macros;
      // sodium is in grams and tiny, so it must be converted to mg from
      // the raw value before rounding or the precision is lost.
      const hasServing = Number.isFinite(Number(n["energy-kcal_serving"]));
      const raw = (key) => {
        const v = Number(n[`${key}_serving`]);
        if (Number.isFinite(v)) return v;
        const v100 = Number(n[`${key}_100g`]);
        return Number.isFinite(v100) ? v100 : 0;
      };
      const per = (key) => Math.round(raw(key) * 10) / 10;
      return {
        ok: true,
        result: {
          found: true,
          barcode,
          name: String(p.product_name || "").trim() || "Unknown product",
          brand: String(p.brands || "").trim() || null,
          servingSize: String(p.serving_size || "").trim() || null,
          basis: hasServing ? "serving" : "100g",
          nutriScore: (p.nutriscore_grade || "").toUpperCase() || null,
          imageUrl: p.image_front_small_url || null,
          nutrition: {
            calories: per("energy-kcal"),
            protein_g: per("proteins"),
            carbs_g: per("carbohydrates"),
            fat_g: per("fat"),
            sugar_g: per("sugars"),
            sodium_mg: Math.round(raw("sodium") * 1000),
          },
          source: "openfoodfacts",
        },
      };
    } catch (e) {
      return { ok: false, error: `openfoodfacts unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  /**
   * recipe-add / recipe-list — user recipe library. Recipes carry a
   * slot so meal-plan-auto and meal-plan-generate can use them.
   */
  // One recipe store (food-walk B1/B2/B3): imports, hand-made recipes, the week plan, the
  // shopping list and Cook Mode all read and write these lens-state recipes. A recipe keeps its
  // ingredients AND its steps, where it came from, and how long it takes.
  const RECIPE_SLOTS = ["Breakfast", "Lunch", "Dinner", "Snack"];
  function cleanRecipeInput(params, base = {}) {
    const out = { ...base };
    if (params.title !== undefined) out.title = String(params.title || "").trim().slice(0, 200);
    if (params.slot !== undefined) out.slot = RECIPE_SLOTS.includes(params.slot) ? params.slot : "";
    if (params.servings !== undefined) out.servings = Math.max(1, Math.min(500, Math.round(Number(params.servings) || 1)));
    for (const k of ["calories", "protein", "carbs", "fat"]) if (params[k] !== undefined) out[k] = Math.max(0, Number(params[k]) || 0);
    for (const k of ["prepMin", "cookMin"]) if (params[k] !== undefined) out[k] = Math.max(0, Math.min(10080, Math.round(Number(params[k]) || 0)));
    if (params.notes !== undefined) out.notes = String(params.notes || "").trim().slice(0, 4000);
    if (params.tags !== undefined) out.tags = Array.isArray(params.tags) ? params.tags.map((t) => String(t).toLowerCase().trim()).filter(Boolean).slice(0, 12) : [];
    if (params.ingredients !== undefined) {
      out.ingredients = (Array.isArray(params.ingredients) ? params.ingredients : []).slice(0, 200).map((i) => {
        if (typeof i === "string") return { item: i.trim(), qty: null, unit: "", raw: i.trim(), aisle: null };
        const qty = i.qty === null || i.qty === undefined || i.qty === "" ? null : (Number(i.qty) || null);
        return {
          item: String(i.item || i.name || "").trim().slice(0, 200),
          qty,
          unit: String(i.unit || (qty == null ? "" : "item")).slice(0, 30),
          raw: i.raw ? String(i.raw).slice(0, 300) : undefined,
          aisle: String(i.aisle || "").trim() || null,
        };
      }).filter((i) => i.item);
    }
    if (params.steps !== undefined) {
      out.steps = (Array.isArray(params.steps) ? params.steps : String(params.steps || "").split(/\n+/))
        .map((st) => (typeof st === "object" && st ? String(st.instruction || st.text || "") : String(st)))
        .map((t) => t.replace(/^\s*\d+[.)]\s*/, "").trim()).filter(Boolean).slice(0, 100).map((t) => t.slice(0, 1500));
    }
    if (params.sourceUrl !== undefined) {
      const url = String(params.sourceUrl || "").trim().slice(0, 500);
      let domain = "";
      try { domain = url ? new URL(url).hostname.replace(/^www\./, "") : ""; } catch { /* not a url */ }
      out.sourceUrl = domain ? url : "";
      out.sourceDomain = domain;
    }
    return out;
  }

  registerLensAction("food", "recipe-add", (ctx, _a, params = {}) => {
  try {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const title = String(params.title || "").trim();
    if (!title) return { ok: false, error: "title required" };
    if (!s.recipes.has(userId)) s.recipes.set(userId, []);
    const recipe = cleanRecipeInput({ ...params, title }, {
      id: `rec_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      slot: "", servings: 1, calories: 0, protein: 0, carbs: 0, fat: 0, prepMin: 0, cookMin: 0,
      notes: "", tags: [], ingredients: [], steps: [], sourceUrl: "", sourceDomain: "",
      createdAt: new Date().toISOString(),
    });
    s.recipes.get(userId).push(recipe);
    saveStateIfAvailable();
    return { ok: true, result: { recipe } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("food", "recipe-update", (ctx, _a, params = {}) => {
  try {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || params.recipeId || "").trim();
    const list = s.recipes.get(userId) || [];
    const i = list.findIndex((r) => r.id === id);
    if (i < 0) return { ok: false, error: "recipe not found" };
    if (params.title !== undefined && !String(params.title).trim()) return { ok: false, error: "title required" };
    list[i] = { ...cleanRecipeInput(params, list[i]), id, updatedAt: new Date().toISOString() };
    saveStateIfAvailable();
    return { ok: true, result: { recipe: list[i] } };
    } catch (e) { return handlerFailure(e); }
});

  // ─── Retiring the old Cooking lens into Food ─────────────────────────
  // The Cooking lens kept its own store (STATE.cookingLens). These three
  // actions bring what was unique there into Food: moving your recipes and
  // pantry across, reading a recipe off a photo, and USDA nutrition.

  /**
   * cooking-import — copy the caller's recipes and pantry from the old
   * Cooking lens into Food. Safe to run twice: each copied recipe remembers
   * the Cooking id it came from (importedFrom) and is never copied again.
   * Pantry rows with the same name are skipped, not doubled.
   */
  registerLensAction("food", "cooking-import", (ctx, _a, params = {}) => {
  try {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const old = globalThis._concordSTATE?.cookingLens;
    const oldRecipes = old?.recipes instanceof Map ? (old.recipes.get(userId) || []) : [];
    const oldPantry = old?.pantry instanceof Map ? (old.pantry.get(userId) || []) : [];
    if (!s.recipes.has(userId)) s.recipes.set(userId, []);
    if (!s.pantry.has(userId)) s.pantry.set(userId, []);
    const mine = s.recipes.get(userId);
    const pantry = s.pantry.get(userId);
    const done = new Set(mine.map((r) => r.importedFrom).filter(Boolean));
    const dryRun = params.dryRun === true;
    let recipesCopied = 0, recipesSkipped = 0, pantryCopied = 0, pantrySkipped = 0;
    for (const r of oldRecipes) {
      if (!r || !r.id || done.has(r.id) || !String(r.title || "").trim()) { recipesSkipped++; continue; }
      recipesCopied++;
      if (dryRun) continue;
      const tags = (Array.isArray(r.tags) ? r.tags : []).filter((t) => t !== "photo-import");
      const recipe = cleanRecipeInput({
        title: r.title,
        servings: r.servings || 1,
        prepMin: r.prepMin || 0,
        cookMin: r.cookMin || 0,
        notes: r.notes || "",
        tags,
        sourceUrl: r.sourceUrl || "",
        ingredients: (Array.isArray(r.ingredients) ? r.ingredients : []).map((i) => (typeof i === "string"
          ? i
          : { item: i.name || i.item || "", qty: i.qty ?? null, unit: i.unit || "" })),
        steps: Array.isArray(r.steps) ? r.steps : [],
      }, {
        id: `rec_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        slot: "", servings: 1, calories: 0, protein: 0, carbs: 0, fat: 0, prepMin: 0, cookMin: 0,
        notes: "", tags: [], ingredients: [], steps: [], sourceUrl: "", sourceDomain: "",
        createdAt: r.createdAt || new Date().toISOString(),
      });
      recipe.importedFrom = r.id;
      mine.push(recipe);
      done.add(r.id);
    }
    const have = new Set(pantry.map((p) => normName(p.itemName)));
    for (const p of oldPantry) {
      const nm = String(p?.name || "").trim();
      if (!nm || have.has(normName(nm))) { pantrySkipped++; continue; }
      pantryCopied++;
      if (dryRun) continue;
      pantry.push({
        id: `pan_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        itemName: nm,
        qty: Number.isFinite(Number(p.qty)) && p.qty !== null ? Number(p.qty) : 1,
        unit: String(p.unit || "item"),
        purchaseDate: String(p.addedAt || new Date().toISOString()).slice(0, 10),
        expirationDate: null,
        location: "pantry",
      });
      have.add(normName(nm));
    }
    if (!dryRun && (recipesCopied || pantryCopied)) saveStateIfAvailable();
    return { ok: true, result: { recipesCopied, recipesSkipped, pantryCopied, pantrySkipped, dryRun, waiting: recipesCopied + pantryCopied } };
    } catch (e) { return handlerFailure(e); }
  });

  /**
   * recipe-import-photo — read a printed recipe off a photo with the vision
   * brain. Returns a preview in the same shape as recipe-import-url; nothing
   * is saved until the cook checks it and saves it with recipe-add.
   */
  registerLensAction("food", "recipe-import-photo", async (_ctx, _a, params = {}) => {
    const imageB64 = typeof params.imageB64 === "string" ? params.imageB64.replace(/^data:image\/\w+;base64,/, "") : "";
    const imageUrl = String(params.imageUrl || "").trim();
    if (!imageB64 && !imageUrl) return { ok: false, error: "imageB64 or imageUrl required" };
    if (imageB64.length > 8_000_000) return { ok: false, error: "photo too large" };
    const prompt = "You are reading a printed recipe from a cookbook page or card. Transcribe it as strict JSON only, no prose, with this exact shape: {\"title\":\"\",\"servings\":4,\"prepMin\":0,\"cookMin\":0,\"ingredients\":[\"1 cup flour\"],\"steps\":[\"Step one\"]}. Copy the recipe's real words and amounts. If a field is not visible, use an empty string, 0, or an empty array. Do not invent anything.";
    let vis;
    try {
      vis = imageB64 ? await callVision(imageB64, prompt) : await callVisionUrl(imageUrl, prompt);
    } catch (e) {
      return { ok: false, error: "photo_reader_unavailable", reason: e instanceof Error ? e.message : String(e), message: "The photo reader isn't reachable right now. You can type the recipe in yourself." };
    }
    if (!vis?.ok) return { ok: false, error: "photo_reader_unavailable", reason: String(vis?.error || "no_answer"), message: "The photo reader isn't reachable right now. You can type the recipe in yourself." };
    let parsed;
    try {
      const m = /\{[\s\S]*\}/.exec(String(vis.content || ""));
      parsed = JSON.parse(m ? m[0] : String(vis.content || ""));
    } catch { return { ok: false, error: "no_recipe_found", message: "Couldn't read a recipe from that photo. Try a clearer, straight-on picture." }; }
    if (!String(parsed?.title || "").trim()) return { ok: false, error: "no_recipe_found", message: "No recipe title found in that photo." };
    const ingredients = (Array.isArray(parsed.ingredients) ? parsed.ingredients : []).map(String).map((x) => x.trim()).filter(Boolean);
    const steps = (Array.isArray(parsed.steps) ? parsed.steps : []).map(String).map((x) => x.trim()).filter(Boolean);
    const recipe = shapeRecipe({ title: String(parsed.title).trim(), servings: parsed.servings, ingredients, steps }, "");
    recipe.prepMin = Math.max(0, Math.round(Number(parsed.prepMin) || 0));
    recipe.cookMin = Math.max(0, Math.round(Number(parsed.cookMin) || 0));
    if (!(Number(parsed.prepMin) || Number(parsed.cookMin))) recipe.totalTimeMin = null;
    if (!Number(parsed.servings)) recipe.servings = null;
    return { ok: true, result: { recipe, source: "photo", model: vis.model || null } };
  });

  /**
   * recipe-nutrition-usda — look each ingredient up in USDA FoodData Central
   * and add up what can honestly be added up. Weights convert exactly.
   * Volumes are turned into grams as if the food weighed what water does,
   * and those lines are marked "approx". Counts ("2 eggs", "1 can") and
   * missing amounts have no weight, so they are listed as not counted
   * instead of guessed. The result is stored on the recipe as
   * usdaNutrition; the cook's own calorie figures are never overwritten.
   */
  registerLensAction("food", "recipe-nutrition-usda", async (ctx, _a, params = {}) => {
  try {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || params.recipeId || "").trim();
    const recipe = (s.recipes.get(userId) || []).find((r) => r.id === id);
    if (!recipe) return { ok: false, error: "recipe not found" };
    const ings = Array.isArray(recipe.ingredients) ? recipe.ingredients : [];
    if (!ings.length) return { ok: false, error: "no_ingredients", message: "This recipe has no ingredients to look up." };
    const KEYS = { kcal: ["Energy"], protein: ["Protein"], fat: ["Total lipid (fat)"], carbs: ["Carbohydrate, by difference"] };
    const pick = (food, names) => {
      for (const n of food.foodNutrients || []) {
        const nm = n.nutrientName || n.nutrient?.name || "";
        if (!names.includes(nm)) continue;
        if (nm === "Energy") {
          const eu = String(n.unitName || n.nutrient?.unitName || "").toLowerCase();
          if (eu !== "" && eu !== "kcal") continue;
        }
        const v = Number(n.value ?? n.amount);
        if (Number.isFinite(v)) return v;
      }
      return null;
    };
    const totals = { kcal: 0, protein: 0, fat: 0, carbs: 0 };
    const lines = [];
    let unavailable = null;
    for (const ing of ings.slice(0, 40)) {
      const name = String(ing.item || "").trim();
      const qty = Number(ing.qty);
      let grams = null, approx = false, why = "";
      if (!Number.isFinite(qty) || qty <= 0) why = "no amount";
      else {
        const g = convertQty(qty, ing.unit, "g");
        if (g != null) grams = g;
        else {
          const ml = convertQty(qty, ing.unit, "ml");
          if (ml != null) { grams = ml; approx = true; }
          else why = ing.unit ? `"${ing.unit}" has no weight` : "counted, not weighed";
        }
      }
      if (grams == null) { lines.push({ ingredient: name, counted: false, why }); continue; }
      const found = await getUsdaSearch({ query: name, pageSize: 1 });
      if (!found.ok) {
        unavailable = found.reason || "unavailable";
        lines.push({ ingredient: name, counted: false, grams: r2(grams), why: "USDA lookup failed" });
        continue;
      }
      const food = (found.data?.foods || [])[0];
      if (!food) { lines.push({ ingredient: name, counted: false, grams: r2(grams), why: "no USDA match" }); continue; }
      const f = grams / 100;
      const per = {};
      for (const [k, names] of Object.entries(KEYS)) {
        const v = pick(food, names);
        per[k] = v == null ? null : v * f;
        if (v != null) totals[k] += v * f;
      }
      lines.push({
        ingredient: name, counted: true, approx, grams: Math.round(grams),
        match: { fdcId: food.fdcId, description: food.description, dataType: food.dataType || null },
        kcal: per.kcal == null ? null : Math.round(per.kcal),
      });
    }
    const counted = lines.filter((l) => l.counted).length;
    if (!counted && unavailable) {
      return { ok: false, error: "usda_unavailable", reason: unavailable, message: "USDA FoodData Central didn't answer. Try again later." };
    }
    const servings = Math.max(1, Number(recipe.servings) || 1);
    const round = (o) => ({ kcal: Math.round(o.kcal), protein: r2(o.protein), fat: r2(o.fat), carbs: r2(o.carbs) });
    const usdaNutrition = {
      total: round(totals),
      perServing: round({ kcal: totals.kcal / servings, protein: totals.protein / servings, fat: totals.fat / servings, carbs: totals.carbs / servings }),
      servings,
      counted,
      notCounted: lines.length - counted,
      partial: counted < ings.length,
      hasApprox: lines.some((l) => l.approx),
      lines,
      source: "USDA FoodData Central",
      computedAt: new Date().toISOString(),
    };
    recipe.usdaNutrition = usdaNutrition;
    saveStateIfAvailable();
    return { ok: true, result: { recipeId: recipe.id, usdaNutrition } };
    } catch (e) { return handlerFailure(e); }
  });

  /**
   * food-recalls — the newest US FDA food recall records (openFDA food
   * enforcement reports). Each record notes which of the caller's pantry
   * items its product text names, as a prompt to check the label, never as
   * a verdict. An unreachable feed is an honest failure.
   */
  registerLensAction("food", "food-recalls", async (ctx, _a, params = {}) => {
  try {
    const s = await getFdaFoodRecalls();
    if (!s.ok) return { ok: false, error: "recalls_unavailable", reason: s.reason, message: "The FDA recall feed didn't answer. Try again later." };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const st = getFoodState();
    const names = [...new Set(((st?.pantry?.get(userId)) || []).map((p) => normName(p.itemName)).filter((n) => n.length >= 4))];
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const res = names.map((n) => [n, new RegExp(`\\b${esc(n)}s?\\b`, "i")]);
    const iso = (d) => (/^\d{8}$/.test(String(d || "")) ? `${String(d).slice(0, 4)}-${String(d).slice(4, 6)}-${String(d).slice(6, 8)}` : null);
    const limit = Math.max(1, Math.min(50, Math.round(Number(params.limit) || 20)));
    const recalls = (s.data?.results || []).slice(0, limit).map((x) => {
      const product = String(x.product_description || "").slice(0, 600);
      // Match only the product's name: the text before its first ";" or an
      // "Ingredients" list, so a pantry "milk" doesn't flag every cheese
      // whose ingredients name milk.
      const nameOnly = product.split(/;|\bingredients?\b\s*:/i)[0].slice(0, 160);
      return {
        id: String(x.recall_number || ""),
        product,
        reason: String(x.reason_for_recall || "").slice(0, 600),
        firm: String(x.recalling_firm || ""),
        classification: String(x.classification || ""),
        status: String(x.status || ""),
        distribution: String(x.distribution_pattern || "").slice(0, 300),
        reportDate: iso(x.report_date),
        pantryHits: res.filter(([, re]) => re.test(nameOnly)).map(([n]) => n),
      };
    });
    return { ok: true, result: { recalls, source: "U.S. FDA (openFDA food enforcement reports)", fetchedAt: s.fetchedAt, stale: s.stale } };
    } catch (e) { return handlerFailure(e); }
  });

  registerLensAction("food", "recipe-list", (ctx, _a, _params = {}) => {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const recipes = (s.recipes.get(userId) || []).map((r) => {
      const ratings = (s.recipeRatings.get(userId) || []).filter((x) => x.recipeId === r.id);
      const cooks = (s.recipeCooks.get(userId) || []).filter((x) => x.recipeId === r.id);
      const avgRating = ratings.length
        ? Math.round((ratings.reduce((a, x) => a + x.rating, 0) / ratings.length) * 10) / 10
        : 0;
      return {
        ...r,
        avgRating,
        ratingCount: ratings.length,
        cookCount: cooks.length,
        lastCookedAt: cooks.length ? cooks[cooks.length - 1].cookedAt : null,
        photoCount: (s.recipePhotos.get(userId) || []).filter((x) => x.recipeId === r.id).length,
      };
    });
    // FIX-005: recipes minted from the workbench are private DTUs in the
    // corpus (source "food:recipe:mint"), not lens-state recipes, so this
    // list never showed them and a minted recipe "vanished" on reload.
    // Merge the caller's own minted DTUs in, flagged, so Recipes is one
    // library for everything the user saved as a recipe.
    try {
      const dtus = globalThis._concordSTATE?.dtus;
      if (dtus && typeof dtus.values === "function") {
        const seen = new Set(recipes.map((r) => r.id));
        for (const d of dtus.values()) {
          if (!d || typeof d.id !== "string" || seen.has(d.id)) continue;
          if (d.source !== "food:recipe:mint" || d.ownerId !== userId) continue;
          const rec = d.meta?.recipe || {};
          recipes.push({
            id: d.id,
            dtuId: d.id,
            minted: true,
            title: String(rec.name || d.title || "Recipe").replace(/^Recipe — /, ""),
            slot: "Dinner",
            servings: Math.max(1, Number(rec.servings) || 1),
            calories: 0, protein: 0, carbs: 0, fat: 0,
            tags: ["minted"],
            steps: [], notes: "", prepMin: 0, cookMin: 0, sourceUrl: "", sourceDomain: "",
            ingredients: Array.isArray(rec.ingredients) ? rec.ingredients : [],
            avgRating: 0, ratingCount: 0, cookCount: 0, lastCookedAt: null, photoCount: 0,
            createdAt: d.createdAt || null,
          });
        }
      }
    } catch { /* corpus unavailable — the lens-state library still answers */ }
    return { ok: true, result: { recipes, count: recipes.length } };
  });

  /**
   * recipe-photo-add / list / delete — recipe + step photo gallery.
   * params for add: { recipeId, dataUrl, caption, stepNumber }
   */
  registerLensAction("food", "recipe-photo-add", (ctx, _a, params = {}) => {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const recipeId = String(params.recipeId || "").trim();
    if (!recipeId) return { ok: false, error: "recipeId required" };
    const ownedRecipes = s.recipes instanceof Map ? (s.recipes.get(userId) || []) : [];
    if (!ownedRecipes.some((r) => r.id === recipeId)) return { ok: false, error: "recipe not found" };
    const dataUrl = String(params.dataUrl || params.url || "").trim();
    if (!dataUrl) return { ok: false, error: "dataUrl or url required" };
    if (dataUrl.length > 4_000_000) return { ok: false, error: "image too large (max ~4MB)" };
    if (!s.recipePhotos.has(userId)) s.recipePhotos.set(userId, []);
    const photo = {
      id: `rpho_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      recipeId,
      dataUrl,
      caption: String(params.caption || "").trim().slice(0, 240),
      stepNumber: Number.isFinite(Number(params.stepNumber)) && Number(params.stepNumber) > 0
        ? Math.round(Number(params.stepNumber)) : null,
      createdAt: new Date().toISOString(),
    };
    s.recipePhotos.get(userId).push(photo);
    saveStateIfAvailable();
    return { ok: true, result: { photo } };
  });

  registerLensAction("food", "recipe-photo-list", (ctx, _a, params = {}) => {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const recipeId = params.recipeId != null ? String(params.recipeId) : null;
    let photos = s.recipePhotos.get(userId) || [];
    if (recipeId) photos = photos.filter((p) => p.recipeId === recipeId);
    photos = [...photos].sort((a, b) => {
      const sa = a.stepNumber == null ? -1 : a.stepNumber;
      const sb = b.stepNumber == null ? -1 : b.stepNumber;
      return sa - sb || a.createdAt.localeCompare(b.createdAt);
    });
    return { ok: true, result: { photos, count: photos.length } };
  });

  registerLensAction("food", "recipe-photo-delete", (ctx, _a, params = {}) => {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const list = s.recipePhotos.get(userId) || [];
    const i = list.findIndex((p) => p.id === String(params.id));
    if (i < 0) return { ok: false, error: "photo not found" };
    list.splice(i, 1);
    saveStateIfAvailable();
    return { ok: true, result: { deleted: String(params.id) } };
  });

  /**
   * recipe-delete — remove one of the caller's own recipes. Scoped to the
   * caller's library (another user's id is simply "not found"). The recipe's
   * photos and ratings go with it; cook history is kept as history and
   * recipe-cook-history already labels it "(removed recipe)".
   */
  registerLensAction("food", "recipe-delete", (ctx, _a, params = {}) => {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const id = String(params.id || params.recipeId || "").trim();
    if (!id) return { ok: false, error: "id required" };
    const list = s.recipes.get(userId) || [];
    const i = list.findIndex((r) => r.id === id);
    if (i < 0) return { ok: false, error: "recipe not found" };
    const [removed] = list.splice(i, 1);
    const photos = s.recipePhotos.get(userId);
    if (photos) s.recipePhotos.set(userId, photos.filter((p) => p.recipeId !== id));
    const ratings = s.recipeRatings.get(userId);
    if (ratings) s.recipeRatings.set(userId, ratings.filter((r) => r.recipeId !== id));
    saveStateIfAvailable();
    return { ok: true, result: { deleted: id, title: removed.title } };
  });

  /**
   * recipe-rate — 1–5 star rating (one per user per recipe, upsert).
   */
  registerLensAction("food", "recipe-rate", (ctx, _a, params = {}) => {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const recipeId = String(params.recipeId || "").trim();
    if (!recipeId) return { ok: false, error: "recipeId required" };
    const rating = Math.round(Number(params.rating));
    if (!(rating >= 1 && rating <= 5)) return { ok: false, error: "rating must be 1–5" };
    if (!s.recipeRatings.has(userId)) s.recipeRatings.set(userId, []);
    const list = s.recipeRatings.get(userId);
    const existing = list.find((r) => r.recipeId === recipeId);
    if (existing) {
      existing.rating = rating;
      existing.note = String(params.note || "").trim().slice(0, 500);
      existing.updatedAt = new Date().toISOString();
      saveStateIfAvailable();
      return { ok: true, result: { rating: existing, updated: true } };
    }
    const entry = {
      id: `rrat_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      recipeId, rating,
      note: String(params.note || "").trim().slice(0, 500),
      createdAt: new Date().toISOString(),
    };
    list.push(entry);
    saveStateIfAvailable();
    return { ok: true, result: { rating: entry, updated: false } };
  });

  /**
   * recipe-cooked — record a cook-it-again event with optional notes.
   * recipe-cook-history — list cook events (all or one recipe).
   */
  registerLensAction("food", "recipe-cooked", (ctx, _a, params = {}) => {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const recipeId = String(params.recipeId || "").trim();
    if (!recipeId) return { ok: false, error: "recipeId required" };
    if (!s.recipeCooks.has(userId)) s.recipeCooks.set(userId, []);
    const entry = {
      id: `rck_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      recipeId,
      cookedAt: new Date().toISOString(),
      servings: Math.max(1, Number(params.servings) || 1),
      note: String(params.note || "").trim().slice(0, 500),
    };
    s.recipeCooks.get(userId).push(entry);
    saveStateIfAvailable();
    const cooks = s.recipeCooks.get(userId).filter((c) => c.recipeId === recipeId);
    const used = [];
    if (params.usePantry === true) {
      const rec = (s.recipes.get(userId) || []).find((r) => r.id === recipeId);
      const pantry = s.pantry.get(userId) || [];
      const f = rec && rec.servings > 0 ? entry.servings / rec.servings : 1;
      for (const ing of (rec?.ingredients || [])) {
        if (ing.qty == null || !(Number(ing.qty) > 0)) continue;
        const nm = normName(ing.item);
        // Same name, and a unit that converts to the pantry's (100 g of pasta
        // comes off a 1 lb bag); a "bottle" or "can" is never guessed at.
        let need = null;
        const p = pantry.find((x) => normName(x.itemName) === nm && x.qty != null && (need = convertQty(Number(ing.qty) * f, ing.unit, x.unit)) != null);
        if (!p || need == null) continue;
        const take = Math.min(Number(p.qty), need);
        p.qty = Math.round((Number(p.qty) - take) * 100) / 100;
        used.push({ item: p.itemName, used: Math.round(take * 100) / 100, left: p.qty, unit: p.unit });
      }
      s.pantry.set(userId, pantry.filter((x) => Number(x.qty) > 0));
      saveStateIfAvailable();
    }
    return { ok: true, result: { cook: entry, cookCount: cooks.length, pantryUsed: used } };
  });

  registerLensAction("food", "recipe-cook-history", (ctx, _a, params = {}) => {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const recipeId = params.recipeId != null ? String(params.recipeId) : null;
    const recipeMap = new Map((s.recipes.get(userId) || []).map((r) => [r.id, r.title]));
    let cooks = s.recipeCooks.get(userId) || [];
    if (recipeId) cooks = cooks.filter((c) => c.recipeId === recipeId);
    const history = [...cooks]
      .sort((a, b) => b.cookedAt.localeCompare(a.cookedAt))
      .map((c) => ({ ...c, recipeTitle: recipeMap.get(c.recipeId) || "(removed recipe)" }));
    return { ok: true, result: { history, count: history.length } };
  });

  /**
   * nutrition-goal-set / get — daily macro/calorie targets.
   */
  registerLensAction("food", "nutrition-goal-set", (ctx, _a, params = {}) => {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const goal = {
      calories: Math.max(0, Math.round(Number(params.calories) || 0)),
      protein_g: Math.max(0, Math.round(Number(params.protein_g) || 0)),
      carbs_g: Math.max(0, Math.round(Number(params.carbs_g) || 0)),
      fat_g: Math.max(0, Math.round(Number(params.fat_g) || 0)),
      updatedAt: new Date().toISOString(),
    };
    if (goal.calories === 0 && goal.protein_g === 0 && goal.carbs_g === 0 && goal.fat_g === 0) {
      return { ok: false, error: "at least one of calories/protein_g/carbs_g/fat_g must be > 0" };
    }
    // Home Food step 1 (food-walk B5): a calorie goal is optional and has a floor. Below the hard
    // floor is refused with the reason; between the hard floor and the soft floor it is saved with a
    // plain warning. Nothing here is medical advice, it only stops a typo or a crash-diet number.
    const warnings = [];
    if (goal.calories > 0 && goal.calories < CALORIE_GOAL_HARD_FLOOR) {
      return { ok: false, error: "calorie_goal_too_low", message: `${goal.calories} kcal a day is below the ${CALORIE_GOAL_HARD_FLOOR} kcal floor this app will save. If you are under medical advice to eat less, a doctor or dietitian should set that number, not an app.` };
    }
    if (goal.calories > 0 && goal.calories < CALORIE_GOAL_SOFT_FLOOR) {
      warnings.push(`${goal.calories} kcal a day is low for most adults. Check it with a doctor or dietitian before you follow it.`);
    }
    s.nutritionGoals.set(userId, goal);
    saveStateIfAvailable();
    return { ok: true, result: { goal, warnings } };
  });

  registerLensAction("food", "nutrition-goal-clear", (ctx, _a, _params = {}) => {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const had = s.nutritionGoals.delete(userId);
    saveStateIfAvailable();
    return { ok: true, result: { cleared: had } };
  });

  registerLensAction("food", "nutrition-goal-get", (ctx, _a, _params = {}) => {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    return { ok: true, result: { goal: s.nutritionGoals.get(userId) || null } };
  });

  /**
   * nutrition-day-summary — aggregate one day's nutrition log against
   * the user's goal, returning per-macro progress for the rings UI.
   */
  registerLensAction("food", "nutrition-day-summary", (ctx, _a, params = {}) => {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const day = String(params.date || new Date().toISOString().slice(0, 10));
    const log = (s.nutritionLog.get(userId) || []).filter((e) => String(e.loggedAt || "").slice(0, 10) === day);
    const totals = { calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0 };
    for (const e of log) {
      totals.calories += Number(e.calories) || 0;
      const m = e.macros || {};
      totals.protein_g += Number(m.protein_g) || 0;
      totals.carbs_g += Number(m.carbs_g) || 0;
      totals.fat_g += Number(m.fat_g) || 0;
    }
    for (const k of Object.keys(totals)) totals[k] = Math.round(totals[k] * 10) / 10;
    const goal = s.nutritionGoals.get(userId) || null;
    const pct = (have, want) => (want > 0 ? Math.round((have / want) * 1000) / 10 : 0);
    const progress = goal ? {
      calories: { consumed: totals.calories, goal: goal.calories, pct: pct(totals.calories, goal.calories), remaining: Math.round((goal.calories - totals.calories) * 10) / 10 },
      protein_g: { consumed: totals.protein_g, goal: goal.protein_g, pct: pct(totals.protein_g, goal.protein_g), remaining: Math.round((goal.protein_g - totals.protein_g) * 10) / 10 },
      carbs_g: { consumed: totals.carbs_g, goal: goal.carbs_g, pct: pct(totals.carbs_g, goal.carbs_g), remaining: Math.round((goal.carbs_g - totals.carbs_g) * 10) / 10 },
      fat_g: { consumed: totals.fat_g, goal: goal.fat_g, pct: pct(totals.fat_g, goal.fat_g), remaining: Math.round((goal.fat_g - totals.fat_g) * 10) / 10 },
    } : null;
    return { ok: true, result: { date: day, entryCount: log.length, totals, goal, progress, entries: log } };
  });

  /**
   * meal-plan-auto — pantry-aware auto meal-plan from the user's real
   * recipe library, scored by dietary prefs + pantry ingredient match.
   * params: { startDate, days, mealsPerDay, dietaryPrefs:[], avoidTags:[] }
   */
  registerLensAction("food", "meal-plan-auto", (ctx, _a, params = {}) => {
  try {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const recipes = s.recipes.get(userId) || [];
    if (recipes.length === 0) {
      return { ok: false, error: "No recipes in your library. Add recipes via food.recipe-add first." };
    }
    const startDate = String(params.startDate || new Date().toISOString().slice(0, 10));
    const days = Math.max(1, Math.min(14, Number(params.days) || 7));
    const mealsPerDay = Math.max(1, Math.min(4, Number(params.mealsPerDay) || 3));
    const slots = ["Breakfast", "Lunch", "Dinner", "Snack"].slice(0, mealsPerDay);
    const dietaryPrefs = (Array.isArray(params.dietaryPrefs) ? params.dietaryPrefs : []).map((p) => String(p).toLowerCase());
    const avoidTags = (Array.isArray(params.avoidTags) ? params.avoidTags : []).map((p) => String(p).toLowerCase());
    const pantryNames = new Set(
      (s.pantry.get(userId) || []).map((p) => String(p.itemName || "").toLowerCase().trim()),
    );
    const ratingsByRecipe = new Map();
    for (const r of (s.recipeRatings.get(userId) || [])) ratingsByRecipe.set(r.recipeId, r.rating);

    const hh = householdFor(s, userId);
    let skippedForAllergen = 0;
    for (const r of recipes) if (hh.allergens.length && recipeAllergenHits(r, hh.allergens).length) skippedForAllergen++;

    function scoreRecipe(r) {
      const tags = (r.tags || []).map((t) => t.toLowerCase());
      if (avoidTags.some((a) => tags.includes(a))) return -1;
      if (hh.allergens.length && recipeAllergenHits(r, hh.allergens).length) return -1;
      let score = 1;
      // dietary preference match
      score += dietaryPrefs.filter((p) => tags.includes(p)).length * 0.5;
      // pantry-aware: fraction of ingredients already on hand
      const ings = (r.ingredients || []).map((i) => String(i.item || "").toLowerCase().trim());
      if (ings.length) {
        const onHand = ings.filter((i) => pantryNames.has(i)).length;
        score += (onHand / ings.length) * 1.5;
      }
      // favour higher-rated recipes
      if (ratingsByRecipe.has(r.id)) score += (ratingsByRecipe.get(r.id) - 3) * 0.2;
      return score;
    }

    const bySlot = { Breakfast: [], Lunch: [], Dinner: [], Snack: [] };
    for (const r of recipes) {
      const slot = bySlot[r.slot] ? r.slot : "Dinner";
      if (scoreRecipe(r) >= 0) bySlot[slot].push(r);
    }
    const missing = slots.filter((sl) => bySlot[sl].length === 0);
    // A slot with no eligible recipe is left empty and reported; only a plan with nothing at all refuses.
    if (missing.length === slots.length) {
      return { ok: false, error: `No eligible recipes for slot(s): ${missing.join(", ")}. Add recipes with the right slot, or relax avoidTags.` };
    }
    for (let i = slots.length - 1; i >= 0; i--) if (missing.includes(slots[i])) slots.splice(i, 1);
    const meals = [];
    const pantryGaps = new Set();
    for (let d = 0; d < days; d++) {
      const date = new Date(new Date(startDate).getTime() + d * 86400000).toISOString().slice(0, 10);
      for (const slot of slots) {
        const choices = [...bySlot[slot]].sort((a, b) => {
          const sd = scoreRecipe(b) - scoreRecipe(a);
          if (Math.abs(sd) > 0.001) return sd;
          // rotate deterministically across days to avoid repeats
          return (hashStringFood(`${a.id}_${date}`) % 997) - (hashStringFood(`${b.id}_${date}`) % 997);
        });
        const chosen = choices[d % choices.length];
        for (const ing of (chosen.ingredients || [])) {
          if (!pantryNames.has(String(ing.item || "").toLowerCase().trim())) pantryGaps.add(ing.item);
        }
        meals.push({
          date, slot, title: chosen.title, recipeId: chosen.id,
          servings: 1, calories: chosen.calories, protein: chosen.protein,
          carbs: chosen.carbs, fat: chosen.fat,
          pantryScore: Math.round(scoreRecipe(chosen) * 100) / 100,
        });
      }
    }
    if (!s.mealPlans.has(userId)) s.mealPlans.set(userId, []);
    const existing = s.mealPlans.get(userId);
    const start = new Date(startDate).getTime();
    const end = start + days * 86400000;
    const kept = existing.filter((m) => {
      const t = new Date(m.date).getTime();
      return !(t >= start && t < end);
    });
    s.mealPlans.set(userId, [...kept, ...meals]);
    saveStateIfAvailable();
    return {
      ok: true,
      result: {
        meals, days, mealsPerDay,
        recipesConsidered: recipes.length, skippedForAllergen, emptySlots: missing,
        pantryItemsUsed: pantryNames.size,
        ingredientsToBuy: [...pantryGaps].sort(),
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * store-layout-set / get — per-user ordered aisle list for a store, so
   * shopping lists can be sorted in shop-walk order.
   */
  registerLensAction("food", "store-layout-set", (ctx, _a, params = {}) => {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const storeName = String(params.storeName || "My Store").trim().slice(0, 80) || "My Store";
    const aisleOrder = (Array.isArray(params.aisleOrder) ? params.aisleOrder : [])
      .map((a) => String(a).trim()).filter(Boolean).slice(0, 40);
    if (aisleOrder.length === 0) return { ok: false, error: "aisleOrder must be a non-empty array" };
    if (!s.storeLayouts.has(userId)) s.storeLayouts.set(userId, []);
    const list = s.storeLayouts.get(userId);
    const existing = list.find((l) => l.storeName.toLowerCase() === storeName.toLowerCase());
    if (existing) {
      existing.aisleOrder = aisleOrder;
      existing.updatedAt = new Date().toISOString();
      saveStateIfAvailable();
      return { ok: true, result: { layout: existing, updated: true } };
    }
    const layout = {
      id: `slay_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      storeName, aisleOrder, updatedAt: new Date().toISOString(),
    };
    list.push(layout);
    saveStateIfAvailable();
    return { ok: true, result: { layout, updated: false } };
  });

  registerLensAction("food", "store-layout-get", (ctx, _a, _params = {}) => {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    return { ok: true, result: { layouts: s.storeLayouts.get(userId) || [] } };
  });

  /**
   * shopping-list-grouped — derive a consolidated, aisle-grouped grocery
   * list from a meal-plan date range, ordered by a store layout when one
   * is given. Aisle is read from each recipe's real ingredient data.
   * params: { startDate, days, storeName }
   */
  registerLensAction("food", "shopping-list-grouped", (ctx, _a, params = {}) => {
  try {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    // A list shared with the caller: read the owner's list, only if the owner shared it.
    const owner = listOwnerFor(s, userId, params.ownerId);
    if (owner.error) return { ok: false, error: owner.error, message: owner.message };
    const out = buildShopping(s, owner.id, params);
    return { ok: true, result: owner.id === userId ? out : { ...out, ownerId: owner.id, ownerName: shareRow(s, owner.id).ownerName || null } };
    } catch (e) { return handlerFailure(e); }
});

  // ─── Shared shopping list: the owner shares their list with other Concord accounts ───
  // A member reads the owner's list (built from the owner's plan and pantry) and ticks it;
  // everyone sees the same ticks on their next refresh. Only the owner adds or removes people;
  // a member can leave. Nothing else of the owner's is shown.
  const SHARE_MAX = 8;
  function sharesMap(s) { if (!(s.listShares instanceof Map)) s.listShares = new Map(); return s.listShares; }
  function shareRow(s, ownerId) { const m = sharesMap(s); if (!m.has(ownerId)) m.set(ownerId, { ownerName: null, members: [] }); return m.get(ownerId); }
  function listOwnerFor(s, userId, ownerId) {
    if (ownerId == null || ownerId === "" || String(ownerId) === String(userId)) return { id: userId };
    const row = sharesMap(s).get(String(ownerId));
    if (!row || !row.members.some((x) => x.userId === String(userId))) return { error: "not_shared_with_you", message: "That list is not shared with you." };
    return { id: String(ownerId) };
  }
  function lookupUser(ctx, field, value) {
    try {
      const sql = field === "id"
        ? "SELECT id, username FROM users WHERE id = ? LIMIT 1"
        : "SELECT id, username FROM users WHERE username = ? COLLATE NOCASE AND COALESCE(is_active, 1) = 1 LIMIT 1";
      const row = ctx?.db?.prepare?.(sql)?.get(String(value));
      return row?.id ? { id: String(row.id), username: String(row.username || "") } : null;
    } catch { return null; }
  }
  registerLensAction("food", "shopping-share-add", (ctx, _a, params = {}) => {
    try {
      const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = String(ctx?.actor?.userId || ctx?.userId || "anon");
      const name = String(params.username || "").trim().replace(/^@/, "");
      if (!name) return { ok: false, error: "username_required", message: "Type the Concord username to share with." };
      const who = lookupUser(ctx, "username", name);
      if (!who) return { ok: false, error: "user_not_found", message: `No Concord account is called ${name}.` };
      if (who.id === userId) return { ok: false, error: "cannot_share_with_self", message: "That is your own account." };
      const row = shareRow(s, userId);
      if (!row.ownerName) row.ownerName = lookupUser(ctx, "id", userId)?.username || null;
      if (row.members.some((x) => x.userId === who.id)) return { ok: true, result: { members: row.members, already: true } };
      if (row.members.length >= SHARE_MAX) return { ok: false, error: "share_full", message: `A list can be shared with up to ${SHARE_MAX} people.` };
      row.members.push({ userId: who.id, username: who.username, addedAt: new Date().toISOString() });
      saveStateIfAvailable();
      return { ok: true, result: { members: row.members } };
    } catch (e) { return handlerFailure(e); }
  });
  registerLensAction("food", "shopping-share-remove", (ctx, _a, params = {}) => {
    try {
      const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = String(ctx?.actor?.userId || ctx?.userId || "anon");
      // The owner removes anyone; a member removes only themself (leaving).
      const ownerId = params.ownerId ? String(params.ownerId) : userId;
      const target = String(params.userId || (ownerId !== userId ? userId : ""));
      if (!target) return { ok: false, error: "userId_required" };
      if (ownerId !== userId && target !== userId) return { ok: false, error: "forbidden", message: "Only the list's owner can remove other people." };
      const row = sharesMap(s).get(ownerId);
      if (!row || !row.members.some((x) => x.userId === target)) return { ok: false, error: "not_a_member", message: "That person is not on this list." };
      row.members = row.members.filter((x) => x.userId !== target);
      saveStateIfAvailable();
      return { ok: true, result: { members: ownerId === userId ? row.members : [], left: ownerId !== userId } };
    } catch (e) { return handlerFailure(e); }
  });
  registerLensAction("food", "shopping-share-status", (ctx, _a, _p = {}) => {
    try {
      const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = String(ctx?.actor?.userId || ctx?.userId || "anon");
      const mine = sharesMap(s).get(userId);
      const withMe = [];
      for (const [ownerId, row] of sharesMap(s)) {
        if (ownerId !== userId && row.members.some((x) => x.userId === userId)) withMe.push({ ownerId, ownerName: row.ownerName || null });
      }
      return { ok: true, result: { members: mine ? mine.members : [], sharedWithMe: withMe } };
    } catch (e) { return handlerFailure(e); }
  });

  // ─── Recipe Tin kitchen: week plan cells, one pantry, real shopping list, allergens ───
  const ALLERGEN_TERMS = {
    peanut: ["peanut", "groundnut", "arachis", "monkey nut"],
    "tree nut": ["almond", "walnut", "cashew", "pecan", "pistachio", "hazelnut", "macadamia", "brazil nut", "pine nut", "tree nut"],
    milk: ["milk", "butter", "cheese", "cream", "yogurt", "yoghurt", "whey", "casein", "ghee", "buttermilk", "parmesan", "mozzarella", "cheddar"],
    egg: ["egg", "mayonnaise", "mayo", "meringue", "albumen"],
    wheat: ["wheat", "flour", "bread", "pasta", "couscous", "semolina", "breadcrumb", "tortilla", "noodle", "spelt", "bulgur"],
    gluten: ["wheat", "flour", "barley", "rye", "bread", "pasta", "couscous", "semolina", "breadcrumb", "noodle", "malt", "spelt", "seitan"],
    soy: ["soy", "soya", "tofu", "edamame", "tempeh", "miso", "tamari"],
    fish: ["fish", "salmon", "cod", "tuna", "haddock", "anchovy", "trout", "sardine", "mackerel", "fish sauce"],
    shellfish: ["shrimp", "prawn", "crab", "lobster", "crayfish", "scallop", "clam", "mussel", "oyster"],
    sesame: ["sesame", "tahini"],
  };
  function allergenKey(name) {
    const n = String(name || "").trim().toLowerCase();
    if (!n) return "";
    if (ALLERGEN_TERMS[n]) return n;
    for (const [k, terms] of Object.entries(ALLERGEN_TERMS)) if (terms.includes(n)) return k;
    return n;
  }
  function allergenTerms(key) { return ALLERGEN_TERMS[key] || [key]; }
  function recipeAllergenHits(recipe, allergens) {
    const hits = [];
    const hay = (recipe.ingredients || []).map((i) => String(i.raw || i.item || "").toLowerCase());
    for (const a of allergens) {
      const terms = allergenTerms(a);
      const found = hay.find((h) => terms.some((t) => new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}s?\\b`).test(h)));
      if (found) hits.push({ allergen: a, ingredient: found });
    }
    return hits;
  }
  function householdFor(s, userId) {
    if (!(s.household instanceof Map)) s.household = new Map();
    if (!s.household.has(userId)) s.household.set(userId, { allergens: [] });
    return s.household.get(userId);
  }
  registerLensAction("food", "household-allergens-set", (ctx, _a, params = {}) => {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const raw = Array.isArray(params.allergens) ? params.allergens : [];
    const list = [...new Set(raw.map((x) => allergenKey(x)).filter(Boolean))].slice(0, 20);
    householdFor(s, userId).allergens = list;
    saveStateIfAvailable();
    return { ok: true, result: { allergens: list } };
  });
  registerLensAction("food", "household-allergens-get", (ctx, _a, _p = {}) => {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    return { ok: true, result: { allergens: householdFor(s, userId).allergens, known: Object.keys(ALLERGEN_TERMS) } };
  });
  registerLensAction("food", "allergen-check", (ctx, _a, params = {}) => {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const allergens = householdFor(s, userId).allergens;
    const recipes = s.recipes.get(userId) || [];
    const one = params.recipeId ? recipes.filter((r) => r.id === String(params.recipeId)) : recipes;
    const flagged = one.map((r) => ({ recipeId: r.id, title: r.title, hits: recipeAllergenHits(r, allergens) })).filter((x) => x.hits.length);
    return { ok: true, result: { allergens, flagged, checked: one.length, note: "Matched on ingredient words. Always read the label on packaged food." } };
  });

  const PLAN_SLOTS = ["Breakfast", "Lunch", "Dinner", "Snack"];
  function planCell(recipe, date, slot, servings) {
    const f = recipe.servings > 0 ? servings / recipe.servings : 1;
    const r1 = (n) => Math.round((Number(n) || 0) * f * 10) / 10;
    return { date, slot, recipeId: recipe.id, title: recipe.title, servings, calories: r1(recipe.calories), protein: r1(recipe.protein), carbs: r1(recipe.carbs), fat: r1(recipe.fat) };
  }
  registerLensAction("food", "meal-plan-set", (ctx, _a, params = {}) => {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const date = String(params.date || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: "date_required", message: "Pick a day for this meal." };
    const slot = PLAN_SLOTS.find((x) => x.toLowerCase() === String(params.slot || "").toLowerCase());
    if (!slot) return { ok: false, error: "slot_required", message: "Pick Breakfast, Lunch, Dinner or Snack." };
    const recipe = (s.recipes.get(userId) || []).find((r) => r.id === String(params.recipeId || ""));
    if (!recipe) return { ok: false, error: "recipe_not_found", message: "That recipe is not in your box." };
    const servings = Math.max(0.5, Math.min(100, Number(params.servings) || recipe.servings || 1));
    const cell = planCell(recipe, date, slot, servings);
    const kept = (s.mealPlans.get(userId) || []).filter((m) => !(m.date === date && m.slot === slot));
    s.mealPlans.set(userId, [...kept, cell]);
    saveStateIfAvailable();
    const hits = recipeAllergenHits(recipe, householdFor(s, userId).allergens);
    return { ok: true, result: { cell, allergenHits: hits } };
  });
  registerLensAction("food", "meal-plan-clear", (ctx, _a, params = {}) => {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const date = String(params.date || ""); const slot = String(params.slot || "");
    const list = s.mealPlans.get(userId) || [];
    const next = list.filter((m) => !(m.date === date && String(m.slot).toLowerCase() === slot.toLowerCase()));
    if (next.length === list.length) return { ok: false, error: "cell_not_found", message: "Nothing is planned there." };
    s.mealPlans.set(userId, next);
    saveStateIfAvailable();
    return { ok: true, result: { cleared: true } };
  });
  registerLensAction("food", "meal-plan-week", (ctx, _a, params = {}) => {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const startDate = /^\d{4}-\d{2}-\d{2}$/.test(String(params.startDate)) ? String(params.startDate) : new Date().toISOString().slice(0, 10);
    const days = Math.max(1, Math.min(14, Number(params.days) || 7));
    const dates = [];
    for (let d = 0; d < days; d++) dates.push(new Date(Date.parse(`${startDate}T00:00:00Z`) + d * 86400000).toISOString().slice(0, 10));
    const recipes = new Map((s.recipes.get(userId) || []).map((r) => [r.id, r]));
    const allergens = householdFor(s, userId).allergens;
    const cells = (s.mealPlans.get(userId) || []).filter((m) => dates.includes(m.date)).map((m) => {
      const r = m.recipeId ? recipes.get(m.recipeId) : null;
      const live = r ? planCell(r, m.date, m.slot, m.servings || r.servings || 1) : m;
      return { ...live, missing: !!m.recipeId && !r, allergenHits: r ? recipeAllergenHits(r, allergens) : [] };
    });
    const totalsByDay = {};
    for (const d of dates) totalsByDay[d] = { calories: 0, protein: 0, carbs: 0, fat: 0 };
    for (const c of cells) for (const k of ["calories", "protein", "carbs", "fat"]) totalsByDay[c.date][k] = Math.round((totalsByDay[c.date][k] + (Number(c[k]) || 0)) * 10) / 10;
    return { ok: true, result: { startDate, dates, cells, totalsByDay } };
  });

  const AISLE_WORDS = [
    ["Produce", ["onion", "garlic", "tomato", "lettuce", "spinach", "carrot", "potato", "pepper", "lemon", "lime", "apple", "banana", "herb", "basil", "parsley", "cilantro", "coriander", "celery", "mushroom", "cucumber", "avocado", "ginger", "broccoli", "zucchini", "courgette", "kale", "scallion"]],
    ["Meat and fish", ["chicken", "beef", "pork", "lamb", "turkey", "bacon", "sausage", "salmon", "fish", "shrimp", "prawn", "tuna", "cod", "steak", "mince"]],
    ["Dairy and eggs", ["milk", "butter", "cheese", "cream", "yogurt", "yoghurt", "egg", "parmesan", "mozzarella"]],
    ["Bakery", ["bread", "bun", "tortilla", "pita", "bagel"]],
    ["Frozen", ["frozen", "ice cream"]],
    ["Spices", ["salt", "pepper", "cumin", "paprika", "cinnamon", "oregano", "thyme", "turmeric", "chili", "chilli", "nutmeg", "spice"]],
    ["Pantry", ["flour", "sugar", "rice", "pasta", "oil", "vinegar", "stock", "broth", "bean", "lentil", "oat", "honey", "sauce", "can", "noodle", "yeast", "baking"]],
  ];
  function guessAisle(name, given) {
    if (given && given !== "Other") return given;
    const n = String(name || "").toLowerCase();
    for (const [aisle, words] of AISLE_WORDS) if (words.some((w) => new RegExp(`\\b${w}s?\\b`).test(n))) return aisle;
    return "Other";
  }
  const normName = (x) => String(x || "").toLowerCase().replace(/\s+/g, " ").trim();
  const normUnit = (u) => { const x = String(u || "").toLowerCase().replace(/\.$/, ""); const m = { cups: "cup", tablespoon: "tbsp", tablespoons: "tbsp", teaspoon: "tsp", teaspoons: "tsp", grams: "g", gram: "g", ounces: "oz", ounce: "oz", pounds: "lb", pound: "lb", item: "", items: "" }; return m[x] ?? x; };
  // Kitchen unit conversion inside one family (mass to grams, volume to
  // millilitres). Counts like "bottle", "can" or "clove" have no size, so
  // they never convert: convertQty returns null and callers say so.
  const UNIT_BASE = {
    g: ["mass", 1], kg: ["mass", 1000], mg: ["mass", 0.001], oz: ["mass", 28.349523125], lb: ["mass", 453.59237],
    ml: ["vol", 1], l: ["vol", 1000], tsp: ["vol", 4.92892159375], tbsp: ["vol", 14.78676478125], cup: ["vol", 236.5882365],
    "fl oz": ["vol", 29.5735295625], pint: ["vol", 473.176473], quart: ["vol", 946.352946], gallon: ["vol", 3785.411784],
  };
  const UNIT_ALIAS = { kgs: "kg", kilogram: "kg", kilograms: "kg", lbs: "lb", milliliter: "ml", milliliters: "ml", millilitre: "ml", millilitres: "ml", liter: "l", liters: "l", litre: "l", litres: "l", "fl. oz": "fl oz", "fluid ounce": "fl oz", "fluid ounces": "fl oz", pints: "pint", pt: "pint", quarts: "quart", qt: "quart", gallons: "gallon", gal: "gallon", t: "tsp", T: "tbsp" };
  function unitKey(u) { const n = normUnit(u); return UNIT_ALIAS[n] || n; }
  function convertQty(qty, fromUnit, toUnit) {
    const a = unitKey(fromUnit); const b = unitKey(toUnit);
    if (a === b) return Number(qty);
    const x = UNIT_BASE[a]; const y = UNIT_BASE[b];
    if (!x || !y || x[0] !== y[0]) return null;
    return (Number(qty) * x[1]) / y[1];
  }
  const r2 = (n) => Math.round(n * 100) / 100;
  function pantryState(p, today) {
    if (!p.expirationDate) return "ok";
    const days = Math.floor((Date.parse(`${p.expirationDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
    return days < 0 ? "expired" : days <= 3 ? "soon" : "ok";
  }
  function ticksFor(s, userId) {
    if (!(s.shoppingTicks instanceof Map)) s.shoppingTicks = new Map();
    if (!s.shoppingTicks.has(userId)) s.shoppingTicks.set(userId, {});
    return s.shoppingTicks.get(userId);
  }
  function buildShopping(s, userId, params) {
    const startDate = /^\d{4}-\d{2}-\d{2}$/.test(String(params.startDate)) ? String(params.startDate) : new Date().toISOString().slice(0, 10);
    const days = Math.max(1, Math.min(31, Number(params.days) || 7));
    const start = Date.parse(`${startDate}T00:00:00Z`); const end = start + days * 86400000;
    const today = new Date().toISOString().slice(0, 10);
    const plan = (s.mealPlans.get(userId) || []).filter((m) => { const t = Date.parse(`${m.date}T00:00:00Z`); return t >= start && t < end; });
    const recipes = new Map((s.recipes.get(userId) || []).map((r) => [r.id, r]));
    const pantry = s.pantry.get(userId) || [];
    const ticks = ticksFor(s, userId);
    const acc = new Map();
    for (const meal of plan) {
      const r = meal.recipeId ? recipes.get(meal.recipeId) : null; if (!r) continue;
      const f = r.servings > 0 ? (Number(meal.servings) || r.servings) / r.servings : 1;
      for (const ing of (r.ingredients || [])) {
        const name = normName(ing.item); if (!name) continue;
        const hasQty = ing.qty != null && Number(ing.qty) > 0;
        const unit = normUnit(ing.unit);
        const key = `${name}|${hasQty ? unit : "text"}`;
        const row = acc.get(key) || { key, name: ing.item, unit, qty: hasQty ? 0 : null, text: hasQty ? "" : String(ing.raw || ing.item), aisle: guessAisle(name, ing.aisle), from: [] };
        if (hasQty) row.qty += Number(ing.qty) * f;
        if (!row.from.includes(r.title)) row.from.push(r.title);
        acc.set(key, row);
      }
    }
    const items = [...acc.values()].map((it) => {
      const nm = normName(it.name);
      const p = pantry.find((x) => { const pn = normName(x.itemName); return pn === nm || nm.includes(pn) || pn.includes(nm); });
      let status = "buy"; let pantryNote = "";
      if (p) {
        const st = pantryState(p, today);
        if (st === "expired") { status = "replace"; pantryNote = "Yours is past its date, so replace it."; }
        else if (it.qty == null) { status = "have"; pantryNote = "In your pantry."; }
        else {
          // What the pantry holds, in the list's unit; null when the units can't be compared.
          const held = p.qty == null ? null : convertQty(Number(p.qty), p.unit, it.unit);
          const same = unitKey(p.unit) === unitKey(it.unit);
          const heldText = same ? `${p.qty} ${p.unit}`.trim() : `${p.qty} ${p.unit} (${r2(held ?? 0)} ${it.unit})`;
          if (held == null) { status = "check"; pantryNote = `You have ${`${p.qty ?? ""} ${p.unit || ""}`.trim() || "some"}, which can't be compared with ${r2(it.qty)} ${it.unit}. Check the amount.`; }
          else if (held >= it.qty - 1e-9) { status = "have"; pantryNote = `You have ${heldText}.`; }
          else { status = "buy"; pantryNote = `You have ${heldText}, need ${r2(it.qty)} ${it.unit}.`; it.qty = r2(it.qty - held); }
        }
      }
      return { ...it, qty: it.qty == null ? null : Math.round(it.qty * 100) / 100, status, haveInPantry: status === "have", pantryNote, got: !!ticks[it.key] };
    });
    const aisleMap = new Map();
    for (const it of items) { if (!aisleMap.has(it.aisle)) aisleMap.set(it.aisle, []); aisleMap.get(it.aisle).push(it); }
    const storeName = params.storeName != null ? String(params.storeName) : null;
    let order = [];
    if (storeName) { const layout = (s.storeLayouts.get(userId) || []).find((l) => l.storeName.toLowerCase() === storeName.toLowerCase()); if (layout) order = layout.aisleOrder; }
    const seen = new Set(order.map((a) => a.toLowerCase()));
    const rest = [...aisleMap.keys()].filter((a) => !seen.has(a.toLowerCase())).sort((a, b) => (a === "Other") - (b === "Other") || a.localeCompare(b));
    const byAisle = [...order, ...rest].filter((a) => aisleMap.has(a)).map((aisle) => ({
      aisle,
      items: aisleMap.get(aisle).sort((a, b) => (a.got - b.got) || a.name.localeCompare(b.name)),
    }));
    const toBuy = items.filter((i) => i.status === "buy" || i.status === "replace").length;
    const toCheck = items.filter((i) => i.status === "check").length;
    return { byAisle, totalItems: items.length, totalToBuy: toBuy, alreadyHave: items.length - toBuy - toCheck, toCheck, storeName, days, meals: plan.length };
  }
  registerLensAction("food", "shopping-tick", (ctx, _a, params = {}) => {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const key = String(params.key || ""); if (!key) return { ok: false, error: "key_required" };
    const owner = listOwnerFor(s, userId, params.ownerId);
    if (owner.error) return { ok: false, error: owner.error, message: owner.message };
    const t = ticksFor(s, owner.id);
    if (params.got === false) delete t[key]; else t[key] = true;
    saveStateIfAvailable();
    return { ok: true, result: { key, got: !!t[key] } };
  });
  registerLensAction("food", "shopping-ticks-clear", (ctx, _a, params = {}) => {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const owner = listOwnerFor(s, userId, params.ownerId);
    if (owner.error) return { ok: false, error: owner.error, message: owner.message };
    s.shoppingTicks = s.shoppingTicks instanceof Map ? s.shoppingTicks : new Map();
    s.shoppingTicks.set(owner.id, {});
    saveStateIfAvailable();
    return { ok: true, result: { cleared: true } };
  });

  // What can I cook (food product sheet, "Cook · use up"): rank the caller's own recipes by how
  // much of each one is already in their own pantry. Matching uses the same name rule as the
  // shopping list. Items past their date do not count as "have". Salt, pepper and water are
  // assumed and left out of the sum, and the result says so.
  const MATCH_STAPLES = new Set(["salt", "pepper", "black pepper", "salt and pepper", "water", "ice", "cold water", "warm water"]);
  registerLensAction("food", "pantry-match", (ctx, _a, params = {}) => {
    const s = getFoodState2(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const limitRaw = typeof params.limit === "number" || (typeof params.limit === "string" && params.limit.trim() !== "") ? Number(params.limit) : NaN;
    const limit = Number.isFinite(limitRaw) && limitRaw >= 1 ? Math.min(100, Math.floor(limitRaw)) : 20;
    const today = new Date().toISOString().slice(0, 10);
    const pantry = (s.pantry.get(userId) || []).map((p) => ({ name: normName(p.itemName), state: pantryState(p, today), label: p.itemName }))
      .filter((p) => p.name);
    const find = (nm) => pantry.find((p) => p.name === nm || nm.includes(p.name) || p.name.includes(nm));
    const ranked = [];
    let skipped = 0;
    for (const r of (s.recipes.get(userId) || [])) {
      const have = []; const missing = []; const expired = []; const useSoon = [];
      for (const ing of (r.ingredients || [])) {
        const nm = normName(ing.item);
        if (!nm || MATCH_STAPLES.has(nm)) continue;
        const p = find(nm);
        if (!p) { missing.push(ing.item); continue; }
        if (p.state === "expired") { expired.push(ing.item); missing.push(ing.item); continue; }
        have.push(ing.item);
        if (p.state === "soon") useSoon.push(p.label);
      }
      const total = have.length + missing.length;
      if (total === 0) { skipped++; continue; }
      ranked.push({
        recipeId: r.id, title: r.title, total, have, missing, expired,
        useSoon: [...new Set(useSoon)],
        matchPct: Math.round((have.length / total) * 100),
      });
    }
    ranked.sort((a, b) => b.matchPct - a.matchPct || b.useSoon.length - a.useSoon.length || a.missing.length - b.missing.length || a.title.localeCompare(b.title));
    return {
      ok: true,
      result: {
        matches: ranked.slice(0, limit), count: ranked.length, skipped, pantryItems: pantry.length,
        staplesAssumed: ["salt", "pepper", "water"],
      },
    };
  });

  /**
   * biz-map — geo-resolved restaurant markers for a map view, with the
   * same filters as biz-search plus a directions URL per business.
   * params: { query, cuisine, priceTier, minRating, openNow, originLat, originLng }
   */
  registerLensAction("food", "biz-map", (ctx, _a, params = {}) => {
  try {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const q = String(params.query || "").trim().toLowerCase();
    const cuisine = String(params.cuisine || "").trim().toLowerCase();
    const priceTier = params.priceTier != null ? Math.round(Number(params.priceTier)) : null;
    const minRating = Number(params.minRating) || 0;
    const originLat = Number.isFinite(Number(params.originLat)) ? Number(params.originLat) : null;
    const originLng = Number.isFinite(Number(params.originLng)) ? Number(params.originLng) : null;

    function haversineKm(a, b, c, d) {
      const R = 6371;
      const toRad = (x) => (x * Math.PI) / 180;
      const dLat = toRad(c - a), dLng = toRad(d - b);
      const h = Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(a)) * Math.cos(toRad(c)) * Math.sin(dLng / 2) ** 2;
      return Math.round(2 * R * Math.asin(Math.sqrt(h)) * 10) / 10;
    }

    let rows = [...s.businesses.values()].filter((b) => b.lat != null && b.lng != null);
    const withoutGeo = s.businesses.size - rows.length;
    rows = rows.map((b) => {
      const revs = s.reviews.get(b.id) || [];
      const rating = revs.length
        ? Math.round((revs.reduce((a, r) => a + (Number(r.rating) || 0), 0) / revs.length) * 10) / 10
        : 0;
      const distanceKm = (originLat != null && originLng != null)
        ? haversineKm(originLat, originLng, b.lat, b.lng) : null;
      return {
        id: b.id, name: b.name, cuisine: b.cuisine, priceTier: b.priceTier,
        neighborhood: b.neighborhood, address: b.address,
        lat: b.lat, lng: b.lng, rating, reviewCount: revs.length, distanceKm,
        directionsUrl: `https://www.openstreetmap.org/directions?` +
          (originLat != null && originLng != null ? `from=${originLat},${originLng}&` : "") +
          `to=${b.lat},${b.lng}`,
      };
    });
    if (q) rows = rows.filter((b) => b.name.toLowerCase().includes(q) || b.cuisine.includes(q));
    if (cuisine) rows = rows.filter((b) => b.cuisine === cuisine);
    if (priceTier) rows = rows.filter((b) => b.priceTier === priceTier);
    if (minRating > 0) rows = rows.filter((b) => b.rating >= minRating);
    if (originLat != null && originLng != null) {
      rows.sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
    } else {
      rows.sort((a, b) => b.rating - a.rating);
    }
    return { ok: true, result: { markers: rows, count: rows.length, withoutGeo } };
    } catch (e) { return handlerFailure(e); }
});

  // feed — ingest real food products from the Open Food Facts open
  // database as visible DTUs. Free, no key.
  registerLensAction("food", "feed", async (ctx, _a, params = {}) => {
    const s = getFoodState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.feedSeen instanceof Set)) s.feedSeen = new Set();
    const limit = Math.max(1, Math.min(20, Math.round(Number(params.limit) || 12)));
    const categories = OFF_CATEGORIES;
    const cat = categories[new Date().getHours() % categories.length];
    try {
      // Cached per category (fixed page_size 24) in feed-cache source
      // "openfoodfacts-category"; SSRF-guarded fetch lives in food-feed-sources.js.
      const feed = await getOffCategory(cat);
      if (!feed.ok) return { ok: false, status: "unavailable", reason: feed.reason, lastOkAt: feed.lastOkAt, error: `openfoodfacts unavailable: ${feed.reason}` };
      const products = (Array.isArray(feed.data?.products) ? feed.data.products : []).filter((p) => p.product_name).slice(0, limit);
      let ingested = 0, skipped = 0; const dtuIds = [];
      for (const p of products) {
        const id = `off_${p.code}`;
        if (s.feedSeen.has(id)) { skipped++; continue; }
        const title = `Food product: ${p.product_name}`;
        // Real, non-fabricated `core.claims` — every entry traces directly
        // to a field already present on `p`/`cat` from the fetched product.
        // Without this, dtu.create scores 0 structured fields and
        // councilGate rejects the write (>=2 required for a system/
        // automated caller), so `ingested` silently never increments.
        const coreClaims = [
          `Product: ${p.product_name}`,
          `Brand: ${p.brands || "unknown"}`,
          `Nutri-Score: ${(p.nutriscore_grade || "unrated").toUpperCase()}`,
          `Category: ${cat}`,
        ];
        const res = await ctx.macro.run("dtu", "create", {
          title,
          creti: `${title}\n\nBrand: ${p.brands || "?"}\nNutri-Score: ${(p.nutriscore_grade || "?").toUpperCase()}\nCategory: ${cat}\nBarcode: ${p.code}\nSource: Open Food Facts`,
          core: { claims: coreClaims },
          tags: ["food", "feed", "product", "openfoodfacts"],
          source: "openfoodfacts-feed",
          visibility: "public", visibilityScope: "global", // public external feed (lib/public-feed-sources.js)
          meta: { code: p.code, name: p.product_name, brands: p.brands, nutriscore: p.nutriscore_grade },
        });
        if (res?.ok && res.dtu) { ingested++; dtuIds.push(res.dtu.id); s.feedSeen.add(id); }
      }
      saveStateIfAvailable();
      return { ok: true, result: { ingested, skipped, source: "openfoodfacts-products", dtuIds } };
    } catch (e) {
      return { ok: false, error: `openfoodfacts unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // ─── Restaurant — The Pass (approved look 2026-12-22) ────────────────
  // New /lenses/restaurant app calling food-domain pass-* actions (product
  // sheet: no new server domain named restaurant — server/lib/restaurant.js
  // is Concordia's minigame). Operator records only: no payments, bookings
  // requested until accepted, PO "sent" is operator-recorded (Concord does
  // not contact suppliers), reviews own-page from completed bookings only,
  // allergens are an operator declaration, never an allergen-free claim.
  const PASS_ALLERGENS = ["milk", "egg", "fish", "crustacean shellfish", "tree nuts", "peanut", "wheat", "soy", "sesame", "celery", "mustard", "lupin", "molluscs", "sulphites"];
  const passUid = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const passRound2 = (n) => Math.round(n * 100) / 100;
  const passNum = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  const passDateOk = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || "")) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`));
  const passTimeOk = (s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(s || ""));

  function passDoc(ctx) {
    const state = getFoodState(); if (!state) return null;
    if (!(state.restaurantPass instanceof Map)) state.restaurantPass = new Map();
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    if (!state.restaurantPass.has(userId)) {
      state.restaurantPass.set(userId, {
        settings: { name: "", currency: null, targetFoodCostPct: 30, hours: "", address: "", cuisine: "", published: false, weekSales: null, weekSalesBasis: "" },
        dishes: [], tables: [], bookings: [], waitlist: [], suppliers: [], stock: [],
        purchaseOrders: [], prepLists: [], shifts: [], reviews: [], temps: [], waste: [], audit: [],
      });
    }
    return state.restaurantPass.get(userId);
  }
  function passAudit(doc, action, detail, spiked = false) {
    doc.audit.push({ id: passUid("aud"), at: new Date().toISOString(), action, detail, spiked });
    if (doc.audit.length > 400) doc.audit = doc.audit.slice(-400);
  }
  function passDishView(doc, d) {
    const lines = (d.lines || []).map((l) => {
      const qty = passNum(l.qty); const cpu = passNum(l.costPerUnit);
      const yieldPct = passNum(l.yieldPct);
      const known = qty != null && qty > 0 && cpu != null && cpu >= 0 && (yieldPct == null || (yieldPct > 0 && yieldPct <= 100));
      return { ...l, lineCost: known ? passRound2((qty * cpu) / ((yieldPct ?? 100) / 100)) : null };
    });
    const unknownCostLines = lines.filter((l) => l.lineCost == null).map((l) => l.name);
    const plateCost = lines.length && !unknownCostLines.length
      ? passRound2(lines.reduce((s, l) => s + l.lineCost, 0)) : null;
    const price = passNum(d.price);
    const target = passNum(d.targetFoodCostPct) ?? doc.settings.targetFoodCostPct ?? 30;
    const foodCostPct = plateCost != null && price != null && price > 0
      ? passRound2((plateCost / price) * 100) : null;
    const costStatus = foodCostPct == null ? "unknown" : foodCostPct <= target ? "on-target" : "over-target";
    const allergenNote = d.allergenStatus === "declared"
      ? `Declared by the operator: ${(d.allergens || []).join(", ")}. Cross-contact is not guaranteed — ask the kitchen.`
      : d.allergenStatus === "none-declared"
        ? "Operator declares none of the listed allergens in this dish. That is not an allergen-free guarantee — cross-contact is possible, ask the kitchen."
        : "Allergens not declared for this dish — ask the kitchen before ordering.";
    return {
      ...d, lines, unknownCostLines, plateCost, foodCostPct, costStatus,
      targetFoodCostPct: target,
      suggestedPrice: plateCost != null && target > 0 ? passRound2(plateCost / (target / 100)) : null,
      margin: plateCost != null && price != null ? passRound2(price - plateCost) : null,
      allergenNote,
    };
  }
  function passQuadrants(doc) {
    const views = doc.dishes.map((d) => passDishView(doc, d));
    const eligible = views.filter((v) => v.margin != null && passNum(v.salesCount) != null);
    if (eligible.length < 4) return views.map((v) => ({ ...v, quadrant: null, quadrantBasis: "Menu engineering needs at least 4 dishes with recorded sales counts and margins." }));
    const median = (arr) => { const s = [...arr].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
    const medSales = median(eligible.map((v) => Number(v.salesCount)));
    const medMargin = median(eligible.map((v) => v.margin));
    return views.map((v) => {
      if (v.margin == null || passNum(v.salesCount) == null) return { ...v, quadrant: null, quadrantBasis: "No recorded sales count or margin for this dish." };
      const popular = Number(v.salesCount) >= medSales; const profitable = v.margin >= medMargin;
      return {
        ...v,
        quadrant: popular && profitable ? "star" : popular ? "plowhorse" : profitable ? "puzzle" : "dog",
        quadrantBasis: `Recorded sales vs median ${medSales}, margin vs median ${medMargin} across ${eligible.length} dishes with both.`,
      };
    });
  }
  function passStockView(s, today) {
    const expiry = s.expiryDate && passDateOk(s.expiryDate) ? s.expiryDate : null;
    const daysToExpiry = expiry ? Math.round((Date.parse(`${expiry}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86400000) : null;
    const countedDaysAgo = s.countedAt && passDateOk(s.countedAt)
      ? Math.max(0, Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${s.countedAt}T12:00:00Z`)) / 86400000)) : null;
    return {
      ...s, daysToExpiry, countedDaysAgo,
      state: daysToExpiry != null && daysToExpiry < 0 ? "expired"
        : daysToExpiry != null && daysToExpiry <= 3 ? "use-soon"
        : passNum(s.par) != null && Number(s.qty) < Number(s.par) ? "below-par" : "in-stock",
      flags: [
        ...(daysToExpiry != null && daysToExpiry < 0 ? ["expired"] : []),
        ...(daysToExpiry != null && daysToExpiry >= 0 && daysToExpiry <= 3 ? ["use-soon"] : []),
        ...(passNum(s.par) != null && Number(s.qty) < Number(s.par) ? ["below-par"] : []),
        ...(countedDaysAgo == null || countedDaysAgo > 7 ? ["stale-count"] : []),
      ],
      stale: countedDaysAgo == null || countedDaysAgo > 7,
      stockValue: passNum(s.costPerUnit) != null ? passRound2(Number(s.qty) * Number(s.costPerUnit)) : null,
    };
  }
  function passBoard(doc, date) {
    const today = passDateOk(date) ? date : new Date().toISOString().slice(0, 10);
    const dishes = passQuadrants(doc);
    const bookings = doc.bookings.filter((b) => b.date === today)
      .sort((a, b) => String(a.time).localeCompare(String(b.time)));
    const covers = bookings.filter((b) => ["accepted", "seated"].includes(b.status))
      .reduce((s, b) => s + Number(b.partySize || 0), 0);
    const requestedCovers = bookings.filter((b) => b.status === "requested")
      .reduce((s, b) => s + Number(b.partySize || 0), 0);
    const tickets = [];
    for (const b of bookings.filter((x) => x.status === "requested")) {
      tickets.push({ id: `t_${b.id}`, kind: "booking", refId: b.id, title: `${b.guest} · ${b.partySize} · ${b.time}`, detail: "Booking requested — not accepted yet", needsYou: true });
    }
    for (const po of doc.purchaseOrders.filter((p) => ["draft", "recorded-sent", "partially-received"].includes(p.status))) {
      const sup = doc.suppliers.find((s) => s.id === po.supplierId);
      tickets.push({ id: `t_${po.id}`, kind: "purchase-order", refId: po.id, title: `Order · ${sup?.name || "supplier"}`, detail: po.status === "draft" ? "Draft order — not sent by Concord" : po.status === "recorded-sent" ? "Recorded as sent by you — awaiting delivery" : "Partly received — rest still to come", needsYou: true });
    }
    for (const p of doc.prepLists.filter((x) => x.date === today && x.status !== "finished")) {
      const done = p.tasks.filter((t) => t.done).length;
      tickets.push({ id: `t_${p.id}`, kind: "prep", refId: p.id, title: `Prep for ${p.covers} covers`, detail: `${done} of ${p.tasks.length} tasks done`, needsYou: true });
    }
    for (const r of doc.reviews.filter((x) => !x.reply)) {
      tickets.push({ id: `t_${r.id}`, kind: "review", refId: r.id, title: `Review · ${r.rating} of 5`, detail: "Own-page review waiting for your reply", needsYou: true });
    }
    for (const d of dishes.filter((x) => x.costStatus !== "on-target")) {
      tickets.push({ id: `t_${d.id}`, kind: "plate-cost", refId: d.id, title: d.name, detail: d.costStatus === "unknown" ? "Plate cost unknown — a price or ingredient cost is missing" : `Food cost ${d.foodCostPct}% vs ${d.targetFoodCostPct}% target`, needsYou: true });
    }
    const verified = doc.reviews.filter((r) => r.verifiedVisitBasis && !String(r.verifiedVisitBasis).startsWith("legacy"));
    const weekShifts = doc.shifts; // all recorded shifts in doc are the operator's current schedule set
    const labourCostKnown = passRound2(weekShifts.reduce((s, x) => s + (x.labourCost || 0), 0));
    const shiftsWithoutRate = weekShifts.filter((x) => x.labourCost == null).length;
    const wasteTotals = {};
    for (const w of doc.waste) wasteTotals[w.unit] = passRound2((wasteTotals[w.unit] || 0) + Number(w.qty || 0));
    return {
      date: today, settings: doc.settings, dishes,
      tables: doc.tables, bookings, allBookings: doc.bookings,
      waitlist: doc.waitlist.filter((w) => w.status === "waiting"),
      suppliers: doc.suppliers,
      stock: doc.stock.map((s) => passStockView(s, today)),
      purchaseOrders: doc.purchaseOrders,
      prepLists: doc.prepLists.map((p) => ({ ...p, doneCount: p.tasks.filter((t) => t.done).length })),
      shifts: doc.shifts, reviews: doc.reviews, temps: doc.temps.slice(-30),
      tonight: {
        covers, requestedCovers,
        tablesTotal: doc.tables.length,
        tablesOccupied: doc.tables.filter((t) => t.status === "occupied").length,
        tablesFree: doc.tables.filter((t) => t.status === "free").length,
        seatsTotal: doc.tables.reduce((s, t) => s + Number(t.seats || 0), 0),
        ticketsNeedYou: tickets.length,
        basis: "Covers count accepted and seated bookings for this date only; requested covers are shown separately.",
      },
      tickets,
      spiked: doc.audit.filter((a) => a.spiked && a.at.slice(0, 10) === today),
      audit: doc.audit.slice(-40).reverse(),
      reviewsSummary: {
        count: verified.length,
        average: verified.length ? passRound2(verified.reduce((s, r) => s + r.rating, 0) / verified.length) : null,
        legacyUnverifiedCount: doc.reviews.length - verified.length,
        basis: "Own-page reviews from verified visits (completed bookings) only. No imported ratings; legacy unverified reviews are excluded from the average.",
      },
      schedule: {
        shifts: weekShifts.length,
        hours: passRound2(weekShifts.reduce((s, x) => s + (x.hours || 0), 0)),
        labourCostKnown, shiftsWithoutRate,
        labourPct: doc.settings.weekSales > 0 && !shiftsWithoutRate
          ? passRound2((labourCostKnown / doc.settings.weekSales) * 100) : null,
        basis: shiftsWithoutRate
          ? `${shiftsWithoutRate} shift(s) have no entered rate, so labour % is not shown. Recorded shifts only — not payroll, no pay is calculated or sent.`
          : `Labour cost from entered rates against ${doc.settings.weekSalesBasis || "operator-entered sales"}. Recorded shifts only — not payroll, no pay is calculated or sent.`,
      },
      waste: {
        entries: doc.waste.slice(-30).reverse(), totalsByUnit: wasteTotals,
        totalCostImpact: passRound2(doc.waste.reduce((s, w) => s + (Number(w.costImpact) || 0), 0)),
        basis: "Waste quantities are totalled per unit, never mixed. Cost impact is operator-entered.",
      },
      allergens: PASS_ALLERGENS,
      note: "Operator records only. No payments are taken here, bookings are requested until you accept them, and Concord does not contact suppliers or guests.",
    };
  }

  registerLensAction("food", "pass-board", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: passBoard(doc, params.date) };
  });

  registerLensAction("food", "pass-settings-save", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    if (params.currency != null && params.currency !== "" && !/^[A-Z]{3}$/.test(String(params.currency))) {
      return { ok: false, error: "Currency must be a 3-letter code you choose (for example USD) — none is assumed from locale." };
    }
    const s = doc.settings;
    for (const k of ["name", "hours", "address", "cuisine", "weekSalesBasis"]) {
      if (params[k] != null) s[k] = String(params[k]).slice(0, 300);
    }
    if (params.currency != null) s.currency = params.currency === "" ? null : String(params.currency);
    if (params.targetFoodCostPct != null) {
      const t = passNum(params.targetFoodCostPct);
      if (t == null || t <= 0 || t >= 100) return { ok: false, error: "Target food cost must be between 1 and 99 percent." };
      s.targetFoodCostPct = t;
    }
    if (params.weekSales != null) {
      const w = passNum(params.weekSales);
      if (w == null || w < 0) return { ok: false, error: "Week sales must be a number you enter, or blank." };
      s.weekSales = w > 0 ? w : null;
    }
    if (params.published != null) s.published = !!params.published;
    passAudit(doc, "settings", s.published ? "Page published by operator" : "Settings saved");
    saveStateIfAvailable();
    return { ok: true, result: { settings: s } };
  });

  registerLensAction("food", "pass-dish-save", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    if (params.allergenFreeClaim) {
      return { ok: false, error: "An allergen-free claim cannot be recorded here. Declare the allergens in the dish; cross-contact is never guaranteed." };
    }
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "Dish name required." };
    const allergenStatus = ["declared", "none-declared", "unknown"].includes(params.allergenStatus) ? params.allergenStatus : "unknown";
    const allergens = Array.isArray(params.allergens) ? params.allergens.map((a) => String(a).toLowerCase()) : [];
    const badAllergen = allergens.find((a) => !PASS_ALLERGENS.includes(a));
    if (badAllergen) return { ok: false, error: `"${badAllergen}" is not in the allergen list (${PASS_ALLERGENS.join(", ")}).` };
    if (allergenStatus === "declared" && !allergens.length) return { ok: false, error: "Declared status needs at least one named allergen, or use unknown / none-declared." };
    let nutrition = null;
    if (params.nutrition != null) {
      const kcal = passNum(params.nutrition.kcal);
      const source = String(params.nutrition.source || "").trim();
      if (kcal == null || kcal < 0) return { ok: false, error: "Nutrition kcal must be a number, or leave nutrition out." };
      if (!source) return { ok: false, error: "Nutrition needs its source named (how it was worked out), or leave it out — estimates are never invented here." };
      nutrition = { kcal, source };
    }
    const lines = (Array.isArray(params.lines) ? params.lines : []).slice(0, 40).map((l) => ({
      name: String(l.name || "").trim() || "Ingredient",
      qty: passNum(l.qty), unit: String(l.unit || "").slice(0, 20),
      costPerUnit: passNum(l.costPerUnit),
      yieldPct: passNum(l.yieldPct),
    }));
    for (const l of lines) {
      if (l.yieldPct != null && (l.yieldPct <= 0 || l.yieldPct > 100)) return { ok: false, error: `Yield for ${l.name} must be 1–100%.` };
      if (l.qty != null && l.qty < 0) return { ok: false, error: `Quantity for ${l.name} cannot be negative.` };
      if (l.costPerUnit != null && l.costPerUnit < 0) return { ok: false, error: `Cost for ${l.name} cannot be negative.` };
    }
    const price = passNum(params.price);
    if (price != null && price < 0) return { ok: false, error: "Price cannot be negative." };
    const existing = params.id ? doc.dishes.find((d) => d.id === params.id) : null;
    const dish = existing || { id: passUid("dish"), createdAt: new Date().toISOString() };
    Object.assign(dish, {
      name, kind: params.kind === "drink" ? "drink" : "food",
      section: String(params.section || "").slice(0, 60),
      price, targetFoodCostPct: passNum(params.targetFoodCostPct),
      allergenStatus, allergens: allergenStatus === "declared" ? allergens : [],
      lines, nutrition,
      salesCount: passNum(params.salesCount),
      salesBasis: params.salesCount != null ? String(params.salesBasis || "operator-entered count") : "",
      updatedAt: new Date().toISOString(),
    });
    if (!existing) doc.dishes.push(dish);
    passAudit(doc, "dish", `Dish saved: ${name}`);
    saveStateIfAvailable();
    return { ok: true, result: { dish: passDishView(doc, dish) } };
  });

  registerLensAction("food", "pass-dish-delete", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const i = doc.dishes.findIndex((d) => d.id === params.id);
    if (i < 0) return { ok: false, error: "Dish not found." };
    const [gone] = doc.dishes.splice(i, 1);
    passAudit(doc, "dish", `Dish deleted: ${gone.name}`);
    saveStateIfAvailable();
    return { ok: true, result: { id: gone.id, deleted: true } };
  });

  registerLensAction("food", "pass-table-save", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const label = String(params.label || "").trim();
    const seats = Math.round(passNum(params.seats) || 0);
    if (!label) return { ok: false, error: "Table label required." };
    if (seats < 1 || seats > 50) return { ok: false, error: "Seats must be 1–50." };
    const existing = params.id ? doc.tables.find((t) => t.id === params.id)
      : doc.tables.find((t) => t.label.toLowerCase() === label.toLowerCase() && !t.legacyId);
    if (params.id && !existing) return { ok: false, error: "Table not found." };
    const table = existing || { id: passUid("tbl"), status: "free", bookingId: null };
    Object.assign(table, { label, seats, section: String(params.section || "Main").slice(0, 60) });
    if (params.status && ["free", "needs-clearing", "out-of-service"].includes(params.status) && table.status !== "occupied") {
      table.status = params.status; if (params.status === "free") table.bookingId = null;
    }
    if (!existing) doc.tables.push(table);
    saveStateIfAvailable();
    return { ok: true, result: { table } };
  });

  registerLensAction("food", "pass-booking-create", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const guest = String(params.guest || "").trim();
    const partySize = Math.round(passNum(params.partySize) || 0);
    if (!guest) return { ok: false, error: "Guest name required." };
    if (partySize < 1 || partySize > 100) return { ok: false, error: "Party size must be 1–100." };
    if (!passDateOk(params.date)) return { ok: false, error: "Booking date must be a real date (YYYY-MM-DD)." };
    if (!passTimeOk(params.time)) return { ok: false, error: "Booking time must be HH:MM (24-hour)." };
    const table = params.tableId ? doc.tables.find((t) => t.id === params.tableId) : null;
    if (params.tableId && !table) return { ok: false, error: "That table is not on your floor plan." };
    // Payment/deposit/card fields are never read or stored — no payments here.
    const booking = {
      id: passUid("bk"), guest, partySize, date: params.date, time: params.time,
      tableId: table?.id || null, notes: String(params.notes || "").slice(0, 300),
      contactNote: String(params.contactNote || "").slice(0, 120),
      source: params.source === "guest-request" ? "guest-request" : params.source === "import" ? "import" : "host",
      status: "requested", calendar: null,
      createdAt: new Date().toISOString(),
    };
    doc.bookings.push(booking);
    passAudit(doc, "booking", `Booking requested: ${guest} · ${partySize} · ${booking.date} ${booking.time}`);
    saveStateIfAvailable();
    return { ok: true, result: { booking, note: "Requested — not accepted until the restaurant accepts it. No payment or deposit is taken." } };
  });

  registerLensAction("food", "pass-booking-transition", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const booking = doc.bookings.find((b) => b.id === params.bookingId);
    if (!booking) return { ok: false, error: "Booking not found in your book." };
    const to = String(params.to || "");
    const allowed = {
      requested: ["accepted", "cancelled"],
      accepted: ["seated", "cancelled", "no-show"],
      seated: ["completed"],
      completed: [], cancelled: [], "no-show": [],
    }[booking.status] || [];
    if (!allowed.includes(to)) {
      return { ok: false, error: `A ${booking.status} booking cannot become ${to || "that"}. ${booking.status === "requested" ? "Accept it first — requested is not accepted." : ""}`.trim() };
    }
    let spiked = false;
    if (to === "accepted") {
      const tableId = params.tableId || booking.tableId;
      const table = tableId ? doc.tables.find((t) => t.id === tableId) : null;
      if (tableId && !table) return { ok: false, error: "That table is not on your floor plan." };
      if (table && booking.partySize > table.seats) {
        return { ok: false, error: `Party of ${booking.partySize} does not fit ${table.label}, which seats ${table.seats}. Pick a bigger table or split the party.` };
      }
      if (table) {
        const clash = doc.bookings.find((b) => b.id !== booking.id && b.tableId === table.id
          && b.date === booking.date && b.time === booking.time && ["accepted", "seated"].includes(b.status));
        if (clash) return { ok: false, error: `${table.label} is already booked at ${booking.time} on ${booking.date} (${clash.guest}). No table is booked twice.` };
        booking.tableId = table.id;
      }
    }
    if (to === "seated") {
      const table = booking.tableId ? doc.tables.find((t) => t.id === booking.tableId) : null;
      if (table && table.status === "occupied" && table.bookingId !== booking.id) {
        return { ok: false, error: `${table.label} is occupied. Clear it or seat them elsewhere.` };
      }
      if (table) { table.status = "occupied"; table.bookingId = booking.id; }
      spiked = true;
    }
    if (to === "completed" || to === "cancelled" || to === "no-show") {
      const table = booking.tableId ? doc.tables.find((t) => t.id === booking.tableId) : null;
      if (table && table.bookingId === booking.id) {
        table.status = to === "completed" ? "needs-clearing" : "free";
        table.bookingId = null;
      }
    }
    booking.status = to;
    booking[`${to}At`] = new Date().toISOString();
    passAudit(doc, "booking", `Booking ${to}: ${booking.guest} · ${booking.partySize} · ${booking.date} ${booking.time}`, spiked);
    saveStateIfAvailable();
    return { ok: true, result: { booking, spiked, note: spiked ? "Seated and recorded — ticket spiked." : `Booking ${to} and recorded.` } };
  });

  registerLensAction("food", "pass-booking-calendar", async (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const booking = doc.bookings.find((b) => b.id === params.bookingId);
    if (!booking) return { ok: false, error: "Booking not found in your book." };
    if (!["accepted", "seated"].includes(booking.status)) {
      return { ok: false, error: "Only an accepted booking goes to Calendar — a request is not a reservation yet." };
    }
    if (booking.calendar?.confirmed) {
      return { ok: true, result: { calendarConfirmed: true, deduped: true, eventId: booking.calendar.eventId, note: "Already in Calendar for this booking — not added twice." } };
    }
    const create = globalThis.__concordLensActions?.get?.("calendar.events-create");
    if (!create) {
      return { ok: true, result: { calendarConfirmed: false, deduped: false, note: "Calendar dispatch is not available here — this booking is a record only, no calendar event was created." } };
    }
    try {
      const start = `${booking.date}T${booking.time}:00`;
      const endDate = new Date(`${start}`);
      endDate.setHours(endDate.getHours() + 2);
      const p = (n) => String(n).padStart(2, "0");
      const end = `${endDate.getFullYear()}-${p(endDate.getMonth() + 1)}-${p(endDate.getDate())}T${p(endDate.getHours())}:${p(endDate.getMinutes())}:00`;
      const r = await create(ctx, { id: null, data: {}, meta: {} }, {
        title: `Booking: ${booking.guest} · ${booking.partySize} covers${doc.settings.name ? ` at ${doc.settings.name}` : ""}`,
        start, end,
        description: `Accepted restaurant booking (2-hour block assumed — edit in Calendar if your turn differs). Source: Restaurant Pass booking ${booking.id}.`,
      });
      const eventId = r?.result?.event?.id || r?.result?.id || null;
      if (r?.ok === false || !eventId) {
        return { ok: true, result: { calendarConfirmed: false, deduped: false, note: "Calendar did not confirm — booking stays a record here, nothing was added." } };
      }
      booking.calendar = { confirmed: true, eventId, at: new Date().toISOString() };
      passAudit(doc, "calendar", `Booking added to Calendar: ${booking.guest} ${booking.date} ${booking.time}`);
      saveStateIfAvailable();
      return { ok: true, result: { calendarConfirmed: true, deduped: false, eventId, note: "In Calendar for the booking time (2-hour block). In-app only — no guest notification is claimed." } };
    } catch (_e) {
      return { ok: true, result: { calendarConfirmed: false, deduped: false, note: "Calendar did not confirm — booking stays a record here, nothing was added." } };
    }
  });

  registerLensAction("food", "pass-waitlist-add", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const guest = String(params.guest || "").trim();
    const partySize = Math.round(passNum(params.partySize) || 0);
    if (!guest || partySize < 1) return { ok: false, error: "Guest name and party size required." };
    const quoted = passNum(params.quotedWaitMin);
    if (quoted != null && (quoted < 0 || quoted > 600)) return { ok: false, error: "Quoted wait must be 0–600 minutes, as quoted by the host." };
    const entry = {
      id: passUid("wl"), guest, partySize, quotedWaitMin: quoted,
      waitNote: quoted == null ? "No wait quoted — Concord does not invent one from position." : `Wait of about ${quoted} min quoted by the host.`,
      status: "waiting", joinedAt: new Date().toISOString(),
    };
    doc.waitlist.push(entry);
    saveStateIfAvailable();
    return { ok: true, result: { entry } };
  });

  registerLensAction("food", "pass-waitlist-transition", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const entry = doc.waitlist.find((w) => w.id === params.id);
    if (!entry || entry.status !== "waiting") return { ok: false, error: "Waitlist party not found or already handled." };
    if (!["seated", "left"].includes(params.to)) return { ok: false, error: "Waitlist party can be seated or marked left." };
    entry.status = params.to;
    entry[`${params.to}At`] = new Date().toISOString();
    passAudit(doc, "waitlist", `Waitlist ${params.to}: ${entry.guest} · ${entry.partySize}`, params.to === "seated");
    saveStateIfAvailable();
    return { ok: true, result: { entry, spiked: params.to === "seated" } };
  });

  registerLensAction("food", "pass-supplier-save", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "Supplier name required." };
    const existing = params.id ? doc.suppliers.find((s) => s.id === params.id)
      : doc.suppliers.find((s) => s.name.toLowerCase() === name.toLowerCase());
    const supplier = existing || { id: passUid("sup") };
    Object.assign(supplier, { name, contactNote: String(params.contactNote || "").slice(0, 200) });
    if (!existing) doc.suppliers.push(supplier);
    saveStateIfAvailable();
    return { ok: true, result: { supplier } };
  });

  registerLensAction("food", "pass-stock-save", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "Stock item name required." };
    const qty = passNum(params.qty); const par = passNum(params.par);
    const caseSize = passNum(params.caseSize); const cpu = passNum(params.costPerUnit);
    if (qty == null || qty < 0) return { ok: false, error: "Counted quantity must be 0 or more — count it, do not guess it here." };
    if (par != null && par < 0) return { ok: false, error: "Par cannot be negative." };
    if (caseSize != null && caseSize <= 0) return { ok: false, error: "Case size must be above 0." };
    if (cpu != null && cpu < 0) return { ok: false, error: "Cost per unit cannot be negative." };
    if (params.expiryDate && !passDateOk(params.expiryDate)) return { ok: false, error: "Expiry must be a real date or blank." };
    const supplier = params.supplierId ? doc.suppliers.find((s) => s.id === params.supplierId) : null;
    if (params.supplierId && !supplier) return { ok: false, error: "That supplier is not in your list." };
    const existing = params.id ? doc.stock.find((s) => s.id === params.id)
      : doc.stock.find((s) => s.name.toLowerCase() === name.toLowerCase());
    const stock = existing || { id: passUid("stk") };
    Object.assign(stock, {
      name, supplierId: supplier?.id || null, qty, unit: String(params.unit || "ea").slice(0, 20),
      par, caseSize, costPerUnit: cpu,
      expiryDate: params.expiryDate || null,
      storage: String(params.storage || "").slice(0, 60),
      countedAt: passDateOk(params.countedAt) ? params.countedAt : new Date().toISOString().slice(0, 10),
    });
    if (!existing) doc.stock.push(stock);
    saveStateIfAvailable();
    return { ok: true, result: { stock: passStockView(stock, new Date().toISOString().slice(0, 10)) } };
  });

  registerLensAction("food", "pass-po-generate", (ctx, _a, _params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const below = doc.stock.filter((s) => passNum(s.par) != null && Number(s.qty) < Number(s.par));
    if (!below.length) return { ok: true, result: { purchaseOrders: [], note: "Nothing is below par on your last count — no order drafted." } };
    const bySupplier = new Map();
    for (const s of below) {
      const key = s.supplierId || "unassigned";
      if (!bySupplier.has(key)) bySupplier.set(key, []);
      const need = passRound2(Number(s.par) - Number(s.qty));
      const cases = passNum(s.caseSize) ? Math.ceil(need / Number(s.caseSize)) : null;
      bySupplier.get(key).push({
        stockId: s.id, name: s.name, unit: s.unit, onHand: s.qty, par: s.par, need,
        caseSize: s.caseSize, cases,
        qtyOrdered: cases != null ? passRound2(cases * Number(s.caseSize)) : need,
        costPerUnit: s.costPerUnit, receivedQty: 0,
      });
    }
    const created = [];
    for (const [supplierId, lines] of bySupplier) {
      const po = {
        id: passUid("po"), supplierId: supplierId === "unassigned" ? null : supplierId,
        lines, status: "draft", supplierContacted: false,
        createdAt: new Date().toISOString(),
        basis: "Drafted from your last count against par, rounded up to whole cases where a case size is recorded.",
      };
      doc.purchaseOrders.push(po); created.push(po);
    }
    passAudit(doc, "order", `${created.length} draft order(s) from par`);
    saveStateIfAvailable();
    return { ok: true, result: { purchaseOrders: created, note: "Drafts only — Concord has not contacted any supplier. Send it your usual way, then record it as sent." } };
  });

  registerLensAction("food", "pass-po-mark-sent", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const po = doc.purchaseOrders.find((p) => p.id === params.poId);
    if (!po) return { ok: false, error: "Order not found." };
    if (po.status !== "draft") return { ok: false, error: `This order is already ${po.status}.` };
    po.status = "recorded-sent";
    po.sentRecordedAt = new Date().toISOString();
    po.supplierContacted = false;
    passAudit(doc, "order", "Order recorded as sent by operator");
    saveStateIfAvailable();
    return { ok: true, result: { purchaseOrder: po, note: "Recorded as sent by you. Concord did not contact the supplier — this is your record that you sent it." } };
  });

  registerLensAction("food", "pass-po-receive", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const po = doc.purchaseOrders.find((p) => p.id === params.poId);
    if (!po) return { ok: false, error: "Order not found." };
    if (!["draft", "recorded-sent", "partially-received"].includes(po.status)) {
      return { ok: false, error: `This order is ${po.status} — nothing left to receive against it.` };
    }
    const lines = Array.isArray(params.lines) ? params.lines : [];
    if (!lines.length) return { ok: false, error: "Say what actually arrived, line by line." };
    for (const l of lines) {
      const line = po.lines.find((x) => x.stockId === l.stockId);
      if (!line) return { ok: false, error: "A received line is not on this order." };
      const qty = passNum(l.receivedQty);
      if (qty == null || qty <= 0) return { ok: false, error: `Received quantity for ${line.name} must be above 0.` };
      if (line.receivedQty + qty > line.qtyOrdered) {
        return { ok: false, error: `${line.name}: receiving ${qty} would exceed the ${line.qtyOrdered} ordered (${line.receivedQty} already received). Record over-delivery as a stock count instead.` };
      }
      if (l.newCostPerUnit != null && (passNum(l.newCostPerUnit) == null || passNum(l.newCostPerUnit) < 0)) {
        return { ok: false, error: `New cost for ${line.name} must be 0 or more.` };
      }
    }
    for (const l of lines) {
      const line = po.lines.find((x) => x.stockId === l.stockId);
      const qty = Number(l.receivedQty);
      line.receivedQty = passRound2(line.receivedQty + qty);
      const stock = doc.stock.find((s) => s.id === l.stockId);
      if (stock) {
        stock.qty = passRound2(Number(stock.qty) + qty);
        stock.countedAt = new Date().toISOString().slice(0, 10);
        if (l.newCostPerUnit != null) stock.costPerUnit = Number(l.newCostPerUnit);
        if (l.expiryDate && passDateOk(l.expiryDate)) stock.expiryDate = l.expiryDate;
      }
    }
    const complete = po.lines.every((l) => l.receivedQty >= l.qtyOrdered);
    po.status = complete ? "received" : "partially-received";
    if (complete) po.receivedAt = new Date().toISOString();
    passAudit(doc, "order", complete ? "Delivery received in full — ticket spiked" : "Delivery partly received", complete);
    saveStateIfAvailable();
    return { ok: true, result: { purchaseOrder: po, spiked: complete, note: complete ? "Received and recorded — stock updated, ticket spiked. Dishes using a re-priced ingredient re-cost from the new price." : "Partly received and recorded — the rest is still on the rail." } };
  });

  registerLensAction("food", "pass-prep-save", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    if (!passDateOk(params.date)) return { ok: false, error: "Prep date must be a real date." };
    const covers = Math.round(passNum(params.covers) || 0);
    if (covers < 1 || covers > 10000) return { ok: false, error: "Covers to prep for must be 1–10,000 — use tonight's book, not a forecast invented here." };
    const tasks = (Array.isArray(params.tasks) ? params.tasks : []).slice(0, 60).map((t) => {
      const qpc = passNum(t.qtyPerCover);
      return {
        name: String(t.name || "").trim() || "Prep task",
        station: String(t.station || "Kitchen").slice(0, 40),
        qtyPerCover: qpc, unit: String(t.unit || "portions").slice(0, 20),
        scaledQty: qpc != null ? passRound2(qpc * covers) : null,
        done: false, doneAt: null,
      };
    });
    if (!tasks.length) return { ok: false, error: "Add at least one prep task." };
    const existing = params.id ? doc.prepLists.find((p) => p.id === params.id) : null;
    const prepList = existing || { id: passUid("prep"), createdAt: new Date().toISOString() };
    Object.assign(prepList, { date: params.date, covers, tasks, status: "open" });
    if (!existing) doc.prepLists.push(prepList);
    passAudit(doc, "prep", `Prep list for ${covers} covers on ${params.date}: ${tasks.length} tasks`);
    saveStateIfAvailable();
    return { ok: true, result: { prepList: { ...prepList, doneCount: 0 }, note: `Quantities scaled to ${covers} covers (quantity per cover × covers). One prep state — the rail and the Prep room read this same list.` } };
  });

  registerLensAction("food", "pass-prep-toggle", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const prep = doc.prepLists.find((p) => p.id === params.prepId);
    if (!prep) return { ok: false, error: "Prep list not found." };
    const task = prep.tasks[Number(params.taskIndex)];
    if (!task) return { ok: false, error: "Prep task not found." };
    task.done = !!params.done;
    task.doneAt = task.done ? new Date().toISOString() : null;
    const doneCount = prep.tasks.filter((t) => t.done).length;
    const finished = doneCount === prep.tasks.length;
    prep.status = finished ? "finished" : "open";
    if (finished) passAudit(doc, "prep", `Prep finished for ${prep.covers} covers — ticket spiked`, true);
    saveStateIfAvailable();
    return { ok: true, result: { prepList: { ...prep, doneCount }, spiked: finished, note: finished ? "Last task ticked — prep finished and recorded, ticket spiked." : `${doneCount} of ${prep.tasks.length} prep tasks done.` } };
  });

  registerLensAction("food", "pass-temp-log", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const area = String(params.area || "").trim();
    const tempF = passNum(params.tempF);
    const kind = params.kind === "hot" ? "hot" : "cold";
    if (!area) return { ok: false, error: "Name the unit or holding area." };
    if (tempF == null || tempF < -60 || tempF > 400) return { ok: false, error: "Temperature must be the reading you took, in °F." };
    const flag = kind === "cold" ? (tempF <= 41 ? "in-range" : "above-cold-limit") : (tempF >= 135 ? "in-range" : "below-hot-hold");
    const entry = { id: passUid("tmp"), area, kind, tempF, flag, date: passDateOk(params.date) ? params.date : new Date().toISOString().slice(0, 10), at: new Date().toISOString() };
    doc.temps.push(entry);
    saveStateIfAvailable();
    return { ok: true, result: { entry, note: `Logged against FDA Food Code reference points (cold 41 °F or below, hot hold 135 °F or above). This log is your record; your health inspector has the final say — Concord does not certify food safety.` } };
  });

  registerLensAction("food", "pass-waste-add", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const item = String(params.item || "").trim();
    const qty = passNum(params.qty);
    if (!item || qty == null || qty <= 0) return { ok: false, error: "Waste item and quantity above 0 required." };
    const entry = {
      id: passUid("wst"), item, qty, unit: String(params.unit || "kg").slice(0, 20),
      reason: ["spoilage", "overproduction", "prep_waste", "customer_return", "other"].includes(params.reason) ? params.reason : "other",
      costImpact: passNum(params.costImpact) ?? 0,
      date: passDateOk(params.date) ? params.date : new Date().toISOString().slice(0, 10),
    };
    if (entry.costImpact < 0) return { ok: false, error: "Cost impact cannot be negative." };
    doc.waste.push(entry);
    saveStateIfAvailable();
    return { ok: true, result: { entry } };
  });

  registerLensAction("food", "pass-shift-save", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const staffName = String(params.staffName || "").trim();
    if (!staffName) return { ok: false, error: "Staff name required." };
    if (!passDateOk(params.date)) return { ok: false, error: "Shift date must be a real date." };
    if (!passTimeOk(params.start) || !passTimeOk(params.end)) return { ok: false, error: "Shift start and end must be HH:MM." };
    const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
    if (mins(params.end) <= mins(params.start)) return { ok: false, error: "Shift end must be after its start (overnight shifts: record them as two dated shifts)." };
    const rate = passNum(params.ratePerHour);
    if (rate != null && rate < 0) return { ok: false, error: "Rate cannot be negative." };
    const hours = passRound2((mins(params.end) - mins(params.start)) / 60);
    const existing = params.id ? doc.shifts.find((s) => s.id === params.id) : null;
    const shift = existing || { id: passUid("shf") };
    Object.assign(shift, {
      staffName, station: String(params.station || "").slice(0, 40),
      date: params.date, start: params.start, end: params.end, hours,
      ratePerHour: rate, labourCost: rate != null ? passRound2(hours * rate) : null,
    });
    if (!existing) doc.shifts.push(shift);
    saveStateIfAvailable();
    return { ok: true, result: { shift, note: "Recorded shift. Hours and any labour cost come only from times and a rate you entered — this is not payroll and no pay is sent." } };
  });

  registerLensAction("food", "pass-shift-delete", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const i = doc.shifts.findIndex((s) => s.id === params.id);
    if (i < 0) return { ok: false, error: "Shift not found." };
    doc.shifts.splice(i, 1);
    saveStateIfAvailable();
    return { ok: true, result: { deleted: true } };
  });

  registerLensAction("food", "pass-review-create", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const booking = doc.bookings.find((b) => b.id === params.bookingId);
    if (!booking) return { ok: false, error: "Reviews need a booking in your book — verified visits only, no imported ratings." };
    if (booking.status !== "completed") {
      return { ok: false, error: `That visit is ${booking.status}, not completed. A review can only follow a completed visit.` };
    }
    if (doc.reviews.some((r) => r.bookingId === booking.id)) return { ok: false, error: "That visit already has its review — one review per completed booking." };
    const rating = Math.round(passNum(params.rating) || 0);
    if (rating < 1 || rating > 5) return { ok: false, error: "Rating must be 1–5." };
    const text = String(params.text || "").trim();
    if (!text) return { ok: false, error: "Review text required." };
    const review = {
      id: passUid("rev"), bookingId: booking.id, guest: booking.guest, rating, text: text.slice(0, 1000),
      source: "own-page",
      verifiedVisitBasis: `Verified visit: completed booking ${booking.date} ${booking.time}, party of ${booking.partySize}. Recorded on your own page — not imported from any review site.`,
      reply: null, createdAt: new Date().toISOString(),
    };
    doc.reviews.push(review);
    passAudit(doc, "review", `Review recorded (${rating} of 5) from completed booking`);
    saveStateIfAvailable();
    return { ok: true, result: { review } };
  });

  registerLensAction("food", "pass-review-reply", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const review = doc.reviews.find((r) => r.id === params.reviewId);
    if (!review) return { ok: false, error: "Review not found." };
    const text = String(params.text || "").trim();
    if (!text) return { ok: false, error: "Reply text required." };
    review.reply = { text: text.slice(0, 1000), at: new Date().toISOString() };
    passAudit(doc, "review", "Owner reply posted under review — ticket spiked", true);
    saveStateIfAvailable();
    return { ok: true, result: { review, spiked: true, note: "Reply recorded under the review on your page — ticket spiked. No guest notification is claimed." } };
  });

  registerLensAction("food", "pass-export", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const provenance = `Restaurant Pass export ${new Date().toISOString()} — operator records entered in Concord. Costs, prices, counts and sales are operator-entered; derived figures state their basis in the app. No payment data exists here.`;
    if (params.format === "csv") {
      const esc = (v) => `"${String(v ?? "").replaceAll('"', '""')}"`;
      const rows = [["dish", "kind", "price", "plate_cost", "food_cost_pct", "target_pct", "cost_status", "allergens_declared", "sales_count_recorded"]];
      for (const d of passQuadrants(doc)) {
        rows.push([d.name, d.kind, d.price ?? "", d.plateCost ?? "", d.foodCostPct ?? "", d.targetFoodCostPct, d.costStatus,
          d.allergenStatus === "declared" ? d.allergens.join("; ") : d.allergenStatus, d.salesCount ?? ""]);
      }
      return { ok: true, result: { format: "csv", filename: "restaurant-menu-costs.csv", content: rows.map((r) => r.map(esc).join(",")).join("\n"), provenance } };
    }
    const payload = {
      provenance, settings: doc.settings,
      dishes: passQuadrants(doc), tables: doc.tables, bookings: doc.bookings,
      waitlist: doc.waitlist, suppliers: doc.suppliers, stock: doc.stock,
      purchaseOrders: doc.purchaseOrders, prepLists: doc.prepLists, shifts: doc.shifts,
      reviews: doc.reviews, temps: doc.temps, waste: doc.waste, audit: doc.audit,
    };
    return { ok: true, result: { format: "json", filename: "restaurant-pass-export.json", content: JSON.stringify(payload, null, 2), provenance } };
  });

  registerLensAction("food", "pass-import", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const kind = String(params.kind || "");
    const rows = Array.isArray(params.rows) ? params.rows.slice(0, 500) : null;
    if (!rows) return { ok: false, error: "Import rows must be a list." };
    let imported = 0; let deduped = 0; const rejected = [];
    rows.forEach((row, idx) => {
      try {
        if (kind === "bookings") {
          const guest = String(row.guest || "").trim();
          const partySize = Math.round(passNum(row.partySize) || 0);
          if (!guest || partySize < 1 || !passDateOk(row.date) || !passTimeOk(row.time)) {
            rejected.push({ row: idx + 1, reason: "Needs guest, party size 1+, a real date and HH:MM time." }); return;
          }
          if (doc.bookings.some((b) => b.guest.toLowerCase() === guest.toLowerCase() && b.date === row.date && b.time === row.time && b.partySize === partySize)) { deduped++; return; }
          doc.bookings.push({
            id: passUid("bk"), guest, partySize, date: row.date, time: row.time, tableId: null,
            notes: String(row.notes || "").slice(0, 300), contactNote: "", source: "import",
            status: "requested", calendar: null, createdAt: new Date().toISOString(),
          });
          imported++;
        } else if (kind === "dishes") {
          const name = String(row.name || "").trim();
          if (!name) { rejected.push({ row: idx + 1, reason: "Dish name required." }); return; }
          if (doc.dishes.some((d) => d.name.toLowerCase() === name.toLowerCase())) { deduped++; return; }
          const price = passNum(row.price);
          doc.dishes.push({
            id: passUid("dish"), name, kind: row.kind === "drink" ? "drink" : "food", section: "",
            price: price != null && price >= 0 ? price : null, targetFoodCostPct: null,
            allergenStatus: "unknown", allergens: [], lines: [], nutrition: null,
            salesCount: passNum(row.salesCount), salesBasis: row.salesCount != null ? "imported count — operator supplied" : "",
            createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
          });
          imported++;
        } else if (kind === "stock") {
          const name = String(row.name || "").trim();
          const qty = passNum(row.qty);
          if (!name || qty == null || qty < 0) { rejected.push({ row: idx + 1, reason: "Stock needs a name and a counted quantity 0+." }); return; }
          if (doc.stock.some((s) => s.name.toLowerCase() === name.toLowerCase())) { deduped++; return; }
          doc.stock.push({
            id: passUid("stk"), name, supplierId: null, qty, unit: String(row.unit || "ea").slice(0, 20),
            par: passNum(row.par), caseSize: passNum(row.caseSize), costPerUnit: passNum(row.costPerUnit),
            expiryDate: passDateOk(row.expiryDate) ? row.expiryDate : null, storage: "",
            countedAt: new Date().toISOString().slice(0, 10),
          });
          imported++;
        } else {
          rejected.push({ row: idx + 1, reason: `Unknown import kind "${kind}" — use bookings, dishes or stock.` });
        }
      } catch (e) { rejected.push({ row: idx + 1, reason: String(e?.message || e) }); }
    });
    passAudit(doc, "import", `Import ${kind}: ${imported} imported, ${deduped} already present, ${rejected.length} rejected`);
    saveStateIfAvailable();
    return { ok: true, result: { imported, deduped, rejected, note: kind === "bookings" ? "Imported bookings land as requested — accept them in the book; an import never confirms a table." : "Imported rows are operator-supplied records; allergens on imported dishes stay unknown until you declare them." } };
  });

  registerLensAction("food", "pass-legacy-import", (ctx, _a, _params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const state = getFoodState();
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const imported = { tables: 0, bookings: 0, reviews: 0, page: 0 };
    let deduped = 0;
    for (const t of state.floorplanTables?.get(userId) || []) {
      const legacyId = `floorplan:${t.id}`;
      if (doc.tables.some((x) => x.legacyId === legacyId)) { deduped++; continue; }
      doc.tables.push({
        id: passUid("tbl"), legacyId, label: String(t.label || t.name || "Table"),
        seats: Math.max(1, Math.round(passNum(t.seats ?? t.capacity) || 2)),
        section: String(t.section || "Main"), status: "free", bookingId: null,
      });
      imported.tables++;
    }
    for (const r of state.reservations?.get(userId) || []) {
      const legacyId = `reservation:${r.id}`;
      if (doc.bookings.some((x) => x.legacyId === legacyId)) { deduped++; continue; }
      const date = String(r.date || r.dateTime || "").slice(0, 10);
      const rawTime = String(r.time || String(r.dateTime || "").slice(11, 16) || "");
      const time = passTimeOk(rawTime) ? rawTime : "19:00";
      if (!passDateOk(date)) { deduped++; continue; }
      doc.bookings.push({
        id: passUid("bk"), legacyId,
        guest: String(r.guestName || r.name || "Legacy booking (diner name not stored)"),
        partySize: Math.max(1, Math.round(passNum(r.partySize) || 2)),
        date, time, tableId: null,
        notes: "Imported from the old diner booking store, where it was marked confirmed with nobody accepting it. It lands here as requested — accept it in the book.",
        contactNote: "", source: "import", status: "requested", calendar: null,
        createdAt: new Date().toISOString(),
      });
      imported.bookings++;
    }
    const ownedBiz = [...(state.businesses?.values?.() || [])].filter((b) => b && b.ownerUserId === userId);
    if (ownedBiz.length && !doc.settings.name) {
      const b = ownedBiz[0];
      doc.settings.name = String(b.name || "");
      doc.settings.address = String(b.address || "");
      doc.settings.cuisine = String(b.cuisine || "");
      doc.settings.hours = b.hours && typeof b.hours === "object" ? `${b.hours.open || ""}–${b.hours.close || ""}` : String(b.hours || "");
      imported.page = 1;
    }
    const ownedIds = new Set(ownedBiz.map((b) => b.id));
    for (const r of [...(state.reviews?.values?.() || [])].flatMap((v) => (Array.isArray(v) ? v : [v]))) {
      if (!r || !ownedIds.has(r.bizId)) continue;
      const legacyId = `review:${r.id}`;
      if (doc.reviews.some((x) => x.legacyId === legacyId)) { deduped++; continue; }
      doc.reviews.push({
        id: passUid("rev"), legacyId, bookingId: null,
        guest: "Legacy reviewer (name not stored)",
        rating: Math.min(5, Math.max(1, Math.round(passNum(r.rating) || 3))),
        text: String(r.text || "").slice(0, 1000), source: "own-page",
        verifiedVisitBasis: "legacy-unverified: from the old review store with no completed-booking proof — excluded from the average.",
        reply: null, createdAt: r.createdAt || new Date().toISOString(),
      });
      imported.reviews++;
    }
    passAudit(doc, "import", `Legacy import: ${imported.tables} tables, ${imported.bookings} bookings, ${imported.reviews} reviews, page ${imported.page}; ${deduped} already present`);
    saveStateIfAvailable();
    return { ok: true, result: { imported, deduped, note: "Older Food-lens records copied in once and deduped on re-run. Legacy bookings land as requested; legacy reviews stay labelled unverified and out of the average. Originals are untouched." } };
  });
};

function hashStringFood(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

function extractJsonFood(text) {
  if (!text) return null;
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fence ? fence[1] : text;
  const first = body.indexOf("{");
  const last = body.lastIndexOf("}");
  if (first < 0 || last <= first) return null;
  try { return JSON.parse(body.slice(first, last + 1)); } catch { return null; }
}

function roundKitchen(n) {
  if (n === 0) return 0;
  const whole = Math.floor(n);
  const frac = n - whole;
  const stops = [0, 0.25, 1/3, 0.5, 2/3, 0.75, 1];
  let best = 0, bestDist = Infinity;
  for (const s of stops) {
    const d = Math.abs(frac - s);
    if (d < bestDist) { bestDist = d; best = s; }
  }
  return Math.round((whole + best) * 100) / 100;
}

function formatQty(n) {
  if (n === 0) return "0";
  const whole = Math.floor(n);
  const frac = n - whole;
  const fractions = { 0.25: "¼", 0.333: "⅓", 0.5: "½", 0.667: "⅔", 0.75: "¾" };
  const found = Object.entries(fractions).find(([k]) => Math.abs(Number(k) - frac) < 0.05);
  if (found) return whole > 0 ? `${whole} ${found[1]}` : found[1];
  return String(Math.round(n * 100) / 100);
}

function findRecipeNode(obj) {
  if (!obj) return null;
  if (Array.isArray(obj)) {
    for (const x of obj) {
      const r = findRecipeNode(x);
      if (r) return r;
    }
    return null;
  }
  if (typeof obj === "object") {
    const type = obj["@type"];
    if (type === "Recipe" || (Array.isArray(type) && type.includes("Recipe"))) return obj;
    if (obj["@graph"]) return findRecipeNode(obj["@graph"]);
  }
  return null;
}

function shapeRecipe(r, sourceUrl) {
  const ingredients = (Array.isArray(r.recipeIngredient) ? r.recipeIngredient : Array.isArray(r.ingredients) ? r.ingredients : [])
    .map(parseIngredient);
  const instructions = parseInstructions(r.recipeInstructions || r.steps || []);
  const servings = Number(r.recipeYield) || Number(r.yield) || Number(r.servings) || 4;
  const totalTimeMin = parseDuration(r.totalTime) || Number(r.totalTimeMin) || 30;
  const nutrition = r.nutrition ? {
    calories: Number(String(r.nutrition.calories || "").replace(/[^0-9.]/g, "")) || 0,
    protein_g: Number(String(r.nutrition.proteinContent || "").replace(/[^0-9.]/g, "")) || 0,
    carbs_g: Number(String(r.nutrition.carbohydrateContent || "").replace(/[^0-9.]/g, "")) || 0,
    fat_g: Number(String(r.nutrition.fatContent || "").replace(/[^0-9.]/g, "")) || 0,
  } : r.nutrition;
  return {
    title: String(r.name || r.title || "Untitled"),
    servings,
    totalTimeMin,
    ingredients,
    steps: instructions,
    nutrition,
    sourceUrl,
  };
}

function parseIngredient(s) {
  if (typeof s === "object" && s !== null) {
    return { qty: Number(s.qty) || 0, unit: String(s.unit || ""), item: String(s.item || "") };
  }
  const str = String(s).trim();
  const m = str.match(/^(\d+(?:\.\d+)?(?:\/\d+)?)\s+(\w+)?\s+(.+)$/);
  if (m) {
    const qty = m[1].includes("/") ? Number(m[1].split("/")[0]) / Number(m[1].split("/")[1]) : Number(m[1]);
    return { qty, unit: m[2] || "", item: m[3] };
  }
  return { qty: 1, unit: "", item: str };
}

function parseInstructions(raw) {
  if (!Array.isArray(raw)) return [{ order: 1, instruction: String(raw || "") }];
  return raw.map((s, i) => {
    if (typeof s === "object" && s !== null) {
      const text = String(s.text || s.instruction || "");
      return { order: i + 1, instruction: text, timerSec: s.timerSec };
    }
    return { order: i + 1, instruction: String(s) };
  });
}

function parseDuration(d) {
  if (!d) return 0;
  const s = String(d);
  const m = s.match(/PT?(?:(\d+)H)?(?:(\d+)M)?/);
  if (m) return (Number(m[1] || 0) * 60) + Number(m[2] || 0);
  return 0;
}
