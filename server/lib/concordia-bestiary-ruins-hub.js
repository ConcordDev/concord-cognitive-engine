
// SY-C26 Ruins + Hub fauna bestiary (expanded). Entries derive
// from real rows only: sovereign-ruins and concordia-hub
// creatures.json plus the BIOME_SPECIES flavor roster for those
// universes (archive_owl, wraith_deer). Discovered-only honesty:
// an undiscovered entry shows neither name nor description —
// only that an entry exists — and counts state known/total.
// Runner render proof-blocked-runner. Behind
// cf.play.bestiaryRuinsHub (default OFF).
import { speciesForBiome } from "./ecosystem/loot-tables.js";
export function buildBestiary({ creatureRows = [], universes = [],
  discoveredIds = [] } = {}) {
  const discovered = new Set(discoveredIds);
  const entries = new Map();
  for (const row of creatureRows ?? []) {
    if (!row?.id) continue;
    entries.set(row.id, { id: row.id, name: row.name ?? null,
      description: row.description ?? null,
      worldId: row.world_id ?? null,
      topology: row.topology_hint ?? null, source: "creatures.json" });
  }
  for (const universe of universes) {
    for (const biome of ["plains", "forest", "highland", "mountain",
        "arid", "water"]) {
      for (const s of speciesForBiome(universe, biome)) {
        if (!entries.has(s.id))
          {entries.set(s.id, { id: s.id, name: null, description: null,
            worldId: universe, topology: s.topology ?? null,
            lifestyle: s.lifestyle ?? null, source: "biome-roster",
            nameNote: "roster carries species id only; display name not invented" });}
      }
    }
  }
  const list = [...entries.values()]
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((e) => discovered.has(e.id)
      ? { ...e, discovered: true }
      : { id: e.id, discovered: false, name: null, description: null,
          worldId: e.worldId, source: e.source,
          redacted: "undiscovered: name/description withheld" });
  return { entries: list,
    counts: { total: list.length,
      discovered: list.filter((e) => e.discovered).length,
      undiscovered: list.filter((e) => !e.discovered).length },
    unknownDiscoveredIds: [...discovered]
      .filter((id) => !entries.has(id)),
    honestEmpty: list.length === 0,
    runnerRender: "proof-blocked-runner" };
}
export function ruinsHubBestiary({ creatureRows = [],
  discoveredIds = [] } = {}) {
  const rows = (creatureRows ?? []).filter((r) =>
    ["sovereign-ruins", "concordia-hub"].includes(r?.world_id));
  return buildBestiary({ creatureRows: rows,
    universes: ["sovereign_ruins", "concordia_hub"], discoveredIds });
}
