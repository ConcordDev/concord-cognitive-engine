
// CP-W17 The Frontier: 6 settlement specs. Input of record:
// CP-01 specs (Resources/Concordia/World/concord-link-frontier/settlements.json)
// via buildLandSettlements — districts from real npcAnchors,
// services only from anchor kinds present, NPC counts by
// faction_id. Expected 6 reconciles or the gap is named;
// none invented. SPEC data, not a placed scene: AR-07 culture-kit
// + placement proof-blocked-editor. Behind cf.content.frontierSettlements (default OFF).
import { buildLandSettlements }
  from "./concordia-ruins-settlements.js";

export const EXPECTED = 6;
export const LAND = "concord-link-frontier";
export function settlements(specs, npcs = []) {
  const out = buildLandSettlements(specs,
    { land: LAND, expectedCount: EXPECTED, npcs });
  return { ...out, displayName: "The Frontier",
    editorDep: "AR-07 culture-kit + placement proof-blocked-editor",
    claim: "settlement spec data; not a placed scene" };
}
