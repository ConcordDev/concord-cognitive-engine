
// SY-C36 firearms — Creative-mode items. A firearm exists only as a
// CI-08-validated Creative design (non-physics label + licence); an
// unlabelled/unlicensed design cannot become a weapon state.
// Ballistics reuse SY-C25: hitscan = segmentPointDistance over the
// shot segment, projectile = createProjectile/stepProjectile. No
// second ballistics implementation. Stats come from the design's
// WeaponStatContributionDto-shaped fields (GunsmithingContracts.cs:
// damage/magazineCapacity/reloadTime/rateOfFire); absent stat = null
// + tuningPending named, never an invented default damage.
// Behind cf.combat.firearms (default OFF).
import { validateCreativeDesign } from "./concordia-creative-bridge.js";
import { createProjectile, stepProjectile, segmentPointDistance }
  from "./concordia-projectile.js";
export function createFirearm(design = {}) {
  const v = validateCreativeDesign({ ...design, kind: "firearm" });
  if (!v.ok) return { ok: false, reason: v.errors[0], errors: v.errors };
  const s = design.stats ?? {};
  const cap = Number.isFinite(s.magazineCapacity) && s.magazineCapacity > 0
    ? Math.floor(s.magazineCapacity) : null;
  return { ok: true, firearm: {
    designId: design.designId, label: design.label, licence: design.licence,
    magazineCapacity: cap,
    damage: Number.isFinite(s.damage) ? s.damage : null,
    reloadMs: Number.isFinite(s.reloadTime) ? s.reloadTime * 1000 : null,
    tuningPending: cap === null || !Number.isFinite(s.damage)
      || !Number.isFinite(s.reloadTime),
    inMagazine: 0, reserve: 0, reloadingUntilMs: null, shotsFired: 0 } };
}
export function loadReserve(f, rounds) {
  if (!Number.isInteger(rounds) || rounds < 0)
    {return { ok: false, reason: "invalid-rounds" };}
  f.reserve += rounds; return { ok: true, reserve: f.reserve };
}
export function startReload(f, nowMs) {
  if (f.magazineCapacity === null)
    {return { ok: false, reason: "magazine-capacity-tuning-pending" };}
  if (f.reloadingUntilMs !== null && nowMs < f.reloadingUntilMs)
    {return { ok: false, reason: "already-reloading" };}
  if (f.reserve <= 0) return { ok: false, reason: "no-reserve-ammo" };
  if (f.inMagazine >= f.magazineCapacity)
    {return { ok: false, reason: "magazine-full" };}
  if (f.reloadMs === null)
    {return { ok: false, reason: "reload-time-tuning-pending" };}
  f.reloadingUntilMs = nowMs + f.reloadMs;
  return { ok: true, readyAtMs: f.reloadingUntilMs };
}
export function finishReloadIfReady(f, nowMs) {
  if (f.reloadingUntilMs === null || nowMs < f.reloadingUntilMs)
    {return { ok: false, reason: "not-ready" };}
  const move = Math.min(f.magazineCapacity - f.inMagazine, f.reserve);
  f.inMagazine += move; f.reserve -= move; f.reloadingUntilMs = null;
  return { ok: true, moved: move, inMagazine: f.inMagazine, reserve: f.reserve };
}
/** Fire one round. mode hitscan|projectile; targets SY-C01 shape. */
export function fire(f, { mode = "hitscan", origin, direction,
  muzzleVelocity = null, targets = [], nowMs = 0 } = {}) {
  if (f.reloadingUntilMs !== null && nowMs < f.reloadingUntilMs)
    {return { ok: false, reason: "reloading" };}
  if (f.inMagazine <= 0) return { ok: false, reason: "empty-magazine" };
  const finite = (v) => v && [v.x, v.y, v.z].every(Number.isFinite);
  if (!finite(origin) || !finite(direction))
    {return { ok: false, reason: "invalid-shot-geometry" };}
  const len = Math.hypot(direction.x, direction.y, direction.z);
  if (len <= 0) return { ok: false, reason: "zero-direction" };
  const dir = { x: direction.x/len, y: direction.y/len, z: direction.z/len };
  f.inMagazine -= 1; f.shotsFired += 1;
  if (mode === "projectile") {
    if (!Number.isFinite(muzzleVelocity) || muzzleVelocity <= 0)
      { f.inMagazine += 1; f.shotsFired -= 1;
        return { ok: false, reason: "muzzle-velocity-tuning-pending" }; }
    const p = createProjectile({ origin,
      velocity: { x: dir.x*muzzleVelocity, y: dir.y*muzzleVelocity,
        z: dir.z*muzzleVelocity }, shooterId: f.designId, nowMs });
    return { ok: true, mode, projectile: p.projectile, damage: f.damage,
      step: (opts) => stepProjectile(p.projectile, opts) };
  }
  // Hitscan: nearest target whose sphere the 80m segment intersects
  // (SY-C25 max range), earliest t wins — same rule as projectiles.
  const end = { x: origin.x + dir.x*80, y: origin.y + dir.y*80,
    z: origin.z + dir.z*80 };
  let best = null;
  for (const t of targets) {
    if (!t?.alive || !finite(t.position) || !Number.isFinite(t.radius)) continue;
    const r = segmentPointDistance(origin, end, t.position);
    if (r.distance <= t.radius && (!best || r.t < best.t))
      {best = { targetId: t.id, t: r.t, point: r.point };}
  }
  return { ok: true, mode, hit: best, damage: best ? f.damage : null,
    label: f.label };
}
