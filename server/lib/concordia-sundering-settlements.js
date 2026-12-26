
// CP-W13 The Sundering: 8 settlements. Canon mapping (kingdom
// snapshot): The Sundering is the fantasy land folder. Specs are the
// CP-01 compiled fantasy settlements.json (count 8). Fauna scope is
// stated exactly: authored fantasy creatures.json rows exist and are
// counted from input; there is NO content/world/sundering directory
// and NO BIOME_SPECIES "sundering" entry (B10 SY-C27), so sundering-
// keyed spawn/bestiary content is honest-empty and named — no fauna
// invented to fill it. Spec DATA only, not a placed scene.
// Behind cf.content.sunderingSettlements (default OFF).
import { buildLandSettlements } from "./concordia-ruins-settlements.js";
export const SUNDERING_LAND_FOLDER = "fantasy";
export function sunderingSettlements(specs, npcs, creatures = []) {
  const base = buildLandSettlements(specs,
    { land: SUNDERING_LAND_FOLDER, expectedCount: 8, npcs });
  const fauna = (Array.isArray(creatures) ? creatures : [])
    .filter((c) => c?.id)
    .map((c) => ({ id: c.id, worldId: c.world_id ?? null,
      topology: c.topology_hint ?? null }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return { ...base, title: "The Sundering",
    fauna: { authoredFantasyCreatures: fauna,
      authoredCount: fauna.length,
      sunderingKeyedSources: [],
      missingSources: ["content/world/sundering/ (absent)",
        "BIOME_SPECIES sundering entry (absent)",
        "sundering creatures.json (absent)"],
      note: "fantasy-keyed fauna counted as authored; sundering-keyed spawn/bestiary honest-empty, none invented" },
    placement: "proof-blocked-runner" };
}
