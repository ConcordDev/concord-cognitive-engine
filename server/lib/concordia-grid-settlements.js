
// CP-W16 The Grid: 7 settlement specs. The Grid is the cyber
// land (content/world/cyber/meta.json world_name "The Grid").
// Input of record: CP-01 specs (Resources/Concordia/World/cyber/
// settlements.json) via the B11 buildLandSettlements derivation —
// districts from real npcAnchors, services only from anchor kinds
// present, NPC counts by faction_id. Expected 7 reconciles or
// the gap is named; none invented. SPEC data, not a placed
// scene: AR-06 culture-kit + placement proof-blocked-editor.
// Behind cf.content.gridSettlements (default OFF).
import { buildLandSettlements }
  from "./concordia-ruins-settlements.js";
export const GRID_EXPECTED = 7;
export const GRID_LAND = "cyber";
export function gridSettlements(specs, npcs = []) {
  const out = buildLandSettlements(specs,
    { land: GRID_LAND, expectedCount: GRID_EXPECTED, npcs });
  return { ...out, displayName: "The Grid",
    editorDep: "AR-06 culture-kit + placement proof-blocked-editor",
    claim: "settlement spec data; not a placed scene" };
}
