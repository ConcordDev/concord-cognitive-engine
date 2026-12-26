
// SY-G10 server craft path — REUSE AUDIT FIRST: the real production
// path already exists and stays authoritative: POST /api/crafting/execute
// (server/routes/crafting.js) -> executeCraft (server/lib/crafting/
// craft-engine.js), which validates skill + resource_requirements against
// player_inventory and consumes/produces in a transaction. The legacy
// POST /api/world/sim/crafting/craft route 410s to it. This module is
// therefore NOT a second production executor: it is the flag-gated
// validation/plan layer (same recipe shape) plus an atomic TEST-db
// executor proving consume/produce all-or-nothing. No Sparks cost exists
// anywhere in craft-engine, so sparksCost is null + named — crafting
// never charges Sparks here (Sparks = gameplay currency only where an
// existing system prices it; CC is record-only and untouched).
// Behind cf.gear.craftPath (default OFF); flag off = executeCraft path
// exactly as today.
import { normalizeRecipe } from "./concordia-forge-panel.js";
export function planCraft({ recipe, inventoryRows = [] } = {}) {
  const n = normalizeRecipe(recipe);
  if (!n.ok) return n;
  if (n.recipe.ingredients.length === 0)
    {return { ok: false, reason: "no-ingredients-known",
      note: "chain-shaped recipes carry steps, not requirements; executeCraft owns them" };}
  const held = new Map();
  for (const r of inventoryRows)
    {held.set(r.item_id, (held.get(r.item_id) ?? 0) + (r.quantity ?? 0));}
  const missing = n.recipe.ingredients
    .map((i) => ({ resource_id: i.resource_id, required: i.quantity,
      available: held.get(i.resource_id) ?? 0 }))
    .filter((m) => m.available < m.required);
  if (missing.length) return { ok: false, reason: "insufficient-resources", missing };
  return { ok: true, recipeId: n.recipe.id,
    consume: n.recipe.ingredients.map((i) => ({ ...i })),
    produce: { item_id: n.recipe.outputItem, quantity: 1 },
    outputKnown: n.recipe.outputItem !== null,
    sparksCost: null, sparksNote: "no Sparks cost in craft-engine; never charged" };
}
/** Atomic consume/produce against a caller db with the real
 *  player_inventory shape (TEST db in pins). All-or-nothing: any
 *  shortage rolls the whole transaction back. */
export function executeCraftPlan(db, userId, plan, { newRowId } = {}) {
  if (!plan?.ok) return { ok: false, reason: plan?.reason ?? "invalid-plan" };
  if (!plan.produce?.item_id)
    {return { ok: false, reason: "output-unknown",
      note: "recipe names no output item; refusing to invent one" };}
  const run = db.transaction(() => {
    for (const c of plan.consume) {
      const row = db.prepare(`SELECT COALESCE(SUM(quantity),0) AS total
        FROM player_inventory WHERE user_id = ? AND item_id = ?`)
        .get(userId, c.resource_id);
      if ((row?.total ?? 0) < c.quantity)
        {throw Object.assign(new Error("insufficient"), { code: "insufficient-resources",
          resource_id: c.resource_id });}
    }
    for (const c of plan.consume) {
      let left = c.quantity;
      const rows = db.prepare(`SELECT id, quantity FROM player_inventory
        WHERE user_id = ? AND item_id = ? ORDER BY acquired_at ASC`)
        .all(userId, c.resource_id);
      for (const r of rows) {
        if (left <= 0) break;
        const take = Math.min(left, r.quantity);
        if (take === r.quantity)
          {db.prepare("DELETE FROM player_inventory WHERE id = ?").run(r.id);}
        else
          {db.prepare("UPDATE player_inventory SET quantity = quantity - ? WHERE id = ?")
            .run(take, r.id);}
        left -= take;
      }
    }
    const id = newRowId ?? ("crafted:" + plan.recipeId + ":" + userId);
    const existing = db.prepare(
      "SELECT id FROM player_inventory WHERE user_id = ? AND item_id = ?")
      .get(userId, plan.produce.item_id);
    if (existing)
      {db.prepare("UPDATE player_inventory SET quantity = quantity + ? WHERE id = ?")
        .run(plan.produce.quantity, existing.id);}
    else
      {db.prepare(`INSERT INTO player_inventory
        (id, user_id, item_type, item_id, item_name, quantity, quality)
        VALUES (?, ?, 'item', ?, ?, ?, 50)`)
        .run(id, userId, plan.produce.item_id, plan.produce.item_id,
          plan.produce.quantity);}
    return { ok: true, produced: plan.produce, consumed: plan.consume,
      sparksCost: null };
  });
  try { return run(); }
  catch (e) {
    if (e?.code === "insufficient-resources")
      {return { ok: false, reason: e.code, resource_id: e.resource_id,
        rolledBack: true };}
    throw e;
  }
}
