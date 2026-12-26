
// WF-W02 Hub metro derived from the server layout of record:
// content/world/concordia-hub/city-layout.json (6 districts,
// 60 buildings, 3 landing pads; mirrored into Unity Canon, pinned
// byte-identical by server/tests/unity-canon-hub-layout.test.js).
// Derivation only: district centroids + counts from real building
// positions, district graph = each district linked to its two
// nearest district centroids (deterministic, symmetric closure).
// No scene is built here; world-cell placement is WF-02 editor
// work, proof-blocked-editor. Behind cf.hub.metro (default OFF).
export function deriveMetro(layout) {
  const concepts = layout?.conceptsByDistrict || {};
  const buildings = Array.isArray(layout?.buildings) ? layout.buildings : [];
  const districts = Object.keys(concepts).sort().map((id) => {
    const mine = buildings.filter((b) => b.district_id === id);
    const centroid = mine.length ? {
      x: mine.reduce((s, b) => s + b.position.x, 0) / mine.length,
      z: mine.reduce((s, b) => s + b.position.z, 0) / mine.length,
    } : null; // honest null: district with no buildings has no centroid
    return { id, concept: concepts[id], buildingCount: mine.length,
      buildingIds: mine.map((b) => b.id).sort(), centroid };
  });
  const edges = new Map();
  const placed = districts.filter((d) => d.centroid);
  for (const d of placed) {
    const near = placed.filter((o) => o.id !== d.id)
      .map((o) => ({ id: o.id, distM: Math.hypot(
        o.centroid.x - d.centroid.x, o.centroid.z - d.centroid.z) }))
      .sort((a, b) => a.distM - b.distM || a.id.localeCompare(b.id))
      .slice(0, 2);
    for (const n of near) {
      const key = [d.id, n.id].sort().join("|");
      if (!edges.has(key)) {edges.set(key,
        { a: key.split("|")[0], b: key.split("|")[1], distM: n.distM,
          derivation: "district-centroid nearest-neighbour (table, not a built road)" });}
    }
  }
  return { worldId: layout?.worldId ?? null, districts,
    edges: [...edges.values()].sort((x, y) =>
      (x.a + x.b).localeCompare(y.a + y.b)),
    landingPads: (layout?.landingPads || []).map((p) => ({
      id: p.id, district_id: p.district_id, position: p.position,
      radius_m: p.radius_m })),
    counts: { districts: districts.length, buildings: buildings.length,
      landingPads: (layout?.landingPads || []).length },
    editorProof: "proof-blocked-editor (WF-02 world-cells); no scene built" };
}
export function validateMetro(layout, metro) {
  const errors = [];
  const districtIds = new Set(metro.districts.map((d) => d.id));
  for (const b of layout.buildings || []) {
    if (!districtIds.has(b.district_id))
      {errors.push(`building ${b.id} district ${b.district_id} unknown`);}
    if (!Number.isFinite(b.position?.x) || !Number.isFinite(b.position?.z))
      {errors.push(`building ${b.id} position not finite`);}
  }
  const counted = metro.districts.reduce((s, d) => s + d.buildingCount, 0);
  if (counted !== (layout.buildings || []).length)
    {errors.push(`district counts ${counted} != buildings ${(layout.buildings || []).length}`);}
  // connectivity over districts that have centroids
  const adj = new Map(metro.districts.filter((d) => d.centroid)
    .map((d) => [d.id, []]));
  for (const e of metro.edges) { adj.get(e.a)?.push(e.b); adj.get(e.b)?.push(e.a); }
  const start = [...adj.keys()][0], seen = new Set([start]), queue = [start];
  while (queue.length) {for (const n of adj.get(queue.pop()) || [])
    {if (!seen.has(n)) { seen.add(n); queue.push(n); }}}
  if (seen.size !== adj.size)
    {errors.push(`district graph disconnected: ${seen.size}/${adj.size} reachable`);}
  let minPairM = null;
  const bs = layout.buildings || [];
  for (let i = 0; i < bs.length; i++) {for (let j = i + 1; j < bs.length; j++) {
    const d = Math.hypot(bs[i].position.x - bs[j].position.x,
      bs[i].position.z - bs[j].position.z);
    if (minPairM === null || d < minPairM) minPairM = d;
  }}
  return { ok: errors.length === 0, errors,
    closestBuildingPairM: minPairM,
    reachableDistricts: seen.size };
}
