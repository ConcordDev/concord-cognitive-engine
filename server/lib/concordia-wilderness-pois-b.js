
// CP-W27 wilderness POIs (b). Extends the CP-W26 (a) derivation
// (ruins-proven) across the other lands: per land, authored
// district anchors (real CP-01 npcAnchors) are kept distinct from
// derived-unverified road-midpoint candidates (name null, never
// presented as authored places). Deterministic (same specs ->
// same POIs), discovered-only presentation, licence-safe dressing
// via the (a) builder. No authored wilderness POI table exists in
// tree — named; authoring/placement is editor work.
// Behind cf.content.wildernessPoisB (default OFF).
import { deriveWildernessPois }
  from "./concordia-wilderness-pois.js";
export function wildernessPoisByLand(landDocs = [],
    { discoveredIds = [], assetRows = [] } = {}) {
  const perLand = (Array.isArray(landDocs) ? landDocs : [])
    .map((doc) => {
      const out = deriveWildernessPois(doc?.settlements ?? [],
        { discoveredIds, assetRows });
      return { land: doc?.land ?? null, pois: out.pois,
        counts: out.counts,
        authoredAnchors: out.counts.districtAnchors,
        derivedUnverified: out.counts.roadMidpointCandidates,
        honestEmpty: out.counts.total === 0 };
    })
    .sort((a, b) => String(a.land).localeCompare(String(b.land)));
  const sum = (k) => perLand.reduce((n, l) => n + l.counts[k], 0);
  return { perLand,
    counts: { lands: perLand.length, total: sum("total"),
      authoredAnchors: sum("districtAnchors"),
      derivedUnverified: sum("roadMidpointCandidates"),
      discovered: sum("discovered"),
      reconciles: sum("total") === sum("districtAnchors")
        + sum("roadMidpointCandidates") },
    gaps: ["no authored wilderness POI table in tree; midpoints are derived candidates needing authoring/editor verification"],
    placement: "proof-blocked-editor",
    claim: "POI candidate data; not placed or authored POIs" };
}
