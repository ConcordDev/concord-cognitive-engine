
// MA-03 wound states. Derivation only from server hp/maxHp and
// hit events; thresholds are tuning-pending proposals (no wound
// tuning exists in tree). Presentation routes through MA-01
// effectiveMatureSettings (gore default "off" until Ramaj Q11) and
// the MA-10 Court/Hub guard: no combination of eligibility, stored
// setting, or flag produces gore in Court/Hub, and the default
// everywhere is posture-only with gore off. Editor wound visuals
// are proof-blocked-editor (MA-02). Behind cf.mature.woundStates.
import { effectiveMatureSettings } from "./concordia-mature.js";
import { guardPresentation, goreSuppressedInZone }
  from "./concordia-court-hub-gore-guard.js";
export const WOUND_TUNING = Object.freeze({
  grazedBelow: 0.75, woundedBelow: 0.5, criticalBelow: 0.25,
  heavyHitFraction: 0.2, tuningPending: true,
  note: "proposal thresholds; no wound tuning in tree" });
export function deriveWoundState({ hp, maxHp, hitEvents = [],
  tuning = WOUND_TUNING } = {}) {
  if (!Number.isFinite(hp) || !Number.isFinite(maxHp) || maxHp <= 0)
    {return { ok: false, reason: "no-server-hp-honest" };}
  const clamped = Math.min(maxHp, Math.max(0, hp));
  const fraction = clamped / maxHp;
  const state = clamped <= 0 ? "down"
    : fraction <= tuning.criticalBelow ? "critical"
    : fraction <= tuning.woundedBelow ? "wounded"
    : fraction <= tuning.grazedBelow ? "grazed" : "unhurt";
  const hits = (Array.isArray(hitEvents) ? hitEvents : [])
    .filter((h) => Number.isFinite(h?.damage) && h.damage > 0);
  const heaviest = hits.reduce((m, h) => Math.max(m, h.damage), 0);
  return { ok: true, state, hp: clamped, maxHp, fraction,
    hitCount: hits.length,
    heavyHit: heaviest / maxHp >= tuning.heavyHitFraction,
    heaviestHitDamage: hits.length ? heaviest : null,
    tuningPending: true };
}
export function woundPresentation({ wound, account = null,
  stored = null, flagOn = false, zone = null } = {}) {
  if (!wound?.ok)
    {return { presentation: "none", gore: "off",
      reason: wound?.reason ?? "no-wound-state" };}
  const eff = effectiveMatureSettings({ account, stored, flagOn });
  // Gore detail only when MA-01 stack actually applies a non-off
  // stored choice; every other path is posture-only, gore off.
  let decision;
  if (wound.state === "unhurt")
    {decision = { presentation: "none", gore: "off", reason: "unhurt" };}
  else if (!eff.applied || eff.gore === "off")
    {decision = { presentation: "posture-only", gore: "off",
      reason: eff.applied ? "gore-setting-off-q11-default"
        : eff.reason, q11Pending: true };}
  else if (eff.gore === "reduced")
    {decision = { presentation: "bandage-marker", gore: "reduced",
      reason: "eligible-reduced" };}
  else
    {decision = { presentation: "wound-detail", gore: "full",
      reason: "eligible-full" };}
  const guarded = guardPresentation(
    { ...decision, state: wound.state }, zone);
  return { ...guarded,
    zoneSuppressed: goreSuppressedInZone(zone),
    editorPresentation: "proof-blocked-editor (MA-02)" };
}
