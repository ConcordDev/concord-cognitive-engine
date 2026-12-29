/**
 * Convert between GLB bytes and the editor's part list.
 * Loading bakes node transforms into part geometry so every later
 * operation works in one coordinate space. Export goes through
 * GLTFExporter (binary), preserving part count and names.
 *
 * Fidelity contract: texture slots, emissive, double-sided, alpha
 * (opacity/transparent/alphaTest), multi-material groups (split into
 * one part per group), hidden parts, split normals, UVs and vertex
 * colours all survive load → save. Content the editor cannot represent
 * (skinning, morph targets, animations, external URIs, unreadable
 * textures) is refused with an honest error instead of being silently
 * destroyed.
 */

import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  FrontSide,
  Group,
  LoadingManager,
  Mesh,
  MeshStandardMaterial,
  TextureLoader,
  type Object3D,
  type Texture,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import {
  DEFAULT_MATERIAL,
  TEXTURE_SLOTS,
  nextPartId,
  type MaterialSide,
  type ModelPart,
  type ModelState,
  type PartMaterial,
  type TextureSlot,
} from './parts';

export const MAX_GLB_BYTES = 64 * 1024 * 1024;
export const MAX_GLB_TRIANGLES = 5_000_000;

/**
 * Structural pre-guard before the parser ever sees untrusted bytes:
 * size, magic, JSON chunk bounds, external buffer/image URIs (refused —
 * the loader must never fetch the network), triangle budget.
 */
export function inspectGlbBytes(data: ArrayBuffer): { triangles: number } {
  if (data.byteLength > MAX_GLB_BYTES) {
    throw new Error(`This model is larger than ${MAX_GLB_BYTES / (1024 * 1024)} MB and cannot be opened in the editor.`);
  }
  if (data.byteLength < 20) throw new Error('This file is not a binary glTF (GLB) model.');
  const view = new DataView(data);
  if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2) {
    throw new Error('This file is not a binary glTF (GLB) model.');
  }
  if (view.getUint32(8, true) !== data.byteLength) throw new Error('This GLB file is malformed.');
  const jsonLength = view.getUint32(12, true);
  if (view.getUint32(16, true) !== 0x4e4f534a || 20 + jsonLength > data.byteLength) {
    throw new Error('This GLB file is malformed.');
  }
  let json: {
    asset?: { version?: string };
    buffers?: Array<{ uri?: string }>;
    images?: Array<{ uri?: string }>;
    accessors?: Array<{ count?: number }>;
    meshes?: Array<{ primitives?: Array<{ mode?: number; indices?: number; attributes?: { POSITION?: number } }> }>;
    extensionsRequired?: string[];
  };
  try {
    json = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 20, jsonLength)));
  } catch {
    throw new Error('This GLB file is malformed.');
  }
  if (!String(json.asset?.version || '').startsWith('2')) {
    throw new Error('This file is not a glTF 2.0 model.');
  }
  for (const list of [json.buffers, json.images]) {
    for (const entry of list || []) {
      if (typeof entry?.uri === 'string' && entry.uri && !entry.uri.startsWith('data:')) {
        throw new Error('This model references external files, which the editor will not fetch. Export it as a self-contained GLB first.');
      }
    }
  }
  if ((json.extensionsRequired || []).includes('KHR_draco_mesh_compression')) {
    throw new Error('This model uses Draco compression, which the editor cannot decode yet.');
  }
  let triangles = 0;
  for (const mesh of json.meshes || []) {
    for (const prim of mesh.primitives || []) {
      if ((prim.mode ?? 4) !== 4) continue;
      const count = prim.indices !== undefined
        ? json.accessors?.[prim.indices]?.count
        : json.accessors?.[prim.attributes?.POSITION ?? -1]?.count;
      if (!Number.isFinite(count)) throw new Error('This GLB file is malformed.');
      triangles += Math.floor((count as number) / 3);
      if (triangles > MAX_GLB_TRIANGLES) {
        throw new Error(`This model has over ${MAX_GLB_TRIANGLES.toLocaleString()} triangles and is too large for the editor.`);
      }
    }
  }
  return { triangles };
}

function sideName(side: number | undefined): MaterialSide {
  if (side === DoubleSide) return 'double';
  if (side === BackSide) return 'back';
  return 'front';
}

/** Embedded texture image → data URL, so it survives editing and export. */
function textureToUrl(texture: Texture): string {
  const image = texture.image as
    | { src?: string; width?: number; height?: number; data?: Uint8ClampedArray }
    | undefined;
  if (image && typeof image.src === 'string' && image.src.startsWith('data:')) return image.src;
  if (typeof document !== 'undefined' && image && image.width && image.height) {
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      if (image.data) {
        ctx.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
      } else {
        ctx.drawImage(image as CanvasImageSource, 0, 0);
      }
      return canvas.toDataURL('image/png');
    }
  }
  throw new Error('This model has a texture the editor cannot read, so it cannot be edited without losing it.');
}

