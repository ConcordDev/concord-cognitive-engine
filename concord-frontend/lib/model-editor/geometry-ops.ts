/**
 * Pure geometry operations for the in-browser model editor.
 * Positions are xyz triples; indices are triangle corners. Every function
 * returns new arrays so callers can snapshot state for undo/redo.
 */

export type Axis = 0 | 1 | 2;

export function triangleCount(indices: ArrayLike<number>): number {
  return Math.floor(indices.length / 3);
}

export function boundsOf(positions: ArrayLike<number>): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      const v = positions[i + a];
      if (v < min[a]) min[a] = v;
      if (v > max[a]) max[a] = v;
    }
  }
  return { min, max };
}

/** Non-uniform scale about the part's own centre, per axis. */
export function scalePositions(
  positions: Float32Array,
  factors: [number, number, number],
): Float32Array {
  const { min, max } = boundsOf(positions);
  const centre = [0, 1, 2].map((a) => (min[a] + max[a]) / 2);
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      out[i + a] = centre[a] + (positions[i + a] - centre[a]) * factors[a];
    }
  }
  return out;
}

/** Mirror across the centre plane of one axis; flips winding to stay outward. */
export function mirrorPositions(
  positions: Float32Array,
  indices: Uint32Array,
  axis: Axis,
): { positions: Float32Array; indices: Uint32Array } {
  const { min, max } = boundsOf(positions);
  const centre = (min[axis] + max[axis]) / 2;
  const out = new Float32Array(positions);
  for (let i = axis; i < out.length; i += 3) {
    out[i] = 2 * centre - out[i];
  }
  const idx = new Uint32Array(indices);
  for (let t = 0; t + 2 < idx.length; t += 3) {
    const tmp = idx[t + 1];
    idx[t + 1] = idx[t + 2];
    idx[t + 2] = tmp;
  }
  return { positions: out, indices: idx };
}

/** Offset that recentres x/z on the origin; ground also puts min y at 0. */
export function recentreOffset(positions: ArrayLike<number>, ground: boolean): [number, number, number] {
  const { min, max } = boundsOf(positions);
  return [
    -(min[0] + max[0]) / 2,
    ground ? -min[1] : -(min[1] + max[1]) / 2,
    -(min[2] + max[2]) / 2,
  ];
}

export function translatePositions(
  positions: Float32Array,
  offset: [number, number, number],
): Float32Array {
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    out[i] = positions[i] + offset[0];
    out[i + 1] = positions[i + 1] + offset[1];
    out[i + 2] = positions[i + 2] + offset[2];
  }
  return out;
}

function neighbours(indices: ArrayLike<number>, vertexCount: number): number[][] {
  const sets: Array<Set<number>> = Array.from({ length: vertexCount }, () => new Set());
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const [a, b, c] = [indices[t], indices[t + 1], indices[t + 2]];
    sets[a]?.add(b).add(c);
    sets[b]?.add(a).add(c);
    sets[c]?.add(a).add(b);
  }
  return sets.map((s) => [...s]);
}

/** Laplacian smoothing. Strength 0..1 per iteration. */
export function laplacianSmooth(
  positions: Float32Array,
  indices: ArrayLike<number>,
  strength: number,
  iterations = 1,
): Float32Array {
  const lambda = Math.min(1, Math.max(0, strength));
  const vertexCount = Math.floor(positions.length / 3);
  const nbrs = neighbours(indices, vertexCount);
  let current = new Float32Array(positions);
  for (let it = 0; it < Math.max(1, iterations); it++) {
    const next = new Float32Array(current);
    for (let v = 0; v < vertexCount; v++) {
      const ns = nbrs[v];
      if (!ns.length) continue;
      for (let a = 0; a < 3; a++) {
        let sum = 0;
        for (const n of ns) sum += current[n * 3 + a];
        const avg = sum / ns.length;
        next[v * 3 + a] = current[v * 3 + a] + lambda * (avg - current[v * 3 + a]);
      }
    }
    current = next;
  }
  return current;
}

export type BrushMode = 'push' | 'pull' | 'smooth' | 'flatten';

