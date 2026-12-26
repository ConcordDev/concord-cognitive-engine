
// SY-C05 weapon switching (server-authoritative state machine, pure).
// Equip candidates use the REAL inventory row shape of
// server/lib/combat/loadout.js (player_inventory: id, item_name,
// weapon_class, handedness; player_equipment slots right/left/
// two_hand). A switch only accepts a row the caller proves owned
// (present in the supplied inventory list) with a weapon_class —
// never an invented weapon. Switch duration has no source value in
// tree: tuningPending proposal for the feel pass. SY-C04 (editor
// weapon equip presentation) is the cross-lane editor dep, labelled:
// this is the state machine + C# mirror only. Behind
// cf.combat.weaponSwitch (default OFF); flag off = legacy equip path.
export const SWITCH_TUNING = Object.freeze({
  switchMs: 450, tuningPending: true,
});
export const SLOTS = Object.freeze(["right", "left", "two_hand"]);
export function createSwitchState(equipped = {}) {
  return { phase: "idle", equipped: { right: equipped.right ?? null,
    left: equipped.left ?? null, two_hand: equipped.two_hand ?? null },
    pending: null };
}
/** Begin a switch. inventory = owned player_inventory rows. */
export function beginSwitch(state, { slot, itemId, inventory = [], nowMs = 0,
  tuning = SWITCH_TUNING } = {}) {
  if (state.phase === "switching") return { ok: false, reason: "switch-in-progress" };
  if (!SLOTS.includes(slot)) return { ok: false, reason: "unknown-slot" };
  if (!Number.isFinite(nowMs)) return { ok: false, reason: "invalid-clock" };
  if (itemId === null || itemId === undefined) {
    if (state.equipped[slot] === null) return { ok: false, reason: "already-empty" };
  } else {
    const row = inventory.find((r) => r && String(r.id) === String(itemId));
    if (!row) return { ok: false, reason: "not-owned" };
    if (!row.weapon_class) return { ok: false, reason: "not-a-weapon" };
    if (String(state.equipped[slot]) === String(itemId))
      {return { ok: false, reason: "already-equipped" };}
    if (slot === "two_hand" && row.handedness !== "two")
      {return { ok: false, reason: "not-two-handed" };}
    if (slot !== "two_hand" && row.handedness === "two")
      {return { ok: false, reason: "two-handed-needs-two-hand-slot" };}
  }
  state.phase = "switching";
  state.pending = { slot, itemId: itemId ?? null,
    completesAtMs: nowMs + tuning.switchMs, tuningPending: true };
  return { ok: true, phase: state.phase, completesAtMs: state.pending.completesAtMs };
}
/** Advance clock; completes the switch when due. Idempotent. */
export function tickSwitch(state, nowMs) {
  if (state.phase !== "switching") return { ok: true, phase: state.phase, completed: false };
  if (!Number.isFinite(nowMs) || nowMs < state.pending.completesAtMs)
    {return { ok: true, phase: "switching", completed: false };}
  const { slot, itemId } = state.pending;
  state.equipped[slot] = itemId;
  if (slot === "two_hand" && itemId !== null) { state.equipped.right = null; state.equipped.left = null; }
  if (slot !== "two_hand" && itemId !== null) state.equipped.two_hand = null;
  state.phase = "idle"; state.pending = null;
  return { ok: true, phase: "idle", completed: true, equipped: { ...state.equipped } };
}
/** Interrupt (hit/stagger): pending switch is dropped, old weapon stays. */
export function cancelSwitch(state, reason = "interrupted") {
  if (state.phase !== "switching") return { ok: false, reason: "not-switching" };
  state.phase = "idle"; state.pending = null;
  return { ok: true, phase: "idle", cancelled: reason, equipped: { ...state.equipped } };
}
