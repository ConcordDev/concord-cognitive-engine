/**
 * CAD-style dimension callouts for a real-scale mesh. No three.js.
 *
 * Every number comes from the geometry the viewer actually draws, never
 * from the brief or a stated size, so a callout cannot claim a size the
 * model does not have.
 */

export type Vec3 = [number, number, number];

export interface Bounds3 {
  min: Vec3;
  max: Vec3;
}

export interface DimensionCallout {
  axis: 'x' | 'y' | 'z';
  /** Dimension line endpoints, set off from the model so they don't cross it. */
  from: Vec3;
  to: Vec3;
  /** Extension lines from the model's corner out to the dimension line. */
  extFrom: [Vec3, Vec3];
  extTo: [Vec3, Vec3];
  /** Where the label sits: the middle of the dimension line. */
  labelAt: Vec3;
  /** Real length along the axis, in mm. */
  mm: number;
  label: string;
}

/** Axis-aligned bounds of flat xyz positions after display scaling. Null when there is nothing finite. */
export function boundsOf(positions: ArrayLike<number>, scale = 1): Bounds3 | null {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  let any = false;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const x = positions[i] * scale;
    const y = positions[i + 1] * scale;
    const z = positions[i + 2] * scale;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    any = true;
    if (x < min[0]) min[0] = x;
    if (y < min[1]) min[1] = y;
    if (z < min[2]) min[2] = z;
    if (x > max[0]) max[0] = x;
    if (y > max[1]) max[1] = y;
    if (z > max[2]) max[2] = z;
  }
  return any ? { min, max } : null;
}

/** 1234.5 → "1235 mm", 12.34 → "12.3 mm", 0.42 → "0.42 mm". */
export function mmLabel(mm: number): string {
  if (!Number.isFinite(mm)) return '';
  const a = Math.abs(mm);
  const text = a >= 100 ? String(Math.round(mm)) : a >= 10 ? String(Math.round(mm * 10) / 10) : String(Math.round(mm * 100) / 100);
  return `${text} mm`;
}

/**
 * Three callouts — length (x), height (y), depth (z) — along the bottom-front
 * and front-left edges of the bounding box, each set off by a fraction of the
 * largest span. Axes thinner than `minMm` are skipped (a flat plate has no
 * height worth labelling), as is everything for an empty box.
 */
export function dimensionCallouts(b: Bounds3 | null, opts: { offsetFrac?: number; minMm?: number } = {}): DimensionCallout[] {
  if (!b) return [];
  const [x0, y0, z0] = b.min;
  const [x1, y1, z1] = b.max;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dz = z1 - z0;
  const span = Math.max(dx, dy, dz);
  if (!(span > 0)) return [];
  const off = span * (opts.offsetFrac ?? 0.12);
  const minMm = opts.minMm ?? 0.5;
  const out: DimensionCallout[] = [];
  const mid = (p: Vec3, q: Vec3): Vec3 => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];

  if (dx >= minMm) {
    // Along the bottom-front edge, pushed out in +z.
    const from: Vec3 = [x0, y0, z1 + off];
    const to: Vec3 = [x1, y0, z1 + off];
    out.push({ axis: 'x', from, to, extFrom: [[x0, y0, z1], from], extTo: [[x1, y0, z1], to], labelAt: mid(from, to), mm: dx, label: mmLabel(dx) });
  }
  if (dy >= minMm) {
    // Up the front-left edge, pushed out in -x.
    const from: Vec3 = [x0 - off, y0, z1];
    const to: Vec3 = [x0 - off, y1, z1];
    out.push({ axis: 'y', from, to, extFrom: [[x0, y0, z1], from], extTo: [[x0, y1, z1], to], labelAt: mid(from, to), mm: dy, label: mmLabel(dy) });
  }
  if (dz >= minMm) {
    // Along the bottom-right edge, pushed out in +x.
    const from: Vec3 = [x1 + off, y0, z0];
    const to: Vec3 = [x1 + off, y0, z1];
    out.push({ axis: 'z', from, to, extFrom: [[x1, y0, z0], from], extTo: [[x1, y0, z1], to], labelAt: mid(from, to), mm: dz, label: mmLabel(dz) });
  }
  return out;
}

/**
 * Blueprint-to-solid reveal progress. `t` is seconds since the part's real
 * check arrived; the reveal finishes in `duration`. Reduced motion jumps
 * straight to solid. Pure, so the frame loop only reads it.
 */
export function revealProgress(t: number, duration = 0.6, reducedMotion = false): number {
  if (reducedMotion || !(duration > 0)) return 1;
  if (!(t > 0)) return 0;
  const x = Math.min(1, t / duration);
  // ease-out cubic
  return 1 - (1 - x) ** 3;
}
