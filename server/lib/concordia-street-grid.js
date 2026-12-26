
// WF-W23 street-grid generator. Deterministic orthogonal grid graph
// centred on a settlement spec's capital, clipped to its authored
// territoryRadius (authored units — the spec does not name metres,
// so none are claimed). Spacing is a tuning-pending estimate,
// labelled. Gate and district anchors snap to their nearest grid
// node (snap distance recorded). Connectivity is BFS-validated;
// a disconnected grid reports its components honestly. Graph DATA
// only; street placement/meshes are proof-blocked-editor.
// Behind cf.world.streetGrid (default OFF).
export function streetGrid(spec, { spacingUnits = 5 } = {}) {
  if (!spec?.capital || !Number.isFinite(spec?.territoryRadius))
    {return { ok: false, reason: "spec needs capital + territoryRadius from CP-01 data" };}
  if (!(spacingUnits > 0))
    {return { ok: false, reason: "spacingUnits must be positive" };}
  const { x: cx, z: cz } = spec.capital, r = spec.territoryRadius;
  const steps = Math.floor(r / spacingUnits);
  const nodes = [], index = new Map();
  for (let iz = -steps; iz <= steps; iz++)
    {for (let ix = -steps; ix <= steps; ix++) {
      const x = cx + ix * spacingUnits, z = cz + iz * spacingUnits;
      if (Math.hypot(x - cx, z - cz) > r) continue;
      const id = `n${ix}_${iz}`;
      index.set(id, nodes.length);
      nodes.push({ id, ix, iz, x, z });
    }}
  const edges = [];
  for (const n of nodes)
    {for (const [dx, dz] of [[1, 0], [0, 1]]) {
      const m = `n${n.ix + dx}_${n.iz + dz}`;
      if (index.has(m)) {edges.push({ from: n.id, to: m,
        lengthUnits: spacingUnits });}
    }}
  // BFS connectivity from the capital node.
  const adj = new Map(nodes.map((n) => [n.id, []]));
  for (const e of edges) { adj.get(e.from).push(e.to);
    adj.get(e.to).push(e.from); }
  const seen = new Set(["n0_0"]), queue = ["n0_0"];
  while (queue.length) {
    const id = queue.shift();
    for (const next of adj.get(id) ?? [])
      {if (!seen.has(next)) { seen.add(next); queue.push(next); }}
  }
  const snap = (point) => {
    let best = null;
    for (const n of nodes) {
      const d = Math.hypot(n.x - point.x, n.z - point.z);
      if (!best || d < best.snapDistanceUnits)
        {best = { nodeId: n.id, snapDistanceUnits: d };}
    }
    return best;
  };
  const anchors = (spec.npcAnchors ?? []).map((a) => ({
    anchorId: a.id, kind: a.kind ?? null, ...snap(a) }));
  return { ok: true, countryId: spec.countryId ?? null,
    centre: { x: cx, z: cz }, territoryRadius: r,
    spacingUnits, spacingBasis: "tuning-pending estimate; authored units, metres not claimed",
    nodes, edges, anchors,
    gateSnap: spec.gate ? { gateId: spec.gate.id, ...snap(spec.gate) }
      : null,
    connectivity: { connected: seen.size === nodes.length,
      reachableNodes: seen.size, totalNodes: nodes.length },
    counts: { nodes: nodes.length, edges: edges.length,
      anchors: anchors.length },
    claim: "street grid graph data; not placed streets",
    placement: "proof-blocked-editor" };
}
