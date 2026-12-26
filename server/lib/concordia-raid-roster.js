
// CP-12 raid roster content (S23). Roster derives ONLY from the
// real authored boss registry (dungeon-instance
// DUNGEON_ENCOUNTERS via SY-C34 worldBossRegistry): 2 encounters
// (hollow_warden lockout 18h, tide_colossus 24h), neither carries
// a land (tide_colossus Q14 unassigned). No other raid is
// authored, so additional slots are honest-empty — none invented.
// No canon raid party size exists in tree: tuning-pending, caller
// supplies. CP-03 slices NOT FOUND. Behind cf.content.raidRoster.
import { worldBossRegistry }
  from "./concordia-world-boss-spawns.js";
export const RAID_TUNING = Object.freeze({
  partySize: null, tuningPending: true,
  note: "no canon raid party size in tree; Ramaj/tuning call, not defaulted here" });
export function compileRaidRoster({ targetSlots = null } = {}) {
  const bosses = worldBossRegistry();
  const raids = bosses.map((b) => ({ raidId: `raid:${b.id}`,
    bossId: b.id, name: b.name, baseHp: b.baseHp,
    phases: b.phases, lockoutH: b.lockoutH, land: b.land,
    landNote: b.landNote, partySize: null,
    partySizeBasis: "tuning-pending; no canon raid size authored",
    source: "DUNGEON_ENCOUNTERS authored encounter" }));
  const target = Number.isInteger(targetSlots) && targetSlots > 0
    ? targetSlots : null;
  const emptySlots = target === null ? []
    : Array.from({ length: Math.max(0, target - raids.length) },
        (_, i) => ({ slot: raids.length + i + 1, raidId: null,
          reason: "no authored raid encounter for this slot; none invented" }));
  return { raids, emptySlots,
    counts: { authoredRaids: raids.length,
      targetSlots: target, emptySlots: emptySlots.length,
      landAssigned: raids.filter((r) => r.land).length },
    gap: target === null ? null
      : Math.max(0, target - raids.length),
    honestEmpty: raids.length === 0,
    cp03: "missing-labelled: CP-03 Grok slices NOT FOUND (B3)",
    tuning: RAID_TUNING };
}
export function raidById(raidId, roster = compileRaidRoster()) {
  return roster.raids.find((r) => r.raidId === raidId) ?? null;
}
