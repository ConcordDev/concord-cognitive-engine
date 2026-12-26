
// AU-W31 world map + minimap markers. Projection bounds derive
// from the real layout extent (buildings + landing pads), never
// a hand-picked rectangle. Markers derive only from records the
// player actually has: discovered gates (WF-W30 book entries),
// vendor/storefront anchors (CP-W03), quest markers supplied by
// the quest system. An undiscovered gate yields NO marker —
// hidden, not a fake "?" pin. Map look is editor/runner work,
// proof-blocked-editor. Behind cf.hub.worldMap (default OFF).
export function layoutBounds(layout) {
  const pts = [...(layout?.buildings || []).map((b) => b.position),
    ...(layout?.landingPads || []).map((p) => p.position)];
  if (!pts.length) return null;
  return { minX: Math.min(...pts.map((p) => p.x)),
    maxX: Math.max(...pts.map((p) => p.x)),
    minZ: Math.min(...pts.map((p) => p.z)),
    maxZ: Math.max(...pts.map((p) => p.z)),
    basis: `${pts.length} real layout positions (buildings + landing pads)` };
}
/** World (x,z) -> map (u,v in 0..1). v flips z: north (+z) is up. */
export function project(bounds, x, z) {
  return { u: (x - bounds.minX) / (bounds.maxX - bounds.minX),
    v: 1 - (z - bounds.minZ) / (bounds.maxZ - bounds.minZ) };
}
export function unproject(bounds, u, v) {
  return { x: bounds.minX + u * (bounds.maxX - bounds.minX),
    z: bounds.minZ + (1 - v) * (bounds.maxZ - bounds.minZ) };
}
export function deriveMarkers({ discoveredGates = [], gatePositions = {},
    anchors = [], questMarkers = [] } = {}) {
  const markers = [];
  for (const g of discoveredGates) {
    const pos = gatePositions[g.worldId];
    if (!pos) continue; // discovered but no authored gate position: no fake pin
    markers.push({ kind: "gate", id: `gate:${g.worldId}`,
      worldId: g.worldId, position: pos, source: "travel-book discovery" });
  }
  for (const a of anchors) {if (a.occupant)
    {markers.push({ kind: a.occupant.kind, id: a.anchorId,
      occupantId: a.occupant.occupantId, position: a.position,
      source: "market/plaza anchor registry" });}}
  for (const q of questMarkers) {if (q?.position)
    {markers.push({ kind: "quest", id: q.id, position: q.position,
      source: "quest system input" });}}
  return markers.sort((a, b) => a.id.localeCompare(b.id));
}
/** Minimap: offset from player, clamped to radiusM; bearing deg. */
export function minimapPoint(player, target, radiusM) {
  const dx = target.x - player.x, dz = target.z - player.z;
  const distM = Math.hypot(dx, dz);
  const scale = distM > radiusM && distM > 0 ? radiusM / distM : 1;
  return { dx: dx * scale, dz: dz * scale, distM,
    clamped: scale < 1,
    bearingDeg: (Math.atan2(dx, dz) * 180 / Math.PI + 360) % 360 };
}
