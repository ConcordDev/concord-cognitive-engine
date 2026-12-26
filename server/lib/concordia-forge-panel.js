
// SY-G09 forge / fabrication UI (panel model; editor look is SY-G02,
// labelled). Recipes come only from real crafting data shapes:
//  - recipe DTU data as craft-engine reads it: {spec,
//    resource_requirements: [{resource_id, quantity}],
//    skill_requirements, output_type} (server/lib/crafting/craft-engine.js,
//    served by GET /api/crafting/recipes);
//  - authored chains: {id, name, output_item, steps:[{kind,name,
//    duration_s}]} (content/world/concordia-hub/recipes/chains.json).
// No recipes supplied = honest empty panel with reason; this module
// invents no recipe, ingredient, or station requirement. Station tiers
// exist in server/lib/crafting/station-tiers.js; a recipe that does not
// name a station reports station:null, not an assumed forge.
// Behind cf.gear.forgePanel (default OFF).
export function normalizeRecipe(recipe) {
  if (!recipe || typeof recipe !== "object")
    {return { ok: false, reason: "not-an-object" };}
  const id = recipe.id ?? recipe.recipeId ?? null;
  if (!id) return { ok: false, reason: "missing-recipe-id" };
  const data = recipe.data && typeof recipe.data === "object" ? recipe.data : recipe;
  const reqs = Array.isArray(data.resource_requirements)
    ? data.resource_requirements : null;
  const steps = Array.isArray(recipe.steps) ? recipe.steps : null;
  if (!reqs && !steps) return { ok: false, reason: "no-requirements-or-steps" };
  const ingredients = (reqs ?? []).map((r) => ({
    resource_id: r?.resource_id ?? null,
    quantity: Number.isFinite(r?.quantity) ? r.quantity : null,
  }));
  if (ingredients.some((i) => !i.resource_id || i.quantity === null))
    {return { ok: false, reason: "malformed-requirement" };}
  return { ok: true, recipe: {
    id, name: recipe.name ?? recipe.title ?? id,
    outputItem: recipe.output_item ?? data.output_item ?? null,
    outputType: data.output_type ?? data.spec?.output_type ?? null,
    ingredients,
    steps: steps ? steps.map((s) => ({ kind: s?.kind ?? null,
      name: s?.name ?? null,
      duration_s: Number.isFinite(s?.duration_s) ? s.duration_s : null })) : null,
    station: data.station ?? recipe.station ?? null,
    skillRequirements: Array.isArray(data.skill_requirements)
      ? data.skill_requirements : null,
  } };
}
export function buildForgePanel({ recipes = [], inventoryRows = [] } = {}) {
  const held = new Map();
  for (const r of inventoryRows)
    {held.set(r.item_id, (held.get(r.item_id) ?? 0) + (r.quantity ?? 0));}
  const entries = [], rejected = [];
  for (const raw of recipes) {
    const n = normalizeRecipe(raw);
    if (!n.ok) { rejected.push({ id: raw?.id ?? null, reason: n.reason }); continue; }
    const needs = n.recipe.ingredients.map((i) => ({
      ...i, have: held.get(i.resource_id) ?? 0,
      enough: (held.get(i.resource_id) ?? 0) >= i.quantity,
    }));
    entries.push({ ...n.recipe, needs,
      canCraft: needs.length > 0 && needs.every((x) => x.enough),
      canCraftKnown: needs.length > 0 });
  }
  return { ok: true, entries, rejected,
    empty: entries.length === 0,
    emptyReason: entries.length === 0
      ? "no-recipes-supplied; panel invents none" : null };
}
