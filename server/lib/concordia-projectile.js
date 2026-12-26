
// SY-C25 ranged projectiles (server-authoritative sim math, pure).
// Deterministic fixed-step integration (gravity proposal labelled
// tuningPending — no projectile tuning in tree; ranged reach 80m
// cites combat-netcode RANGED_WEAPON_REACH_M as max range).
// Collision is segment-vs-sphere against candidate targets in the
// SY-C01 shape ({id, position:{x,y,z}, radius, alive, hostile}):
// the FIRST target the segment actually intersects is hit; a
// blocked line-of-sight candidate or a segment that passes wide
// is honestly no-hit — hits are never faked or snapped.
// Behind cf.combat.projectiles (default OFF).
export const PROJECTILE_TUNING = Object.freeze({
  gravityMps2: 9.81,      // physical constant, not game tuning
  maxRangeM: 80,          // combat-netcode RANGED_WEAPON_REACH_M
  maxLifetimeMs: 5000,    // proposal
  tuningPending: true,    // speed/drag/drop feel still unowned
});
const sub = (a, b) => ({ x: a.x-b.x, y: a.y-b.y, z: a.z-b.z });
const dot = (a, b) => a.x*b.x + a.y*b.y + a.z*b.z;
export function createProjectile({ origin, velocity, shooterId,
  nowMs = 0 } = {}) {
  const finite = (v) => v && [v.x, v.y, v.z].every(Number.isFinite);
  if (!finite(origin) || !finite(velocity) || !shooterId)
    {return { ok: false, reason: "invalid-launch" };}
  const speed = Math.sqrt(dot(velocity, velocity));
  if (speed <= 0) return { ok: false, reason: "zero-velocity" };
  return { ok: true, projectile: { position: { ...origin },
    velocity: { ...velocity }, shooterId, bornAtMs: nowMs,
    travelledM: 0, alive: true } };
}
/** Closest approach of segment p0->p1 to point c; t in [0,1]. */
export function segmentPointDistance(p0, p1, c) {
  const d = sub(p1, p0); const len2 = dot(d, d);
  const t = len2 === 0 ? 0
    : Math.min(1, Math.max(0, dot(sub(c, p0), d) / len2));
  const closest = { x: p0.x + d.x*t, y: p0.y + d.y*t, z: p0.z + d.z*t };
  const off = sub(c, closest);
  return { t, distance: Math.sqrt(dot(off, off)), point: closest };
}
/**
 * Advance one step. targets: SY-C01-shaped candidates with
 * position+radius. Returns hit (earliest t) / expired / flying.
 */
export function stepProjectile(p, { dtMs, nowMs, targets = [],
  friendlyFire = false, tuning = PROJECTILE_TUNING } = {}) {
  if (!p?.alive) return { ok: false, reason: "projectile-dead" };
  if (!Number.isFinite(dtMs) || dtMs <= 0 || !Number.isFinite(nowMs))
    {return { ok: false, reason: "invalid-clock" };}
  const dt = dtMs / 1000;
  const from = { ...p.position };
  p.velocity = { ...p.velocity, y: p.velocity.y - tuning.gravityMps2 * dt };
  p.position = { x: from.x + p.velocity.x*dt,
    y: from.y + p.velocity.y*dt, z: from.z + p.velocity.z*dt };
  const stepLen = Math.sqrt(dot(sub(p.position, from), sub(p.position, from)));
  p.travelledM += stepLen;
  let best = null;
  for (const t of targets) {
    if (!t || t.id === p.shooterId || !t.alive) continue;
    if (!t.hostile && !friendlyFire) continue;
    if (!t.position || ![t.position.x,t.position.y,t.position.z].every(Number.isFinite))
      {continue;}
    const radius = Number.isFinite(t.radius) && t.radius > 0 ? t.radius : 0.5;
    const hit = segmentPointDistance(from, p.position, t.position);
    if (hit.distance <= radius && (!best || hit.t < best.t))
      {best = { targetId: t.id, t: hit.t, point: hit.point };}
  }
  if (best) { p.alive = false;
    return { ok: true, outcome: "hit", ...best, travelledM: p.travelledM }; }
  if (p.travelledM > tuning.maxRangeM || nowMs - p.bornAtMs > tuning.maxLifetimeMs) {
    p.alive = false;
    return { ok: true, outcome: "expired",
      reason: p.travelledM > tuning.maxRangeM ? "max-range" : "max-lifetime",
      position: { ...p.position }, travelledM: p.travelledM };
  }
  return { ok: true, outcome: "flying", position: { ...p.position },
    velocity: { ...p.velocity }, travelledM: p.travelledM };
}
