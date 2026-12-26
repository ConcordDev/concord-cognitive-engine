
// SY-C21 consume combat:hit/kill + npc:attack (pure consumer).
// Validates against the real event shapes (server/lib/event-shapes.js:
// combat:hit requires attackerId/victimId/damage), dedupes by
// event id (derived key when the emitter sent none), and RECORDS
// an ack per accepted event. Ack is recorded, NOT applied: whether
// a client ack may apply combat outcomes is the P0-14 divergence
// still awaiting Ramaj's call — this consumer never mutates hp,
// loot, or state. Behind cf.combat.eventConsumer (default OFF).
export const CONSUMED_EVENTS = Object.freeze(
  ["combat:hit", "combat:kill", "npc:attack"]);
const REQUIRED = Object.freeze({
  "combat:hit": ["attackerId", "victimId", "damage"],
  "combat:kill": ["victimId"],
  "npc:attack": ["npcId"],
});
export function createCombatEventConsumer({ maxSeen = 4096 } = {}) {
  const seen = new Map(); // dedupeKey -> ack record
  const acks = [];
  function dedupeKey(kind, payload) {
    if (typeof payload.eventId === "string" && payload.eventId)
      {return `${kind}:${payload.eventId}`;}
    // Derived key from the event's own identity fields + timestamp.
    return [kind, payload.attackerId ?? payload.npcId ?? "",
      payload.victimId ?? payload.targetId ?? "",
      payload.damage ?? "", payload.ts ?? payload.tsMs ?? ""].join("|");
  }
  return {
    consume(kind, payload = {}, nowMs = 0) {
      if (!CONSUMED_EVENTS.includes(kind))
        {return { ok: false, reason: "unconsumed-event", kind };}
      if (!payload || typeof payload !== "object")
        {return { ok: false, reason: "invalid-payload" };}
      for (const field of REQUIRED[kind]) {
        const alt = field === "npcId" ? payload.attackerId : undefined;
        if (payload[field] === undefined && alt === undefined)
          {return { ok: false, reason: "missing-field", field };}
      }
      if (kind === "combat:hit"
          && (!Number.isFinite(payload.damage) || payload.damage < 0))
        {return { ok: false, reason: "invalid-damage" };}
      const key = dedupeKey(kind, payload);
      const prior = seen.get(key);
      if (prior) return { ok: true, duplicate: true, ack: prior };
      const ack = Object.freeze({ kind, dedupeKey: key,
        recordedAtMs: nowMs, applied: false,
        note: "ack recorded not applied (P0-14 divergence, Ramaj call)" });
      seen.set(key, ack); acks.push(ack);
      if (seen.size > maxSeen) seen.delete(seen.keys().next().value);
      return { ok: true, duplicate: false, ack };
    },
    acks: () => acks.slice(),
    seenCount: () => seen.size,
  };
}
