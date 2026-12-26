
// WF-10 server cell/terrain movement authority. Validates a
// client move claim against (a) speed bound over elapsed time,
// (b) real terrain height sampleRenderedHeight (world-terrain.js,
// the rendered-terrain formula) within tolerance, (c) single-
// stream sequence (MU-04: one position stream per user — stale
// or duplicate seq refused). Violations are REJECTED whole,
// never clamped into a different position. Speed/tolerance are
// tuning-pending proposals. Flag OFF = legacy accept, labelled
// unauthoritative. Behind cf.net.movementAuthority (default OFF).
import { sampleRenderedHeight } from "./world-terrain.js";
export const MOVE_TUNING = Object.freeze({ maxSpeedMps: 12,
  heightToleranceM: 3, slackM: 2, tuningPending: true,
  note: "proposals; sprint/mount speeds must be ruled before enforcement" });
export function validateMove({ prev, next, dtMs, seq, lastSeq = -1,
    enabled = false, tuning = MOVE_TUNING, heightAt = sampleRenderedHeight } = {}) {
  if (!next || ![next.x, next.y, next.z].every(Number.isFinite))
    {return { ok: false, reason: "invalid-position" };}
  if (!enabled) {return { ok: true, mode: "legacy-unauthoritative",
    accepted: next };}
  if (!Number.isInteger(seq) || seq <= lastSeq)
    {return { ok: false, reason: "stale-or-duplicate-seq", seq, lastSeq };}
  if (prev) {
    if (!(dtMs > 0)) return { ok: false, reason: "invalid-dt" };
    const dist = Math.hypot(next.x - prev.x, next.z - prev.z);
    const bound = tuning.maxSpeedMps * (dtMs / 1000) + tuning.slackM;
    if (dist > bound) {return { ok: false, reason: "speed-bound-exceeded",
      distM: dist, boundM: bound, rejectedNotClamped: true };}
  }
  const groundY = heightAt(next.x, next.z);
  if (!Number.isFinite(groundY))
    {return { ok: false, reason: "terrain-sample-unavailable" };}
  if (Math.abs(next.y - groundY) > tuning.heightToleranceM)
    {return { ok: false, reason: "terrain-height-mismatch",
      claimedY: next.y, groundY, rejectedNotClamped: true };}
  return { ok: true, mode: "server-authoritative", accepted: next,
    groundY, seq };
}
