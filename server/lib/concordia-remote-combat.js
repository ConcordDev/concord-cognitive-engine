
// MU-M04 remote combat presentation. Presentation (swing/hit
// flash/bar update) derives ONLY from server combat events.
// Duplicate eventIds are deduped (resume/replay safe). A client
// ack is recorded as seen — it is NEVER applied as damage or
// hp (P0-14: server strike authority; ApplyServerStrike remains
// the desk/editor remainder, not claimed here). Server hp is
// passed through exactly; absent hp stays null, never estimated.
// Gore off: presentation kinds are neutral (swing/hit/down).
// Behind cf.combat.remotePresentation (default OFF).
export function createRemoteCombatPresenter() {
  const seen = new Set(); const acks = [];
  return {
    present(event) {
      if (!event || !event.eventId || !event.actorId)
        {return { ok: false, reason: "invalid-server-event" };}
      if (seen.has(event.eventId))
        {return { ok: true, deduped: true, eventId: event.eventId };}
      seen.add(event.eventId);
      return { ok: true, deduped: false, presentation: {
        eventId: event.eventId, actorId: event.actorId,
        targetId: event.targetId ?? null,
        kind: ["swing","hit","down"].includes(event.kind)
          ? event.kind : "swing",
        serverDamage: Number.isFinite(event.damage) ? event.damage : null,
        targetHpAfter: Number.isFinite(event.targetHpAfter)
          ? event.targetHpAfter : null,
        source: "server-event" } };
    },
    ack({ eventId, userId } = {}) {
      if (!eventId || !userId) return { ok: false, reason: "missing-ids" };
      acks.push({ eventId, userId });
      return { ok: true, recorded: true, applied: false,
        note: "ack never applies damage/hp (P0-14 server authority)" };
    },
    acks: () => acks.slice(),
    seenCount: () => seen.size,
  };
}
