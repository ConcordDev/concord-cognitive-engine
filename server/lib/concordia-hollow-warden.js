
// SY-C32 The Hollow Warden. Boss of record is the authored
// DUNGEON_ENCOUNTERS.hollow_warden (server/lib/dungeon-instance.js):
// baseHp, phase table (guarded/sundered/desperate thresholds +
// mechanics) and lockout are read from there, never re-invented.
// HP scaling mirrors openInstance exactly (tier healthMul caller-
// supplied from run-difficulty; +60% per extra party member).
// Hits are server-validated: over the shared damage cap = rejected
// whole (not clamped), hits after defeat refused. Phase derives
// ONLY from the authored server table; the SY-C31 presenter bar is
// fed the same table (thresholds after the opening phase).
// Creature-row boss flags remain honest-empty (CP-05) and Meshy
// bosses licence-blocked — named, not filled. Render/anim is
// runner work (proof-blocked-runner). Behind cf.combat.hollowWarden.
import { DUNGEON_ENCOUNTERS } from "./dungeon-instance.js";
import { deriveBossBar } from "./concordia-boss-presenter.js";
import { resolvedDamageCap } from "./combat-limits.js";
export const HOLLOW_WARDEN = DUNGEON_ENCOUNTERS.hollow_warden;
export function bossRegistry() {
  return { authoredEncounters: Object.keys(DUNGEON_ENCOUNTERS),
    creatureBossFlags: [],
    note: "no authored creature row carries a boss flag (CP-05); Meshy bosses licence-blocked; encounter bosses above are the only authored bosses" };
}
export function createWardenEncounter({ partySize = 1,
    healthMul = 1 } = {}) {
  if (!Number.isInteger(partySize) || partySize < 1)
    {return { ok: false, reason: "invalid-party-size" };}
  if (!Number.isFinite(healthMul) || healthMul <= 0)
    {return { ok: false, reason: "invalid-health-mul",
      note: "tier multiplier comes from run-difficulty; not defaulted here beyond caller 1" };}
  const sizeFactor = 1 + (partySize - 1) * 0.6;
  const maxHp = Math.round(HOLLOW_WARDEN.baseHp * healthMul * sizeFactor);
  return { ok: true, encounter: { id: HOLLOW_WARDEN.id,
    name: HOLLOW_WARDEN.name, status: "active", hp: maxHp, maxHp,
    partySize, healthMul, sizeFactor,
    phaseIndex: 0, phaseName: HOLLOW_WARDEN.phases[0].name,
    mechanic: HOLLOW_WARDEN.phases[0].mechanic,
    lockoutH: HOLLOW_WARDEN.lockoutH, hits: 0, damageBy: {},
    derivation: "baseHp x healthMul x (1+(party-1)*0.6), mirrors dungeon-instance openInstance" } };
}
function phaseFor(hp, maxHp) {
  const pct = maxHp > 0 ? hp / maxHp : 0;
  let idx = 0;
  HOLLOW_WARDEN.phases.forEach((p, i) => {
    if (pct <= p.atHpPct) idx = i; });
  return idx;
}
export function wardenPresenter(enc, previousHp = null) {
  return deriveBossBar({ previousHp, boss: { id: enc.id,
    name: enc.name, hp: enc.hp, maxHp: enc.maxHp,
    phases: HOLLOW_WARDEN.phases.slice(1)
      .map((p) => ({ atFraction: p.atHpPct, label: p.name })) } });
}
export function applyWardenHit(enc, { userId, damage } = {}) {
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
  enc.phaseName = HOLLOW_WARDEN.phases[enc.phaseIndex].name;
  enc.mechanic = HOLLOW_WARDEN.phases[enc.phaseIndex].mechanic;
  if (enc.hp === 0) enc.status = "defeated";
  return { ok: true, hp: enc.hp, maxHp: enc.maxHp,
    fraction: enc.maxHp ? enc.hp / enc.maxHp : 0,
    phaseIndex: enc.phaseIndex, phaseName: enc.phaseName,
    mechanic: enc.mechanic, phaseChanged: enc.phaseIndex !== prevPhase,
    status: enc.status, presenter: wardenPresenter(enc, previousHp) };
}