function materialState(source: MeshStandardMaterial | undefined): PartMaterial {
  if (!source) return { ...DEFAULT_MATERIAL, textures: {}, textureSourceIds: {} };
  const textures: PartMaterial['textures'] = {};
  for (const slot of TEXTURE_SLOTS) {
    const tex = (source as unknown as Record<string, Texture | null>)[slot];
    if (tex) textures[slot] = textureToUrl(tex);
  }
  return {
    color: source.color ? `#${source.color.getHexString()}` : DEFAULT_MATERIAL.color,
    roughness: source.roughness ?? DEFAULT_MATERIAL.roughness,
    metalness: source.metalness ?? DEFAULT_MATERIAL.metalness,
    opacity: source.opacity ?? 1,
    transparent: Boolean(source.transparent),
    alphaTest: source.alphaTest ?? 0,
    side: sideName(source.side),
    emissive: source.emissive ? `#${source.emissive.getHexString()}` : '#000000',
    emissiveIntensity: source.emissiveIntensity ?? 1,
    vertexColors: Boolean(source.vertexColors),
    textures,
    textureSourceIds: {},
    textureLocalImport: false,
  };
}

interface RawGeometry {
  positions: Float32Array;
  normals: Float32Array | null;
  uvs: Float32Array | null;
  colors: Float32Array | null;
  indices: Uint32Array;
}

/** Compact a triangle slice to its referenced vertices, carrying attributes. */
function compactSlice(raw: RawGeometry, slice: Uint32Array): RawGeometry {
  const remap = new Map<number, number>();
  const indices = new Uint32Array(slice.length);
  slice.forEach((v, i) => {
    let mapped = remap.get(v);
    if (mapped === undefined) {
      mapped = remap.size;
      remap.set(v, mapped);
    }
    indices[i] = mapped;
  });
  const carry = (attr: Float32Array | null, itemSize: number) => {
    if (!attr) return null;
    const out = new Float32Array(remap.size * itemSize);
    for (const [src, dst] of remap) {
      for (let k = 0; k < itemSize; k++) out[dst * itemSize + k] = attr[src * itemSize + k];
    }
    return out;
  };
  return {
    positions: carry(raw.positions, 3) as Float32Array,
    normals: carry(raw.normals, 3),
    uvs: carry(raw.uvs, 2),
    colors: carry(raw.colors, 3),
    indices,
  };
}

export function sceneToState(root: Object3D, opts: { animations?: unknown[] } = {}): ModelState {
  if (opts.animations && opts.animations.length > 0) {
    throw new Error('This model has animations, which the editor cannot preserve yet, so it will not open it and silently drop them.');
  }
  root.updateMatrixWorld(true);
  const parts: ModelPart[] = [];
  const walk = (obj: Object3D, ancestorVisible: boolean) => {
    const visible = ancestorVisible && obj.visible !== false
      && !(obj.userData as { concordHidden?: boolean } | undefined)?.concordHidden;
    const mesh = obj as Mesh;
    if (mesh.isMesh) {
      if ((mesh as unknown as { isSkinnedMesh?: boolean }).isSkinnedMesh) {
        throw new Error('This model is skinned (rigged), which the editor cannot preserve yet.');
      }
      const geometry = (mesh.geometry as BufferGeometry).clone();
      if (geometry.morphAttributes && Object.keys(geometry.morphAttributes).length > 0) {
        throw new Error('This model has morph targets, which the editor cannot preserve yet.');
      }
      if (geometry.getAttribute('skinIndex') || geometry.getAttribute('skinWeight')) {
        throw new Error('This model is skinned (rigged), which the editor cannot preserve yet.');
      }
      geometry.applyMatrix4(mesh.matrixWorld);
      const posAttr = geometry.getAttribute('position');
      if (posAttr) {
        const normalAttr = geometry.getAttribute('normal');
        const uvAttr = geometry.getAttribute('uv');
        const colorAttr = geometry.getAttribute('color');
        const raw: RawGeometry = {
          positions: new Float32Array(posAttr.array as ArrayLike<number>),
          normals: normalAttr ? new Float32Array(normalAttr.array as ArrayLike<number>) : null,
          uvs: uvAttr ? new Float32Array(uvAttr.array as ArrayLike<number>) : null,
          colors: colorAttr ? new Float32Array(colorAttr.array as ArrayLike<number>) : null,
          indices: geometry.index
            ? new Uint32Array(geometry.index.array as ArrayLike<number>)
            : Uint32Array.from({ length: posAttr.count }, (_, i) => i),
        };
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const groups = geometry.groups && geometry.groups.length > 0
          ? geometry.groups
          : [{ start: 0, count: raw.indices.length, materialIndex: 0 }];
        const multi = materials.length > 1;
        for (const group of groups) {
          if (!group.count) continue;
          const slice = raw.indices.subarray(group.start, group.start + group.count);
          const geo = multi ? compactSlice(raw, new Uint32Array(slice)) : raw;
          const source = materials[group.materialIndex ?? 0] as MeshStandardMaterial | undefined;
          parts.push({
            id: nextPartId(),
            name: multi
              ? `${mesh.name || 'Part'} [${source?.name || `material ${(group.materialIndex ?? 0) + 1}`}]`
              : mesh.name || `Part ${parts.length + 1}`,
            ...geo,
            material: materialState(source),
            visible,
            sourceDtuId: null,
            localImport: false,
          });
        }
      }
    }
    for (const child of obj.children) walk(child, visible);
  };
  walk(root, true);
  return { parts };
}

