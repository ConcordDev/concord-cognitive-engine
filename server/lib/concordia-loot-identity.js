
// SY-09 loot identity: Unity creature kills -> NPC death path.
// The real death path is server/lib/npc-legacy.js onNpcDeath(db, npc,
// opts) — called after world_npcs.is_dead is set, idempotent per NPC
// (legacy row exists = already_recorded), opts carry killerId/cause.
// A Unity creature kill therefore needs a stable identity to land on
// that path: the SY-C20 hostile id (deterministic from world + spawnKey
// + archetype). Missing spawn identity is refused by name — a random
// per-kill id would double-loot on replay. deathId = hostile id, and
// this registry dedupes dispatch so a replayed kill event reaches
// onNpcDeath once (which is itself idempotent as the second belt).
// Dispatch is injected: gateway wiring stays caller-side, flag-gated.
// Behind cf.loot.identity (default OFF).
import { deriveHostileId, isHostileId } from "./concordia-hostile-id.js";
export function mapCreatureKill({ worldId, spawnKey, archetype,
  hostileId = null, killerId = null, cause = "combat", npc = null } = {}) {
  let id = hostileId;
  if (id !== null && !isHostileId(id))
    {return { ok: false, reason: "invalid-hostile-id",
      note: "identity must be the SY-C20 stable id, not a session id" };}
  if (id === null) {
    const derived = deriveHostileId({ worldId, spawnKey, archetype });
    if (!derived.ok) {return { ok: false, reason: derived.reason,
      note: "spawn identity required; refusing to invent a kill identity" };}
    id = derived.id;
  }
  return { ok: true, deathId: id, hostileId: id,
    npc: { ...(npc ?? {}), id, world_id: npc?.world_id ?? worldId ?? null,
      archetype: npc?.archetype ?? archetype ?? null },
    opts: { killerId: killerId ?? null, cause } };
}
export function createKillDispatcher({ onNpcDeath, maxSeen = 4096 } = {}) {
  if (typeof onNpcDeath !== "function")
    {return { ok: false, reason: "onNpcDeath-required",
      note: "inject npc-legacy onNpcDeath; no shadow death path" };}
  const seen = new Map();
  return { ok: true,
    dispatch(db, kill) {
      const mapped = mapCreatureKill(kill);
      if (!mapped.ok) return mapped;
      if (seen.has(mapped.deathId))
        {return { ok: true, already: true, deathId: mapped.deathId,
          result: seen.get(mapped.deathId) };}
      const result = onNpcDeath(db, mapped.npc, mapped.opts);
      seen.set(mapped.deathId, result);
      if (seen.size > maxSeen) seen.delete(seen.keys().next().value);
      return { ok: true, already: false, deathId: mapped.deathId, result };
    },
    seenCount: () => seen.size };
}
