
// SY-C33 Tide Colossus. Boss of record is the authored
// DUNGEON_ENCOUNTERS.tide_colossus (server/lib/dungeon-instance.js):
// baseHp/phases/lockout read from there, never re-invented. HP
// scaling mirrors openInstance (+60% per extra party member, tier
// healthMul caller-supplied). Hits server-validated: over the
// shared damage cap = rejected whole; phase from the authored
// table only; SY-C31 presenter fed the same table. HOME LAND:
// honest-unassigned — Q14 (Tide Colossus home land) is Ramaj's
// decision (proof-blocked-decision); supplying a land is refused
// here rather than guessed. Render proof-blocked-runner.
// Behind cf.combat.tideColossus (default OFF).
import { DUNGEON_ENCOUNTERS } from "./dungeon-instance.js";
import { deriveBossBar } from "./concordia-boss-presenter.js";
import { resolvedDamageCap } from "./combat-limits.js";
export const TIDE_COLOSSUS = DUNGEON_ENCOUNTERS.tide_colossus;
export function tideLandAssignment() {
  return { land: null, assigned: false,
    blocked: "proof-blocked-decision",
    gate: "Q14 Tide Colossus home land — Ramaj decision",
    note: "encounter carries no land field; none assigned by guess" };
}
export function createTideEncounter({ partySize = 1,
    healthMul = 1, land = null } = {}) {
  if (land !== null && land !== undefined)
    {return { ok: false, reason: "land-unassigned-q14",
      ...tideLandAssignment() };}
  if (!Number.isInteger(partySize) || partySize < 1)
    {return { ok: false, reason: "invalid-party-size" };}
  if (!Number.isFinite(healthMul) || healthMul <= 0)
    {return { ok: false, reason: "invalid-health-mul" };}
  const sizeFactor = 1 + (partySize - 1) * 0.6;
  const maxHp = Math.round(
    TIDE_COLOSSUS.baseHp * healthMul * sizeFactor);
  return { ok: true, encounter: { id: TIDE_COLOSSUS.id,
    name: TIDE_COLOSSUS.name, status: "active", hp: maxHp, maxHp,
    partySize, healthMul, sizeFactor, land: null,
    landAssignment: tideLandAssignment(),
    phaseIndex: 0, phaseName: TIDE_COLOSSUS.phases[0].name,
    mechanic: TIDE_COLOSSUS.phases[0].mechanic,
    lockoutH: TIDE_COLOSSUS.lockoutH, hits: 0, damageBy: {},
    derivation: "baseHp x healthMul x (1+(party-1)*0.6), mirrors dungeon-instance openInstance" } };
}
function phaseFor(hp, maxHp) {
  const pct = maxHp > 0 ? hp / maxHp : 0;
  let idx = 0;
  TIDE_COLOSSUS.phases.forEach((p, i) => {
    if (pct <= p.atHpPct) idx = i; });
  return idx;
}
export function tidePresenter(enc, previousHp = null) {
  return deriveBossBar({ previousHp, boss: { id: enc.id,
    name: enc.name, hp: enc.hp, maxHp: enc.maxHp,
    phases: TIDE_COLOSSUS.phases.slice(1)
      .map((p) => ({ atFraction: p.atHpPct, label: p.name })) } });
}
export function applyTideHit(enc, { userId, damage } = {}) {
  if (!enc || enc.status !== "active")
    {return { ok: false, reason: "encounter-not-active",
      status: enc?.status ?? null };}
  if (!userId) return { ok: false, reason: "missing-user" };
  const requested = Number(damage);
  if (!Number.isFinite(requested) || requested <= 0)
    {return { ok: false, reason: "invalid-damage" };}
  const cap = resolvedDamageCap();
  if (requested > cap)
    {return { ok: false, reason: "damage_cap_exceeded", cap,
      requested, hp: enc.hp, note: "rejected whole, never clamped" };}
  const previousHp = enc.hp, prevPhase = enc.phaseIndex;
  enc.hp = Math.max(0, enc.hp - requested);
  enc.hits++; enc.damageBy[userId] =
    (enc.damageBy[userId] ?? 0) + requested;
  enc.phaseIndex = phaseFor(enc.hp, enc.maxHp);
  enc.phaseName = TIDE_COLOSSUS.phases[enc.phaseIndex].name;
  enc.mechanic = TIDE_COLOSSUS.phases[enc.phaseIndex].mechanic;
  if (enc.hp === 0) enc.status = "defeated";
  return { ok: true, hp: enc.hp, maxHp: enc.maxHp,
    fraction: enc.maxHp ? enc.hp / enc.maxHp : 0,
    phaseIndex: enc.phaseIndex, phaseName: enc.phaseName,
    mechanic: enc.mechanic,
    phaseChanged: enc.phaseIndex !== prevPhase,
    status: enc.status, presenter: tidePresenter(enc, previousHp) };
}
