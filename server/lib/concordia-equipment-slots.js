
// SY-G03 equipment slots (pure validation; persistence stays
// server/lib/combat/loadout.js equipItem / player_equipment, migration
// 090: right_hand_id, left_hand_id, head_id, body_id, accessory_id).
// Client-facing slot names + alias collapse cite the EQUIP_SLOT_TO_LOADOUT
// map in server/routes/world.js (chest->body, main_hand->right_hand,
// off_hand->left_hand, neck/ring_*/trinket->accessory). Handedness rules
// mirror equipItem exactly: two-handed occupies both hands, handedness
// 'left'/'right' restricts the hand, 'either' fits both, worn slots
// (head/body/accessory) take the item straight in. There is no slot-
// affinity column in tree, so affinity is null + named — a helmet-shaped
// item is NOT refused from body by invented rules. SY-G02 (editor gear
// presentation) is the cross-lane dep, labelled. SY-C05 weapon switching
// is the timed layer above this validation. Behind
// cf.gear.equipmentSlots (default OFF); flag off = legacy equip route.
export const EQUIPMENT_SLOTS = Object.freeze(
  ["right_hand", "left_hand", "head", "body", "accessory"]);
export const SLOT_ALIASES = Object.freeze({
  head: "head", chest: "body", body: "body",
  main_hand: "right_hand", right_hand: "right_hand",
  off_hand: "left_hand", left_hand: "left_hand",
  neck: "accessory", ring_left: "accessory",
  ring_right: "accessory", trinket: "accessory", accessory: "accessory",
});
export function resolveSlot(slot) {
  return typeof slot === "string" && Object.hasOwn(SLOT_ALIASES, slot)
    ? SLOT_ALIASES[slot] : null;
}
/** row = owned player_inventory row (caller proves ownership, as the
 *  route does); equipped = {right_hand,left_hand,head,body,accessory}
 *  inventory-row ids or null. Returns the resulting equipped map. */
export function validateEquip({ slot, row, equipped = {} } = {}) {
  const target = resolveSlot(slot);
  if (!target) {return { ok: false, reason: "unknown-slot",
    slots: Object.keys(SLOT_ALIASES) };}
  const next = { right_hand: equipped.right_hand ?? null,
    left_hand: equipped.left_hand ?? null, head: equipped.head ?? null,
    body: equipped.body ?? null, accessory: equipped.accessory ?? null };
  if (row === null || row === undefined) { // unequip
    const cleared = next[target] !== null;
    next[target] = null;
    if ((target === "right_hand" || target === "left_hand")
        && equipped.right_hand != null
        && equipped.right_hand === equipped.left_hand) {
      next.right_hand = null; next.left_hand = null; // two-hander leaves both
    }
    return { ok: true, slot: target, equipped: next, cleared, affinity: null };
  }
  if (!row.id) return { ok: false, reason: "missing-row-id" };
  if (target === "head" || target === "body" || target === "accessory") {
    next[target] = row.id;
    return { ok: true, slot: target, equipped: next, affinity: null,
      affinityNote: "no slot-affinity column in tree; not invented" };
  }
  if (!row.weapon_class) return { ok: false, reason: "not-a-weapon" };
  const hand = row.handedness ?? "either";
  if (hand === "two") {
    next.right_hand = row.id; next.left_hand = row.id;
    return { ok: true, slot: "two_hand", equipped: next, affinity: null };
  }
  if (hand === "left" && target !== "left_hand")
    {return { ok: false, reason: "left_hand_only" };}
  if (hand === "right" && target !== "right_hand")
    {return { ok: false, reason: "right_hand_only" };}
  // One-handed equip clears a two-hander occupying both hands (equipItem).
  if (next.right_hand !== null && next.right_hand === next.left_hand) {
    next.right_hand = null; next.left_hand = null;
  }
  const other = target === "right_hand" ? "left_hand" : "right_hand";
  if (next[other] === row.id) next[other] = null; // no duplicate across hands
  next[target] = row.id;
  return { ok: true, slot: target, equipped: next, affinity: null };
}
