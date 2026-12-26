
// AD-A13 defeat, server-confirmed (pure state machine). A client claim
// ("I died") only enters defeat-pending; the defeated state is entered
// ONLY on server confirmation — server-reported hp <= 0 or an explicit
// server confirm event. A server hp > 0 refutes the claim back to
// alive. Respawn anchor reuses the P0-23 player-state shape
// (concordia-player-state.js: {world_id,x,y,z,yaw}, PLAYER_STATE_LIMITS)
// and its fallback contract: no/corrupt anchor = canon_spawn fallback,
// named — coordinates are never invented here. Confirm replay is
// idempotent. Behind cf.quest.defeat (default OFF); flag off = legacy
// death handling unchanged.
import { PLAYER_STATE_LIMITS } from "./concordia-player-state.js";
export function createDefeatState() {
  return { phase: "alive", claim: null, confirmedAt: null, confirmId: null };
}
export function claimDefeat(state, { cause = null, nowMs = 0 } = {}) {
  if (state.phase === "defeated")
    {return { ok: true, phase: "defeated", already: true };}
  if (state.phase === "defeat-pending")
    {return { ok: true, phase: "defeat-pending", already: true };}
  state.phase = "defeat-pending";
  state.claim = { cause, claimedAtMs: nowMs };
  return { ok: true, phase: state.phase,
    note: "client claim only; not defeated until server confirms" };
}
export function serverConfirmDefeat(state, { serverHp = null,
  confirmId = null, nowMs = 0 } = {}) {
  if (state.phase === "defeated") {
    if (confirmId && confirmId === state.confirmId)
      {return { ok: true, phase: "defeated", already: true };}
    return { ok: true, phase: "defeated", already: true,
      note: "already defeated; duplicate confirm ignored" };
  }
  if (Number.isFinite(serverHp) && serverHp > 0) {
    state.phase = "alive"; state.claim = null;
    return { ok: true, phase: "alive", refuted: true,
      note: "server hp > 0 refutes client defeat claim" };
  }
  const confirmed = (Number.isFinite(serverHp) && serverHp <= 0)
    || typeof confirmId === "string" && confirmId !== "";
  if (!confirmed)
    {return { ok: false, reason: "no-server-confirmation",
      phase: state.phase };}
  state.phase = "defeated";
  state.confirmedAt = nowMs;
  state.confirmId = confirmId ?? null;
  return { ok: true, phase: "defeated", confirmedBy:
    Number.isFinite(serverHp) && serverHp <= 0 ? "server-hp" : "server-event" };
}
export function validateAnchor(anchor) {
  if (!anchor || typeof anchor !== "object")
    {return { ok: false, reason: "no_saved_state", fallback: "canon_spawn" };}
  const { world_id, x, y, z } = anchor;
  const valid = typeof world_id === "string"
    && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(world_id)
    && [x, y, z].every(Number.isFinite)
    && Math.abs(x) <= PLAYER_STATE_LIMITS.horizontal
    && Math.abs(z) <= PLAYER_STATE_LIMITS.horizontal
    && y >= PLAYER_STATE_LIMITS.minY && y <= PLAYER_STATE_LIMITS.maxY;
  if (!valid) return { ok: false, reason: "corrupt_state", fallback: "canon_spawn" };
  return { ok: true, anchor: { world_id, x, y, z,
    yaw: Number.isFinite(anchor.yaw) ? anchor.yaw : 0 } };
}
export function respawn(state, { anchor = null } = {}) {
  if (state.phase !== "defeated")
    {return { ok: false, reason: "not-defeated", phase: state.phase,
      note: "respawn requires server-confirmed defeat" };}
  const v = validateAnchor(anchor);
  state.phase = "alive"; state.claim = null;
  state.confirmedAt = null; state.confirmId = null;
  if (!v.ok) {return { ok: true, phase: "alive", anchor: null,
    fallback: v.fallback, anchorReason: v.reason };}
  return { ok: true, phase: "alive", anchor: v.anchor, fallback: null };
}
