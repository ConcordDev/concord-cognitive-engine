/**
 * Real contour lines, worked out in the browser from public elevation tiles
 * (Mapzen Terrain Tiles on AWS Open Data, terrarium encoding, no key).
 */
import type { Feature, MultiLineString } from 'geojson';
import { isAirgapEnabled, resolveLocalTileUrl } from '@/lib/airgap';

export const TERRAIN = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

/**
 * Terrain tile template, or null for "no terrain tiles". Air-gap builds
 * use only a local NEXT_PUBLIC_CONCORD_TERRAIN_TILE_URL; without one,
 * contours render nothing instead of fetching S3.
 */
export function resolveTerrainTileUrl(): string | null {
  if (isAirgapEnabled()) {
    return resolveLocalTileUrl(process.env.NEXT_PUBLIC_CONCORD_TERRAIN_TILE_URL);
  }
  return process.env.NEXT_PUBLIC_CONCORD_TERRAIN_TILE_URL || TERRAIN;
}
export const TERRAIN_CREDIT = 'Terrain: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Mapzen, USGS, SRTM and others</a>';

/** Metres between lines. Closer in, the steps get finer; every fifth line is drawn heavy. */
export const stepFor = (zoom: number) => (zoom >= 13 ? 10 : zoom >= 12 ? 20 : zoom >= 11 ? 40 : zoom >= 8 ? 100 : zoom >= 6 ? 250 : 500);

export const tileX = (lon: number, z: number) => ((lon + 180) / 360) * 2 ** z;
export const tileY = (lat: number, z: number) => { const r = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180; return ((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * 2 ** z; };
const lonAt = (x: number, z: number) => (x / 2 ** z) * 360 - 180;
const latAt = (y: number, z: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;

/** Terrarium pixels to metres on a grid of `size` + 1 points a side. */
export function heights(rgba: Uint8ClampedArray, width: number, size: number): Float32Array {
  const out = new Float32Array((size + 1) ** 2);
  for (let j = 0; j <= size; j++) for (let i = 0; i <= size; i++) {
    const p = (Math.min(width - 1, Math.round((j * width) / size)) * width + Math.min(width - 1, Math.round((i * width) / size))) * 4;
    out[j * (size + 1) + i] = rgba[p] * 256 + rgba[p + 1] + rgba[p + 2] / 256 - 32768;
  }
  return out;
}

/** Marching squares: where each level crosses each grid cell. */
export function trace(grid: Float32Array, size: number, step: number, z: number, x: number, y: number): Feature<MultiLineString, { m: number; heavy: boolean }>[] {
  const w = size + 1, levels = new Map<number, number[][][]>();
  const at = (gx: number, gy: number) => [lonAt(x + gx / size, z), latAt(y + gy / size, z)];
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const a = grid[j * w + i], b = grid[j * w + i + 1], c = grid[(j + 1) * w + i + 1], d = grid[(j + 1) * w + i];
    const low = Math.min(a, b, c, d), high = Math.max(a, b, c, d);
    for (let m = Math.max(step, Math.ceil(low / step) * step); m <= high; m += step) { // from the first line above the sea
      const cut: number[][] = [];
      const edge = (p: number, q: number, px: number, py: number, qx: number, qy: number) => { if ((p < m) !== (q < m)) { const t = (m - p) / (q - p); cut.push(at(px + (qx - px) * t, py + (qy - py) * t)); } };
      edge(a, b, i, j, i + 1, j); edge(b, c, i + 1, j, i + 1, j + 1); edge(c, d, i + 1, j + 1, i, j + 1); edge(d, a, i, j + 1, i, j);
      if (!cut.length) continue;
      const lines = levels.get(m) ?? [];
      if (!levels.has(m)) levels.set(m, lines);
      lines.push([cut[0], cut[1]]);
      if (cut[3]) lines.push([cut[2], cut[3]]); // a saddle: two lines cross this cell
    }
  }
  return [...levels].map(([m, coordinates]) => ({ type: 'Feature', properties: { m, heavy: m % (step * 5) === 0 }, geometry: { type: 'MultiLineString', coordinates } }));
}

const SIZE = 128;
const done = new Map<string, Promise<ReturnType<typeof trace>>>();
async function tile(z: number, x: number, y: number, step: number) {
  const template = resolveTerrainTileUrl();
  if (!template) throw new Error('terrain tiles unavailable offline');
  const url = template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
  const r = await fetch(url);
  if (!r.ok) throw new Error(`terrain ${r.status}`);
  const image = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = document.createElement('canvas');
  canvas.width = image.width; canvas.height = image.height;
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(image, 0, 0);
  return trace(heights(g.getImageData(0, 0, image.width, image.height).data, image.width, SIZE), SIZE, step, z, x, y);
}
/** Every contour in view. A tile that will not load leaves a gap, never a guess. */
export async function contoursIn(box: { west: number; south: number; east: number; north: number }, zoom: number) {
  if (!resolveTerrainTileUrl()) return { type: 'FeatureCollection' as const, features: [] };
  const step = stepFor(zoom);
  let z = Math.max(3, Math.min(13, Math.floor(zoom)));
  let x0 = 0, x1 = 0, y0 = 0, y1 = 0;
  do {
    x0 = Math.floor(tileX(box.west, z)); x1 = Math.floor(tileX(box.east, z)); y0 = Math.floor(tileY(box.north, z)); y1 = Math.floor(tileY(box.south, z));
  } while ((x1 - x0 + 1) * (y1 - y0 + 1) > 30 && --z > 0);
  const jobs = [];
  for (let x = x0; x <= x1; x++) for (let y = Math.max(0, y0); y <= Math.min(2 ** z - 1, y1); y++) {
    const wrapped = ((x % 2 ** z) + 2 ** z) % 2 ** z, key = `${z}/${wrapped}/${y}/${step}`;
    if (!done.has(key)) {
      if (done.size > 160) done.delete(done.keys().next().value!);
      const job = tile(z, wrapped, y, step);
      job.catch(() => done.delete(key));
      done.set(key, job);
    }
    jobs.push(done.get(key)!.catch(() => []));
  }
  return { type: 'FeatureCollection' as const, features: (await Promise.all(jobs)).flat() };
}
