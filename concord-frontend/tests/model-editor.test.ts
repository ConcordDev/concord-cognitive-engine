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

// ── Cure2 pins (re-audit send-back) ──────────────────────────────────────
import {
  BackSide, InstancedMesh, Line,
  MeshBasicMaterial, MeshPhysicalMaterial, Points,
} from 'three';
import { partToMesh } from '@/lib/model-editor/scene-io';
import { parseWalkFixtureParams } from '@/lib/model-editor/walk-fixture';

function glbJsonBuffer(json: unknown): ArrayBuffer {
  const raw = new TextEncoder().encode(JSON.stringify(json));
  const pad = (4 - (raw.length % 4)) % 4;
  const buf = new ArrayBuffer(20 + raw.length + pad);
  const view = new DataView(buf);
  view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true);
  view.setUint32(8, buf.byteLength, true); view.setUint32(12, raw.length + pad, true);
  view.setUint32(16, 0x4e4f534a, true);
  const bytes = new Uint8Array(buf, 20); bytes.fill(0x20); bytes.set(raw);
  return buf;
}
const primGlb = (mode: number, count: number) => glbJsonBuffer({
  asset: { version: '2.0' }, accessors: [{ count }],
  meshes: [{ primitives: [{ mode, attributes: { POSITION: 0 } }] }],
});

describe('cure2 import safety (client)', () => {
  it('strip/fan triangles are count-2; negative/non-integer counts rejected', () => {
    expect(inspectGlbBytes(primGlb(5, 102)).triangles).toBe(100);
    expect(inspectGlbBytes(primGlb(6, 12)).triangles).toBe(10);
    expect(() => inspectGlbBytes(primGlb(5, 5_000_003))).toThrow(/triangles/);
    expect(() => inspectGlbBytes(primGlb(4, -3))).toThrow(/malformed/);
    expect(() => inspectGlbBytes(primGlb(4, 3.5))).toThrow(/malformed/);
    expect(() => inspectGlbBytes(primGlb(0, 9))).toThrow(/points or lines/);
    expect(() => inspectGlbBytes(primGlb(1, 9))).toThrow(/points or lines/);
  });

  it('instancing refused in inspection and in scene conversion', () => {
    const buf = glbJsonBuffer({
      asset: { version: '2.0' }, extensionsUsed: ['EXT_mesh_gpu_instancing'],
      nodes: [{ mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 0 } } } }],
      accessors: [{ count: 3 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    });
    expect(() => inspectGlbBytes(buf)).toThrow(/instancing/);
    const instanced = new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial(), 4);
    expect(() => sceneToState(instanced)).toThrow(/instancing/);
  });

  it('points/lines are refused, not silently dropped beside a mesh', () => {
    const root = new Group();
    root.add(new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial()));
    root.add(new Points(new BoxGeometry(1, 1, 1), new MeshBasicMaterial()));
    expect(() => sceneToState(root)).toThrow(/points or lines/);
    const root2 = new Group();
    root2.add(new Line(new BoxGeometry(1, 1, 1), new MeshBasicMaterial()));
    expect(() => sceneToState(root2)).toThrow(/points or lines/);
  });
});

