
// SY-C37 spellcasting. Spell data is real or honestly absent: the
// only spell-shaped rows in tree are content/skills.json entries with
// resource_bar "mana" (dtu_lattice_arc_v1, bar_cost 18, range_m 14)
// plus SpellcraftingContracts.cs component shapes (SY-G12). This
// module takes spell rows in that shape; an empty/unknown spellbook
// casts nothing and says so — no invented spells, costs, or cooldowns
// (cooldown absent on a row = null, cast allowed, tuningPending named
// on the result rather than a fabricated number).
// Resource: mana pool is caller-owned state {value,max}; stamina
// spells spend through the SY-C16 stamina model shape {value,max}
// with the row's bar_cost. Projectile delivery reuses SY-C25.
// Behind cf.combat.spellcasting (default OFF).
import { createProjectile } from "./concordia-projectile.js";
export function normalizeSpell(row) {
  if (!row || typeof row.id !== "string" || !row.id) return null;
  if (!["mana", "stamina"].includes(row.resource_bar)) return null;
  if (!Number.isFinite(row.bar_cost) || row.bar_cost < 0) return null;
  return Object.freeze({ id: row.id, name: row.name ?? null,
    resource: row.resource_bar, cost: row.bar_cost,
    rangeM: Number.isFinite(row.range_m) ? row.range_m : null,
    cooldownMs: Number.isFinite(row.cooldown_ms) ? row.cooldown_ms : null,
    delivery: row.delivery === "projectile" ? "projectile" : "direct" });
}
export function createCaster({ spells = [], mana = null, stamina = null } = {}) {
  const book = new Map();
  for (const row of spells) { const s = normalizeSpell(row);
    if (s) book.set(s.id, s); }
  return { book, mana, stamina, castingUntilMs: null,
    cooldownUntilMs: new Map(), casts: 0,
    spellbookEmpty: book.size === 0 };
}
export function cast(caster, spellId, { nowMs = 0, castMs = null,
  origin = null, direction = null, projectileSpeed = null } = {}) {
  const spell = caster.book.get(spellId);
  if (!spell) {return { ok: false,
    reason: caster.spellbookEmpty ? "spellbook-empty-honest" : "unknown-spell" };}
  if (caster.castingUntilMs !== null && nowMs < caster.castingUntilMs)
    {return { ok: false, reason: "already-casting" };}
  const cdUntil = caster.cooldownUntilMs.get(spellId) ?? 0;
  if (nowMs < cdUntil)
    {return { ok: false, reason: "on-cooldown", readyAtMs: cdUntil };}
  const pool = spell.resource === "mana" ? caster.mana : caster.stamina;
  if (!pool || !Number.isFinite(pool.value))
    {return { ok: false, reason: spell.resource + "-pool-missing" };}
  if (pool.value < spell.cost)
    {return { ok: false, reason: "insufficient-" + spell.resource,
      have: pool.value, need: spell.cost };}
  let projectile = null;
  if (spell.delivery === "projectile") {
    const finite = (v) => v && [v.x, v.y, v.z].every(Number.isFinite);
    if (!finite(origin) || !finite(direction)
        || !Number.isFinite(projectileSpeed) || projectileSpeed <= 0)
      {return { ok: false, reason: "projectile-launch-incomplete" };}
    const len = Math.hypot(direction.x, direction.y, direction.z);
    if (len <= 0) return { ok: false, reason: "zero-direction" };
    const p = createProjectile({ origin, shooterId: spell.id, nowMs,
      velocity: { x: direction.x/len*projectileSpeed,
        y: direction.y/len*projectileSpeed,
        z: direction.z/len*projectileSpeed } });
    if (!p.ok) return p;
    projectile = p.projectile;
  }
  pool.value -= spell.cost; caster.casts += 1;
  if (Number.isFinite(castMs) && castMs > 0)
    {caster.castingUntilMs = nowMs + castMs;}
  if (spell.cooldownMs !== null)
    {caster.cooldownUntilMs.set(spellId, nowMs + spell.cooldownMs);}
  return { ok: true, spellId, resource: spell.resource, spent: spell.cost,
    remaining: pool.value, projectile,
    cooldownTuningPending: spell.cooldownMs === null };
}
