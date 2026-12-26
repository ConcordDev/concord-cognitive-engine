
// CP-W18 The Permanent Dawn: 7 settlement specs. Input of record:
// CP-01 specs (Resources/Concordia/World/superhero/settlements.json)
// via buildLandSettlements — districts from real npcAnchors,
// services only from anchor kinds present, NPC counts by
// faction_id. Expected 7 reconciles or the gap is named;
// none invented. SPEC data, not a placed scene: AR-08 culture-kit
// + placement proof-blocked-editor. Behind cf.content.dawnSettlements (default OFF).
import { buildLandSettlements }
  from "./concordia-ruins-settlements.js";
// Canon recheck (corrects B12 SY-C29 "Dawn absent"): Dawn IS the
// superhero land — concordia-kingdom-snapshot maps folder
// superhero -> title "The Permanent Dawn" + Ring gate "Refusal of
// the Win"; CP-01 superhero specs carry 7, matching this ticket.
// meta.json world_name "The Superhero City" is the in-world city
// name, named here as the discrepancy, not silently merged.
export const DAWN_CANON = Object.freeze({
  folder: "superhero", title: "The Permanent Dawn",
  metaWorldName: "The Superhero City",
  evidence: "concordia-kingdom-snapshot.js superhero title + RING_GATES entry; CP-01 superhero count 7",
  corrects: "B12 SY-C29 dawn-absent honest-empty (folder-name search only)" });

export const EXPECTED = 7;
export const LAND = "superhero";
export function settlements(specs, npcs = []) {
  const out = buildLandSettlements(specs,
    { land: LAND, expectedCount: EXPECTED, npcs });
  return { ...out, displayName: "The Permanent Dawn",
    editorDep: "AR-08 culture-kit + placement proof-blocked-editor",
    claim: "settlement spec data; not a placed scene" };
}
