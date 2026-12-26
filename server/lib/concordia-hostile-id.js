
// SY-C20 stable hostile ids (pure derivation + persistence shape).
// A hostile's id derives deterministically from its spawn identity
// (worldId + spawnKey + archetype) via SHA-256, so the same spawn
// re-derives the same id across restarts/reconnects — no random
// per-session ids for the same hostile. spawnKey is the caller's
// stable spawn identity (seeder row id / authored spawn name); if
// the caller has none, derivation refuses rather than inventing
// one. Play-mode proof (ids stable across a live Play session) is
// proof-blocked-runner, labelled. Behind cf.combat.stableHostileIds
// (default OFF).
import { createHash } from "node:crypto";
export const HOSTILE_ID_PREFIX = "hostile:";
export function deriveHostileId({ worldId, spawnKey, archetype } = {}) {
  const parts = [worldId, spawnKey, archetype];
  if (parts.some((p) => typeof p !== "string" || p.trim() === ""))
    {return { ok: false, reason: "missing-spawn-identity" };}
  const digest = createHash("sha256")
    .update(parts.map((p) => p.trim()).join("\u0000"))
    .digest("hex").slice(0, 24);
  return { ok: true, id: HOSTILE_ID_PREFIX + digest,
    worldId: worldId.trim(), spawnKey: spawnKey.trim(),
    archetype: archetype.trim() };
}
export function isHostileId(id) {
  return typeof id === "string"
    && /^hostile:[0-9a-f]{24}$/.test(id);
}
/** Persistence shape: round-trips through JSON storage unchanged. */
export function serializeHostileRef(ref) {
  if (!ref?.ok || !isHostileId(ref.id)) return null;
  return JSON.stringify({ id: ref.id, worldId: ref.worldId,
    spawnKey: ref.spawnKey, archetype: ref.archetype });
}
export function parseHostileRef(json) {
  try {
    const o = JSON.parse(json);
    if (!o || !isHostileId(o.id)) return { ok: false, reason: "invalid-ref" };
    const re = deriveHostileId(o);
    if (!re.ok || re.id !== o.id)
      {return { ok: false, reason: "id-mismatch" };} // tampered/drifted
    return re;
  } catch { return { ok: false, reason: "invalid-json" }; }
}
