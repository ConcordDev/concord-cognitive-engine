
// SY-C16 player vitals (pure derivation; HUD renders, editor look
// labelled proof-blocked-editor). Derives ONLY from server state:
// hp/maxHp as broadcast on combat events and the SY-C06 stamina
// state {value,max,state}. Missing server values derive to null
// fields with named reasons — vitals are never invented or filled
// with defaults that look like real state. Low-hp threshold has no
// source value in tree: tuningPending proposal. Behind
// cf.hud.playerVitals (default OFF).
export const VITALS_TUNING = Object.freeze({
  lowHpFraction: 0.3, // proposal
  tuningPending: true,
});
function bar(value, max) {
  if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0)
    {return null;}
  const clamped = Math.min(max, Math.max(0, value));
  return { value: clamped, max, fraction: clamped / max };
}
export function deriveVitals({ hp, maxHp, stamina = null,
  tuning = VITALS_TUNING } = {}) {
  const hpBar = bar(hp, maxHp);
  const stBar = stamina ? bar(stamina.value, stamina.max) : null;
  return {
    hp: hpBar ? { ...hpBar,
      state: hpBar.value <= 0 ? "dead"
        : hpBar.fraction <= tuning.lowHpFraction ? "low" : "ok",
      label: `${Math.ceil(hpBar.value)} / ${Math.ceil(hpBar.max)}` }
      : null,
    hpReason: hpBar ? null : "no-server-hp",
    stamina: stBar ? { ...stBar,
      state: stamina.state === "exhausted" || stBar.value <= 0
        ? "exhausted" : "ok" } : null,
    staminaReason: stBar ? null : "no-server-stamina",
    tuningPending: true,
  };
}