describe('cure2 fidelity', () => {
  it('BackSide is preserved in the editor but export refuses honestly (glTF cannot represent it)', async () => {
    const mesh = new Mesh(new BoxGeometry(1, 1, 1),
      new MeshStandardMaterial({ side: BackSide }));
    const state = sceneToState(mesh);
    expect(state.parts[0].material.side).toBe('back');
    expect((partToMesh(state.parts[0]).material as MeshStandardMaterial).side).toBe(BackSide);
    await expect(exportGlb(state)).rejects.toThrow(/back-face-only/);
  });

  it('unlit (MeshBasicMaterial) kind survives load and export round-trip', async () => {
    const mesh = new Mesh(new BoxGeometry(1, 1, 1),
      new MeshBasicMaterial({ color: '#ff8800' }));
    mesh.name = 'unlit';
    const state = sceneToState(mesh);
    expect(state.parts[0].material.kind).toBe('unlit');
    expect(partToMesh(state.parts[0]).material).toBeInstanceOf(MeshBasicMaterial);
    const loaded = await loadGlbState(await exportGlb(state));
    expect(loaded.parts[0].material.kind).toBe('unlit');
    expect(loaded.parts[0].material.color).toBe('#ff8800');
  });

  it('physical scalar props preserved; physical texture maps refused', async () => {
    const mat = new MeshPhysicalMaterial({
      color: '#223344', clearcoat: 0.8, clearcoatRoughness: 0.2,
      transmission: 0.5, thickness: 0.3, ior: 1.4,
    });
    const mesh = new Mesh(new BoxGeometry(1, 1, 1), mat);
    mesh.name = 'glass';
    const state = sceneToState(mesh);
    expect(state.parts[0].material.physical?.clearcoat).toBeCloseTo(0.8);
    expect(state.parts[0].material.physical?.transmission).toBeCloseTo(0.5);
    expect(partToMesh(state.parts[0]).material).toBeInstanceOf(MeshPhysicalMaterial);
    const loaded = await loadGlbState(await exportGlb(state));
    expect(loaded.parts[0].material.physical?.clearcoat).toBeCloseTo(0.8, 2);
    expect(loaded.parts[0].material.physical?.transmission).toBeCloseTo(0.5, 2);

    const withMap = new MeshPhysicalMaterial();
    withMap.clearcoatMap = new Texture();
    expect(() => sceneToState(new Mesh(new BoxGeometry(1, 1, 1), withMap)))
      .toThrow(/physical-material texture maps/);
  });

  it('uv1, normalScale, vec4 colours and texture channel/colorspace preserved', () => {
    const geo = new BoxGeometry(1, 1, 1);
    const vertexCount = geo.getAttribute('position').count;
    geo.setAttribute('uv1', new Float32BufferAttribute(new Float32Array(vertexCount * 2).fill(0.25), 2));
    const rgba = new Float32Array(vertexCount * 4);
    for (let i = 0; i < vertexCount; i++) rgba.set([1, 0.5, 0, 0.25], i * 4);
    geo.setAttribute('color', new Float32BufferAttribute(rgba, 4));
    const tex = new Texture();
    (tex as unknown as { image: unknown }).image = { src: 'data:image/png;base64,iVBORw0KGgo=' };
    tex.channel = 1;
    tex.colorSpace = '';
    const mat = new MeshStandardMaterial({ vertexColors: true, aoMap: tex });
    mat.normalScale.set(0.5, -0.25);
    const state = sceneToState(new Mesh(geo, mat));
    const part = state.parts[0];
    expect(part.uv1s).toBeTruthy();
    expect(part.uv1s!.length).toBe(vertexCount * 2);
    expect(part.colors!.length).toBe(vertexCount * 4);
    expect(part.material.normalScale).toEqual([0.5, -0.25]);
    expect(part.material.textureChannels?.aoMap).toBe(1);
    expect(part.material.textureColorSpaces?.aoMap).toBe('');

    const rebuilt = partToMesh(part);
    expect(rebuilt.geometry.getAttribute('uv1')).toBeTruthy();
    expect(rebuilt.geometry.getAttribute('color').itemSize).toBe(4);
    expect((rebuilt.material as MeshStandardMaterial).normalScale.x).toBeCloseTo(0.5);
    expect((rebuilt.material as MeshStandardMaterial).normalScale.y).toBeCloseTo(-0.25);
  });

  it('split carries uv1 and vec4 colours', () => {
    const part = tetra('a');
    part.uv1s = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);
    part.colors = new Float32Array(16).fill(0.5);
    const { inside, outside } = splitBySphere(part.positions, part.indices, [0, 0, 0], 0.5,
      { uv1s: part.uv1s, colors: part.colors, colorItemSize: 4 });
    for (const side of [inside, outside]) {
      if (!side.indices.length) continue;
      const vertices = side.positions.length / 3;
      expect(side.uv1s!.length).toBe(vertices * 2);
      expect(side.colors!.length).toBe(vertices * 4);
    }
  });
});

