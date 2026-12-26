
// AD-A32 progression slot (Play check). Slot model over real
// progression: level derives from accumulated exp via
// skill-progression.js computeLevelFromExperience
// (level = 1 + sqrt(exp/C), C env-tunable default 2) — a stored
// level claim is never trusted over the derivation. Slots exist
// only for skill ids present in real skill data (content/skills
// .json rows); unknown skill = refused, not a fabricated slot.
// Exp-to-next-integer-level inverts the same curve:
// exp(level) = C*(level-1)^2. C is read the same way the source
// reads it (CONCORD_XP_CURVE_C env, default 2) so derivation and
// inversion cannot drift apart. Play-surface look is
// proof-blocked-editor, labelled. Behind cf.play.progressionSlot.
import { computeLevelFromExperience, EXPERIENCE_RATES }
  from "./skill-progression.js";
const CURVE_C = Number(process.env.CONCORD_XP_CURVE_C) || 2;
export function expForLevel(level) {
  return CURVE_C * Math.pow(Math.max(1, level) - 1, 2);
}
export function progressionSlot(skillRow, { totalExp = 0 } = {}) {
  if (!skillRow?.id)
    {return { ok: false, reason: "unknown-skill-no-slot" };}
  if (!Number.isFinite(totalExp) || totalExp < 0)
    {return { ok: false, reason: "invalid-exp" };}
  const levelFloat = computeLevelFromExperience(totalExp);
  const level = Math.floor(levelFloat);
  const nextLevelExp = expForLevel(level + 1);
  return { ok: true, slot: { skillId: skillRow.id,
    name: skillRow.name ?? null, resource: skillRow.resource_bar ?? null,
    totalExp, level, levelFloat,
    expToNextLevel: Math.max(0, nextLevelExp - totalExp),
    progressToNext: nextLevelExp > expForLevel(level)
      ? (totalExp - expForLevel(level))
        / (nextLevelExp - expForLevel(level)) : 0,
    rates: EXPERIENCE_RATES,
    playSurface: "proof-blocked-editor" } };
}
export function progressionSlots(skillRows = [], expBySkill = {}) {
  const slots = [], refused = [];
  for (const row of skillRows) {
    const r = progressionSlot(row,
      { totalExp: expBySkill[row?.id] ?? 0 });
    if (r.ok) slots.push(r.slot); else refused.push(row?.id ?? null);
  }
  // Exp recorded for a skill with no data row is named, not slotted.
  const known = new Set(skillRows.map((r) => r?.id));
  const orphanExp = Object.keys(expBySkill).filter((id) => !known.has(id));
  return { slots, refused, orphanExp,
    empty: slots.length === 0,
    emptyReason: slots.length === 0
      ? "no-skill-data-rows-honest-empty" : null };
}
