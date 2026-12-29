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

// ── Cure4 pins (re-audit 3 send-back) ────────────────────────────────────
import { NearestFilter, NearestMipmapLinearFilter } from 'three';
import { cloneMaterial } from '@/lib/model-editor/parts';

function glbWithBin(json: unknown, bin: Uint8Array): ArrayBuffer {
  const raw = new TextEncoder().encode(JSON.stringify(json));
  const jpad = (4 - (raw.length % 4)) % 4;
  const bpad = (4 - (bin.length % 4)) % 4;
  const buf = new ArrayBuffer(20 + raw.length + jpad + 8 + bin.length + bpad);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true);
  view.setUint32(8, buf.byteLength, true);
  view.setUint32(12, raw.length + jpad, true); view.setUint32(16, 0x4e4f534a, true);
  bytes.fill(0x20, 20, 20 + raw.length + jpad); bytes.set(raw, 20);
  const binAt = 20 + raw.length + jpad;
  view.setUint32(binAt, bin.length + bpad, true); view.setUint32(binAt + 4, 0x004e4942, true);
  bytes.set(bin, binAt + 8);
  return buf;
}
const deepChainGlb = (depth: number) => glbJsonBuffer({
  asset: { version: '2.0' }, scenes: [{ nodes: [0] }],
  nodes: Array.from({ length: depth }, (_, i) => (i + 1 < depth ? { children: [i + 1] } : { mesh: 0 })),
  accessors: [{ count: 3 }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
});

describe('cure4 deep chain (client)', () => {
  it('inspect refuses a 20000-deep node chain honestly, never a stack crash', () => {
    expect(inspectGlbBytes(deepChainGlb(200)).triangles).toBe(1);
    let caught: unknown;
    try { inspectGlbBytes(deepChainGlb(20_000)); } catch (e) { caught = e; }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toMatch(/nested|deep/i);
    expect(caught).not.toBeInstanceOf(RangeError);
  });
  it('sceneToState walks a 20000-deep group chain iteratively', () => {
    const root = new Group();
    let tail: Group = root;
    for (let i = 0; i < 20_000; i++) { const g = new Group(); tail.add(g); tail = g; }
    const mesh = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial());
    mesh.name = 'deep-part';
    tail.add(mesh);
    const state = sceneToState(root);
    // BoxGeometry splits into one part per material group (6 faces).
    expect(state.parts).toHaveLength(6);
    expect(state.parts.every((p) => p.name.startsWith('deep-part'))).toBe(true);
  });
});

describe('cure4 texture sampler fidelity', () => {
  it('mag/min filter captured, cloned, cache-keyed and rebuilt on load', async () => {
    const tex = new Texture();
    (tex as unknown as { image: unknown }).image = { src: 'data:image/png;base64,iVBORw0KGgo=' };
    tex.magFilter = NearestFilter;
    tex.minFilter = NearestMipmapLinearFilter;
    const state = sceneToState(new Mesh(new BoxGeometry(1, 1, 1),
      new MeshStandardMaterial({ map: tex })));
    const transform = state.parts[0].material.textureTransforms?.map;
    expect(transform?.magFilter).toBe(NearestFilter);
    expect(transform?.minFilter).toBe(NearestMipmapLinearFilter);
    const cloned = cloneMaterial(state.parts[0].material);
    expect(cloned.textureTransforms?.map?.magFilter).toBe(NearestFilter);
    expect(cloned.textureTransforms?.map?.minFilter).toBe(NearestMipmapLinearFilter);
    const url = 'data:image/png;base64,sampler-cure4';
    expect(textureCacheKey(url, { transform }))
      .not.toBe(textureCacheKey(url, { transform: { ...transform!, magFilter: 1006 } }));
    const loaded = await loadTexture(url, { transform }, async () => new Texture());
    expect(loaded.magFilter).toBe(NearestFilter);
    expect(loaded.minFilter).toBe(NearestMipmapLinearFilter);
    expect(loaded.generateMipmaps).toBe(true);
    const noMip = await loadTexture('data:image/png;base64,sampler-cure4-nomip', {
      transform: { ...transform!, minFilter: NearestFilter },
    }, async () => new Texture());
    expect(noMip.minFilter).toBe(NearestFilter);
    expect(noMip.generateMipmaps).toBe(false);
  });
});