describe('cure2 sculpt + walk fixture', () => {
  it('smooth brush is radius-local: far vertices untouched, near spike pulled', () => {
    // Grid strip: spike at vertex 1, far vertices at x=10.
    const positions = new Float32Array([
      0, 0, 0, 0.1, 1, 0, 0.2, 0, 0,
      10, 0, 0, 10.1, 1, 0, 10.2, 0, 0,
    ]);
    const indices = new Uint32Array([0, 1, 2, 3, 4, 5]);
    const out = sculptBrush(positions, indices, {
      mode: 'smooth', centre: [0.1, 1, 0], normal: [0, 1, 0], radius: 0.5, strength: 1,
    });
    expect(out[4]).toBeLessThan(1); // spike smoothed toward neighbours
    expect(out[13]).toBe(1); // far spike exactly untouched
    expect(out[12]).toBe(positions[12]);
  });

  it('partToMesh copies attribute arrays (BVH/refit cannot corrupt undo state)', () => {
    const part = tetra('a');
    const mesh = partToMesh(part);
    const posAttr = mesh.geometry.getAttribute('position');
    expect(posAttr.array).not.toBe(part.positions);
    (posAttr.array as Float32Array)[0] = 999;
    expect(part.positions[0]).toBe(0);
    expect(mesh.geometry.index!.array).not.toBe(part.indices);
  });

  it('walk fixture: production gated, arbitrary url/parent rejected, local fixture is unknown', () => {
    expect(parseWalkFixtureParams('?parent=a&url=/api/artifact/a/stream', 'production').gated).toBe(true);
    const arbitrary = parseWalkFixtureParams(
      '?parent=victim&url=https://evil.example/model.glb', 'development');
    expect(arbitrary.sourceUrl).toBeUndefined();
    expect(arbitrary.parentDtuId).toBeUndefined();
    expect(arbitrary.localImport).toBe(true);
    const mismatched = parseWalkFixtureParams(
      '?parent=a&url=/api/artifact/other/stream', 'development');
    expect(mismatched.sourceUrl).toBeUndefined();
    expect(mismatched.localImport).toBe(true);
    const legit = parseWalkFixtureParams(
      '?parent=a&url=%2Fapi%2Fartifact%2Fa%2Fstream&title=A', 'development');
    expect(legit).toMatchObject({ gated: false, parentDtuId: 'a', localImport: false });
    const bare = parseWalkFixtureParams('', 'development');
    expect(bare.localImport).toBe(true);
    expect(bare.parentDtuId).toBeUndefined();
  });
});

// ── Cure3 pins (re-audit send-back) ──────────────────────────────────────
import { RepeatWrapping, MirroredRepeatWrapping } from 'three';
import { withTextureSlot } from '@/lib/model-editor/parts';
import { fetchBoundedArrayBuffer, loadTexture, textureCacheKey } from '@/lib/model-editor/scene-io';

function glbJsonOf(buf: ArrayBuffer): Record<string, unknown> {
  const len = new DataView(buf).getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, len)));
}

