
// SY-G14 cooking — REUSE AUDIT: server/lib/ecosystem/cook-engine.js
// cookRecipe already wraps craft-engine executeCraft (ingredients =
// recipe resource_requirements, output = consumable food DTU carrying
// effects[] + shelfLifeHours, spoils_at stamped) and applyConsumable
// writes user_active_effects rows (migration 095) on consumption. This
// module is the flag-gated list/validation layer over that substrate:
// a recipe counts as cooking only when its real data says so
// (output_type consumable/food, or an authored effects[]); buffs come
// only from authored effects[] validated to the user_active_effects
// shape {effect_id, magnitude, durationMs} — absent effects = null,
// never an invented buff. Consume/produce atomicity reuses SY-G10
// planCraft/executeCraftPlan on TEST db. Behind cf.gear.cooking
// (default OFF); flag off = cook-engine path as today.
import { planCraft } from "./concordia-craft-path.js";
export const FOOD_OUTPUT_TYPES = Object.freeze(["consumable", "food"]);
export function recipeEffects(recipe) {
  const data = recipe?.data && typeof recipe.data === "object"
    ? recipe.data : recipe;
  const raw = data?.effects ?? recipe?.effects ?? null;
  if (raw === null) return { effects: null, dropped: [] };
  if (!Array.isArray(raw)) return { effects: null, dropped: [{ reason: "effects-not-array" }] };
  const effects = [], dropped = [];
  for (const e of raw) {
    if (!e?.effect_id || typeof e.effect_id !== "string")
      { dropped.push({ reason: "missing-effect-id" }); continue; }
    if (!Number.isFinite(e.magnitude))
      { dropped.push({ effect_id: e.effect_id, reason: "invalid-magnitude" }); continue; }
    if (!Number.isFinite(e.durationMs) || e.durationMs <= 0)
      { dropped.push({ effect_id: e.effect_id, reason: "invalid-duration" }); continue; }
    effects.push({ effect_id: e.effect_id, magnitude: e.magnitude,
      durationMs: e.durationMs });
  }
  return { effects, dropped };
}
export function isCookingRecipe(recipe) {
  const data = recipe?.data && typeof recipe.data === "object"
    ? recipe.data : recipe;
  const out = data?.output_type ?? data?.spec?.output_type ?? null;
  if (FOOD_OUTPUT_TYPES.includes(out)) return { cooking: true, via: "output_type" };
  if (Array.isArray(data?.effects) || Array.isArray(recipe?.effects))
    {return { cooking: true, via: "effects" };}
  return { cooking: false, via: null };
}
export function listCookingRecipes(recipes = []) {
  const entries = [], excluded = [];
  for (const r of recipes) {
    const c = isCookingRecipe(r);
    if (!c.cooking) { excluded.push({ id: r?.id ?? null,
      reason: "not-a-cooking-recipe-in-its-data" }); continue; }
    const { effects, dropped } = recipeEffects(r);
    entries.push({ id: r.id ?? null, name: r.name ?? r.title ?? r.id ?? null,
      via: c.via, effects, droppedEffects: dropped,
      shelfLifeHours: Number.isFinite(r?.data?.shelfLifeHours)
        ? r.data.shelfLifeHours
        : (Number.isFinite(r?.shelfLifeHours) ? r.shelfLifeHours : null) });
  }
  return { ok: true, entries, excluded, empty: entries.length === 0,
    emptyReason: entries.length === 0
      ? "no cooking recipes in supplied data; none invented" : null };
}
export function planCook({ recipe, inventoryRows = [] } = {}) {
  const c = isCookingRecipe(recipe);
  if (!c.cooking) return { ok: false, reason: "not-a-cooking-recipe-in-its-data" };
  const plan = planCraft({ recipe, inventoryRows });
  if (!plan.ok) return plan;
  const { effects, dropped } = recipeEffects(recipe);
  return { ...plan, cooking: true, via: c.via, effects,
    droppedEffects: dropped,
    effectsNote: effects === null
      ? "recipe authors no effects; no buff invented (applyConsumable owns application)"
      : "effects apply on consumption via cook-engine applyConsumable" };
}