describe('cure4 corrupt GLB validation (client)', () => {
  const base = { asset: { version: '2.0' }, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    buffers: [{ byteLength: 36 }], bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] };
  const bin = new Uint8Array(36);
  it('a structurally sound GLB with a BIN chunk passes', () => {
    expect(inspectGlbBytes(glbWithBin(base, bin)).triangles).toBe(1);
  });
  it('chunk framing corruption is malformed', () => {
    const good = glbWithBin(base, bin);
    const trailing = new ArrayBuffer(good.byteLength + 4);
    new Uint8Array(trailing).set(new Uint8Array(good));
    new DataView(trailing).setUint32(8, trailing.byteLength, true);
    expect(() => inspectGlbBytes(trailing)).toThrow(/malformed/);
    const badBinType = glbWithBin(base, bin);
    const jsonLen = new DataView(badBinType).getUint32(12, true);
    new DataView(badBinType).setUint32(20 + jsonLen + 4, 0x12345678, true);
    expect(() => inspectGlbBytes(badBinType)).toThrow(/malformed/);
    const truncatedBin = glbWithBin(base, bin);
    new DataView(truncatedBin).setUint32(20 + jsonLen, 4096, true);
    expect(() => inspectGlbBytes(truncatedBin)).toThrow(/malformed/);
    const unalignedJson = glbJsonBuffer(base);
    new DataView(unalignedJson).setUint32(12,
      new DataView(unalignedJson).getUint32(12, true) - 1, true);
    expect(() => inspectGlbBytes(unalignedJson)).toThrow(/malformed/);
  });
  it('buffer/bufferView/accessor corruption is malformed', () => {
    const cases: unknown[] = [
      { ...base, buffers: [{ byteLength: 4096 }] },
      { ...base, bufferViews: [{ buffer: 0, byteOffset: 32, byteLength: 36 }] },
      { ...base, bufferViews: [{ buffer: 7, byteLength: 36 }] },
      { ...base, bufferViews: [{ buffer: 0, byteLength: -4 }] },
      { ...base, accessors: [{ bufferView: 9, componentType: 5126, count: 3, type: 'VEC3' }] },
      { ...base, accessors: [{ bufferView: 0, componentType: 5126, count: 300, type: 'VEC3' }] },
      { ...base, accessors: [{ bufferView: 0, componentType: 9999, count: 3, type: 'VEC3' }] },
      { ...base, accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC9' }] },
      { ...base, buffers: [{ uri: 'data:application/octet-stream;base64,!!!not-base64!!!', byteLength: 4 }] },
    ];
    for (const json of cases) {
      expect(() => inspectGlbBytes(glbWithBin(json, bin)), JSON.stringify(json)).toThrow(/malformed/);
    }
    // Declared BIN-backed buffer with no BIN chunk at all.
    expect(() => inspectGlbBytes(glbJsonBuffer(base))).toThrow(/malformed/);
  });
  it('reference corruption across meshes/materials/textures/nodes is malformed', () => {
    const cases: unknown[] = [
      { ...base, meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 3 }] }] },
      { ...base, meshes: [{ primitives: [{ attributes: {} }] }] },
      { ...base, accessors: [...base.accessors,
          { bufferView: 0, componentType: 5126, count: 2, type: 'VEC2' }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 } }] }] },
      { ...base, accessors: [...base.accessors,
          { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }] },
      { ...base, textures: [{ source: 4 }] },
      { ...base, images: [{ bufferView: 0, mimeType: 'image/png' }], textures: [{ source: 0, sampler: 2 }] },
      { ...base, samplers: [{ magFilter: 1234 }] },
      { ...base, samplers: [{ wrapS: 9999 }] },
      { ...base, images: [{ bufferView: 8, mimeType: 'image/png' }] },
      { ...base, materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 5 } } }] },
      { ...base, nodes: [{ mesh: 0, translation: ['x', 0, 0] }] },
      { ...base, nodes: [{ mesh: 0, skin: 2 }] },
      { ...base, extensionsRequired: ['KHR_unknown_thing'] },
    ];
    for (const json of cases) {
      expect(() => inspectGlbBytes(glbWithBin(json, bin)), JSON.stringify(json))
        .toThrow(/malformed|extension/);
    }
  });
});