export interface BrushStroke {
  mode: BrushMode;
  /** Brush centre in the part's local coordinates. */
  centre: [number, number, number];
  /** Surface normal at the brush centre (unit length). */
  normal: [number, number, number];
  radius: number;
  /** Displacement scale in local units for push/pull; 0..1 blend otherwise. */
  strength: number;
}

function falloff(distance: number, radius: number): number {
  if (distance >= radius) return 0;
  const t = 1 - distance / radius;
  return t * t * (3 - 2 * t); // smoothstep
}

/** Apply one sculpt brush dab. Vertices outside the radius are untouched. */
export function sculptBrush(
  positions: Float32Array,
  indices: ArrayLike<number>,
  stroke: BrushStroke,
): Float32Array {
  const out = new Float32Array(positions);
  const { centre, normal, radius, strength, mode } = stroke;
  if (!(radius > 0) || strength === 0) return out;

  let smoothed: Float32Array | null = null;
  if (mode === 'smooth') smoothed = laplacianSmooth(positions, indices, 1, 1);

  // Flatten target: the plane through the centre along the normal.
  for (let i = 0; i < positions.length; i += 3) {
    const dx = positions[i] - centre[0];
    const dy = positions[i + 1] - centre[1];
    const dz = positions[i + 2] - centre[2];
    const dist = Math.hypot(dx, dy, dz);
    const w = falloff(dist, radius);
    if (w === 0) continue;
    if (mode === 'push' || mode === 'pull') {
      const dir = mode === 'pull' ? 1 : -1;
      const amount = dir * strength * w;
      out[i] += normal[0] * amount;
      out[i + 1] += normal[1] * amount;
      out[i + 2] += normal[2] * amount;
    } else if (mode === 'smooth' && smoothed) {
      const blend = Math.min(1, Math.abs(strength)) * w;
      out[i] += (smoothed[i] - positions[i]) * blend;
      out[i + 1] += (smoothed[i + 1] - positions[i + 1]) * blend;
      out[i + 2] += (smoothed[i + 2] - positions[i + 2]) * blend;
    } else if (mode === 'flatten') {
      const along = dx * normal[0] + dy * normal[1] + dz * normal[2];
      const blend = Math.min(1, Math.abs(strength)) * w;
      out[i] -= normal[0] * along * blend;
      out[i + 1] -= normal[1] * along * blend;
      out[i + 2] -= normal[2] * along * blend;
    }
  }
  return out;
}

/**
 * Split the triangles whose centroid falls inside a sphere into their own
 * part. Returns both parts with compacted vertex sets; either side may be
 * empty (caller decides whether the split is meaningful).
 */
export function splitBySphere(
  positions: Float32Array,
  indices: Uint32Array,
  centre: [number, number, number],
  radius: number,
): {
  inside: { positions: Float32Array; indices: Uint32Array };
  outside: { positions: Float32Array; indices: Uint32Array };
} {
  const insideTris: number[] = [];
  const outsideTris: number[] = [];
  for (let t = 0; t + 2 < indices.length; t += 3) {
    let cx = 0, cy = 0, cz = 0;
    for (let k = 0; k < 3; k++) {
      const v = indices[t + k] * 3;
      cx += positions[v]; cy += positions[v + 1]; cz += positions[v + 2];
    }
    const d = Math.hypot(cx / 3 - centre[0], cy / 3 - centre[1], cz / 3 - centre[2]);
    (d <= radius ? insideTris : outsideTris).push(indices[t], indices[t + 1], indices[t + 2]);
  }
  const compact = (tris: number[]) => {
    const remap = new Map<number, number>();
    const pos: number[] = [];
    const idx = new Uint32Array(tris.length);
    tris.forEach((v, i) => {
      let mapped = remap.get(v);
      if (mapped === undefined) {
        mapped = remap.size;
        remap.set(v, mapped);
        pos.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]);
      }
      idx[i] = mapped;
    });
    return { positions: new Float32Array(pos), indices: idx };
  };
  return { inside: compact(insideTris), outside: compact(outsideTris) };
}
