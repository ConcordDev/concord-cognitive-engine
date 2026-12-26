
// WF-W24 regional roads (a). Graph nodes are the real CP-01
// settlement specs of one land; edges exist ONLY where the spec's
// neighbourRoads (disputed_border derivation) declares them —
// one-way declarations are kept as declared and named asymmetric,
// never silently mirrored or dropped. Dijkstra gives capital-to-
// capital paths; distance is Euclidean in authored units and travel
// time is a labelled estimate at a caller-supplied speed (no canon
// speed exists in the data). Unreachable pairs are named.
// Behind cf.world.regionalRoads (default OFF).
export function regionalRoadGraph(specs = []) {
  const list = Array.isArray(specs) ? specs : [];
  const byId = new Map(list.map((s) => [s.countryId, s]));
  const edges = [], asymmetric = [], unknownTargets = [];
  for (const s of list)
    {for (const r of s.neighbourRoads ?? []) {
      const target = byId.get(r.to);
      if (!target) { unknownTargets.push(
        { from: s.countryId, to: r.to }); continue; }
      const distanceUnits = Math.hypot(
        target.capital.x - s.capital.x,
        target.capital.z - s.capital.z);
      edges.push({ from: s.countryId, to: r.to, distanceUnits,
        source: r.source ?? "disputed_border" });
      const back = (target.neighbourRoads ?? [])
        .some((x) => x.to === s.countryId);
      if (!back) asymmetric.push({ from: s.countryId, to: r.to });
    }}
  edges.sort((a, b) => a.from.localeCompare(b.from)
    || a.to.localeCompare(b.to));
  return { nodes: list.map((s) => ({ countryId: s.countryId,
      capitalName: s.capital?.name ?? null,
      x: s.capital?.x ?? null, z: s.capital?.z ?? null })),
    edges, asymmetric, unknownTargets,
    counts: { settlements: list.length, declaredEdges: edges.length,
      asymmetric: asymmetric.length,
      unknownTargets: unknownTargets.length },
    provenance: "CP-01 neighbourRoads (disputed_border) only; no roads invented",
    placement: "proof-blocked-runner" };
}
export function roadPath(graph, fromId, toId,
    { speedUnitsPerHour = null } = {}) {
  const adj = new Map();
  for (const e of graph?.edges ?? []) {
    // Roads are traversable both ways once declared; asymmetry is a
    // data-quality note on the graph, recorded there, not a one-way.
    if (!adj.has(e.from)) adj.set(e.from, []);
    if (!adj.has(e.to)) adj.set(e.to, []);
    adj.get(e.from).push([e.to, e.distanceUnits]);
    adj.get(e.to).push([e.from, e.distanceUnits]);
  }
  if (!adj.has(fromId) && fromId !== toId)
    {return { ok: false, reason: "origin has no declared roads",
      from: fromId, to: toId };}
  const dist = new Map([[fromId, 0]]), prev = new Map();
  const queue = [[0, fromId]];
  while (queue.length) {
    queue.sort((a, b) => a[0] - b[0]);
    const [d, id] = queue.shift();
    if (d > (dist.get(id) ?? Infinity)) continue;
    for (const [next, w] of adj.get(id) ?? []) {
      const nd = d + w;
      if (nd < (dist.get(next) ?? Infinity)) {
        dist.set(next, nd); prev.set(next, id); queue.push([nd, next]);
      }
    }
  }
  if (!dist.has(toId))
    {return { ok: false, reason: "unreachable via declared roads",
      from: fromId, to: toId };}
  const path = [toId];
  while (path[0] !== fromId) path.unshift(prev.get(path[0]));
  const distanceUnits = dist.get(toId);
  return { ok: true, path, distanceUnits,
    travelEstimate: Number.isFinite(speedUnitsPerHour)
        && speedUnitsPerHour > 0
      ? { hours: distanceUnits / speedUnitsPerHour,
          speedUnitsPerHour,
          basis: "estimate at caller-supplied speed; no canon speed in data" }
      : null };
}
export function unreachablePairs(graph) {
  const ids = (graph?.nodes ?? []).map((n) => n.countryId);
  const out = [];
  for (const a of ids) {for (const b of ids)
    {if (a < b && !roadPath(graph, a, b).ok) out.push([a, b]);}}
  return out;
}
