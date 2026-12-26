
// SY-C17 death & respawn flow (mature presentation). Composition of
// existing authorities, no new rules invented:
//  - AD-A13 concordia-defeat.js: defeat only on server confirmation;
//    respawn anchor P0-23 shape with canon_spawn fallback named.
//  - death-respawn-flow.js computeDeathEvent: the ONLY penalty
//    source (10% XP loss, -5 faction rep with killer, hub refusal
//    returns null). Sparks are never charged here; CC untouched.
//  - MA-06 corpsePresentation for the death presentation gate.
// Flow: alive -> claimed (client) -> confirmed-dead (server) ->
// respawned. Penalty computed once at confirmation from the real
// player row shape computeDeathEvent expects; replayed confirmation
// does not double-apply (AD-A13 idempotence + penaltyApplied latch).
// Behind cf.mature.deathRespawn (default OFF); flag off = existing
// death-respawn-flow path unchanged.
import { createDefeatState, claimDefeat, serverConfirmDefeat, respawn }
  from "./concordia-defeat.js";
import { computeDeathEvent } from "./death-respawn-flow.js";
import { corpsePresentation } from "./concordia-corpses.js";
export function createDeathFlow() {
  return { defeat: createDefeatState(), penalty: null,
    penaltyApplied: false, deathEvent: null };
}
export function claimDeath(flow, { cause = null, nowMs = 0 } = {}) {
  const r = claimDefeat(flow.defeat, { cause, nowMs });
  return { ...r, state: flow.defeat.state ?? flow.defeat.phase ?? null,
    note: "client claim alone never defeats (AD-A13)" };
}
/** Server confirmation: player = real row {id,worldId,x,y,z,xp,...}. */
export function confirmDeath(flow, { player, cause = "combat",
  killer = null, serverHp = null, nowMs = 0 } = {}) {
  if (!player?.id) return { ok: false, reason: "missing-player" };
  // Existing hub rule first: computeDeathEvent returns null in hub.
  const event = computeDeathEvent(player, cause, killer);
  if (event === null)
    {return { ok: false, reason: "hub-refusal-no-death",
      note: "existing death-respawn-flow hub rule, HP clamps at 1" };}
  const conf = serverConfirmDefeat(flow.defeat,
    { serverHp, confirmId: "server-confirm:" + player.id, nowMs });
  if (conf && conf.ok === false) return conf;
  if (conf.refuted || flow.defeat.phase !== "defeated")
    {return { ok: false, reason: "defeat-refuted-by-server-hp",
      note: "server hp > 0 refutes the claim (AD-A13); no penalty" };}
  if (!flow.penaltyApplied) {
    flow.deathEvent = event;
    flow.penalty = { xpLost: event.penalty.xpLost,
      repLost: event.penalty.repLost, sparksCharged: 0, ccCharged: 0,
      source: "death-respawn-flow.computeDeathEvent" };
    flow.penaltyApplied = true;
    return { ok: true, duplicate: false, penalty: flow.penalty,
      respawnAt: event.respawnAt };
  }
  return { ok: true, duplicate: true, penalty: flow.penalty,
    respawnAt: flow.deathEvent.respawnAt };
}
export function respawnPlayer(flow, { anchor = null } = {}) {
  if (!flow.penaltyApplied)
    {return { ok: false, reason: "not-confirmed-dead" };}
  const r = respawn(flow.defeat, { anchor });
  return r;
}
export function deathPresentation(flow, viewer = {}) {
  const corpse = { zone: viewer.zone ?? null };
  return corpsePresentation(corpse, viewer);
}