// ── Cure5 pins (zero-filled / sparse accessor allocation, client) ────────
describe('cure5 accessor allocation budget (client)', () => {
  const zeroFilled = (posCount: number) => glbJsonBuffer({
    asset: { version: '2.0' }, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    accessors: [
      { componentType: 5126, count: posCount, type: 'VEC3' },
      { componentType: 5125, count: 3, type: 'SCALAR' },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
  });
  it('zero-filled huge POSITION is refused despite 1 triangle by indices', () => {
    for (const posCount of [5_000_000, 50_000_000]) {
      expect(() => inspectGlbBytes(zeroFilled(posCount)), `posCount=${posCount}`)
        .toThrow(/accessor/i);
    }
    expect(inspectGlbBytes(zeroFilled(3)).triangles).toBe(1);
    expect(inspectGlbBytes(zeroFilled(3_999_999)).triangles).toBe(1);
  });
  it('every accessor counts, including unreferenced and small-component ones', () => {
    const orphan = glbJsonBuffer({ asset: { version: '2.0' },
      scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
      accessors: [
        { componentType: 5126, count: 3, type: 'VEC3' },
        { componentType: 5126, count: 5_000_000, type: 'VEC3' },
      ],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] });
    expect(() => inspectGlbBytes(orphan)).toThrow(/accessor/i);
    const smallComponents = glbJsonBuffer({ asset: { version: '2.0' },
      scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
      accessors: [
        { componentType: 5126, count: 3, type: 'VEC3' },
        { componentType: 5121, count: 17_000_000, type: 'SCALAR' },
      ],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] });
    expect(() => inspectGlbBytes(smallComponents)).toThrow(/accessor/i);
  });
  const sparseGlb = ({ accessorCount = 3, sparseCount = 1, indicesBytes = 4,
    valuesBytes = 12, indicesComponentType = 5121,
    indicesByteOffset = 0, valuesByteOffset = 0, firstIndexValue = 0 } = {}) => {
    const total = indicesBytes + valuesBytes;
    const bin = new Uint8Array(total);
    bin[indicesByteOffset] = firstIndexValue;
    return glbWithBin({ asset: { version: '2.0' }, scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }], buffers: [{ byteLength: total }],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: indicesBytes },
        { buffer: 0, byteOffset: indicesBytes, byteLength: valuesBytes },
      ],
      accessors: [{ componentType: 5126, count: accessorCount, type: 'VEC3',
        sparse: { count: sparseCount,
          indices: { bufferView: 0, byteOffset: indicesByteOffset,
            componentType: indicesComponentType },
          values: { bufferView: 1, byteOffset: valuesByteOffset } } },
      { componentType: 5125, count: 3, type: 'SCALAR' }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }] },
    bin);
  };
  it('sparse.count is capacity-checked against indices and values views', () => {
    expect(inspectGlbBytes(sparseGlb()).triangles).toBe(1);
    for (const buf of [
      sparseGlb({ accessorCount: 50_000_000, sparseCount: 50_000_000 }),
      sparseGlb({ sparseCount: 2, indicesBytes: 4, valuesBytes: 12 }),
      sparseGlb({ sparseCount: 2, indicesBytes: 4, valuesBytes: 24,
        indicesComponentType: 5125 }),
      sparseGlb({ indicesByteOffset: 4 }),
      sparseGlb({ valuesByteOffset: 12 }),
      sparseGlb({ sparseCount: 4, indicesBytes: 4, valuesBytes: 48 }),
      sparseGlb({ indicesComponentType: 5126 }),
      sparseGlb({ firstIndexValue: 3 }),
    ]) {
      expect(() => inspectGlbBytes(buf)).toThrow(/malformed/);
    }
  });
  it('index values, POSITION shape and dangling scene are validated', () => {
    const indexed = (values: number[]) => {
      const bin = new Uint8Array(48);
      const view = new DataView(bin.buffer);
      values.forEach((v, i) => view.setUint32(36 + i * 4, v, true));
      return glbWithBin({ asset: { version: '2.0' }, scenes: [{ nodes: [0] }],
        nodes: [{ mesh: 0 }], buffers: [{ byteLength: 48 }],
        bufferViews: [
          { buffer: 0, byteOffset: 0, byteLength: 36 },
          { buffer: 0, byteOffset: 36, byteLength: 12 },
        ],
        accessors: [
          { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
          { bufferView: 1, componentType: 5125, count: 3, type: 'SCALAR' },
        ],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }] }, bin);
    };
    expect(inspectGlbBytes(indexed([0, 1, 2])).triangles).toBe(1);
    expect(() => inspectGlbBytes(indexed([0, 1, 3]))).toThrow(/malformed/);
    const posShape = (accessor: unknown) => glbJsonBuffer({
      asset: { version: '2.0' }, accessors: [accessor],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] });
    expect(() => inspectGlbBytes(posShape(
      { componentType: 5126, count: 3, type: 'VEC4' }))).toThrow(/malformed/);
    expect(() => inspectGlbBytes(posShape(
      { componentType: 5125, count: 3, type: 'VEC3' }))).toThrow(/malformed/);
    expect(inspectGlbBytes(posShape(
      { componentType: 5122, count: 3, type: 'VEC3' })).triangles).toBe(1);
    // Unaligned accessor offset, and a count-0 offset past its view.
    const alignedBase = { asset: { version: '2.0' }, scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }], buffers: [{ byteLength: 36 }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] };
    expect(() => inspectGlbBytes(glbWithBin({ ...alignedBase,
      accessors: [{ bufferView: 0, byteOffset: 2, componentType: 5126, count: 3, type: 'VEC3' }] },
    new Uint8Array(36)))).toThrow(/malformed/);
    expect(() => inspectGlbBytes(glbWithBin({ ...alignedBase,
      accessors: [{ bufferView: 0, byteOffset: 999, componentType: 5126, count: 0, type: 'VEC3' }] },
    new Uint8Array(36)))).toThrow(/malformed/);
    const dangling = glbJsonBuffer({ asset: { version: '2.0' }, scene: 0,
      accessors: [{ componentType: 5126, count: 3, type: 'VEC3' }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] });
    expect(() => inspectGlbBytes(dangling)).toThrow(/malformed/);
  });
});

