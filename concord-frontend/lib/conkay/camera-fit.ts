/**
 * camera-fit — frame a model from its actual bounds, not its metadata.
 *
 * The mesh view positioned its camera from the reported span (bbox_mm),
 * which can be missing or stale against the drawn geometry, and the Canvas
 * only remounted when the rounded span changed — a new model of similar
 * size kept the old camera. These helpers derive the fit from drawn
 * bounds and give each model an identity key, so build/load always
 * reframes. Pure and pinned by tests/conkay-queue-health-viewport.test.ts.
 */

export interface Bounds3Like {
  min: [number, number, number];
  max: [number, number, number];
}

export interface CameraFit {
  /** Orbit target: the bounds centre. */
  target: [number, number, number];
  /** Camera position along `direction` from the target. */
  position: [number, number, number];
  distance: number;
  near: number;
  far: number;
  /** Largest bounds extent; 0 for missing/degenerate bounds. */
  span: number;
}

export function boundsSpan(bounds: Bounds3Like | null | undefined): number {
  if (!bounds) return 0;
  const extents = bounds.max.map((m, i) => m - bounds.min[i]);
  if (!extents.every(Number.isFinite)) return 0;
  return Math.max(0, ...extents);
}

/**
 * Fit the bounds' bounding sphere inside the frustum (vertical fov, and
 * horizontal via aspect when given), with margin. Degenerate or missing
 * bounds fall back to a unit frame at the origin — never NaN, never a
 * camera inside the model.
 */
export function fitCameraToBounds(
  bounds: Bounds3Like | null | undefined,
  opts: { fovDeg?: number; aspect?: number; margin?: number; direction?: [number, number, number] } = {},
): CameraFit {
  const fovDeg = opts.fovDeg ?? 40;
  const margin = opts.margin ?? 1.15;
  const dirRaw = opts.direction ?? [1, 0.8, 1.2];
  const dirLen = Math.hypot(...dirRaw) || 1;
  const dir: [number, number, number] = [dirRaw[0] / dirLen, dirRaw[1] / dirLen, dirRaw[2] / dirLen];

  const span = boundsSpan(bounds);
  if (!bounds || span <= 0) {
    const distance = margin / Math.tan(((fovDeg / 2) * Math.PI) / 180);
    return {
      target: [0, 0, 0],
      position: [dir[0] * distance, dir[1] * distance, dir[2] * distance],
      distance, near: distance / 100, far: distance * 100, span: 0,
    };
  }

  const target: [number, number, number] = [
    (bounds.min[0] + bounds.max[0]) / 2,
    (bounds.min[1] + bounds.max[1]) / 2,
    (bounds.min[2] + bounds.max[2]) / 2,
  ];
  const radius = 0.5 * Math.hypot(
    bounds.max[0] - bounds.min[0],
    bounds.max[1] - bounds.min[1],
    bounds.max[2] - bounds.min[2],
  );
  const vHalf = ((fovDeg / 2) * Math.PI) / 180;
  const aspect = opts.aspect && opts.aspect > 0 ? opts.aspect : 1;
  const hHalf = Math.atan(Math.tan(vHalf) * aspect);
  const distance = (margin * radius) / Math.sin(Math.min(vHalf, hHalf));
  return {
    target,
    position: [
      target[0] + dir[0] * distance,
      target[1] + dir[1] * distance,
      target[2] + dir[2] * distance,
    ],
    distance,
    near: Math.max(distance / 1000, (distance - radius) / 2),
    far: distance + radius * 10,
    span,
  };
}

/**
 * Identity of the model on screen. Two different models with the same
 * vertex count and bbox must not share a key (that kept the previous
 * model's camera and tool state): sample the geometry itself.
 */
export function modelIdentityKey(model: {
  url?: string | null;
  title?: string | null;
  positions?: number[] | null;
  indices?: number[] | null;
  bbox_mm?: { length?: number; width?: number; height?: number } | null;
}): string {
  const p = model.positions ?? [];
  const sample = p.length
    ? [p[0], p[1], p[2], p[Math.floor(p.length / 2)], p[p.length - 3], p[p.length - 2], p[p.length - 1]]
      .map((n) => (typeof n === 'number' && Number.isFinite(n) ? n.toPrecision(6) : 'x'))
      .join(',')
    : '';
  return [
    model.url || '',
    model.title || '',
    p.length,
    model.indices?.length ?? 0,
    sample,
    `${model.bbox_mm?.length ?? ''}x${model.bbox_mm?.width ?? ''}x${model.bbox_mm?.height ?? ''}`,
  ].join('|');
}

/**
 * How far back the camera must sit, looking along `dir` (unit, target → camera),
 * so all eight corners land inside `fill` of the frame. Tighter than the
 * bounding sphere: a long low model in a wide view fills the width.
 */
export function distanceToFrame(bounds: Bounds3Like, dir: [number, number, number], fovDeg: number, aspect: number, fill: number): number {
  const c = bounds.min.map((v, i) => (v + bounds.max[i]) / 2);
  const flat = Math.hypot(dir[0], dir[2]);
  // screen right and up for a y-up camera (straight down keeps +x to the right)
  const right = flat > 1e-6 ? [dir[2] / flat, 0, -dir[0] / flat] : [1, 0, 0];
  const up = [dir[1] * right[2] - dir[2] * right[1], dir[2] * right[0] - dir[0] * right[2], dir[0] * right[1] - dir[1] * right[0]];
  const tanV = Math.tan(((fovDeg / 2) * Math.PI) / 180) * fill;
  const tanH = tanV * (aspect > 0 ? aspect : 1);
  let d = 0;
  for (let k = 0; k < 8; k++) {
    const p = [0, 1, 2].map((i) => ((k >> i) & 1 ? bounds.max[i] : bounds.min[i]) - c[i]);
    const dot = (v: number[]) => p[0] * v[0] + p[1] * v[1] + p[2] * v[2];
    d = Math.max(d, dot(dir) + Math.max(Math.abs(dot(right)) / tanH, Math.abs(dot(up)) / tanV));
  }
  return d;
}
