
// SY-C21 consume combat:hit/kill + npc:attack (pure consumer).
// Validates against the real event shapes (server/lib/event-shapes.js:
// combat:hit requires attackerId/victimId/damage), dedupes by
// event id (derived key when the emitter sent none), and RECORDS
// an ack per accepted event. Ack is recorded, NOT applied: whether
// a client ack may apply combat outcomes is the P0-14 divergence
// still awaiting Ramaj's call — this consumer never mutates hp,
// loot, or state. Behind cf.combat.eventConsumer (default OFF).
// Identity (Pass 5/6, RE-AUDIT-4/5): attacker identity is never
// trusted from the payload. combat:hit/combat:kill attackerId and
// killerId/killer are overwritten with the authenticated userId
// (guest loopback auth = "unity-local-guest") before validation,
// dedupe, and recording; without an authenticated user those kinds
// refuse auth_required rather than record a claimed attacker.
// npc:attack attacker-alt fields are stripped and never substitute
// for npcId; npcId is recorded only when a caller-supplied validator
// confirms it against the known NPC registry/state (adapter: the
// world_npcs table for the dispatch world). With no validator the
// npcId is stripped from ack and dedupeKey (identityValidated:false)
// rather than recorded unverified; the production adapter supplies
// a validator that refuses db_unavailable / unknown-npc. Target
// identity on npc:attack is forced to the authenticated user (the
// NPC strikes the sending player) or stripped when unauthenticated.
// Dedupe keys are built only from forced/validated identity fields.
export const CONSUMED_EVENTS = Object.freeze(
  ["combat:hit", "combat:kill", "npc:attack"]);

function normalize(kind, payload, authUserId, validateNpcId) {
  const p = { ...payload };
  const auth = authUserId ? String(authUserId) : null;
  if (kind === "combat:hit" || kind === "combat:kill") {
    if (!auth) return { error: { ok: false, reason: "auth_required" } };
    p.attackerId = auth;
    p.killerId = auth;
    delete p.killer;
    return { payload: p, identity: { attackerId: auth } };
  }
  // npc:attack: attacker-alt fields never substitute for npcId.
  delete p.attackerId;
  delete p.killerId;
  delete p.killer;
  if (typeof p.npcId !== "string" || !p.npcId)
    {return { error: { ok: false, reason: "missing-field", field: "npcId" } };}
  let validatedNpcId = null;
  if (typeof validateNpcId === "function") {
    let verdict;
    try { verdict = validateNpcId(p.npcId); }
    catch { verdict = { ok: false, reason: "db_unavailable" }; }
    if (verdict === true) validatedNpcId = p.npcId;
    else if (typeof verdict === "string" && verdict) validatedNpcId = verdict;
    else if (verdict && verdict.ok === true)
      {validatedNpcId = String(verdict.npcId || p.npcId);}
    else {return { error: { ok: false,
      reason: (verdict && verdict.reason) || "unknown-npc",
      field: "npcId" } };}
  }
  p.npcId = validatedNpcId;
  p.targetId = auth;
  return { payload: p, identity: { npcId: validatedNpcId,
    targetId: auth, identityValidated: validatedNpcId !== null } };
}

export function createCombatEventConsumer(
    { maxSeen = 4096, validateNpcId = null } = {}) {
  const seen = new Map(); // dedupeKey -> ack record
  const acks = [];
  function dedupeKey(kind, p) {
    if (typeof p.eventId === "string" && p.eventId)
      {return `${kind}:${p.eventId}`;}
    // Derived key from forced/validated identity fields + timestamp.
    const actor = kind === "npc:attack" ? (p.npcId ?? "")
      : (p.attackerId ?? "");
    const target = kind === "npc:attack" ? (p.targetId ?? "")
      : (p.victimId ?? p.targetId ?? "");
    return [kind, actor, target, p.damage ?? "",
      p.ts ?? p.tsMs ?? ""].join("|");
  }
  return {
    consume(kind, payload = {}, nowMs = 0, authUserId = null, opts = {}) {
      if (!CONSUMED_EVENTS.includes(kind))
        {return { ok: false, reason: "unconsumed-event", kind };}
      if (!payload || typeof payload !== "object" || Array.isArray(payload))
        {return { ok: false, reason: "invalid-payload" };}
      const norm = normalize(kind, payload, authUserId,
        opts.validateNpcId ?? validateNpcId);
      if (norm.error) return norm.error;
      const p = norm.payload;
      if ((kind === "combat:hit" || kind === "combat:kill")
          && (p.victimId === undefined || p.victimId === null || p.victimId === ""))
        {return { ok: false, reason: "missing-field", field: "victimId" };}
      if (kind === "combat:hit"
          && (!Number.isFinite(p.damage) || p.damage < 0))
        {return { ok: false, reason: "invalid-damage" };}
      if (kind !== "combat:hit" && p.damage !== undefined
          && (!Number.isFinite(p.damage) || p.damage < 0))
        {return { ok: false, reason: "invalid-damage" };}
      const key = dedupeKey(kind, p);
      const prior = seen.get(key);
      if (prior) return { ok: true, duplicate: true, ack: prior };
      const ack = Object.freeze({ kind, dedupeKey: key,
        ...(kind === "combat:hit"
          ? { attackerId: p.attackerId, victimId: p.victimId }
          : kind === "combat:kill"
            ? { attackerId: p.attackerId, killerId: p.killerId,
                victimId: p.victimId }
            : { npcId: p.npcId, targetId: p.targetId,
                identityValidated: norm.identity.identityValidated }),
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
