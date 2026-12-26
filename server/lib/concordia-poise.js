
// SY-C10 enemy poise + stagger (server-authoritative, pure).
// Thresholds REUSE the existing tuning in server/lib/combat-impact.js
// (BASE_POISE 13, poiseBudget mass/stance/posture/gas scaling,
// resolvePoiseStagger severity tiers) — imported, not copied. This
// layer adds accumulation: poise damage builds against the budget,
// decays over time (decay rate has no source value: tuningPending),
// and crossing the budget staggers + resets accumulation (the enemy
// gets its footing back; overflow does not chain-stagger forever).
// Behind cf.combat.poise (default OFF).
import { poiseBudget, resolvePoiseStagger } from "./combat-impact.js";
export const POISE_TUNING = Object.freeze({
  decayPerSec: 4, // proposal: accumulated poise damage shed per second
  tuningPending: true,
});
export function createPoiseState(actor = {}) {
  return { budget: poiseBudget(actor), accumulated: 0, staggerCount: 0,
    lastHitMs: null };
}
/**
 * Apply one hit's poise damage (momentum units of combat-impact).
 * Severity for THIS hit comes from resolvePoiseStagger against the
 * remaining budget; stagger fires when accumulation >= budget.
 */
export function applyPoiseHit(state, { poiseDamage, nowMs, offAxis = 0,
  tuning = POISE_TUNING } = {}) {
  if (!Number.isFinite(poiseDamage) || poiseDamage < 0
      || !Number.isFinite(nowMs))
    {return { ok: false, reason: "invalid-hit" };}
  if (state.lastHitMs !== null && nowMs > state.lastHitMs) {
    const decay = tuning.decayPerSec * (nowMs - state.lastHitMs) / 1000;
    state.accumulated = Math.max(0, state.accumulated - decay);
  }
  const remaining = Math.max(0.001, state.budget - state.accumulated);
  const sev = resolvePoiseStagger({ momentum: poiseDamage, poise: remaining, offAxis });
  state.accumulated += poiseDamage;
  state.lastHitMs = nowMs;
  const staggered = state.accumulated >= state.budget;
  if (staggered) { state.accumulated = 0; state.staggerCount += 1; }
  return { ok: true, staggered, severity: staggered ? sev.severity : sev.severity,
    budget: state.budget, accumulated: state.accumulated,
    staggerCount: state.staggerCount, tuningPending: true };
}
export function poiseFraction(state) {
  return state.budget > 0
    ? Math.min(1, Math.max(0, state.accumulated / state.budget)) : 0;
}
