
// SY-C02 one hit per target per swing. Dedupe registry: a swing id
// may land at most one accepted hit per target id; repeats are
// idempotent rejections (duplicate-hit), never double-counted.
// Clock is injected (nowMs args) so expiry is deterministic in
// tests; swings expire after ttlMs and prune() reclaims them.
// Server authority uses this via combat-netcode validateHit's
// opt-in `swing` arg; C# mirror SwingHitRegistry.cs for client
// prediction. Behind cf.combat.oneHitPerSwing (default OFF):
// callers pass no swing arg and legacy validation is unchanged.
export class SwingHitRegistry {
  constructor({ ttlMs = 2000, maxSwings = 4096 } = {}) {
    this.ttlMs = ttlMs;
    this.maxSwings = maxSwings;
    this._swings = new Map(); // swingId -> { startedAtMs, targets:Set }
  }
  get size() { return this._swings.size; }
  beginSwing(swingId, nowMs) {
    if (!swingId || typeof swingId !== "string")
      {return { ok: false, reason: "invalid-swing-id" };}
    if (this._swings.has(swingId))
      {return { ok: true, reason: "already-open", swingId };} // idempotent
    if (this._swings.size >= this.maxSwings) this.prune(nowMs);
    if (this._swings.size >= this.maxSwings)
      {return { ok: false, reason: "registry-full" };}
    this._swings.set(swingId, { startedAtMs: nowMs, targets: new Set() });
    return { ok: true, swingId };
  }
  registerHit(swingId, targetId, nowMs) {
    if (!swingId || typeof swingId !== "string")
      {return { accepted: false, reason: "invalid-swing-id" };}
    if (!targetId || typeof targetId !== "string")
      {return { accepted: false, reason: "invalid-target-id" };}
    const swing = this._swings.get(swingId);
    if (!swing) return { accepted: false, reason: "unknown-swing" };
    if (nowMs - swing.startedAtMs > this.ttlMs)
      {return { accepted: false, reason: "expired-swing" };}
    if (swing.targets.has(targetId))
      {return { accepted: false, reason: "duplicate-hit", swingId, targetId,
               hitCount: swing.targets.size };}
    swing.targets.add(targetId);
    return { accepted: true, swingId, targetId, hitCount: swing.targets.size };
  }
  hitCount(swingId) { return this._swings.get(swingId)?.targets.size ?? 0; }
  endSwing(swingId) { return this._swings.delete(swingId); }
  prune(nowMs) {
    let removed = 0;
    for (const [id, swing] of this._swings)
      {if (nowMs - swing.startedAtMs > this.ttlMs) {
        this._swings.delete(id); removed++;
      }}
    return removed;
  }
}
