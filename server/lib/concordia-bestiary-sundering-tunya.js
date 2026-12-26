
// SY-C27 Sundering + Tunya bestiary. Tunya derives from the real
// content/world/tunya/bestiary.json fauna registry (id/kind/
// origin/uses/habitat; l/v/m/s prefix system preserved as data)
// plus the tunya biome roster, with SY-C26 discovered-only
// redaction. Sundering: no content/world/sundering directory, no
// creatures.json, and no BIOME_SPECIES entry exists in tree —
// its bestiary is an honest empty with the missing sources named,
// never invented fauna. Editor presentation proof-blocked-editor.
// Behind cf.play.bestiarySunderingTunya (default OFF).
import { speciesForBiome } from "./ecosystem/loot-tables.js";
export function tunyaBestiary({ bestiary = null,
  discoveredIds = [] } = {}) {
  const fauna = Array.isArray(bestiary?.fauna) ? bestiary.fauna : [];
  const discovered = new Set(discoveredIds);
  const entries = new Map();
  for (const f of fauna) {
    if (!f?.id) continue;
    entries.set(f.id, { id: f.id, kind: f.kind ?? null,
      origin: f.origin ?? null, uses: f.uses ?? null,
      habitat: f.habitat ?? null, source: "tunya-bestiary.json" });
  }
  for (const biome of ["plains", "forest", "highland", "arid"])
    {for (const s of speciesForBiome("tunya", biome))
      {if (!entries.has(s.id))
        {entries.set(s.id, { id: s.id, kind: null, origin: null,
          lifestyle: s.lifestyle ?? null, source: "biome-roster" });}}}
  const list = [...entries.values()]
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((e) => discovered.has(e.id)
      ? { ...e, discovered: true }
      : { id: e.id, discovered: false, kind: null, origin: null,
          source: e.source,
          redacted: "undiscovered: detail withheld" });
  return { world: "tunya", entries: list,
    prefixSystem: bestiary?.prefix_system ?? null,
    counts: { total: list.length, registryFauna: fauna.length,
      discovered: list.filter((e) => e.discovered).length },
    honestEmpty: list.length === 0,
    editorPresentation: "proof-blocked-editor" };
}
export function sunderingBestiary() {
  return { world: "sundering", entries: [],
    counts: { total: 0, discovered: 0 }, honestEmpty: true,
    missingSources: ["content/world/sundering/ (absent)",
      "sundering creatures.json (absent)",
      "BIOME_SPECIES sundering entry (absent)"],
    note: "no authored Sundering fauna in tree; none invented",
    editorPresentation: "proof-blocked-editor" };
}
