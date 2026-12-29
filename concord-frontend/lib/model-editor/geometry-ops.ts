/**
 * Pure geometry operations for the in-browser model editor.
 * Positions are xyz triples; indices are triangle corners. Every function
 * returns new arrays so callers can snapshot state for undo/redo.
 */

export type Axis = 0 | 1 | 2;

export function triangleCount(indices: ArrayLike<number>): number {
  return Math.floor(indices.length / 3);
}

/** Diagonal of the bounding box — the model's characteristic size. */
export function boundsDiagonal(positions: ArrayLike<number>): number {
  const { min, max } = boundsOf(positions);
  return Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
}

/** Duplicate offset scaled to the part (5% of its diagonal), never absolute. */
export function duplicateOffset(positions: ArrayLike<number>): [number, number, number] {
  const d = boundsDiagonal(positions);
  return [d * 0.05, 0, 0];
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

interface Topology {
  neighbours: number[][];
  /** Groups of coincident (duplicated) vertices; they must move as one. */
  weldGroups: number[][];
}

/**
 * Topology cache keyed by the indices array identity. A part's indices
 * array is stable across sculpt dabs, so neighbour/weld computation —
 * O(triangles) with a Set per vertex — happens once per part, not once
 * per dab. Weld groups are derived from the first positions seen for
 * those indices; coincident vertices move together under every brush
 * mode, so the grouping stays valid for the part's lifetime.
 */
const topologyCache = new WeakMap<object, Topology>();

function topology(indices: ArrayLike<number>, positions: Float32Array): Topology {
  const cached = topologyCache.get(indices as object);
  if (cached) return cached;
  const vertexCount = Math.floor(positions.length / 3);
  const sets: Array<Set<number>> = Array.from({ length: vertexCount }, () => new Set());
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const [a, b, c] = [indices[t], indices[t + 1], indices[t + 2]];
    sets[a]?.add(b).add(c);
    sets[b]?.add(a).add(c);
    sets[c]?.add(a).add(b);
  }
  // Weld coincident vertices (non-indexed / split-normal duplicates):
  // without this, smoothing pulls duplicates apart and the mesh tears.
  const byPosition = new Map<string, number[]>();
  for (let v = 0; v < vertexCount; v++) {
    const key = `${Math.round(positions[v * 3] * 1e6)},${Math.round(positions[v * 3 + 1] * 1e6)},${Math.round(positions[v * 3 + 2] * 1e6)}`;
    const group = byPosition.get(key);
    if (group) group.push(v); else byPosition.set(key, [v]);
  }
  const weldGroups = [...byPosition.values()].filter((g) => g.length > 1);
  for (const group of weldGroups) {
    const union = new Set<number>();
    for (const v of group) for (const n of sets[v]) union.add(n);
    for (const v of group) {
      sets[v] = new Set(union);
      sets[v].delete(v);
    }
  }
  const topo: Topology = { neighbours: sets.map((set) => [...set]), weldGroups };
  topologyCache.set(indices as object, topo);
  return topo;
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
  const { neighbours: nbrs, weldGroups } = topology(indices, positions);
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
    // Coincident duplicates land on exactly the same point (no tearing).
    for (const group of weldGroups) {
      for (let a = 0; a < 3; a++) {
        let sum = 0;
        for (const v of group) sum += next[v * 3 + a];
        const avg = sum / group.length;
        for (const v of group) next[v * 3 + a] = avg;
      }
    }
    current = next;
  }
  return current;
}

/** Normals under non-uniform scale: divide by the factors, renormalize. */
export function scaleNormals(
  normals: Float32Array | null,
  factors: [number, number, number],
): Float32Array | null {
  if (!normals) return null;
  const out = new Float32Array(normals.length);
  for (let i = 0; i < normals.length; i += 3) {
    const x = normals[i] / (factors[0] || 1);
    const y = normals[i + 1] / (factors[1] || 1);
    const z = normals[i + 2] / (factors[2] || 1);
    const len = Math.hypot(x, y, z) || 1;
    out[i] = x / len; out[i + 1] = y / len; out[i + 2] = z / len;
  }
  return out;
}

/** Normals under mirroring: flip the mirrored component. */
export function mirrorNormals(normals: Float32Array | null, axis: Axis): Float32Array | null {
  if (!normals) return null;
  const out = new Float32Array(normals);
  for (let i = axis; i < out.length; i += 3) out[i] = -out[i];
  return out;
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

  // Smooth is radius-local: only vertices inside the brush pay the
  // neighbour average. A whole-mesh laplacian per dab made sculpting a
  // large model O(model) per pointer move regardless of brush size.
  const neighbours = mode === 'smooth' ? topology(indices, positions).neighbours : null;

  // Flatten target: the plane through the centre along the normal.
  for (let i = 0; i < positions.length; i += 3) {
    const dx = positions[i] - centre[0];
    const dy = positions[i + 1] - centre[1];
    const dz = positions[i + 2] - centre[2];
    const distSq = dx * dx + dy * dy + dz * dz;
    if (distSq >= radius * radius) continue;
    const w = falloff(Math.sqrt(distSq), radius);
    if (w === 0) continue;
    if (mode === 'push' || mode === 'pull') {
      const dir = mode === 'pull' ? 1 : -1;
      const amount = dir * strength * w;
      out[i] += normal[0] * amount;
      out[i + 1] += normal[1] * amount;
      out[i + 2] += normal[2] * amount;
    } else if (mode === 'smooth' && neighbours) {
      const v = i / 3;
      const ns = neighbours[v];
      if (!ns || !ns.length) continue;
      const blend = Math.min(1, Math.abs(strength)) * w;
      for (let a = 0; a < 3; a++) {
        let sum = 0;
        for (const n of ns) sum += positions[n * 3 + a];
        const avg = sum / ns.length;
        out[i + a] += (avg - positions[i + a]) * blend;
      }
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
export interface SplitSide {
  positions: Float32Array;
  indices: Uint32Array;
  normals: Float32Array | null;
  uvs: Float32Array | null;
  uv1s: Float32Array | null;
  colors: Float32Array | null;
}

export function splitBySphere(
  positions: Float32Array,
  indices: Uint32Array,
  centre: [number, number, number],
  radius: number,
  attrs: {
    normals?: Float32Array | null;
    uvs?: Float32Array | null;
    uv1s?: Float32Array | null;
    colors?: Float32Array | null;
    /** 3 (RGB) or 4 (RGBA) colour components per vertex. */
    colorItemSize?: 3 | 4;
  } = {},
): { inside: SplitSide; outside: SplitSide } {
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
  const compact = (tris: number[]): SplitSide => {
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
    // Per-vertex attributes follow the same remap — a split must not
    // silently destroy normals/UVs/colours.
    const carry = (attr: Float32Array | null | undefined, itemSize: number) => {
      if (!attr) return null;
      const out = new Float32Array(remap.size * itemSize);
      for (const [src, dst] of remap) {
        for (let k = 0; k < itemSize; k++) out[dst * itemSize + k] = attr[src * itemSize + k];
      }
      return out;
    };
    return {
      positions: new Float32Array(pos),
      indices: idx,
      normals: carry(attrs.normals, 3),
      uvs: carry(attrs.uvs, 2),
      uv1s: carry(attrs.uv1s, 2),
      colors: carry(attrs.colors, attrs.colorItemSize ?? 3),
    };
  };
  return { inside: compact(insideTris), outside: compact(outsideTris) };
}
