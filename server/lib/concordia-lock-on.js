
// SY-C12 lock-on (pure state over SY-C01 unified target).
// Acquisition/keeping REUSE resolveTarget (eligibility, sticky
// hysteresis, deterministic ties) — lock-on adds persistence +
// break rules: lock breaks when the target dies, leaves break
// range/angle, loses line of sight beyond a grace, or the player
// releases/cycles. Break thresholds have no source values in tree:
// tuningPending proposals (break range > acquire range = hysteresis
// so the lock does not flicker at the edge). AN-F21 (camera/look
// wiring) is the cross-lane editor dep, labelled: this is target
// state only, no camera code. Behind cf.combat.lockOn (default OFF).
import { resolveTarget } from "./concordia-combat-target.js";
export const LOCK_TUNING = Object.freeze({
  breakRangeM: 75,       // proposal (> SY-C01 acquire 60)
  breakAngleDeg: 110,    // proposal (> SY-C01 acquire cone 75)
  losGraceMs: 1200,      // proposal
  tuningPending: true,
});
export function createLockState() {
  return { targetId: null, acquiredAtMs: null, losLostAtMs: null };
}
/** Acquire or cycle: resolves via SY-C01, excluding excludeId on cycle. */
export function acquireLock(state, { selfId, candidates = [], nowMs = 0,
  excludeId = null, friendlyFire = false } = {}) {
  const pool = excludeId ? candidates.filter((c) => c?.id !== excludeId) : candidates;
  const r = resolveTarget({ selfId, candidates: pool,
    currentTargetId: excludeId ? null : state.targetId, friendlyFire });
  if (!r.targetId) {return { ok: false, reason: "no-eligible-target",
    rejected: r.rejected, targetId: state.targetId };}
  state.targetId = r.targetId; state.acquiredAtMs = nowMs;
  state.losLostAtMs = null;
  return { ok: true, targetId: r.targetId, score: r.score, tuningPending: true };
}
/** Per-tick keep/break judgement for the locked candidate snapshot. */
export function tickLock(state, { candidate, nowMs = 0,
  tuning = LOCK_TUNING } = {}) {
  if (!state.targetId) return { locked: false, reason: "no-lock" };
  const breakLock = (reason) => { const id = state.targetId;
    state.targetId = null; state.acquiredAtMs = null; state.losLostAtMs = null;
    return { locked: false, broke: true, reason, targetId: id }; };
  if (!candidate || candidate.id !== state.targetId)
    {return breakLock("target-gone");}
  if (!candidate.alive) return breakLock("target-dead");
  if (Number.isFinite(candidate.distanceM)
      && candidate.distanceM > tuning.breakRangeM)
    {return breakLock("out-of-break-range");}
  if (Number.isFinite(candidate.angleDeg)
      && Math.abs(candidate.angleDeg) > tuning.breakAngleDeg)
    {return breakLock("outside-break-angle");}
  if (candidate.lineOfSight === false) {
    if (state.losLostAtMs === null) state.losLostAtMs = nowMs;
    if (nowMs - state.losLostAtMs > tuning.losGraceMs)
      {return breakLock("line-of-sight-lost");}
    return { locked: true, targetId: state.targetId, losGrace: true };
  }
  state.losLostAtMs = null;
  return { locked: true, targetId: state.targetId };
}
export function releaseLock(state) {
  const id = state.targetId;
  state.targetId = null; state.acquiredAtMs = null; state.losLostAtMs = null;
  return { ok: true, released: id };
}
