
// AD-A27 crime heat (game systems only). The heat substrate is
// the real authority-heat module: fast heat (fill on perceived
// crime, lazy time-decay), suspicion FSM thresholds, slow bounty
// tiers from wanted level. This layer adds the event surface:
// amounts are caller-supplied per event (no crime-weight table is
// invented here — tuning-pending if canon weights are authored),
// and standing integration joins faction-reputation's real
// scoreToTier when a score record is supplied (absent score =
// no-record state, never an invented standing).
// Behind cf.play.crimeHeat (default OFF).
import { getHeat, addHeat, clearHeat, suspicionState,
  bountyTier, responderTier, HEAT_MAX, _resetHeat }
  from "./authority-heat.js";
import { scoreToTier, rankLetterFor }
  from "./faction-reputation.js";
export { HEAT_MAX };
export function crimeHeatEvent({ worldId, entityId, amount,
    now = Date.now(), wantedLevel = 0, standingScore = null,
    factionId = null } = {}) {
  if (!worldId || !entityId)
    {return { ok: false, reason: "missing-world-or-entity" };}
  if (!Number.isFinite(amount))
    {return { ok: false, reason: "amount-required-caller-supplied",
      note: "no crime-weight table invented; caller supplies event amount" };}
  const heat = addHeat(worldId, entityId, amount, now);
  return { ok: true, worldId, entityId, heat, heatMax: HEAT_MAX,
    suspicion: suspicionState(heat),
    bounty: bountyTier(wantedLevel),
    responder: responderTier(wantedLevel),
    standing: Number.isFinite(standingScore)
      ? { factionId, score: standingScore,
          tier: scoreToTier(standingScore),
          rank: rankLetterFor(standingScore), hasRecord: true }
      : { factionId, score: null, tier: null, rank: null,
          hasRecord: false, label: "no-record-standing-not-invented" },
    basis: "authority-heat substrate; amount caller-supplied tuning-pending" };
}
export function crimeHeatState({ worldId, entityId,
    now = Date.now(), wantedLevel = 0 } = {}) {
  const heat = getHeat(worldId, entityId, now);
  return { worldId, entityId, heat, suspicion: suspicionState(heat),
    bounty: bountyTier(wantedLevel),
    cooled: heat === 0 };
}
export function clearCrimeHeat({ worldId, entityId } = {}) {
  clearHeat(worldId, entityId);
  return crimeHeatState({ worldId, entityId });
}
export function _resetCrimeHeat() { _resetHeat(); }