export async function loadGlbState(data: ArrayBuffer): Promise<ModelState> {
  inspectGlbBytes(data);
  // Belt and braces: even if a URI slips past inspection, the loader's
  // URL resolver refuses anything that is not embedded data.
  const manager = new LoadingManager();
  manager.setURLModifier((url) => {
    if (url.startsWith('data:') || url.startsWith('blob:')) return url;
    throw new Error('This model references external files, which the editor will not fetch.');
  });
  const loader = new GLTFLoader(manager);
  const gltf = await loader.parseAsync(data, '');
  return sceneToState(gltf.scene, { animations: gltf.animations });
}

const textureCache = new Map<string, Promise<Texture>>();

export function loadTexture(url: string): Promise<Texture> {
  // Only embedded, local-file, or same-origin owned-record images. Never
  // fetch an arbitrary external URL for a texture.
  if (!/^(data:|blob:|\/api\/)/.test(url)) {
    return Promise.reject(new Error('That texture source is not allowed.'));
  }
  let pending = textureCache.get(url);
  if (!pending) {
    pending = new TextureLoader().loadAsync(url).then((tex) => {
      tex.flipY = false;
      tex.colorSpace = 'srgb';
      return tex;
    });
    textureCache.set(url, pending);
  }
  return pending;
}

export function partToMesh(
  part: ModelPart,
  textures: Partial<Record<TextureSlot, Texture | null>> = {},
): Mesh {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(part.positions, 3));
  if (part.normals && part.normals.length === part.positions.length) {
    geometry.setAttribute('normal', new BufferAttribute(part.normals, 3));
  }
  if (part.uvs && part.uvs.length === (part.positions.length / 3) * 2) {
    geometry.setAttribute('uv', new BufferAttribute(part.uvs, 2));
  }
  if (part.colors && part.colors.length >= part.positions.length) {
    geometry.setAttribute('color', new BufferAttribute(part.colors, 3));
  }
  geometry.setIndex(new BufferAttribute(part.indices, 1));
  // Recomputed normals respect split vertices: duplicated seam vertices
  // are distinct indices, so each keeps its own face normal.
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
  const m = part.material;
  const material = new MeshStandardMaterial({
    color: new Color(m.color),
    roughness: m.roughness,
    metalness: m.metalness,
    opacity: m.opacity,
    // glTF alphaMode is exclusive (OPAQUE | MASK | BLEND): a material
    // with an alpha cutoff exports as MASK, otherwise blending wins.
    transparent: m.alphaTest > 0 ? false : m.transparent || m.opacity < 1,
    alphaTest: m.alphaTest,
    side: m.side === 'double' ? DoubleSide : m.side === 'back' ? BackSide : FrontSide,
    emissive: new Color(m.emissive),
    emissiveIntensity: m.emissiveIntensity,
    vertexColors: m.vertexColors && Boolean(geometry.getAttribute('color')),
  });
  for (const slot of TEXTURE_SLOTS) {
    const tex = textures[slot];
    if (tex && geometry.getAttribute('uv')) {
      (material as unknown as Record<string, Texture | null>)[slot] = tex;
    }
  }
  const mesh = new Mesh(geometry, material);
  mesh.name = part.name;
  mesh.visible = part.visible;
  return mesh;
}

/** Export the visible and hidden parts alike; visibility rides on the node. */
export async function exportGlb(state: ModelState): Promise<ArrayBuffer> {
  const group = new Group();
  for (const part of state.parts) {
    const textures: Partial<Record<TextureSlot, Texture | null>> = {};
    for (const slot of TEXTURE_SLOTS) {
      const url = part.material.textures[slot];
      if (!url) continue;
      if (!part.uvs) {
        throw new Error(`"${part.name}" has a texture but no UV map, so exporting would silently drop the texture. Remove the texture first.`);
      }
      textures[slot] = await loadTexture(url);
    }
    const mesh = partToMesh(part, textures);
    if (!part.visible) {
      // GLTFExporter skips invisible nodes entirely; carry hidden state in
      // node extras instead so the part survives the round-trip.
      mesh.visible = true;
      mesh.userData.concordHidden = true;
    }
    group.add(mesh);
  }
  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(group, { binary: true });
  if (!(result instanceof ArrayBuffer)) throw new Error('export_not_binary');
  return result;
}
