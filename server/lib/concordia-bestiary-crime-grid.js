
// SY-C28 Crime + Grid bestiary. Entries derive ONLY from real
// rows: content/world/crime/creatures.json,
// content/world/cyber/creatures.json (The Grid), and the cyber
// bestiary.json registry (kind/habitats/power_tier preserved).
// Archetype/topology/size come from the rows verbatim; no stats
// are derived or invented. Discovered-only honesty (SY-C26
// pattern): undiscovered entries withhold name/description.
// A land with no rows is honest-empty with missing sources named
// by the caller. Game content only. Runner render
// proof-blocked-runner. Behind cf.play.bestiaryCrimeGrid (OFF).
export function buildLandBestiary({ lands = [],
    discoveredIds = [] } = {}) {
  const discovered = new Set(discoveredIds);
  const perLand = lands.map((land) => {
    const entries = new Map();
    for (const row of land.creatureRows ?? []) {
      if (!row?.id) continue;
      entries.set(row.id, { id: row.id, name: row.name ?? null,
        description: row.description ?? null,
        worldId: row.world_id ?? land.world,
        topology: row.topology_hint ?? null,
        sizeBand: row.size_band ?? null,
        archetype: row.archetype ?? row.starting_behavior ?? null,
        source: "creatures.json" });
    }
    for (const row of land.registryRows ?? []) {
      if (!row?.id || entries.has(row.id)) continue;
      entries.set(row.id, { id: row.id, name: row.name ?? null,
        description: row.lore ?? null, worldId: land.world,
        kind: row.kind ?? null, habitats: row.habitats ?? null,
        powerTier: row.power_tier ?? null,
        source: "bestiary.json-registry" });
    }
    const list = [...entries.values()]
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((e) => discovered.has(e.id)
        ? { ...e, discovered: true }
        : { id: e.id, discovered: false, name: null,
            description: null, worldId: e.worldId, source: e.source,
            redacted: "undiscovered: name/description withheld" });
    return { world: land.world, entries: list,
      honestEmpty: list.length === 0,
      missingSources: list.length ? []
        : (land.missingSources ?? ["no authored creature rows supplied"]),
      counts: { total: list.length,
        discovered: list.filter((e) => e.discovered).length,
        creatureRows: (land.creatureRows ?? []).length,
        registryRows: (land.registryRows ?? []).length } };
  });
  return { lands: perLand,
    counts: { total: perLand.reduce((n, l) => n + l.counts.total, 0),
      discovered: perLand.reduce((n, l) => n + l.counts.discovered, 0) },
    runnerRender: "proof-blocked-runner" };
}
export function crimeGridBestiary({ crimeRows = [], cyberRows = [],
    cyberRegistry = [], discoveredIds = [] } = {}) {
  return buildLandBestiary({ discoveredIds, lands: [
    { world: "crime", creatureRows: crimeRows,
      missingSources: ["content/world/crime/creatures.json (not supplied)"] },
    { world: "cyber", creatureRows: cyberRows,
      registryRows: cyberRegistry,
      missingSources: ["content/world/cyber/creatures.json + bestiary.json (not supplied)"] },
  ] });
}
