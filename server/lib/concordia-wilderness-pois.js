
// CP-W26 wilderness POIs (a). No authored wilderness POI table
// exists in tree (searched) — named as the gap. Candidates derive
// deterministically from real land data: district anchors from
// CP-01 specs (authored points) plus midpoints of declared
// neighbour roads (derived-unverified candidates, name null, never
// presented as authored places). Discovered-only presentation:
// undiscovered POIs redact name/coords. Dressing asset assignment
// is licence-safe (blocked_pending excluded, licence verbatim).
// Candidate DATA only; authoring/placement is editor work.
// Behind cf.content.wildernessPois (default OFF).
import { classifyHubKitRow } from "./concordia-hubkit-families.js";
export function deriveWildernessPois(specs = [],
    { discoveredIds = [], assetRows = [] } = {}) {
  const list = Array.isArray(specs) ? specs : [];
  const byId = new Map(list.map((s) => [s.countryId, s]));
  const pois = [];
  for (const s of list)
    {for (const a of s.npcAnchors ?? []) {
      if (a.kind === "lore_anchor" && a.id === s.gate?.id) continue;
      pois.push({ poiId: `poi:anchor:${a.id}`, kind: "district-anchor",
        land: s.land ?? null, countryId: s.countryId,
        name: a.name, x: a.x, z: a.z, anchorKind: a.kind ?? null,
        provenance: "authored CP-01 npcAnchor" });
    }}
  const seenEdges = new Set();
  for (const s of list)
    {for (const r of s.neighbourRoads ?? []) {
      const key = [s.countryId, r.to].sort().join("|");
      const target = byId.get(r.to);
      if (!target || seenEdges.has(key)) continue;
      seenEdges.add(key);
      pois.push({ poiId: `poi:road-midpoint:${key}`,
        kind: "road-midpoint-candidate", land: s.land ?? null,
        countryId: s.countryId, name: null,
        x: (s.capital.x + target.capital.x) / 2,
        z: (s.capital.z + target.capital.z) / 2,
        between: [s.countryId, r.to],
        provenance: "derived midpoint of declared road; unverified candidate, not an authored place" });
    }}
  pois.sort((a, b) => a.poiId.localeCompare(b.poiId));
  // Licence-safe dressing asset: first non-blocked nature/props row.
  const safe = (Array.isArray(assetRows) ? assetRows : [])
    .map((row) => classifyHubKitRow(row))
    .filter((c) => !c.blocked
      && ["nature", "props"].includes(c.family))
    .sort((a, b) => a.stem.localeCompare(b.stem))[0] ?? null;
  const discovered = new Set(discoveredIds);
  const presented = pois.map((p) => discovered.has(p.poiId)
    ? { ...p, discovered: true,
        dressingAsset: safe ? { stem: safe.stem,
          license_class: safe.license_class } : null }
    : { poiId: p.poiId, kind: p.kind, land: p.land,
        discovered: false,
        redacted: "name/coords withheld until discovered" });
  return { pois: presented,
    counts: { total: pois.length,
      districtAnchors: pois.filter((p) => p.kind === "district-anchor").length,
      roadMidpointCandidates: pois
        .filter((p) => p.kind === "road-midpoint-candidate").length,
      discovered: presented.filter((p) => p.discovered).length },
    gaps: ["no authored wilderness POI table in tree; midpoints are derived candidates needing authoring/editor verification"],
    claim: "POI candidate data; not placed or authored POIs" };
}
