
// SY-C08 parry -> riposte (server-authoritative, pure).
// A parry input inside the timing window before impact negates the
// hit and issues a riposte token; the token is single-use and its
// consumption is idempotent (replayed consume returns the recorded
// result, never a second riposte). Windows/token lifetime have no
// source values in tree: tuningPending proposals. HitResolver.cs
// owns the defense grammar (parry = timed, best reward; punish
// window on perfect parry) — this is the timing/token layer under
// it. Behind cf.combat.parry (default OFF).
export const PARRY_TUNING = Object.freeze({
  windowOpenMsBeforeImpact: 220, // proposal
  windowCloseMsBeforeImpact: 40, // proposal: too-late inputs fail
  riposteTokenTtlMs: 2500,       // proposal
  tuningPending: true,
});
export function createParryState() {
  return { tokens: new Map(), consumed: new Map() };
}
/**
 * Judge a parry attempt. parryAtMs/impactAtMs injected clock.
 * On success issues token id derived from parryEventId (caller
 * supplies a unique id per attempt; same id re-judged = same token,
 * no duplicate issuance).
 */
export function judgeParry(state, { parryEventId, defenderId, attackerId,
  parryAtMs, impactAtMs, tuning = PARRY_TUNING } = {}) {
  if (!parryEventId || !defenderId || !attackerId)
    {return { ok: false, outcome: "invalid", reason: "missing-ids" };}
  if (defenderId === attackerId)
    {return { ok: false, outcome: "invalid", reason: "self-parry" };}
  if (!Number.isFinite(parryAtMs) || !Number.isFinite(impactAtMs))
    {return { ok: false, outcome: "invalid", reason: "invalid-clock" };}
  const existing = state.tokens.get(parryEventId);
  if (existing) {return { ok: true, outcome: "parried", token: existing,
    duplicate: true };}
  const lead = impactAtMs - parryAtMs;
  if (lead > tuning.windowOpenMsBeforeImpact)
    {return { ok: false, outcome: "too-early", leadMs: lead };}
  if (lead < tuning.windowCloseMsBeforeImpact)
    {return { ok: false, outcome: "too-late", leadMs: lead };}
  const token = Object.freeze({ tokenId: `riposte:${parryEventId}`,
    defenderId, attackerId, issuedAtMs: impactAtMs,
    expiresAtMs: impactAtMs + tuning.riposteTokenTtlMs,
    tuningPending: true });
  state.tokens.set(parryEventId, token);
  return { ok: true, outcome: "parried", token, leadMs: lead };
}
/** Consume a riposte token. Idempotent: replay returns recorded. */
export function consumeRiposte(state, { tokenId, defenderId, nowMs } = {}) {
  const prior = state.consumed.get(tokenId);
  if (prior) return { ...prior, duplicate: true };
  const token = [...state.tokens.values()].find((t) => t.tokenId === tokenId);
  let result;
  if (!token) result = { ok: false, reason: "unknown-token" };
  else if (token.defenderId !== defenderId)
    {result = { ok: false, reason: "not-token-owner" };}
  else if (!Number.isFinite(nowMs) || nowMs > token.expiresAtMs)
    {result = { ok: false, reason: "token-expired", expiresAtMs: token.expiresAtMs };}
  else {result = { ok: true, riposte: true, attackerId: token.attackerId,
    consumedAtMs: nowMs };}
  if (result.ok) state.consumed.set(tokenId, result);
  return result;
}
