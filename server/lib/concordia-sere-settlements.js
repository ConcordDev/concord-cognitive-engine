
// CP-W20 Sere: 11 settlement specs. Input of record:
// CP-01 specs (Resources/Concordia/World/sere/settlements.json)
// via buildLandSettlements — districts from real npcAnchors,
// services only from anchor kinds present, NPC counts by
// faction_id. Expected 11 reconciles or the gap is named;
// none invented. SPEC data, not a placed scene: AR-10 culture-kit
// + placement proof-blocked-editor. Behind cf.content.sereSettlements (default OFF).
import { buildLandSettlements }
  from "./concordia-ruins-settlements.js";
// Sere entry stays WF-12 waystone-gated: sereEntryCheck delegates
// to the real gate transition; attunement is caller-supplied
// evidence, never assumed or granted here. meta.json world_name
// "Corrupt Earth" (satire frame) vs land title "Sere" named.
import { createGateTransition }
  from "./concordia-gate-transition.js";
export const SERE_CANON = Object.freeze({ folder: "sere",
  title: "Sere", metaWorldName: "Corrupt Earth",
  gate: "WF-12 waystone attunement required" });
export function sereEntryCheck({ waystoneAttuned = false } = {}) {
  const gate = createGateTransition();
  const r = gate.begin({ toWorld: "sere", waystoneAttuned });
  return { ...r, destination: gate.destination,
    attunementAssumed: false,
    note: r.ok ? "WF-12 gate validating; load is editor/runner work"
      : "refused at WF-12 gate; attunement never assumed" };
}

export const EXPECTED = 11;
export const LAND = "sere";
export function settlements(specs, npcs = []) {
  const out = buildLandSettlements(specs,
    { land: LAND, expectedCount: EXPECTED, npcs });
  return { ...out, displayName: "Sere",
    editorDep: "AR-10 culture-kit + placement proof-blocked-editor",
    claim: "settlement spec data; not a placed scene" };
}
