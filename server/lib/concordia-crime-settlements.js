
// CP-W15 Crime World: 7 settlement specs. Input of record: CP-01 compiled
// specs (Resources/Concordia/World/crime/settlements.json) via
// the B11 buildLandSettlements derivation — districts from real
// npcAnchors, services only from anchor kinds actually present,
// authored NPC counts by faction_id. Expected count 7
// reconciles against the spec file or the gap is named; nothing
// is invented to reach the number. crime content is game systems/spec data only; no real-world instructions anywhere in this module. Output is SPEC
// data, not a placed scene: AR-05 culture-kit + placement is
// editor work (proof-blocked-editor). Behind cf.content.crimeSettlements (OFF).
import { buildLandSettlements }
  from "./concordia-ruins-settlements.js";
export const CRIME_EXPECTED = 7;
export function crimeSettlements(specs, npcs = []) {
  const out = buildLandSettlements(specs,
    { land: "crime", expectedCount: 7, npcs });
  return { ...out, editorDep: "AR-05 culture-kit + placement proof-blocked-editor",
    claim: "settlement spec data; not a placed scene" };
}
