
// SY-C38 combat counts on the skill sheet. Every number derives
// from real combat event records in the SY-C21 consumed shapes
// (combat:hit {attackerId,victimId,damage}, combat:kill {victimId},
// npc:attack {npcId}); dedupe matches the SY-C21 consumer key so a
// replayed event never double-counts. Per-skill attribution happens
// only when the event itself carries skillId — otherwise the count
// lands in "unattributed", never guessed onto a skill. No derived
// ratings, no invented stats: counts and damage sums only, with the
// source event count named. Behind cf.combat.skillSheetCounts.
const KINDS = new Set(["combat:hit", "combat:kill", "npc:attack"]);
function dedupeKey(kind, p) {
  if (typeof p.eventId === "string" && p.eventId) return kind + ":" + p.eventId;
  return [kind, p.attackerId ?? p.npcId ?? "", p.victimId ?? p.targetId ?? "",
    p.damage ?? "", p.ts ?? p.tsMs ?? ""].join("|");
}
export function deriveCombatCounts(events = [], { userId = null } = {}) {
  const seen = new Set();
  const totals = { hitsDealt: 0, hitsTaken: 0, kills: 0, deaths: 0,
    npcAttacksFaced: 0, damageDealt: 0, damageTaken: 0 };
  const bySkill = {};
  let counted = 0, duplicates = 0, ignored = 0, unattributed = 0;
  for (const e of events) {
    const kind = e?.kind ?? e?.type;
    const p = e?.payload ?? e ?? {};
    if (!KINDS.has(kind)) { ignored += 1; continue; }
    const key = dedupeKey(kind, p);
    if (seen.has(key)) { duplicates += 1; continue; }
    seen.add(key); counted += 1;
    const dealt = userId !== null && p.attackerId === userId;
    const taken = userId !== null && p.victimId === userId;
    if (kind === "combat:hit") {
      if (dealt) { totals.hitsDealt += 1;
        if (Number.isFinite(p.damage)) totals.damageDealt += p.damage; }
      if (taken) { totals.hitsTaken += 1;
        if (Number.isFinite(p.damage)) totals.damageTaken += p.damage; }
      if (dealt) {
        if (typeof p.skillId === "string" && p.skillId) {
          bySkill[p.skillId] ??= { hits: 0, kills: 0, damage: 0 };
          bySkill[p.skillId].hits += 1;
          if (Number.isFinite(p.damage))
            {bySkill[p.skillId].damage += p.damage;}
        } else unattributed += 1;
      }
    } else if (kind === "combat:kill") {
      if (p.attackerId === userId && userId !== null) {
        totals.kills += 1;
        if (typeof p.skillId === "string" && p.skillId) {
          bySkill[p.skillId] ??= { hits: 0, kills: 0, damage: 0 };
          bySkill[p.skillId].kills += 1;
        } else unattributed += 1;
      }
      if (taken) totals.deaths += 1;
    } else if (kind === "npc:attack") {
      if (p.targetId === userId && userId !== null)
        {totals.npcAttacksFaced += 1;}
    }
  }
  return { userId, totals, bySkill, unattributed,
    source: { eventsSeen: events.length, counted, duplicates, ignored },
    empty: counted === 0,
    emptyReason: counted === 0 ? "no-combat-events-recorded-honest-zero" : null };
}
export function skillSheetRows(counts, skillRows = []) {
  // Rows only for skills that exist in real skill data; a counted
  // skillId with no data row is named unknown, not rendered as canon.
  const known = new Map(skillRows.filter((s) => s?.id)
    .map((s) => [s.id, s]));
  return Object.entries(counts.bySkill).map(([skillId, c]) => ({
    skillId, name: known.get(skillId)?.name ?? null,
    knownSkill: known.has(skillId), ...c }));
}