// ── Cure6 pins (prototype names, index rescan, image pixels, client) ───
describe('cure6 prototype-chain accessor names (client)', () => {
  it('type/componentType prototype names cannot poison the accessor budget', () => {
    for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      for (const poison of [
        { componentType: 5126, count: 1, type: name },
        { componentType: name, count: 1, type: 'SCALAR' },
      ]) {
        const buf = glbJsonBuffer({ asset: { version: '2.0' },
          scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
          accessors: [
            { componentType: 5126, count: 50_000_000, type: 'VEC3' },
            { componentType: 5125, count: 3, type: 'SCALAR' },
            poison,
          ],
          meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }] });
        expect(() => inspectGlbBytes(buf), `${name}: ${JSON.stringify(poison)}`)
          .toThrow(/malformed/);
      }
    }
  });
});

describe('cure6 cumulative index scan budget (client)', () => {
  it('decreasing POSITION counts cannot rescan one index accessor without bound', () => {
    const indexCount = 4_000_002;
    const accessors: unknown[] = [
      { bufferView: 0, componentType: 5121, count: indexCount, type: 'SCALAR' },
    ];
    const meshes: unknown[] = [];
    for (let i = 0; i < 5; i += 1) {
      accessors.push({ componentType: 5126, count: 1000 - i, type: 'VEC3' });
      meshes.push({ primitives: [{ attributes: { POSITION: i + 1 }, indices: 0 }] });
    }
    const buf = glbWithBin({ asset: { version: '2.0' },
      scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
      buffers: [{ byteLength: indexCount }],
      bufferViews: [{ buffer: 0, byteLength: indexCount }],
      accessors, meshes }, new Uint8Array(indexCount));
    expect(() => inspectGlbBytes(buf)).toThrow(/index.*scan|scan.*index/i);
  });
});

