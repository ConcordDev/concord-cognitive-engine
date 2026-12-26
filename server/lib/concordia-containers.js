
// SY-G08 containers (pure records + caller-db persistence).
// No container capacity exists in tree, so capacity is caller-supplied
// and a missing/invalid capacity is refused by name — never defaulted
// to an invented size. Transfer is atomic in the model: both sides are
// validated (held quantity, destination slot space after stacking)
// before either mutates, so a failed transfer changes nothing.
// SY-G02 (editor gear presentation) labelled dep. Behind
// cf.gear.containers (default OFF).
import { createInventory, addItem, removeItem, stackKey }
  from "./concordia-inventory-model.js";
export function createContainer({ id, capacity, rows = [] } = {}) {
  if (!id || typeof id !== "string") return { ok: false, reason: "missing-container-id" };
  if (!Number.isInteger(capacity) || capacity <= 0)
    {return { ok: false, reason: "capacity-required",
      note: "no canon container capacity in tree; caller supplies it" };}
  const inv = createInventory(rows, { maxSlots: capacity });
  if (inv.rejected.length)
    {return { ok: false, reason: "rows-exceed-capacity", rejected: inv.rejected };}
  return { ok: true, container: { id, capacity, rows: inv.rows } };
}
export function containerView(c) {
  return { id: c.id, capacity: c.capacity, slotsUsed: c.rows.length,
    slotsFree: c.capacity - c.rows.length,
    rows: c.rows.map((r) => ({ ...r })) };
}
/** Atomic transfer of quantity of itemId from one container/inventory
 *  ({rows,capacity|maxSlots}) to another. Validates first, mutates last. */
export function transfer(from, to, { itemId, quantity = 1 } = {}) {
  const src = from.rows.find((r) => r.item_id === itemId);
  if (!src) return { ok: false, reason: "not-held" };
  if (!Number.isInteger(quantity) || quantity <= 0 || quantity > src.quantity)
    {return { ok: false, reason: "invalid-quantity", held: src.quantity };}
  const destCap = to.capacity ?? to.maxSlots;
  const stacks = to.rows.some((r) => stackKey(r) === stackKey(src));
  if (!stacks && Number.isInteger(destCap) && to.rows.length >= destCap)
    {return { ok: false, reason: "container-full", capacity: destCap };}
  // Both sides validated; now mutate (remove then add cannot fail).
  const fromInv = { rows: from.rows, maxSlots: from.capacity ?? from.maxSlots };
  const toInv = { rows: to.rows, maxSlots: destCap };
  const removed = removeItem(fromInv, itemId, quantity);
  if (!removed.ok) return removed;
  from.rows = fromInv.rows;
  const added = addItem(toInv, { ...src, quantity });
  if (!added.ok) { // unreachable after validation; restore honestly
    addItem(fromInv, { ...src, quantity }); from.rows = fromInv.rows;
    return { ok: false, reason: added.reason, restored: true };
  }
  to.rows = toInv.rows;
  return { ok: true, itemId, quantity, stacked: added.stacked,
    fromSlots: from.rows.length, toSlots: to.rows.length };
}
// TEST-db persistence (caller supplies db; pins use in-memory).
export function ensureContainerTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS concordia_containers (
    id TEXT PRIMARY KEY, capacity INTEGER NOT NULL, rows_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL DEFAULT (unixepoch()))`);
}
export function saveContainer(db, c) {
  ensureContainerTable(db);
  db.prepare(`INSERT INTO concordia_containers (id, capacity, rows_json)
    VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET
    capacity = excluded.capacity, rows_json = excluded.rows_json,
    updated_at = unixepoch()`).run(c.id, c.capacity, JSON.stringify(c.rows));
  return { ok: true, id: c.id };
}
export function loadContainer(db, id) {
  ensureContainerTable(db);
  const row = db.prepare(
    "SELECT id, capacity, rows_json FROM concordia_containers WHERE id = ?").get(id);
  if (!row) return { ok: false, reason: "container-not-found", id };
  return createContainer({ id: row.id, capacity: row.capacity,
    rows: JSON.parse(row.rows_json) });
}
