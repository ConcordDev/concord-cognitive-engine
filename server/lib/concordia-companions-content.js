
// CP-11 companions content (S22). A companion exists ONLY if a
// real authored NPC/creature row carries an explicit companion
// marker (companion===true, recruitable===true, or a non-empty
// companion_role). Census 2026-12-24: 137 NPC rows + 32 creature
// rows, ZERO markers — registry is honest-empty; archetypes
// (warrior/healer/...) are counted, never promoted to companions.
// Dialogue linkage derives from real quest data (quest_hooks on
// NPC rows, AD-A21 panels). CP-03 Grok slices NOT FOUND (B3):
// labelled missing, nothing generated to fill them.
// Behind cf.content.companionsContent (default OFF).
const MARKERS = ["companion", "recruitable", "companion_role"];
export function companionMarker(row) {
  if (!row || typeof row !== "object") return null;
  if (row.companion === true) return "companion";
  if (row.recruitable === true) return "recruitable";
  if (typeof row.companion_role === "string" && row.companion_role)
    {return "companion_role";}
  return null;
}
export function compileCompanionRegistry({ npcs = [],
    creatures = [], quests = [] } = {}) {
  const npcRows = (Array.isArray(npcs) ? npcs : []).filter((r) => r?.id);
  const creatureRows = (Array.isArray(creatures) ? creatures : [])
    .filter((r) => r?.id);
  const questIds = new Set((Array.isArray(quests) ? quests : [])
    .filter((q) => q?.id).map((q) => q.id));
  const archetypes = {};
  for (const r of npcRows)
    {if (r.archetype) {archetypes[r.archetype] =
      (archetypes[r.archetype] ?? 0) + 1;}}
  const companions = [], seen = new Set(), duplicates = [];
  for (const [kind, rows] of [["npc", npcRows],
      ["creature", creatureRows]]) {
    for (const row of rows) {
      const marker = companionMarker(row);
      if (!marker) continue;
      if (seen.has(row.id)) { duplicates.push(row.id); continue; }
      seen.add(row.id);
      const hooks = Array.isArray(row.quest_hooks)
        ? row.quest_hooks.filter((h) => typeof h === "string") : [];
      companions.push({ id: row.id, name: row.name ?? null, kind,
        worldId: row.world_id ?? null, marker,
        role: row.companion_role ?? null,
        dialogue: { questHooks: hooks,
          hooksResolvingToQuests: hooks.filter((h) => questIds.has(h)),
          panelSource: "AD-A21 buildDialoguePanel over authored quests" } });
    }
  }
  companions.sort((a, b) => a.id.localeCompare(b.id));
  return { companions, duplicates,
    census: { npcRows: npcRows.length,
      creatureRows: creatureRows.length,
      questRows: questIds.size, archetypes,
      archetypeNote: "counted only; no archetype is promoted to companion without an explicit marker" },
    counts: { companions: companions.length,
      duplicates: duplicates.length },
    honestEmpty: companions.length === 0,
    emptyReason: companions.length === 0
      ? "no authored NPC/creature row carries a companion marker; none invented" : null,
    cp03: "missing-labelled: CP-03 Grok slices NOT FOUND (B3); companion content slices absent",
    authoredFieldsNeeded: MARKERS };
}
