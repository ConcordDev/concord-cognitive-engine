
// AD-A31 skill sheet upgrade. Composition only: progression from
// AD-A32 progressionSlots (level derived from exp via the real
// curve, stored level never trusted), combat counts from SY-C38
// deriveCombatCounts/skillSheetRows (event-derived, unattributed
// named). Skills exist only where real skill rows exist; exp or
// counts for unknown skills are named, not rendered as canon.
// Sheet look is editor work, proof-blocked-editor labelled.
// Behind cf.play.skillSheet (default OFF).
import { progressionSlots } from "./concordia-progression-slot.js";
import { deriveCombatCounts, skillSheetRows }
  from "./concordia-skill-sheet-counts.js";
export function buildSkillSheet({ skillRows = [], expBySkill = {},
  combatEvents = [], userId = null } = {}) {
  const prog = progressionSlots(skillRows, expBySkill);
  const counts = deriveCombatCounts(combatEvents, { userId });
  const countRows = skillSheetRows(counts, skillRows);
  const countBySkill = new Map(countRows.map((r) => [r.skillId, r]));
  const rows = prog.slots.map((slot) => {
    const c = countBySkill.get(slot.skillId);
    return { skillId: slot.skillId, name: slot.name,
      level: slot.level, totalExp: slot.totalExp,
      expToNextLevel: slot.expToNextLevel,
      progressToNext: slot.progressToNext,
      combat: c ? { hits: c.hits, kills: c.kills, damage: c.damage }
        : { hits: 0, kills: 0, damage: 0 },
      combatRecorded: Boolean(c) };
  }).sort((a, b) => b.level - a.level
    || a.skillId.localeCompare(b.skillId));
  return { rows, totals: counts.totals,
    unattributed: counts.unattributed ?? null,
    orphanExp: prog.orphanExp,
    unknownCountSkills: countRows.filter((r) => !r.knownSkill)
      .map((r) => r.skillId),
    empty: rows.length === 0,
    emptyReason: rows.length === 0
      ? "no-skill-data-rows-honest-empty" : null,
    lookProof: "proof-blocked-editor (skill sheet look)" };
}