describe('cure6 image pixel budget (client)', () => {
  const pngHeader = (width: number, height: number) => {
    const bytes = new Uint8Array(33);
    const view = new DataView(bytes.buffer);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    view.setUint32(8, 13, false);
    bytes.set([0x49, 0x48, 0x44, 0x52], 12); // IHDR
    view.setUint32(16, width, false);
    view.setUint32(20, height, false);
    bytes[24] = 8; bytes[25] = 6;
    return bytes;
  };
  const jpegHeader = (width: number, height: number) => {
    const bytes = new Uint8Array(41);
    const view = new DataView(bytes.buffer);
    let at = 0;
    bytes[at++] = 0xff; bytes[at++] = 0xd8;
    bytes[at++] = 0xff; bytes[at++] = 0xe0;
    view.setUint16(at, 16, false); at += 16;
    bytes[at++] = 0xff; bytes[at++] = 0xc0;
    view.setUint16(at, 17, false); at += 2;
    bytes[at++] = 8;
    view.setUint16(at, height, false); at += 2;
    view.setUint16(at, width, false); at += 2;
    bytes[at++] = 3;
    at += 9;
    bytes[at++] = 0xff; bytes[at] = 0xd9;
    return bytes;
  };
  const webpVp8lHeader = (width: number, height: number) => {
    const bytes = new Uint8Array(25);
    const view = new DataView(bytes.buffer);
    bytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
    view.setUint32(4, bytes.length - 8, true);
    bytes.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
    bytes.set([0x56, 0x50, 0x38, 0x4c], 12); // VP8L
    view.setUint32(16, 5, true);
    bytes[20] = 0x2f;
    view.setUint32(21, ((width - 1) | ((height - 1) << 14)) >>> 0, true);
    return bytes;
  };
  const webpVp8xHeader = (width: number, height: number) => {
    const bytes = new Uint8Array(30);
    const view = new DataView(bytes.buffer);
    bytes.set([0x52, 0x49, 0x46, 0x46], 0);
    view.setUint32(4, bytes.length - 8, true);
    bytes.set([0x57, 0x45, 0x42, 0x50], 8);
    bytes.set([0x56, 0x50, 0x38, 0x58], 12); // VP8X
    view.setUint32(16, 10, true);
    bytes[24] = (width - 1) & 0xff;
    bytes[25] = ((width - 1) >> 8) & 0xff;
    bytes[26] = ((width - 1) >> 16) & 0xff;
    bytes[27] = (height - 1) & 0xff;
    bytes[28] = ((height - 1) >> 8) & 0xff;
    bytes[29] = ((height - 1) >> 16) & 0xff;
    return bytes;
  };
  const webpVp8Header = (width: number, height: number) => {
    const bytes = new Uint8Array(30);
    const view = new DataView(bytes.buffer);
    bytes.set([0x52, 0x49, 0x46, 0x46], 0);
    view.setUint32(4, bytes.length - 8, true);
    bytes.set([0x57, 0x45, 0x42, 0x50], 8);
    bytes.set([0x56, 0x50, 0x38, 0x20], 12); // VP8
    view.setUint32(16, 10, true);
    bytes[23] = 0x9d; bytes[24] = 0x01; bytes[25] = 0x2a;
    view.setUint16(26, width & 0x3fff, true);
    view.setUint16(28, height & 0x3fff, true);
    return bytes;
  };
  const glbWithImages = (list: Uint8Array[], mimeTypes: string[]) => {
    const bin = new Uint8Array(list.reduce((sum, bytes) => sum + bytes.length, 0));
    let offset = 0;
    const bufferViews = list.map((bytes) => {
      const view = { buffer: 0, byteOffset: offset, byteLength: bytes.length };
      bin.set(bytes, offset);
      offset += bytes.length;
      return view;
    });
    return glbWithBin({ asset: { version: '2.0' },
      scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
      buffers: [{ byteLength: bin.length }], bufferViews,
      images: list.map((_, i) => ({ bufferView: i, mimeType: mimeTypes[i] })),
      textures: list.map((_, i) => ({ source: i })),
      accessors: [{ componentType: 5126, count: 3, type: 'VEC3' }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] }, bin);
  };

  it('small PNG/JPEG/WebP headers pass; huge decoded dimensions are refused', () => {
    const small = glbWithImages(
      [pngHeader(2, 3), jpegHeader(4, 5), webpVp8lHeader(6, 7),
        webpVp8xHeader(8, 9), webpVp8Header(10, 11)],
      ['image/png', 'image/jpeg', 'image/webp', 'image/webp', 'image/webp']);
    expect(inspectGlbBytes(small).triangles).toBe(1);

    for (const buf of [
      glbWithImages([pngHeader(30_000, 30_000)], ['image/png']),
      glbWithImages([jpegHeader(5_000, 4_000)], ['image/jpeg']),
      glbWithImages([webpVp8lHeader(16_384, 16_384)], ['image/webp']),
      glbWithImages([webpVp8xHeader(30_000, 30_000)], ['image/webp']),
      glbWithImages([webpVp8Header(16_383, 16_383)], ['image/webp']),
      glbWithImages([pngHeader(3_000, 3_000), pngHeader(3_000, 3_000)],
        ['image/png', 'image/png']),
    ]) {
      expect(() => inspectGlbBytes(buf)).toThrow(/image|pixel/i);
    }
  });

  it('data-URI image dimensions count; corrupt or unsupported images are malformed', () => {
    const huge = pngHeader(30_000, 30_000);
    let binary = '';
    for (const byte of huge) binary += String.fromCharCode(byte);
    const dataUri = glbJsonBuffer({ asset: { version: '2.0' },
      scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
      images: [{ uri: `data:image/png;base64,${btoa(binary)}` }],
      textures: [{ source: 0 }],
      accessors: [{ componentType: 5126, count: 3, type: 'VEC3' }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] });
    expect(() => inspectGlbBytes(dataUri)).toThrow(/image|pixel/i);

    for (const buf of [
      glbWithImages([new TextEncoder().encode('GIF89a123456')], ['image/gif']),
      glbWithImages([pngHeader(2, 2).subarray(0, 20)], ['image/png']),
      glbWithImages([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], ['image/jpeg']),
      glbWithImages([new Uint8Array([0xff, 0xd8,
        ...new Array(100).fill(0xff), ...jpegHeader(2, 2).subarray(2)])], ['image/jpeg']),
      glbWithImages([new TextEncoder().encode('RIFF1234WEBPVP8L1234')], ['image/webp']),
      glbWithImages([pngHeader(2, 2)], ['image/jpeg']),
    ]) {
      expect(() => inspectGlbBytes(buf)).toThrow(/malformed/);
    }
  });
});

