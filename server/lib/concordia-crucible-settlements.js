
// CP-W19 The Crucible: 6 settlement specs. Input of record:
// CP-01 specs (Resources/Concordia/World/lattice-crucible/settlements.json)
// via buildLandSettlements — districts from real npcAnchors,
// services only from anchor kinds present, NPC counts by
// faction_id. Expected 6 reconciles or the gap is named;
// none invented. SPEC data, not a placed scene: AR-09 culture-kit
// + placement proof-blocked-editor. Behind cf.content.crucibleSettlements (default OFF).
import { buildLandSettlements }
  from "./concordia-ruins-settlements.js";

export const EXPECTED = 6;
export const LAND = "lattice-crucible";
export function settlements(specs, npcs = []) {
  const out = buildLandSettlements(specs,
    { land: LAND, expectedCount: EXPECTED, npcs });
  return { ...out, displayName: "The Crucible",
    editorDep: "AR-09 culture-kit + placement proof-blocked-editor",
    claim: "settlement spec data; not a placed scene" };
}
