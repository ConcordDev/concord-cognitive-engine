
// MU-M08 party dungeon. Instance state wraps the REAL Hollow
// Warden encounter (SY-C32 concordia-hollow-warden.js over
// authored DUNGEON_ENCOUNTERS.hollow_warden): party size scales
// hp via that module, hits go through applyWardenHit (server
// damage cap, reject-not-clamp). Lockout per player from the
// authored lockoutH, recorded in an in-memory TEST store
// (labelled; prod adapter is dungeon-instance.js DB tables).
// Loot (SY-G08): eligibility = party members present at defeat;
// NO items are minted here and ccMoved is 0 (money off) —
// actual drops belong to the loot system, named not faked.
// Behind cf.social.partyDungeon (default OFF).
import { createWardenEncounter, applyWardenHit, HOLLOW_WARDEN }
  from "./concordia-hollow-warden.js";
export function createPartyDungeonStore() {
  const lockouts = new Map(); const instances = new Map(); let seq = 0;
  return {
    open({ party, nowMs = 0, healthMul = 1 } = {}) {
      if (!party || !Array.isArray(party.members) || !party.members.length)
        {return { ok: false, reason: "party-required" };}
      const locked = party.members.filter((m) =>
        (lockouts.get(m) ?? 0) > nowMs);
      if (locked.length) {return { ok: false, reason: "member-locked-out",
        locked, lockoutH: HOLLOW_WARDEN.lockoutH };}
      const created = createWardenEncounter(
        { partySize: party.members.length, healthMul });
      if (!created.ok) return created;
      const inst = { id: `party-dungeon:${++seq}`, partyId: party.id ?? null,
        members: party.members.slice(), encounter: created.encounter,
        status: "active", openedAtMs: nowMs, ccMoved: 0 };
      instances.set(inst.id, inst);
      return { ok: true, instance: snapshot(inst) };
    },
    hit({ instanceId, userId, damage, nowMs = 0 } = {}) {
      const inst = instances.get(instanceId);
      if (!inst) return { ok: false, reason: "unknown-instance" };
      if (!inst.members.includes(userId))
        {return { ok: false, reason: "not-a-party-member" };}
      const r = applyWardenHit(inst.encounter, { userId, damage });
      if (!r.ok) return r;
      if (inst.encounter.status !== "active" && inst.status === "active") {
        inst.status = inst.encounter.status;
        const until = nowMs + HOLLOW_WARDEN.lockoutH * 3600_000;
        for (const m of inst.members) lockouts.set(m, until);
        inst.lockoutUntilMs = until;
        inst.lootEligibility = { system: "SY-G08 loot (not minted here)",
          eligible: inst.members.slice(), itemsMinted: [],
          ccMoved: 0, moneyOff: true };
      }
      return { ok: true, hit: r, instance: snapshot(inst) };
    },
    lockoutFor: (userId, nowMs = 0) => ({
      locked: (lockouts.get(userId) ?? 0) > nowMs,
      untilMs: lockouts.get(userId) ?? null,
      lockoutH: HOLLOW_WARDEN.lockoutH }),
    storeKind: "in-memory TEST store; prod = dungeon-instance DB",
  };
  function snapshot(inst) {
    return { ...inst, members: inst.members.slice(),
      encounter: { ...inst.encounter } };
  }
}