describe('cure6 cumulative image-header work budget (client)', () => {
  it('many aliased images cannot make header parsing scan without bound', () => {
    const png = new Uint8Array(33);
    const pngView = new DataView(png.buffer);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    pngView.setUint32(8, 13, false);
    png.set([0x49, 0x48, 0x44, 0x52], 12);
    pngView.setUint32(16, 1, false);
    pngView.setUint32(20, 1, false);
    png[24] = 8; png[25] = 6;
    const manyPngs = glbWithBin({ asset: { version: '2.0' },
      scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
      buffers: [{ byteLength: png.length }],
      bufferViews: [{ buffer: 0, byteLength: png.length }],
      images: Array.from({ length: 10_000 }, () =>
        ({ bufferView: 0, mimeType: 'image/png' })),
      accessors: [{ componentType: 5126, count: 3, type: 'VEC3' }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] }, png);
    expect(() => inspectGlbBytes(manyPngs)).toThrow(/image header/i);

    const jpegParts: number[] = [0xff, 0xd8];
    for (let i = 0; i < 4095; i += 1) jpegParts.push(0xff, 0xe0, 0x00, 0x02);
    jpegParts.push(0xff, 0xc0, 0x00, 0x11, 8, 0, 1, 0, 1, 3,
      1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9);
    const jpeg = new Uint8Array(jpegParts);
    const manyJpegs = glbWithBin({ asset: { version: '2.0' },
      scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
      buffers: [{ byteLength: jpeg.length }],
      bufferViews: [{ buffer: 0, byteLength: jpeg.length }],
      images: Array.from({ length: 20 }, () =>
        ({ bufferView: 0, mimeType: 'image/jpeg' })),
      accessors: [{ componentType: 5126, count: 3, type: 'VEC3' }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }] }, jpeg);
    expect(() => inspectGlbBytes(manyJpegs)).toThrow(/image header/i);
  });
});
