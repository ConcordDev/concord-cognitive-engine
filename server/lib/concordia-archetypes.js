
// SY-C22 enemy archetype framework (pure registry derivation).
// Archetypes derive from REAL rows in tree shapes: world_npcs rows
// carry `archetype` (concordia-npc-seeder.js / concordia-creatures.js
// compact cards carry speciesId/archetype). The registry groups
// rows by archetype and carries ONLY stats the rows themselves
// carry (hp/maxHp/level when present and finite); absent stats stay
// null with tuningPending — no invented enemy stats, ever. An
// archetype with no rows does not exist in the registry (honest
// missing). Editor placement proof labelled proof-blocked-editor.
// Behind cf.combat.archetypes (default OFF).
const STAT_FIELDS = ["hp", "maxHp", "level", "damage"];
export function buildArchetypeRegistry(rows = []) {
  const byKey = new Map();
  let skipped = 0;
  for (const row of rows) {
    const key = row?.archetype
      || (row?.speciesId ? `creature:${row.speciesId}` : null);
    if (typeof key !== "string" || key.trim() === "") { skipped += 1; continue; }
    let entry = byKey.get(key);
    if (!entry) {
      entry = { archetype: key, count: 0, ids: [],
        stats: Object.fromEntries(STAT_FIELDS.map((f) => [f, null])),
        statSources: {}, tuningPending: true };
      byKey.set(key, entry);
    }
    entry.count += 1;
    if (row.id !== undefined && row.id !== null) entry.ids.push(String(row.id));
    for (const f of STAT_FIELDS) {
      // First finite row value wins; later rows never overwrite a
      // sourced stat with a different invented-looking one silently:
      // conflicts are recorded, not resolved by fiat.
      if (Number.isFinite(row[f])) {
        if (entry.stats[f] === null) {
          entry.stats[f] = row[f]; entry.statSources[f] = "row";
        } else if (entry.stats[f] !== row[f]) {
          (entry.statConflicts ??= []).push(
            { field: f, kept: entry.stats[f], saw: row[f] });
        }
      }
    }
    entry.tuningPending = STAT_FIELDS.some((f) => entry.stats[f] === null);
  }
  return { archetypes: [...byKey.values()]
      .sort((a, b) => a.archetype < b.archetype ? -1 : 1),
    skipped, total: rows.length };
}
export function getArchetype(registry, key) {
  return registry?.archetypes?.find((a) => a.archetype === key) ?? null;
}
