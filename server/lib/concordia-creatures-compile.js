
// CP-05 creatures/bosses -> creatures.json + spawn tables.
// Compile is deterministic (sorted by world then id) over real
// content/world/*/creatures.json rows; spawn tables derive from
// the real BIOME_SPECIES roster via speciesForBiome. Duplicate
// ids and missing fields are named. Boss classification: no row
// carries a boss flag (counted in pin) and the 5 Meshy bosses are
// licence-blocked (CP-07), so bosses compile as an honest empty
// with the reason — none invented. CP-03 slices missing-labelled.
// Behind cf.content.creaturesCompile (default OFF).
import { speciesForBiome, BIOME_SPECIES }
  from "./ecosystem/loot-tables.js";
const REQUIRED = ["id", "name", "world_id", "topology_hint"];
export function compileCreatures(rows = []) {
  const list = Array.isArray(rows) ? rows : [];
  const seen = new Set(), duplicates = [], problems = [];
  for (const row of list) {
    if (row?.id && seen.has(row.id)) duplicates.push(row.id);
    if (row?.id) seen.add(row.id);
    for (const f of REQUIRED)
      {if (!row?.[f]) {problems.push({ id: row?.id ?? null,
        missingField: f });}}
  }
  const creatures = [...list]
    .filter((r) => r?.id && r?.world_id)
    .sort((a, b) => a.world_id < b.world_id ? -1
      : a.world_id > b.world_id ? 1 : a.id < b.id ? -1 : 1)
    .map((r) => ({ id: r.id, name: r.name ?? null,
      worldId: r.world_id, topology: r.topology_hint ?? null,
      sizeBand: r.size_band ?? null,
      startingBehavior: r.starting_behavior ?? null,
      boss: r.boss === true ? true : null }));
  const byWorld = {};
  for (const c of creatures)
    {byWorld[c.worldId] = (byWorld[c.worldId] ?? 0) + 1;}
  return { creatures, byWorld, duplicates, problems,
    bosses: creatures.filter((c) => c.boss === true),
    bossNote: "no authored boss flag in creatures.json rows; 5 Meshy bosses licence-blocked (CP-07); none invented",
    counts: { rows: list.length, compiled: creatures.length,
      worlds: Object.keys(byWorld).length,
      duplicates: duplicates.length, problems: problems.length },
    cp03: "missing-labelled: CP-03 Grok slices NOT FOUND (B3)",
    honestEmpty: list.length === 0 };
}
export function buildSpawnTables() {
  const tables = {};
  for (const universe of Object.keys(BIOME_SPECIES).sort()) {
    tables[universe] = {};
    for (const biome of Object.keys(BIOME_SPECIES[universe]).sort()) {
      tables[universe][biome] = speciesForBiome(universe, biome)
        .map((s) => ({ speciesId: s.id, target: s.target ?? null,
          lifestyle: s.lifestyle ?? null }))
        .sort((a, b) => (a.speciesId < b.speciesId ? -1 : 1));
    }
  }
  const universes = Object.keys(tables);
  return { tables, universes,
    missingUniverses: ["sundering"].filter((u) => !universes.includes(u)),
    note: "spawn targets are authored roster values; sundering has no BIOME_SPECIES entry, named missing" };
}
