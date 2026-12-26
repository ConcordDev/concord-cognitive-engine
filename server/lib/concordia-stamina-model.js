
// SY-C06 stamina model (server-authoritative, pure). Rates and
// exhausted-recovery threshold cite the existing tuning in
// server/lib/player-stamina.js (rest +5/s, sprint -1.5, climb -1,
// swim -0.6, exhausted +2.5, recovery at 25); max 100 cites
// city-presence/ActorState. Block drain factor 0.55 cites
// HitResolver.BlockStaminaFactor (Core). Combat action COSTS have
// no source values in tree — they are config defaults labelled
// tuningPending, NOT canon, for the feel pass to set. This model
// does not replace player-stamina.js persistence; it is the combat
// spend/regen layer over the same numbers. Behind cf.combat.stamina
// (default OFF). C# mirror StaminaModel.cs for client prediction;
// server result wins.
export const RATES = Object.freeze({
  rest: 5.0, sprinting: -1.5, climbing: -1.0, swimming: -0.6, exhausted: 2.5,
});
export const EXHAUSTED_RECOVERY_AT = 25;
export const BLOCK_STAMINA_FACTOR = 0.55;
export const COSTS = Object.freeze({
  lightAttack: 8, heavyAttack: 16, dodge: 12, parry: 0,
  tuningPending: true, // no source values in tree; feel pass owns these
});
export function createStamina({ value = 100, max = 100 } = {}) {
  const clampedMax = Number.isFinite(max) && max > 0 ? max : 100;
  const v = Number.isFinite(value) ? Math.min(clampedMax, Math.max(0, value)) : clampedMax;
  return { value: v, max: clampedMax, state: v <= 0 ? "exhausted" : "rest" };
}
/** Atomic spend: insufficient stamina rejects the whole action. */
export function spend(state, action) {
  const cost = COSTS[action];
  if (typeof cost !== "number") return { ok: false, reason: "unknown-action" };
  if (state.state === "exhausted" && cost > 0)
    {return { ok: false, reason: "exhausted", value: state.value };}
  if (state.value < cost)
    {return { ok: false, reason: "insufficient-stamina", value: state.value, cost };}
  state.value -= cost;
  if (state.value <= 0) { state.value = 0; state.state = "exhausted"; }
  return { ok: true, action, cost, value: state.value, state: state.state };
}
/** Block drain: poise-scaled, clamps at 0, guard-break signalled
 * (HitResolver owns the GuardBroken outcome; this reports the
 * stamina fact it needs). */
export function blockDrain(state, poiseDamage) {
  const want = Math.max(0, Number.isFinite(poiseDamage) ? poiseDamage : 0)
    * BLOCK_STAMINA_FACTOR;
  const drained = Math.min(state.value, want);
  state.value -= drained;
  const guardBroken = want > drained;
  if (state.value <= 0) { state.value = 0; state.state = "exhausted"; }
  return { ok: true, drained, guardBroken, value: state.value, state: state.state };
}
export function tick(state, dtSec, activity = "rest") {
  if (!Number.isFinite(dtSec) || dtSec < 0) return { ok: false, reason: "invalid-dt" };
  const rate = state.state === "exhausted" ? RATES.exhausted
    : (RATES[activity] ?? RATES.rest);
  state.value = Math.min(state.max, Math.max(0, state.value + rate * dtSec));
  if (state.value <= 0 && rate < 0) state.state = "exhausted";
  else if (state.state === "exhausted" && state.value >= EXHAUSTED_RECOVERY_AT)
    {state.state = "rest";}
  return { ok: true, value: state.value, state: state.state };
}
