
// MA-06 death presentation + corpses. Server logic: corpse record,
// idempotent creation by deathId (replayed kill = same corpse, cf.
// SY-09/SY-C35 dedupe), decay stage derived from elapsed time, and
// presentation selection. Decay durations have no source values in
// tree: stage thresholds are tuningPending proposals, named as such
// on every record. Presentation is mature-gated (cf.mature +
// matureEligible + gore setting); default/no-gore = "fade" (body
// fades, marker remains) — gore presentation never the default
// while Q11 is undecided. Court/Hub zones suppress gore presentation
// unconditionally (MA-10 regression pins this). Behind
// cf.mature.corpses (default OFF).
import { effectiveMatureSettings } from "./concordia-mature.js";
export const DECAY_TUNING = Object.freeze({
  freshMs: 5 * 60 * 1000, decayedMs: 30 * 60 * 1000,
  goneMs: 2 * 60 * 60 * 1000, tuningPending: true });
export const SUPPRESSED_ZONES = Object.freeze(["court", "hub"]);
export function createCorpseRegistry() {
  const byDeathId = new Map();
  return {
    record({ deathId, entityId, position, zone = null, nowMs = 0,
      lootClaimed = false } = {}) {
      if (!deathId || !entityId)
        {return { ok: false, reason: "missing-death-identity" };}
      const finite = position
        && [position.x, position.y, position.z].every(Number.isFinite);
      if (!finite) return { ok: false, reason: "missing-position" };
      const prior = byDeathId.get(deathId);
      if (prior) return { ok: true, duplicate: true, corpse: prior };
      const corpse = Object.freeze({ deathId, entityId,
        position: { ...position }, zone, diedAtMs: nowMs,
        lootClaimed: lootClaimed === true,
        decayTuningPending: true });
      byDeathId.set(deathId, corpse);
      return { ok: true, duplicate: false, corpse };
    },
    get: (deathId) => byDeathId.get(deathId) ?? null,
    size: () => byDeathId.size,
  };
}
export function decayStage(corpse, nowMs, tuning = DECAY_TUNING) {
  const age = nowMs - corpse.diedAtMs;
  if (age < 0) return { stage: "fresh", clockSkew: true };
  if (age < tuning.freshMs) return { stage: "fresh" };
  if (age < tuning.decayedMs) return { stage: "decayed" };
  if (age < tuning.goneMs) return { stage: "remains" };
  return { stage: "gone" };
}
/** Presentation for one viewer. Safest default: fade, no gore. */
export function corpsePresentation(corpse, { account = null,
  stored = null, matureFlagOn = false, corpsesFlagOn = false } = {}) {
  if (SUPPRESSED_ZONES.includes(corpse?.zone))
    {return { presentation: "fade", gore: "off",
      reason: "court-hub-gore-suppressed" };}
  if (!corpsesFlagOn)
    {return { presentation: "fade", gore: "off",
      reason: "cf.mature.corpses-off" };}
  const eff = effectiveMatureSettings(
    { account, stored, flagOn: matureFlagOn });
  if (!eff.applied || eff.gore === "off")
    {return { presentation: "fade", gore: "off",
      reason: eff.applied ? "gore-setting-off-q11-safest-default"
        : eff.reason, q11Pending: true };}
  return { presentation: "corpse", gore: eff.gore,
    reason: "eligible-flag-on-gore-" + eff.gore, q11Pending: true };
}
