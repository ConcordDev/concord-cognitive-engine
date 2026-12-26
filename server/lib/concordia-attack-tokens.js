
// SY-C23 attack tokens (server-authoritative, pure).
// Limits how many enemies may attack one target simultaneously:
// a token pool per target with FIFO fairness — requesters queue in
// arrival order, a released/expired token goes to the longest
// waiter, nobody jumps the queue and nobody holds two tokens on
// the same target. Pool size / token lifetime have no source
// values in tree: tuningPending proposals. Injected clock.
// Behind cf.combat.attackTokens (default OFF).
export const TOKEN_TUNING = Object.freeze({
  maxConcurrentAttackers: 2, // proposal
  tokenTtlMs: 4000,          // proposal: stale holders expire
  tuningPending: true,
});
export function createTokenPool({ tuning = TOKEN_TUNING } = {}) {
  const targets = new Map(); // targetId -> { holders:Map, queue:[] }
  const stateFor = (targetId) => {
    let s = targets.get(targetId);
    if (!s) { s = { holders: new Map(), queue: [] }; targets.set(targetId, s); }
    return s;
  };
  function expire(s, nowMs) {
    for (const [id, grantedAt] of s.holders)
      {if (nowMs - grantedAt > tuning.tokenTtlMs) s.holders.delete(id);}
    s.queue = s.queue.filter((q) => nowMs - q.queuedAtMs <= tuning.tokenTtlMs);
  }
  function promote(s, nowMs) {
    const granted = [];
    while (s.holders.size < tuning.maxConcurrentAttackers && s.queue.length) {
      const next = s.queue.shift();
      s.holders.set(next.attackerId, nowMs);
      granted.push(next.attackerId);
    }
    return granted;
  }
  return {
    request({ targetId, attackerId, nowMs = 0 } = {}) {
      if (!targetId || !attackerId) return { ok: false, reason: "missing-ids" };
      if (targetId === attackerId) return { ok: false, reason: "self-target" };
      const s = stateFor(targetId); expire(s, nowMs); promote(s, nowMs);
      if (s.holders.has(attackerId))
        {return { ok: true, granted: true, duplicate: true };}
      const queuedAt = s.queue.findIndex((q) => q.attackerId === attackerId);
      if (queuedAt >= 0)
        {return { ok: true, granted: false, queuePosition: queuedAt, duplicate: true };}
      if (s.holders.size < tuning.maxConcurrentAttackers && s.queue.length === 0) {
        s.holders.set(attackerId, nowMs);
        return { ok: true, granted: true, tuningPending: true };
      }
      s.queue.push({ attackerId, queuedAtMs: nowMs });
      return { ok: true, granted: false, queuePosition: s.queue.length - 1 };
    },
    release({ targetId, attackerId, nowMs = 0 } = {}) {
      const s = targets.get(targetId);
      if (!s) return { ok: false, reason: "unknown-target" };
      expire(s, nowMs);
      const held = s.holders.delete(attackerId);
      const qi = s.queue.findIndex((q) => q.attackerId === attackerId);
      if (qi >= 0) s.queue.splice(qi, 1);
      const granted = promote(s, nowMs);
      return { ok: true, released: held || qi >= 0, grantedNext: granted };
    },
    snapshot(targetId, nowMs = 0) {
      const s = targets.get(targetId);
      if (!s) return { holders: [], queue: [] };
      expire(s, nowMs); promote(s, nowMs);
      return { holders: [...s.holders.keys()],
        queue: s.queue.map((q) => q.attackerId) };
    },
  };
}
