
// WF-08 per-tile NavMesh (headless half). Builds a nav TILE GRAPH
// over the WF-03 terrain tiles (512 m tiles, 2x2 km land = 16
// tiles; constants mirror scripts/concordia/terrain-tiles.mjs).
// Walkability derives from injected height samples: per-tile
// walkable fraction = sample cells whose slope is under a
// tuning-pending threshold (labelled). Edges join 4-neighbour tiles
// that are both walkable enough; path validation is Dijkstra over
// that graph. This is NOT a NavMesh: baked is always false here and
// the editor bake is proof-blocked-editor (dry-run script refuses
// --execute). Behind cf.world.navTiles (default OFF).
export const TILE_SIZE_M = 512; // WF-03 mirror
export const NAV_THRESHOLDS = Object.freeze({
  maxSlope: 0.6, minWalkableFraction: 0.25,
  note: "tuning-pending estimates; editor bake decides final walkability" });
export function buildNavTileGraph({ sideM = 2000, heightAt,
    samplesPerTileSide = 9, thresholds = NAV_THRESHOLDS } = {}) {
  if (typeof heightAt !== "function")
    {return { ok: false, reason: "heightAt sample function required; no heights invented" };}
  const perSide = Math.ceil(sideM / TILE_SIZE_M);
  const tiles = [];
  for (let tz = 0; tz < perSide; tz++) {for (let tx = 0; tx < perSide; tx++) {
    const minX = -sideM / 2 + tx * TILE_SIZE_M;
    const minZ = -sideM / 2 + tz * TILE_SIZE_M;
    const maxX = Math.min(minX + TILE_SIZE_M, sideM / 2);
    const maxZ = Math.min(minZ + TILE_SIZE_M, sideM / 2);
    let walkableCells = 0, cells = 0, hMin = Infinity, hMax = -Infinity;
    const stepX = (maxX - minX) / (samplesPerTileSide - 1);
    const stepZ = (maxZ - minZ) / (samplesPerTileSide - 1);
    for (let iz = 0; iz < samplesPerTileSide - 1; iz++)
      {for (let ix = 0; ix < samplesPerTileSide - 1; ix++) {
        const x = minX + ix * stepX, z = minZ + iz * stepZ;
        const h = heightAt(x, z);
        hMin = Math.min(hMin, h); hMax = Math.max(hMax, h);
        const slope = Math.max(
          Math.abs(heightAt(x + stepX, z) - h) / stepX,
          Math.abs(heightAt(x, z + stepZ) - h) / stepZ);
        cells++; if (slope <= thresholds.maxSlope) walkableCells++;
      }}
    const walkableFraction = cells ? walkableCells / cells : 0;
    tiles.push({ id: `t${tx}_${tz}`, tx, tz, minX, minZ, maxX, maxZ,
      heightMin: hMin, heightMax: hMax, walkableFraction,
      walkable: walkableFraction >= thresholds.minWalkableFraction });
  }}
  const byId = new Map(tiles.map((t) => [t.id, t]));
  const edges = [];
  for (const t of tiles) {
    if (!t.walkable) continue;
    for (const [dx, dz] of [[1, 0], [0, 1]]) {
      const n = byId.get(`t${t.tx + dx}_${t.tz + dz}`);
      if (n?.walkable) {edges.push({ from: t.id, to: n.id,
        cost: TILE_SIZE_M });}
    }
  }
  return { ok: true, sideM, tileSizeM: TILE_SIZE_M, perSide, tiles,
    edges, thresholds, baked: false,
    claim: "nav tile graph from height samples; NOT a baked NavMesh",
    bake: "proof-blocked-editor",
    counts: { tiles: tiles.length,
      walkable: tiles.filter((t) => t.walkable).length,
      edges: edges.length } };
}
export function navPath(graph, fromId, toId) {
  if (!graph?.ok) return { ok: false, reason: "no graph" };
  const adj = new Map();
  for (const e of graph.edges) {
    if (!adj.has(e.from)) adj.set(e.from, []);
    if (!adj.has(e.to)) adj.set(e.to, []);
    adj.get(e.from).push([e.to, e.cost]);
    adj.get(e.to).push([e.from, e.cost]);
  }
  const dist = new Map([[fromId, 0]]), prev = new Map();
  const queue = [[0, fromId]];
  while (queue.length) {
    queue.sort((a, b) => a[0] - b[0]);
    const [d, id] = queue.shift();
    if (d > (dist.get(id) ?? Infinity)) continue;
    if (id === toId) break;
    for (const [next, cost] of adj.get(id) ?? []) {
      const nd = d + cost;
      if (nd < (dist.get(next) ?? Infinity)) {
        dist.set(next, nd); prev.set(next, id); queue.push([nd, next]);
      }
    }
  }
  if (!dist.has(toId))
    {return { ok: false, reason: "unreachable in tile graph",
      from: fromId, to: toId, baked: false };}
  const path = [toId];
  while (path[0] !== fromId) path.unshift(prev.get(path[0]));
  return { ok: true, path, costM: dist.get(toId), baked: false,
    note: "tile-graph path validation only; agent steering needs editor-baked NavMesh" };
}
