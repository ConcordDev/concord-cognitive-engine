
// AD-04 raids (S23). State machine over the CP-12 raid roster
// (real authored bosses only; unknown raid refused by name).
// Scaling mirrors MU-M08 party dungeon / dungeon-instance:
// maxHp = baseHp x healthMul x (1 + (party-1) x 0.6). Damage
// goes through the shared resolvedDamageCap, reject-not-clamp.
// Lockout per player from the authored lockoutH in an in-memory
// TEST store (labelled; prod adapter is dungeon-instance DB).
// Loot eligibility is RECORD-ONLY: eligible members named, no
// items minted, ccMoved 0 (money off). Party-size bounds are
// tuning-pending proposals (no canon raid size, CP-12).
// Behind cf.play.raids (default OFF).
import { DUNGEON_ENCOUNTERS } from "./dungeon-instance.js";
import { resolvedDamageCap } from "./combat-limits.js";
import { compileRaidRoster } from "./concordia-raid-roster.js";
export const RAID_TUNING = Object.freeze({
  minPartySize: 2, maxPartySize: 20, tuningPending: true,
  note: "proposal bounds only; no canon raid size authored (CP-12)" });
export function createRaidStore({ tuning = RAID_TUNING } = {}) {
  const lockouts = new Map(); const raids = new Map(); let seq = 0;
  const roster = new Map(compileRaidRoster().raids
    .map((r) => [r.raidId, r]));
  function snapshot(r) {
    return { ...r, members: r.members.slice(),
      encounter: { ...r.encounter } };
  }
  return {
    rosterIds: () => [...roster.keys()],
    open({ raidId, party, nowMs = 0, healthMul = 1 } = {}) {
      const entry = roster.get(raidId);
      if (!entry) {return { ok: false, reason: "unknown-raid",
        knownRaids: [...roster.keys()],
        note: "only CP-12 authored raids open; none invented" };}
      if (!party || !Array.isArray(party.members)
          || !party.members.length)
        {return { ok: false, reason: "party-required" };}
      if (party.members.length < tuning.minPartySize
          || party.members.length > tuning.maxPartySize)
        {return { ok: false, reason: "party-size-out-of-proposal-bounds",
          tuningPending: true, bounds: tuning,
          size: party.members.length };}
      if (!Number.isFinite(healthMul) || healthMul <= 0)
        {return { ok: false, reason: "invalid-health-mul" };}
      const locked = party.members.filter((m) =>
        (lockouts.get(`${raidId}:${m}`) ?? 0) > nowMs);
      if (locked.length) {return { ok: false,
        reason: "member-locked-out", locked,
        lockoutH: entry.lockoutH };}
      const boss = DUNGEON_ENCOUNTERS[entry.bossId];
      const sizeFactor = 1 + (party.members.length - 1) * 0.6;
      const maxHp = Math.round(boss.baseHp * healthMul * sizeFactor);
      const raid = { id: `raid-instance:${++seq}`, raidId,
        partyId: party.id ?? null, members: party.members.slice(),
        status: "active", openedAtMs: nowMs, ccMoved: 0,
        encounter: { bossId: boss.id, name: boss.name, hp: maxHp,
          maxHp, sizeFactor, healthMul, phaseIndex: 0,
          phaseName: boss.phases[0].name, hits: 0, damageBy: {},
          derivation: "baseHp x healthMul x (1+(party-1)*0.6), MU-M08 mirror" } };
      raids.set(raid.id, raid);
      return { ok: true, raid: snapshot(raid) };
    },
    hit({ instanceId, userId, damage, nowMs = 0 } = {}) {
      const raid = raids.get(instanceId);
      if (!raid) return { ok: false, reason: "unknown-instance" };
      if (raid.status !== "active")
        {return { ok: false, reason: "raid-not-active",
          status: raid.status };}
      if (!raid.members.includes(userId))
        {return { ok: false, reason: "not-a-raid-member" };}
      const requested = Number(damage);
      if (!Number.isFinite(requested) || requested <= 0)
        {return { ok: false, reason: "invalid-damage" };}
      const cap = resolvedDamageCap();
      if (requested > cap) {return { ok: false,
        reason: "damage_cap_exceeded", cap, requested,
        hp: raid.encounter.hp, note: "rejected whole, never clamped" };}
      const enc = raid.encounter;
      const boss = DUNGEON_ENCOUNTERS[enc.bossId];
      enc.hp = Math.max(0, enc.hp - requested);
      enc.hits++; enc.damageBy[userId] =
        (enc.damageBy[userId] ?? 0) + requested;
      const pct = enc.maxHp ? enc.hp / enc.maxHp : 0;
      boss.phases.forEach((p, i) => {
        if (pct <= p.atHpPct) enc.phaseIndex = i; });
      enc.phaseName = boss.phases[enc.phaseIndex].name;
      if (enc.hp === 0) {
        raid.status = "defeated";
        const entry = roster.get(raid.raidId);
        const until = nowMs + entry.lockoutH * 3600_000;
        for (const m of raid.members)
          {lockouts.set(`${raid.raidId}:${m}`, until);}
        raid.lockoutUntilMs = until;
        raid.lootEligibility = { recordOnly: true,
          system: "SY-G08 loot (not minted here)",
          eligible: raid.members.slice(), itemsMinted: [],
          ccMoved: 0, moneyOff: true };
      }
      return { ok: true, raid: snapshot(raid) };
    },
    abandon({ instanceId } = {}) {
      const raid = raids.get(instanceId);
      if (!raid) return { ok: false, reason: "unknown-instance" };
      if (raid.status !== "active")
        {return { ok: false, reason: "raid-not-active",
          status: raid.status };}
      raid.status = "abandoned";
      return { ok: true, raid: snapshot(raid),
        note: "no lockout on abandon; authored lockout applies on defeat" };
    },
    lockoutFor: (raidId, userId, nowMs = 0) => ({
      locked: (lockouts.get(`${raidId}:${userId}`) ?? 0) > nowMs,
      untilMs: lockouts.get(`${raidId}:${userId}`) ?? null }),
    storeKind: "in-memory TEST store; prod = dungeon-instance DB",
  };
}
