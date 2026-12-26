
// SY-G07 loot pickup -> inventory (pure claim registry over SY-C35
// server-rolled drops and the SY-G01 inventory model).
// Claim is atomic in the model: ownership + distance + inventory space
// are all validated before the drop is marked claimed, and an
// inventory-full refusal leaves the drop unclaimed for later. Claim is
// idempotent by claimId (replay returns the original result; a second
// claimer gets already-claimed). Ownership: the killer/owner has an
// exclusive window, after which the drop is open — window length and
// pickup radius have no source values in tree, so both are
// tuningPending proposals, named. Behind cf.loot.pickup (default OFF).
import { addItem, stackKey } from "./concordia-inventory-model.js";
export const PICKUP_TUNING = Object.freeze({
  radiusM: 3, ownerWindowMs: 60000, tuningPending: true,
});
export function createDropRegistry() {
  return { drops: new Map(), claims: new Map() };
}
export function registerDrop(reg, { dropId, deathId, item_id, quantity,
  rarity = null, x, z, ownerId = null, nowMs = 0 } = {}) {
  if (!dropId) return { ok: false, reason: "missing-drop-id" };
  if (reg.drops.has(dropId))
    {return { ok: true, already: true, drop: reg.drops.get(dropId) };}
  if (!item_id || !Number.isInteger(quantity) || quantity <= 0)
    {return { ok: false, reason: "invalid-drop-contents" };}
  if (![x, z].every(Number.isFinite))
    {return { ok: false, reason: "missing-drop-position" };}
  const drop = { dropId, deathId: deathId ?? null, item_id, quantity,
    rarity, x, z, ownerId, createdAtMs: nowMs, claimedBy: null,
    claimedAtMs: null };
  reg.drops.set(dropId, drop);
  return { ok: true, already: false, drop };
}
export function claimPickup(reg, { dropId, claimId, userId, playerPos,
  inventory, nowMs = 0, tuning = PICKUP_TUNING } = {}) {
  if (!claimId) return { ok: false, reason: "missing-claim-id" };
  if (reg.claims.has(claimId))
    {return { ...reg.claims.get(claimId), already: true };}
  const drop = reg.drops.get(dropId);
  if (!drop) return { ok: false, reason: "drop-not-found", dropId };
  if (drop.claimedBy !== null)
    {return { ok: false, reason: "already-claimed", claimedBy: drop.claimedBy };}
  if (!userId) return { ok: false, reason: "missing-user" };
  if (drop.ownerId && drop.ownerId !== userId
      && nowMs - drop.createdAtMs < tuning.ownerWindowMs)
    {return { ok: false, reason: "owner-window", ownerId: drop.ownerId,
      opensAtMs: drop.createdAtMs + tuning.ownerWindowMs,
      tuningPending: true };}
  if (!playerPos || ![playerPos.x, playerPos.z].every(Number.isFinite))
    {return { ok: false, reason: "missing-player-position" };}
  const distance = Math.hypot(playerPos.x - drop.x, playerPos.z - drop.z);
  if (distance > tuning.radiusM)
    {return { ok: false, reason: "out-of-range",
      distance: Math.round(distance * 10) / 10, radiusM: tuning.radiusM,
      tuningPending: true };}
  if (!inventory?.rows) return { ok: false, reason: "missing-inventory" };
  // Space check before claiming: stacking exempt, else need a free slot.
  const stacks = inventory.rows.some((r) => stackKey(r) === stackKey(
    { item_id: drop.item_id, quality: 50, weapon_class: null }));
  if (!stacks && inventory.rows.length >= (inventory.maxSlots ?? 24))
    {return { ok: false, reason: "inventory-full",
      note: "drop stays unclaimed; free a slot and retry" };}
  const added = addItem(inventory, { item_id: drop.item_id,
    quantity: drop.quantity, quality: 50 });
  if (!added.ok) {return { ok: false, reason: added.reason,
    note: "drop stays unclaimed" };}
  drop.claimedBy = userId; drop.claimedAtMs = nowMs;
  const result = { ok: true, dropId, claimId, userId,
    item_id: drop.item_id, quantity: drop.quantity,
    stacked: added.stacked, slotsUsed: inventory.rows.length };
  reg.claims.set(claimId, result);
  if (reg.claims.size > 4096) reg.claims.delete(reg.claims.keys().next().value);
  return result;
}
