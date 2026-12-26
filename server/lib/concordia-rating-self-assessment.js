
// MA-09 rating self-assessment. Derived from the REAL mature
// systems inventory in tree (caller supplies which systems are
// present, verified against files in the pin): descriptors are
// emitted only for systems that exist, each citing its source
// lib. This is a self-assessment worksheet, NOT a rating: no
// ESRB/PEGI/etc. rating is claimed or implied (ratingClaimed
// null). Gore default is off (MA-01, Q11 pending). MA-04 editor
// work is Ramaj's seat, labelled. Behind
// cf.mature.ratingSelfAssessment (default OFF).
export const MATURE_SYSTEMS = Object.freeze([
  { id: "mature-settings", source: "server/lib/concordia-mature.js",
    descriptor: "age-gated mature settings; gore default off (Q11 pending)" },
  { id: "wound-states", source: "server/lib/concordia-wound-states.js",
    descriptor: "wound-state presentation (gore-gated)" },
  { id: "creature-gore", source: "server/lib/concordia-creature-gore.js",
    descriptor: "creature gore presentation (gore-gated, default off)" },
  { id: "social-safety", source: "server/lib/concordia-social-safety.js",
    descriptor: "social safety controls for player interaction" },
  { id: "mature-notice", source: "server/lib/concordia-mature-notice.js",
    descriptor: "mature-content notice surface" },
  { id: "court-hub-gore-guard",
    source: "server/lib/concordia-court-hub-gore-guard.js",
    descriptor: "gore suppressed in court/hub contexts" },
  { id: "crime-systems", source: "server/lib/concordia-crime-heat.js",
    descriptor: "fictional crime/heat game systems (no real-world instruction)" },
  { id: "black-market-fiction",
    source: "server/lib/black-market.js",
    descriptor: "fictional NPC-traffic black market; user traffic refused" } ]);
export function ratingSelfAssessment({ presentSystemIds = [],
    goreDefault = "off" } = {}) {
  const present = new Set(presentSystemIds);
  const rows = MATURE_SYSTEMS.map((s) => ({ ...s,
    present: present.has(s.id) }));
  const descriptors = rows.filter((r) => r.present)
    .map((r) => ({ system: r.id, descriptor: r.descriptor,
      source: r.source }));
  return { kind: "self-assessment-worksheet",
    ratingClaimed: null,
    ratingNote: "no ESRB/PEGI or other rating claimed, submitted, or implied",
    goreDefault, goreOff: goreDefault === "off",
    descriptors, systems: rows,
    counts: { inventoried: rows.length,
      present: descriptors.length,
      absent: rows.length - descriptors.length },
    absentNamed: rows.filter((r) => !r.present).map((r) => r.id),
    editor: "MA-04 editor work (Ramaj seat) labelled, not claimed",
    gates: ["Q11 gore default undecided; safest off applied"] };
}
