import { describe, expect, it } from 'vitest';
import { EditHistory } from '@/lib/model-editor/history';
import {
  laplacianSmooth,
  mirrorPositions,
  recentreOffset,
  scalePositions,
  sculptBrush,
  splitBySphere,
  translatePositions,
} from '@/lib/model-editor/geometry-ops';
import { DEFAULT_MATERIAL, isLargeModel, type ModelPart, type ModelState } from '@/lib/model-editor/parts';
import { exportGlb, loadGlbState } from '@/lib/model-editor/scene-io';

function tetra(name: string, offset = 0): ModelPart {
  return {
    id: name,
    name,
    positions: new Float32Array([
      offset, 0, 0, offset + 1, 0, 0, offset, 1, 0, offset, 0, 1,
    ]),
    normals: null,
    uvs: null,
    indices: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]),
    material: { ...DEFAULT_MATERIAL },
    visible: true,
  };
}

describe('EditHistory', () => {
  it('undoes and redoes at least 50 steps', () => {
    const history = new EditHistory<number>(0);
    for (let i = 1; i <= 60; i++) history.push(i);
    expect(history.undoDepth).toBeGreaterThanOrEqual(50);
    for (let i = 59; i >= 10; i--) expect(history.undo()).toBe(i);
    for (let i = 11; i <= 60; i++) expect(history.redo()).toBe(i);
    expect(history.canRedo).toBe(false);
  });

  it('a new operation clears the redo branch', () => {
    const history = new EditHistory<string>('a');
    history.push('b');
    history.undo();
    history.push('c');
    expect(history.canRedo).toBe(false);
    expect(history.undo()).toBe('a');
    expect(history.redo()).toBe('c');
  });
});

describe('geometry ops', () => {
  it('scales non-uniformly about the centre', () => {
    const scaled = scalePositions(tetra('a').positions, [2, 1, 1]);
    const xs = [scaled[0], scaled[3], scaled[6], scaled[9]];
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(2);
  });

  it('mirrors positions and flips winding', () => {
    const part = tetra('a');
    const mirrored = mirrorPositions(part.positions, part.indices, 0);
    expect(mirrored.positions[3]).toBeCloseTo(0);
    expect(mirrored.indices[1]).toBe(part.indices[2]);
    expect(mirrored.indices[2]).toBe(part.indices[1]);
  });

  it('recentres and grounds the pivot', () => {
    const moved = translatePositions(tetra('a', 5).positions, [0, 3, 0]);
    const grounded = translatePositions(moved, recentreOffset(moved, true));
    const ys = [grounded[1], grounded[4], grounded[7], grounded[10]];
    expect(Math.min(...ys)).toBeCloseTo(0);
    const xs = [grounded[0], grounded[3], grounded[6], grounded[9]];
    expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(0);
  });

  it('laplacian smoothing pulls a spike toward its neighbours', () => {
    const part = tetra('a');
    const smoothed = laplacianSmooth(part.positions, part.indices, 0.5, 1);
    // Vertex 2 at (0,1,0) moves toward the centroid of its neighbours.
    expect(smoothed[7]).toBeLessThan(1);
    expect(smoothed[7]).toBeGreaterThan(0);
  });

  it('sculpt pull moves vertices inside the radius along the normal only', () => {
    const part = tetra('a');
    const out = sculptBrush(part.positions, part.indices, {
      mode: 'pull',
      centre: [0, 0, 0],
      normal: [0, 0, 1],
      radius: 0.5,
      strength: 0.2,
    });
    expect(out[2]).toBeCloseTo(0.2); // centre vertex, full falloff
    expect(out[5]).toBe(0); // vertex at x=1 is outside the radius
  });

  it('split separates triangles near the centre into their own part', () => {
    const part = tetra('a');
    const { inside, outside } = splitBySphere(part.positions, part.indices, [0, 0, 0], 0.5);
    expect(inside.indices.length + outside.indices.length).toBe(part.indices.length);
    expect(inside.indices.length).toBeGreaterThan(0);
  });

  it('flags models over the large-model triangle budget', () => {
    const small: ModelState = { parts: [tetra('a')] };
    expect(isLargeModel(small)).toBe(false);
    const big = tetra('big');
    big.indices = new Uint32Array(3 * 500_001);
    expect(isLargeModel({ parts: [big] })).toBe(true);
  });
});

describe('GLB export round-trip', () => {
  it('loads back with the same part count and names', async () => {
    const state: ModelState = { parts: [tetra('base'), tetra('top', 2)] };
    state.parts[1].material = { ...DEFAULT_MATERIAL, color: '#ff0000', roughness: 0.25 };
    const glb = await exportGlb(state);
    expect(new DataView(glb).getUint32(0, true)).toBe(0x46546c67); // glTF magic
    const loaded = await loadGlbState(glb);
    expect(loaded.parts).toHaveLength(2);
    expect(loaded.parts.map((p) => p.name).sort()).toEqual(['base', 'top']);
    const top = loaded.parts.find((p) => p.name === 'top');
    expect(top?.material.color).toBe('#ff0000');
    expect(top?.material.roughness).toBeCloseTo(0.25, 2);
  });
});
