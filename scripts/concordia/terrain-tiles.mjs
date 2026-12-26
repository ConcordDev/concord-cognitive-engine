// WF-03 terrain tile pipeline (headless): tile math, LOD assignment and
// streaming selection for a land baked into 512 m tiles (plan §12:
// batchmode bakes a 2x2 km land into 512 m tiles; heights match the
// server sample ±0.1 m). This module is the deterministic core the
// batchmode baker (Editor, proof-blocked-runner) and the WF-05 streamer
// share. Height source is injected: production passes the server sample
// (server/lib/world-terrain.js sampleRenderedHeight for the Hub frame);
// pins pass a labelled TEST height function. Legacy ContinentStream
// ring (52 m chunks) is untouched — cf.world.cells default OFF.
export const TILE_SIZE_M = 512;
export const HEIGHT_TOLERANCE_M = 0.1;

/** Tiles covering a square land of sideM metres, origin at (-side/2,-side/2).
 * 2x2 km -> ceil(2000/512)=4 per side = 16 tiles (edge tiles clipped). */
export function tileGrid(sideM, tileM = TILE_SIZE_M) {
  if (!(sideM > 0) || !(tileM > 0)) throw new Error("sideM/tileM must be positive");
  const perSide = Math.ceil(sideM / tileM);
  const tiles = [];
  for (let tz = 0; tz < perSide; tz++) for (let tx = 0; tx < perSide; tx++) {
    const minX = -sideM / 2 + tx * tileM, minZ = -sideM / 2 + tz * tileM;
    tiles.push({ tx, tz, id: `t${tx}_${tz}`, minX, minZ,
      maxX: Math.min(minX + tileM, sideM / 2), maxZ: Math.min(minZ + tileM, sideM / 2),
      centerX: (minX + Math.min(minX + tileM, sideM / 2)) / 2,
      centerZ: (minZ + Math.min(minZ + tileM, sideM / 2)) / 2 });
  }
  return { sideM, tileM, perSide, tiles };
}

export function tileAt(grid, x, z) {
  if (x < -grid.sideM / 2 || x >= grid.sideM / 2 || z < -grid.sideM / 2 || z >= grid.sideM / 2)
    return null; // outside the land: honest null, never clamped into a tile
  const tx = Math.floor((x + grid.sideM / 2) / grid.tileM);
  const tz = Math.floor((z + grid.sideM / 2) / grid.tileM);
  return grid.tiles[tz * grid.perSide + tx];
}

/** Sample a tile's height grid: (samplesPerSide)^2 heights from the
 * injected height function, row-major z then x, edges inclusive so
 * neighbouring tiles share edge heights exactly (no seams). */
// Default 257 samples/side (2 m spacing on a 512 m tile) is MEASURED,
// not guessed: against the real server sampleRenderedHeight, 65 samples
// deviates up to 0.59 m and 129 up to 0.12 m — both outside the plan
// ±0.1 m tolerance; 257 measures 0.071 m worst-case (wf-03 pin).
export function bakeTileHeights(tile, heightAt, samplesPerSide = 257) {
  if (samplesPerSide < 2) throw new Error("samplesPerSide >= 2");
  const heights = new Float32Array(samplesPerSide * samplesPerSide);
  for (let iz = 0; iz < samplesPerSide; iz++)
    for (let ix = 0; ix < samplesPerSide; ix++) {
      const x = tile.minX + (tile.maxX - tile.minX) * (ix / (samplesPerSide - 1));
      const z = tile.minZ + (tile.maxZ - tile.minZ) * (iz / (samplesPerSide - 1));
      heights[iz * samplesPerSide + ix] = heightAt(x, z);
    }
  return { tileId: tile.id, samplesPerSide, heights };
}

/** Bilinear height from a baked tile at world x,z (clamped to tile). */
export function sampleBaked(tile, baked, x, z) {
  const n = baked.samplesPerSide;
  const fx = Math.min(1, Math.max(0, (x - tile.minX) / (tile.maxX - tile.minX))) * (n - 1);
  const fz = Math.min(1, Math.max(0, (z - tile.minZ) / (tile.maxZ - tile.minZ))) * (n - 1);
  const ix = Math.min(n - 2, Math.floor(fx)), iz = Math.min(n - 2, Math.floor(fz));
  const dx = fx - ix, dz = fz - iz, h = baked.heights;
  return h[iz * n + ix] * (1 - dx) * (1 - dz) + h[iz * n + ix + 1] * dx * (1 - dz)
       + h[(iz + 1) * n + ix] * (1 - dx) * dz + h[(iz + 1) * n + ix + 1] * dx * dz;
}

/** Streaming selection: tiles whose centre is within radiusM of the
 * player, each tagged with its PF-02 detail layer by centre distance.
 * Sorted nearest-first so a loader can prioritise; deterministic. */
export function selectTiles(grid, playerX, playerZ, radiusM, layerAt) {
  return grid.tiles
    .map((t) => ({ tile: t, distanceM: Math.hypot(t.centerX - playerX, t.centerZ - playerZ) }))
    .filter((s) => s.distanceM <= radiusM)
    .sort((a, b) => a.distanceM - b.distanceM || a.tile.id.localeCompare(b.tile.id))
    .map((s) => ({ ...s, layer: layerAt ? layerAt(s.distanceM) : null }));
}

/** LOD vertex stride per detail layer: L3/L4 full, L2 half, L1 quarter,
 * L0 eighth (impostor bake is WF-06). Stride must divide samples-1. */
export function lodStride(layer) {
  return layer >= 3 ? 1 : layer === 2 ? 2 : layer === 1 ? 4 : 8;
}
