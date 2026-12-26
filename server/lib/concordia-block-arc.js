
// SY-C07 block with frontal arc (server-authoritative, pure).
// A held block only negates hits arriving inside the defender's
// frontal arc; side/back hits bypass the guard. Arc half-angle and
// chip fraction have no source values in tree (HitResolver.cs owns
// BlockStaminaFactor 0.55 + chip concept, no arc/chip numbers):
// tuningPending proposals. Stamina drain integrates the SY-C06
// model (blockDrain, 0.55 factor) — guard-break signal passes
// through. Behind cf.combat.blockArc (default OFF); flag off =
// legacy directionless block.
import { blockDrain } from "./concordia-stamina-model.js";
export const BLOCK_TUNING = Object.freeze({
  arcHalfAngleDeg: 70,   // proposal: frontal arc = 140 degrees total
  chipFraction: 0.1,     // proposal: fraction of damage through guard
  tuningPending: true,
});
export function angleDeltaDeg(a, b) {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  let d = ((a - b) % 360 + 540) % 360 - 180;
  return d;
}
/** Bearing from defender to attacker, degrees (atan2 convention). */
export function bearingDeg(from, to) {
  if (!from || !to || !Number.isFinite(from.x) || !Number.isFinite(to.x)
      || !Number.isFinite(from.z) || !Number.isFinite(to.z)) return null;
  return Math.atan2(to.x - from.x, to.z - from.z) * 180 / Math.PI;
}
/**
 * Resolve a hit against a held block.
 * facingDeg: defender facing. attackerBearingDeg: direction TO attacker.
 * stamina: SY-C06 state (mutated via blockDrain only when guard holds).
 */
export function resolveBlock({ blocking, facingDeg, attackerBearingDeg,
  damage, poiseDamage = 0, stamina = null, tuning = BLOCK_TUNING } = {}) {
  const dmg = Number.isFinite(damage) && damage > 0 ? damage : 0;
  if (!blocking) return { outcome: "unblocked", damageThrough: dmg, reason: "not-blocking" };
  const delta = angleDeltaDeg(attackerBearingDeg, facingDeg);
  if (delta === null)
    {return { outcome: "unblocked", damageThrough: dmg, reason: "unknown-geometry" };}
  if (Math.abs(delta) > tuning.arcHalfAngleDeg)
    {return { outcome: "unblocked", damageThrough: dmg,
      reason: "outside-frontal-arc", deltaDeg: delta };}
  let guardBroken = false, drained = 0;
  if (stamina) {
    const r = blockDrain(stamina, poiseDamage);
    drained = r.drained; guardBroken = r.guardBroken;
  }
  if (guardBroken)
    {return { outcome: "guard-broken", damageThrough: dmg, deltaDeg: delta,
      staminaDrained: drained, guardBroken: true };}
  return { outcome: "blocked", damageThrough: dmg * tuning.chipFraction,
    deltaDeg: delta, staminaDrained: drained, guardBroken: false,
    tuningPending: true };
}
