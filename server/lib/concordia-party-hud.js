
// MU-M07 party HUD. Vitals derive ONLY from server hp records
// supplied per member, through the real deriveVitals
// (concordia-vitals.js). Missing server hp => hp/maxHp/bar all
// null (honest unknown, never rendered full). Down derives
// from server hp <= 0 only. No member is invented: HUD rows =
// party.members exactly. Behind cf.ui.partyHud (default OFF).
import { deriveVitals } from "./concordia-vitals.js";
export function derivePartyHud({ party, vitalsByUser = {} } = {}) {
  if (!party || !Array.isArray(party.members))
    {return { ok: false, reason: "party-required", rows: [] };}
  const rows = party.members.map((userId) => {
    const v = vitalsByUser[userId];
    if (!v || !Number.isFinite(v.hp) || !Number.isFinite(v.maxHp)
        || v.maxHp <= 0)
      {return { userId, leader: userId === party.leaderId,
        hp: null, maxHp: null, barFraction: null, down: null,
        note: "server vitals missing; not estimated" };}
    const d = deriveVitals({ hp: v.hp, maxHp: v.maxHp,
      stamina: v.stamina && Number.isFinite(v.stamina.value) ? v.stamina : null });
    return { userId, leader: userId === party.leaderId,
      hp: v.hp, maxHp: v.maxHp,
      barFraction: Math.max(0, Math.min(1, v.hp / v.maxHp)),
      down: v.hp <= 0, vitals: d };
  });
  return { ok: true, partyId: party.id ?? null, rows,
    source: "server hp records only" };
}
