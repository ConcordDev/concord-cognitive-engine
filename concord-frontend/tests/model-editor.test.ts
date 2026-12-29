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
    colors: null,
    sourceDtuId: null,
    localImport: false,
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

// ── Cure pins (independent audit send-back) ──────────────────────────────
import { BoxGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Texture, DoubleSide } from 'three';
import { boundsDiagonal, duplicateOffset } from '@/lib/model-editor/geometry-ops';
import { inspectGlbBytes, sceneToState } from '@/lib/model-editor/scene-io';

describe('fidelity', () => {
  it('sceneToState preserves emissive/double-sided/alpha/hidden/multi-material groups', () => {
    const geo = new BoxGeometry(1, 1, 1);
    const red = new MeshStandardMaterial({ color: '#ff0000', emissive: '#00ff00', emissiveIntensity: 0.7,
      side: DoubleSide, transparent: true, opacity: 0.5, alphaTest: 0.25, roughness: 0.3, metalness: 0.9 });
    const blue = new MeshStandardMaterial({ color: '#0000ff' });
    const mesh = new Mesh(geo, [red, blue, blue, blue, blue, blue]);
    mesh.name = 'crate';
    const hidden = new Mesh(new BoxGeometry(1, 1, 1), blue);
    hidden.name = 'secret'; hidden.visible = false;
    const root = new Group(); root.add(mesh, hidden);
    const state = sceneToState(root);
    const crateParts = state.parts.filter((p) => p.name.startsWith('crate'));
    expect(crateParts.length).toBeGreaterThan(1); // groups split, not first-material-only
    const redPart = crateParts.find((p) => p.material.color === '#ff0000');
    expect(redPart).toBeTruthy();
    expect(redPart!.material.emissive).toBe('#00ff00');
    expect(redPart!.material.emissiveIntensity).toBeCloseTo(0.7);
    expect(redPart!.material.side).toBe('double');
    expect(redPart!.material.opacity).toBeCloseTo(0.5);
    expect(redPart!.material.transparent).toBe(true);
    expect(redPart!.material.alphaTest).toBeCloseTo(0.25);
    expect(state.parts.find((p) => p.name === 'secret')?.visible).toBe(false);
    // UVs and split normals survive on every part.
    for (const p of state.parts) {
      expect(p.uvs).toBeTruthy();
      expect(p.normals).toBeTruthy();
      expect(p.uvs!.length).toBe((p.positions.length / 3) * 2);
    }
  });

  it('export/load round-trip preserves material fidelity and hidden parts', async () => {
    const state: ModelState = { parts: [tetra('base'), tetra('ghost', 2)] };
    state.parts[0].material = { ...DEFAULT_MATERIAL, color: '#112233', emissive: '#445566',
      emissiveIntensity: 0.4, side: 'double', opacity: 0.6, transparent: true, alphaTest: 0.1 };
    state.parts[0].uvs = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);
    state.parts[1].visible = false;
    const loaded = await loadGlbState(await exportGlb(state));
    const base = loaded.parts.find((p) => p.name === 'base')!;
    expect(base.material.color).toBe('#112233');
    expect(base.material.emissive).toBe('#445566');
    expect(base.material.side).toBe('double');
    expect(base.material.opacity).toBeCloseTo(0.6, 2);
    expect(base.material.alphaTest).toBeCloseTo(0.1, 2);
    expect(base.uvs).toBeTruthy();
    expect(loaded.parts.find((p) => p.name === 'ghost')?.visible).toBe(false);
  });

  it('embedded texture is extracted, not dropped', () => {
    const tex = new Texture();
    (tex as unknown as { image: unknown }).image = { src: 'data:image/png;base64,iVBORw0KGgo=' };
    const mat = new MeshStandardMaterial({ map: tex });
    const mesh = new Mesh(new BoxGeometry(1, 1, 1), mat);
    const state = sceneToState(mesh);
    expect(state.parts[0].material.textures.map).toMatch(/^data:image\/png/);
  });

  it('skinned/morph content is refused honestly, not silently dropped', () => {
    const geo = new BoxGeometry(1, 1, 1);
    geo.morphAttributes.position = [new Float32BufferAttribute(new Float32Array(72), 3)];
    const mesh = new Mesh(geo, new MeshStandardMaterial());
    expect(() => sceneToState(mesh)).toThrow(/morph/i);
  });
});

