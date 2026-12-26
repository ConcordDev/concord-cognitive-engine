
// SY-G01 inventory model (pure, over the REAL player_inventory row shape:
// migration 050 id/user_id/item_type/item_id/item_name/quantity/quality/
// acquired_at + migration 090 weapon_class/handedness).
// Slot cap is the existing route rule: MAX_SLOTS = 24 in
// server/routes/world.js (capacity checked only for NEW items, stacking
// exempt) — cited, not invented. Weight comes only from the real
// RESOURCE_CATALOG (server/lib/resources.js, incl. its market-id aliases);
// an uncatalogued item weighs null and is named, never defaulted (the
// catalog's DEFAULT_PROPS fallback is deliberately NOT used here).
// No carry-weight limit exists in tree: limit stays null, tuningPending.
// GATE-2 (editor inventory presentation) is the cross-lane dep, labelled:
// model + C# mirror only. Behind cf.gear.inventoryModel (default OFF).
import { RESOURCE_CATALOG, RESOURCE_ID_ALIASES } from "./resources.js";
export const MAX_SLOTS = 24; // server/routes/world.js MAX_SLOTS
export const WEIGHT_LIMIT = Object.freeze({ limit: null, tuningPending: true });
export function catalogWeight(itemId) {
  const id = RESOURCE_ID_ALIASES?.[itemId] || itemId;
  const row = RESOURCE_CATALOG[id];
  return row && Number.isFinite(row.weight) ? row.weight : null;
}
export function stackKey(row) {
  return [row?.item_id ?? "", row?.quality ?? 50, row?.weapon_class ?? ""].join("\u0000");
}
export function normalizeRow(row) {
  if (!row || typeof row.item_id !== "string" || row.item_id === "")
    {return { ok: false, reason: "missing-item-id" };}
  const quantity = Number(row.quantity ?? 1);
  if (!Number.isInteger(quantity) || quantity <= 0)
    {return { ok: false, reason: "invalid-quantity" };}
  return { ok: true, row: {
    id: row.id ?? null, item_type: row.item_type ?? "material",
    item_id: row.item_id, item_name: row.item_name ?? "",
    quantity, quality: Number.isFinite(row.quality) ? row.quality : 50,
    weapon_class: row.weapon_class ?? null,
    handedness: row.handedness ?? "either",
    weightEach: catalogWeight(row.item_id),
  } };
}
export function createInventory(rows = [], { maxSlots = MAX_SLOTS } = {}) {
  const inv = { rows: [], maxSlots, rejected: [] };
  for (const r of rows) {
    const n = normalizeRow(r);
    if (!n.ok) { inv.rejected.push({ row: r, reason: n.reason }); continue; }
    const add = addItem(inv, n.row);
    if (!add.ok) inv.rejected.push({ row: r, reason: add.reason });
  }
  return inv;
}
/** Stack into an identical stackKey row, else take a new slot.
 *  Full = honest refusal; nothing is dropped or merged across quality. */
export function addItem(inv, item) {
  const n = normalizeRow(item);
  if (!n.ok) return n;
  const existing = inv.rows.find((r) => stackKey(r) === stackKey(n.row));
  if (existing) { existing.quantity += n.row.quantity;
    return { ok: true, stacked: true, row: existing, slotsUsed: inv.rows.length }; }
  if (inv.rows.length >= inv.maxSlots)
    {return { ok: false, reason: "inventory-full", slotsUsed: inv.rows.length, maxSlots: inv.maxSlots };}
  inv.rows.push(n.row);
  return { ok: true, stacked: false, row: n.row, slotsUsed: inv.rows.length };
}
export function removeItem(inv, itemId, quantity = 1) {
  const row = inv.rows.find((r) => r.item_id === itemId);
  if (!row) return { ok: false, reason: "not-held" };
  if (!Number.isInteger(quantity) || quantity <= 0 || quantity > row.quantity)
    {return { ok: false, reason: "invalid-quantity", held: row.quantity };}
  row.quantity -= quantity;
  if (row.quantity === 0) inv.rows = inv.rows.filter((r) => r !== row);
  return { ok: true, remaining: row.quantity, slotsUsed: inv.rows.length };
}
export function totalWeight(inv) {
  let known = 0; const unknown = [];
  for (const r of inv.rows) {
    if (r.weightEach === null) unknown.push(r.item_id);
    else known += r.weightEach * r.quantity;
  }
  return { known: Math.round(known * 1000) / 1000, unknownItemIds: unknown,
    complete: unknown.length === 0, limit: WEIGHT_LIMIT.limit,
    overLimit: null, tuningPending: true };
}