describe('cure3 import safety (client)', () => {
  it('triangle budget counts node multiplicity; cycles and malformed types refused', () => {
    const shared = glbJsonBuffer({ asset: { version: '2.0' },
      scenes: [{ nodes: [0, 1] }], nodes: [{ mesh: 0 }, { mesh: 0 }],
      accessors: [{ count: 9 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] });
    expect(inspectGlbBytes(shared).triangles).toBe(6);
    const over = glbJsonBuffer({ asset: { version: '2.0' },
      scenes: [{ nodes: [0, 1] }], nodes: [{ mesh: 0 }, { mesh: 0 }],
      accessors: [{ count: 9_000_000 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] });
    expect(() => inspectGlbBytes(over)).toThrow(/triangles/);
    const cyclic = glbJsonBuffer({ asset: { version: '2.0' },
      scenes: [{ nodes: [0] }], nodes: [{ children: [1] }, { children: [0] }],
      accessors: [{ count: 3 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] });
    expect(() => inspectGlbBytes(cyclic)).toThrow(/malformed/);
    for (const json of [
      [], { asset: '2.0' }, { asset: { version: '2.0' }, meshes: {} },
      { asset: { version: '2.0' }, nodes: 'x' },
      { asset: { version: '2.0' }, extensionsUsed: 'KHR_materials_unlit' },
      { asset: { version: '2.0' }, scenes: [{ nodes: [9] }], nodes: [] },
      { asset: { version: '2.0' }, accessors: [{ count: '9' }] },
    ]) {
      expect(() => inspectGlbBytes(glbJsonBuffer(json))).toThrow(/malformed|glTF 2\.0/);
    }
  });

  it('bounded source fetch caps by content-length and by streamed bytes', async () => {
    const declared = async () => new Response(new Uint8Array(10), {
      headers: { 'content-length': '999999999' },
    });
    await expect(fetchBoundedArrayBuffer('/api/artifact/x/stream', 1024,
      declared as typeof fetch)).rejects.toThrow(/larger than/);
    let cancelled = false;
    const streaming = async () => ({
      ok: true, status: 200, headers: { get: () => null },
      body: { getReader: () => {
        let n = 0;
        return {
          read: async () => (n++ < 4
            ? { done: false, value: new Uint8Array(512) }
            : { done: true, value: undefined }),
          cancel: async () => { cancelled = true; },
        };
      } },
    });
    await expect(fetchBoundedArrayBuffer('/api/artifact/x/stream', 1024,
      streaming as unknown as typeof fetch)).rejects.toThrow(/larger than/);
    expect(cancelled).toBe(true);
    const ok = async () => new Response(new Uint8Array([1, 2, 3]));
    const buf = await fetchBoundedArrayBuffer('/api/artifact/x/stream', 1024, ok as typeof fetch);
    expect(buf.byteLength).toBe(3);
  });

  it('walk fixture rejects traversal parents', () => {
    for (const parent of ['../x', 'a/b', '..', 'a..b', 'a%2Fb', 'a?x=1', '/etc/passwd']) {
      const url = `/api/artifact/${parent}/stream`;
      const parsed = parseWalkFixtureParams(
        `?parent=${encodeURIComponent(parent)}&url=${encodeURIComponent(url)}`, 'development');
      expect(parsed.parentDtuId).toBeUndefined();
      expect(parsed.sourceUrl).toBeUndefined();
      expect(parsed.localImport).toBe(true);
    }
    const legit = parseWalkFixtureParams(
      '?parent=artifact_abc-123&url=%2Fapi%2Fartifact%2Fartifact_abc-123%2Fstream', 'development');
    expect(legit).toMatchObject({ parentDtuId: 'artifact_abc-123', localImport: false });
  });
});

describe('cure3 fidelity', () => {
  it('texture transform/wrap and ao intensity captured and rebuilt', async () => {
    const tex = new Texture();
    (tex as unknown as { image: unknown }).image = { src: 'data:image/png;base64,iVBORw0KGgo=' };
    tex.offset.set(0.25, 0.5);
    tex.repeat.set(2, 3);
    tex.rotation = 0.7;
    tex.center.set(0.5, 0.5);
    tex.wrapS = RepeatWrapping;
    tex.wrapT = MirroredRepeatWrapping;
    const mat = new MeshStandardMaterial({ map: tex, aoMap: tex });
    mat.aoMapIntensity = 0.35;
    const state = sceneToState(new Mesh(new BoxGeometry(1, 1, 1), mat));
    const part = state.parts[0];
    expect(part.material.aoMapIntensity).toBeCloseTo(0.35);
    expect(part.material.textureTransforms?.map).toMatchObject({
      offset: [0.25, 0.5], repeat: [2, 3], rotation: 0.7,
      center: [0.5, 0.5], wrapS: RepeatWrapping, wrapT: MirroredRepeatWrapping,
    });
    expect((partToMesh(part).material as MeshStandardMaterial).aoMapIntensity).toBeCloseTo(0.35);

    // loadTexture applies the transform to the loaded texture.
    const loaded = await loadTexture('data:image/png;base64,iVBORw0KGgo=', {
      transform: part.material.textureTransforms?.map,
    }, async () => new Texture());
    expect(loaded.offset.x).toBeCloseTo(0.25);
    expect(loaded.repeat.y).toBe(3);
    expect(loaded.rotation).toBeCloseTo(0.7);
    expect(loaded.wrapS).toBe(RepeatWrapping);
    expect(loaded.wrapT).toBe(MirroredRepeatWrapping);
  });

  it('physical scalars beyond the cure2 set preserved through export', async () => {
    const mat = new MeshPhysicalMaterial({
      color: '#223344', transmission: 0.5, thickness: 0.4,
      attenuationDistance: 2.5, attenuationColor: '#ff8800',
      dispersion: 0.3, anisotropy: 0.6, anisotropyRotation: 0.4,
      iridescence: 0.7, iridescenceThicknessMinimum: 120,
      iridescenceThicknessMaximum: 380,
    });
    const mesh = new Mesh(new BoxGeometry(1, 1, 1), mat);
    mesh.name = 'glass';
    const state = sceneToState(mesh);
    const phys = state.parts[0].material.physical!;
    expect(phys.dispersion).toBeCloseTo(0.3);
    expect(phys.attenuationDistance).toBeCloseTo(2.5);
    expect(phys.attenuationColor).toBe('#ff8800');
    expect(phys.anisotropyRotation).toBeCloseTo(0.4);
    expect(phys.iridescenceThicknessMinimum).toBe(120);
    expect(phys.iridescenceThicknessMaximum).toBe(380);
    const rebuilt = partToMesh(state.parts[0]).material as MeshPhysicalMaterial;
    expect(rebuilt.dispersion).toBeCloseTo(0.3);
    expect(rebuilt.attenuationDistance).toBeCloseTo(2.5);

    const json = glbJsonOf(await exportGlb(state)) as {
      extensionsUsed?: string[];
      materials: Array<{ extensions?: Record<string, Record<string, unknown>> }>;
    };
    expect(json.extensionsUsed).toContain('KHR_materials_dispersion');
    expect(json.extensionsUsed).toContain('KHR_materials_anisotropy');
    const ext = json.materials[0].extensions!;
    expect(ext.KHR_materials_dispersion.dispersion).toBeCloseTo(0.3);
    expect(ext.KHR_materials_volume.attenuationDistance).toBeCloseTo(2.5);
    expect(ext.KHR_materials_anisotropy.anisotropyRotation).toBeCloseTo(0.4);
    expect(ext.KHR_materials_iridescence.iridescenceThicknessMinimum).toBe(120);

    const loaded = await loadGlbState(await exportGlb(state));
    expect(loaded.parts[0].material.physical?.dispersion).toBeCloseTo(0.3, 2);
    expect(loaded.parts[0].material.physical?.attenuationDistance).toBeCloseTo(2.5, 2);
  });

  it('channel >= 2 refused at load and export, never sampled as UV0', async () => {
    const tex = new Texture();
    (tex as unknown as { image: unknown }).image = { src: 'data:image/png;base64,iVBORw0KGgo=' };
    tex.channel = 2;
    const mat = new MeshStandardMaterial({ map: tex });
    expect(() => sceneToState(new Mesh(new BoxGeometry(1, 1, 1), mat)))
      .toThrow(/third UV channel/);
    const part = tetra('a');
    part.uvs = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);
    part.material = { ...DEFAULT_MATERIAL, textures: { map: 'data:image/png;base64,iVBORw0KGgo=' },
      textureSourceIds: {}, textureChannels: { map: 2 } };
    await expect(exportGlb({ parts: [part] })).rejects.toThrow(/third UV channel/);
    const mesh = partToMesh(part, { map: tex });
    expect((mesh.material as MeshStandardMaterial).map).toBeFalsy();
  });

  it('vertexColors=false exports no COLOR_0 and stays false on reload', async () => {
    const part = tetra('a');
    part.colors = new Float32Array(12).fill(0.5);
    part.material = { ...DEFAULT_MATERIAL, vertexColors: false };
    expect(partToMesh(part).geometry.getAttribute('color')).toBeUndefined();
    const loaded = await loadGlbState(await exportGlb({ parts: [part] }));
    expect(loaded.parts[0].material.vertexColors).toBe(false);
    const on = { ...part, material: { ...DEFAULT_MATERIAL, vertexColors: true } };
    expect(partToMesh(on).geometry.getAttribute('color')).toBeTruthy();
    const loadedOn = await loadGlbState(await exportGlb({ parts: [on] }));
    expect(loadedOn.parts[0].material.vertexColors).toBe(true);
  });

  it('owned texture assignment resets stale channel/space/transform', () => {
    const material = {
      ...DEFAULT_MATERIAL,
      textures: { map: 'data:image/png;base64,old' },
      textureSourceIds: { map: null },
      textureChannels: { map: 1 },
      textureColorSpaces: { map: '' },
      textureTransforms: { map: {
        offset: [0.5, 0.5] as [number, number], repeat: [4, 4] as [number, number],
        rotation: 1, center: [0, 0] as [number, number], wrapS: 1000, wrapT: 1000,
      } },
    };
    const next = withTextureSlot(material, 'map', '/api/artifact/tex1/stream', 'tex1', false);
    expect(next.textures.map).toBe('/api/artifact/tex1/stream');
    expect(next.textureSourceIds.map).toBe('tex1');
    expect(next.textureChannels?.map).toBe(0);
    expect(next.textureColorSpaces?.map).toBe('srgb');
    expect(next.textureTransforms?.map).toBeUndefined();
    const removed = withTextureSlot(next, 'map', undefined, null, false);
    expect(removed.textures.map).toBeUndefined();
    expect(removed.textureChannels?.map).toBe(0);
  });

  it('texture cache: hashed keys, rejected loads evicted for retry', async () => {
    const dataUrl = `data:image/png;base64,${'A'.repeat(5000)}`;
    const key = textureCacheKey(dataUrl, { channel: 0, colorSpace: 'srgb' });
    expect(key).not.toContain('AAAA');
    expect(key.length).toBeLessThan(80);
    expect(textureCacheKey(dataUrl, { channel: 1 })).not.toBe(key);
    expect(textureCacheKey(dataUrl, {
      transform: { offset: [1, 0], repeat: [1, 1], rotation: 0, center: [0, 0], wrapS: 1001, wrapT: 1001 },
    })).not.toBe(textureCacheKey(dataUrl, {}));

    let calls = 0;
    const flaky = async () => {
      calls += 1;
      if (calls === 1) throw new Error('stream hiccup');
      return new Texture();
    };
    await expect(loadTexture('data:image/png;base64,flaky-cure3', {}, flaky))
      .rejects.toThrow(/hiccup/);
    const tex = await loadTexture('data:image/png;base64,flaky-cure3', {}, flaky);
    expect(tex).toBeInstanceOf(Texture);
    expect(calls).toBe(2, 'rejection was evicted, retry reloaded');
    const again = await loadTexture('data:image/png;base64,flaky-cure3', {}, flaky);
    expect(again).toBe(tex);
    expect(calls).toBe(2, 'success stays cached');
  });
});
