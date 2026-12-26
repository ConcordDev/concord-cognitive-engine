
// SY-G06 server inventory sync (pure delta logic + caller-db snapshot).
// The server snapshot is authoritative: a delta whose baseVersion does
// not match the server version is refused with resolution "server-wins"
// and the client re-reads the snapshot — client rows never overwrite
// server rows. Delta apply is idempotent by deltaId: replaying the same
// delta returns the original result flagged already:true and changes
// nothing. Version = sha256 of the canonical row set, so identical
// inventories version identically across restarts. Snapshot persistence
// writes only to the caller's db (TEST db in pins; production wiring is
// the gateway caller's, flag-gated). Behind cf.gear.inventorySync
// (default OFF); flag off = full re-read via GET sim/inventory, as today.
import { createHash } from "node:crypto";
import { stackKey } from "./concordia-inventory-model.js";
export function canonicalRows(rows = []) {
  return rows.map((r) => ({ item_id: r.item_id, item_type: r.item_type ?? "material",
    item_name: r.item_name ?? "", quantity: r.quantity,
    quality: r.quality ?? 50, weapon_class: r.weapon_class ?? null,
    handedness: r.handedness ?? "either" }))
    .sort((a, b) => stackKey(a).localeCompare(stackKey(b)));
}
export function inventoryVersion(rows = []) {
  return createHash("sha256").update(JSON.stringify(canonicalRows(rows)))
    .digest("hex").slice(0, 24);
}
export function diffInventory(prevRows = [], nextRows = [], deltaId) {
  if (!deltaId) return { ok: false, reason: "missing-delta-id" };
  const prev = new Map(canonicalRows(prevRows).map((r) => [stackKey(r), r]));
  const next = new Map(canonicalRows(nextRows).map((r) => [stackKey(r), r]));
  const upserts = [], removes = [];
  for (const [k, r] of next)
    {if (JSON.stringify(prev.get(k)) !== JSON.stringify(r)) upserts.push(r);}
  for (const k of prev.keys()) if (!next.has(k)) removes.push(k);
  return { ok: true, deltaId, baseVersion: inventoryVersion(prevRows),
    version: inventoryVersion(nextRows), upserts, removes };
}
export function createSyncState(rows = []) {
  return { rows: canonicalRows(rows), version: inventoryVersion(rows),
    appliedDeltas: new Map() };
}
export function applyDelta(state, delta) {
  if (!delta?.deltaId) return { ok: false, reason: "missing-delta-id" };
  if (state.appliedDeltas.has(delta.deltaId))
    {return { ...state.appliedDeltas.get(delta.deltaId), already: true };}
  if (delta.baseVersion !== state.version)
    {return { ok: false, reason: "version-conflict", resolution: "server-wins",
      serverVersion: state.version, instruction: "reread-snapshot" };}
  const map = new Map(state.rows.map((r) => [stackKey(r), r]));
  for (const k of delta.removes ?? []) map.delete(k);
  for (const r of delta.upserts ?? []) map.set(stackKey(r), r);
  state.rows = canonicalRows([...map.values()]);
  state.version = inventoryVersion(state.rows);
  const result = { ok: true, deltaId: delta.deltaId, version: state.version,
    versionMatchesDelta: state.version === delta.version };
  state.appliedDeltas.set(delta.deltaId, result);
  if (state.appliedDeltas.size > 4096)
    {state.appliedDeltas.delete(state.appliedDeltas.keys().next().value);}
  return result;
}
// TEST-db snapshot persistence (caller supplies db; pins use in-memory).
export function ensureSyncTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS concordia_inventory_sync (
    user_id TEXT PRIMARY KEY, version TEXT NOT NULL, rows_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL DEFAULT (unixepoch()))`);
}
export function saveSnapshot(db, userId, rows) {
  ensureSyncTable(db);
  const canon = canonicalRows(rows), version = inventoryVersion(rows);
  db.prepare(`INSERT INTO concordia_inventory_sync (user_id, version, rows_json)
    VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET
    version = excluded.version, rows_json = excluded.rows_json,
    updated_at = unixepoch()`).run(userId, version, JSON.stringify(canon));
  return { ok: true, version, rowCount: canon.length };
}
export function loadSnapshot(db, userId) {
  ensureSyncTable(db);
  const row = db.prepare(
    "SELECT version, rows_json FROM concordia_inventory_sync WHERE user_id = ?")
    .get(userId);
  if (!row) return { ok: true, version: inventoryVersion([]), rows: [], empty: true };
  const rows = JSON.parse(row.rows_json);
  return { ok: true, version: row.version, rows,
    versionVerified: inventoryVersion(rows) === row.version };
}
