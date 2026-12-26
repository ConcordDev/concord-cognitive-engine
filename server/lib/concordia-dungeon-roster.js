
// AD-03 dungeon roster (~35 target). Compile over the REAL
// authored encounters (DUNGEON_ENCOUNTERS: hollow_warden,
// tide_colossus) and the AD-A29 per-land registry. Neither
// encounter carries a land field, so every land list is
// honest-empty and both encounters are named unassigned.
// Reconciliation vs the ~35 plan target: authored 2, gap 33 —
// the gap is named, never filled with invented dungeons.
// Behind cf.play.dungeonRoster (default OFF).
import { DUNGEON_ENCOUNTERS } from "./dungeon-instance.js";
import { landDungeonRegistry } from "./concordia-dungeon-hold.js";
export const DUNGEON_TARGET = 35; // plan "~35", approximate
export function compileDungeonRoster({ landIds = [],
    target = DUNGEON_TARGET } = {}) {
  const encounters = Object.values(DUNGEON_ENCOUNTERS);
  const dungeons = encounters.map((e) => ({ dungeonId: e.id,
    name: e.name, baseHp: e.baseHp,
    phases: e.phases.map((p) => p.name), lockoutH: e.lockoutH,
    land: e.land ?? null,
    landNote: e.land ? null
      : "no land field authored; unassigned, not placed by guess",
    source: "DUNGEON_ENCOUNTERS authored encounter" }))
    .sort((a, b) => a.dungeonId.localeCompare(b.dungeonId));
  const perLand = landDungeonRegistry(landIds);
  const gap = Math.max(0, target - dungeons.length);
  return { dungeons, perLand: perLand.lands,
    unassigned: perLand.unassignedEncounters,
    reconciliation: { target, targetBasis: "plan AD-03 '~35' (approximate)",
      authored: dungeons.length, gap,
      reconciles: dungeons.length + gap === target,
      gapNote: gap > 0
        ? `${gap} dungeons short of ~35 target; authoring owed, none invented`
        : "target met by authored encounters" },
    counts: { authored: dungeons.length,
      lands: perLand.counts.lands,
      landsWithDungeons: perLand.counts.landsWithDungeons,
      unassigned: perLand.unassignedEncounters.length },
    honestEmpty: dungeons.length === 0 };
}