describe('import safety (client)', () => {
  it('inspectGlbBytes refuses external URIs and oversize before parsing', async () => {
    const glb = await exportGlb({ parts: [tetra('a')] });
    expect(inspectGlbBytes(glb).triangles).toBe(4);
    const json = JSON.stringify({ asset: { version: '2.0' }, buffers: [{ uri: 'https://evil.example/x.bin', byteLength: 4 }] });
    const raw = new TextEncoder().encode(json);
    const pad = (4 - (raw.length % 4)) % 4;
    const buf = new ArrayBuffer(20 + raw.length + pad);
    const view = new DataView(buf);
    view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true);
    view.setUint32(8, buf.byteLength, true); view.setUint32(12, raw.length + pad, true);
    view.setUint32(16, 0x4e4f534a, true);
    const bytes = new Uint8Array(buf, 20); bytes.fill(0x20); bytes.set(raw);
    expect(() => inspectGlbBytes(buf)).toThrow(/external/i);
    await expect(loadGlbState(buf)).rejects.toThrow(/external/i);
  });
});

describe('sculpt correctness/perf helpers', () => {
  it('non-indexed coincident vertices do not tear under smoothing', () => {
    // Two triangles sharing an edge, vertices duplicated (non-indexed style).
    const positions = new Float32Array([
      0, 0, 0, 1, 0, 0, 0, 1, 0,
      1, 0, 0, 1, 1, 1, 0, 1, 0,
    ]);
    const indices = new Uint32Array([0, 1, 2, 3, 4, 5]);
    const out = laplacianSmooth(positions, indices, 1, 3);
    // Vertex 1 and 3 are coincident (1,0,0); 2 and 5 coincident (0,1,0).
    expect(out[3]).toBeCloseTo(out[9], 6); expect(out[4]).toBeCloseTo(out[10], 6);
    expect(out[6]).toBeCloseTo(out[15], 6); expect(out[7]).toBeCloseTo(out[16], 6);
  });

  it('split carries normals and UVs', () => {
    const part = tetra('a');
    part.normals = new Float32Array(12).fill(0.5);
    part.uvs = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);
    const { inside, outside } = splitBySphere(part.positions, part.indices, [0, 0, 0], 0.5,
      { normals: part.normals, uvs: part.uvs });
    for (const side of [inside, outside]) {
      if (!side.indices.length) continue;
      expect(side.normals!.length).toBe(side.positions.length);
      expect(side.uvs!.length).toBe((side.positions.length / 3) * 2);
    }
  });

  it('duplicate offset and brush scale are relative to model size', () => {
    const small = tetra('a').positions;
    const big = scalePositions(small, [100, 100, 100]);
    expect(boundsDiagonal(big)).toBeCloseTo(boundsDiagonal(small) * 100, 4);
    expect(duplicateOffset(big)[0]).toBeCloseTo(duplicateOffset(small)[0] * 100, 4);
  });

  it('history coalesces a drag into one undo step', () => {
    const h = new EditHistory<number>(0);
    h.push(1, { coalesceKey: 'color', now: 1000 });
    h.push(2, { coalesceKey: 'color', now: 1100 });
    h.push(3, { coalesceKey: 'color', now: 1200 });
    expect(h.state).toBe(3);
    expect(h.undo()).toBe(0);
    expect(h.redo()).toBe(3);
    h.push(4, { coalesceKey: 'rough', now: 1300 });
    expect(h.undo()).toBe(3);
  });
});
