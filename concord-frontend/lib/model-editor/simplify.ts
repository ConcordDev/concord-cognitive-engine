/**
 * Triangle decimation via meshoptimizer's simplifier. Loaded lazily so the
 * WASM module only downloads when the user actually simplifies.
 */

export interface SimplifyResult {
  positions: Float32Array;
  indices: Uint32Array;
  /** Source vertex for each output vertex, to carry normals/uvs across. */
  remap: Uint32Array;
}

export async function simplifyGeometry(
  positions: Float32Array,
  indices: Uint32Array,
  targetRatio: number,
): Promise<SimplifyResult> {
  const ratio = Math.min(1, Math.max(0.01, targetRatio));
  const { MeshoptSimplifier } = await import('meshoptimizer');
  await MeshoptSimplifier.ready;
  const targetIndexCount = Math.max(3, Math.floor((indices.length * ratio) / 3) * 3);
  const [simplified, error] = MeshoptSimplifier.simplify(
    indices,
    positions,
    3,
    targetIndexCount,
    0.01,
    ['LockBorder'],
  );
  void error;
  // Compact to referenced vertices only.
  const remapMap = new Map<number, number>();
  const outIndices = new Uint32Array(simplified.length);
  const remapList: number[] = [];
  simplified.forEach((v, i) => {
    let mapped = remapMap.get(v);
    if (mapped === undefined) {
      mapped = remapMap.size;
      remapMap.set(v, mapped);
      remapList.push(v);
    }
    outIndices[i] = mapped;
  });
  const outPositions = new Float32Array(remapList.length * 3);
  remapList.forEach((src, dst) => {
    outPositions[dst * 3] = positions[src * 3];
    outPositions[dst * 3 + 1] = positions[src * 3 + 1];
    outPositions[dst * 3 + 2] = positions[src * 3 + 2];
  });
  return { positions: outPositions, indices: outIndices, remap: new Uint32Array(remapList) };
}

/** Carry a per-vertex attribute across a simplify remap. */
export function remapAttribute(
  attribute: Float32Array | null,
  remap: Uint32Array,
  itemSize: number,
): Float32Array | null {
  if (!attribute) return null;
  const out = new Float32Array(remap.length * itemSize);
  remap.forEach((src, dst) => {
    for (let k = 0; k < itemSize; k++) out[dst * itemSize + k] = attribute[src * itemSize + k];
  });
  return out;
}
