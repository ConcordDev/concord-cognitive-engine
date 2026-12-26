
// CP-W14 Tunya: 12 settlement specs. Input of record: CP-01 compiled
// specs (Resources/Concordia/World/tunya/settlements.json) via
// the B11 buildLandSettlements derivation — districts from real
// npcAnchors, services only from anchor kinds actually present,
// authored NPC counts by faction_id. Expected count 12
// reconciles against the spec file or the gap is named; nothing
// is invented to reach the number. Tunya NPC rows carry faction_id for population counts. Output is SPEC
// data, not a placed scene: AR-02 culture-kit + placement is
// editor work (proof-blocked-editor). Behind cf.content.tunyaSettlements (OFF).
import { buildLandSettlements }
  from "./concordia-ruins-settlements.js";
export const TUNYA_EXPECTED = 12;
export function tunyaSettlements(specs, npcs = []) {
  const out = buildLandSettlements(specs,
    { land: "tunya", expectedCount: 12, npcs });
  return { ...out, editorDep: "AR-02 culture-kit + placement proof-blocked-editor",
    claim: "settlement spec data; not a placed scene" };
}
