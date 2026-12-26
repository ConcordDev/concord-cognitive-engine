
// MA-05 ragdolls. State + impulse derivation only; the physics
// simulation itself is Unity-editor work (proof-blocked-editor,
// labelled). Impulse input is the real AttackContext.Impulse field
// (Core/HitResolver.cs — momentum at contact, distinct from damage).
// Presentation gate is the full mature stack: cf.mature on AND
// account matureEligible (MA-01) AND effective gore setting != "off".
// Q11 (default gore for eligible accounts) is undecided, so the
// safest default holds: gore defaults "off" and ragdoll presentation
// is OFF unless an eligible account explicitly stored reduced/full.
// Any gate closed => fallback "death-anim" (AN-F16), never ragdoll.
// Behind cf.mature.ragdolls (default OFF) on top of cf.mature.
import { effectiveMatureSettings } from "./concordia-mature.js";
export const RAGDOLL_TUNING = Object.freeze({
  maxImpulse: null, // no source value in tree — tuning-pending
  settleSpeedMps: null, tuningPending: true });
export function ragdollGate({ account = null, stored = null,
  matureFlagOn = false, ragdollFlagOn = false } = {}) {
  if (!ragdollFlagOn)
    {return { allowed: false, presentation: "death-anim",
      reason: "cf.mature.ragdolls-off" };}
  const eff = effectiveMatureSettings(
    { account, stored, flagOn: matureFlagOn });
  if (!eff.applied)
    {return { allowed: false, presentation: "death-anim",
      reason: eff.reason, q11Pending: true };}
  if (eff.gore === "off")
    {return { allowed: false, presentation: "death-anim",
      reason: "gore-setting-off-q11-safest-default", q11Pending: true };}
  return { allowed: true, presentation: "ragdoll", gore: eff.gore,
    reason: "eligible-flag-on-gore-" + eff.gore, q11Pending: true };
}
/** Derive initial ragdoll impulse from a hit. Pure math, no physics. */
export function deriveImpulse({ impulse, direction, massKg = null } = {}) {
  const finite = (v) => v && [v.x, v.y, v.z].every(Number.isFinite);
  if (!Number.isFinite(impulse) || impulse < 0 || !finite(direction))
    {return { ok: false, reason: "invalid-impulse-input" };}
  const len = Math.hypot(direction.x, direction.y, direction.z);
  if (len <= 0) return { ok: false, reason: "zero-direction" };
  const cap = RAGDOLL_TUNING.maxImpulse;
  const magnitude = cap === null ? impulse : Math.min(impulse, cap);
  const dir = { x: direction.x/len, y: direction.y/len, z: direction.z/len };
  return { ok: true, impulseVector: { x: dir.x*magnitude,
      y: dir.y*magnitude, z: dir.z*magnitude },
    magnitude, capped: cap !== null && impulse > cap,
    // delta-v only when a real mass is supplied; never assumed.
    deltaVelocity: Number.isFinite(massKg) && massKg > 0
      ? { x: dir.x*magnitude/massKg, y: dir.y*magnitude/massKg,
          z: dir.z*magnitude/massKg } : null,
    massTuningPending: !(Number.isFinite(massKg) && massKg > 0),
    editorPhysics: "proof-blocked-editor" };
}
export function createRagdollState(entityId, gate) {
  if (!entityId) return { ok: false, reason: "missing-entity-id" };
  return { ok: true, state: { entityId,
    mode: gate?.allowed ? "ragdoll" : "death-anim",
    settled: false, startedAtMs: null } };
}
