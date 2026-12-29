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
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  TextureLoader,
  Vector2,
  type Material,
  type Object3D,
  type Texture,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import {
  DEFAULT_MATERIAL,
  TEXTURE_SLOTS,
  colorItemSize,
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
    extensionsUsed?: string[];
    nodes?: Array<{ extensions?: Record<string, unknown> }>;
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
  // GPU instancing would silently collapse to one copy in the editor
  // (and bypass the triangle budget uncounted): refuse it.
  if ([...(json.extensionsUsed || []), ...(json.extensionsRequired || [])].includes('EXT_mesh_gpu_instancing')
    || (json.nodes || []).some((n) => n?.extensions?.EXT_mesh_gpu_instancing)) {
    throw new Error('This model uses GPU instancing, which the editor cannot preserve yet.');
  }
  let triangles = 0;
  for (const mesh of json.meshes || []) {
    for (const prim of mesh.primitives || []) {
      const mode = prim.mode ?? 4;
      if (!Number.isInteger(mode) || mode < 0 || mode > 6) {
        throw new Error('This GLB file is malformed.');
      }
      const accessorAt = (ref: number | undefined) => {
        if (ref === undefined) return null;
        if (!Number.isInteger(ref) || ref < 0 || ref >= (json.accessors?.length ?? 0)) return undefined;
        return json.accessors?.[ref] ?? null;
      };
      const idx = accessorAt(prim.indices);
      const pos = accessorAt(prim.attributes?.POSITION);
      if (idx === undefined || pos === undefined) throw new Error('This GLB file is malformed.');
      const count = idx ? idx.count : pos ? pos.count : NaN;
      if (!Number.isInteger(count) || (count as number) < 0) {
        throw new Error('This GLB file is malformed.');
      }
      if (mode === 4) triangles += Math.floor((count as number) / 3);
      else if (mode === 5 || mode === 6) triangles += Math.max(0, (count as number) - 2); // strip / fan
      else {
        // Points/lines have no triangle representation in the editor;
        // refuse instead of silently dropping them.
        throw new Error('This model contains points or lines, which the editor cannot preserve yet.');
      }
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

const PHYSICAL_MAP_SLOTS = [
  'clearcoatMap', 'clearcoatRoughnessMap', 'clearcoatNormalMap',
  'transmissionMap', 'thicknessMap', 'specularMap', 'specularColorMap',
  'sheenColorMap', 'sheenRoughnessMap', 'iridescenceMap',
  'iridescenceThicknessMap', 'anisotropyMap',
] as const;

function materialState(source: Material | undefined): PartMaterial {
  if (!source) return { ...DEFAULT_MATERIAL, textures: {}, textureSourceIds: {} };
  const std = source as MeshStandardMaterial;
  const isPhysical = Boolean((source as MeshPhysicalMaterial).isMeshPhysicalMaterial);
  const isBasic = Boolean((source as MeshBasicMaterial).isMeshBasicMaterial);
  if (!isPhysical && !isBasic && !std.isMeshStandardMaterial) {
    throw new Error('This model uses a material type the editor cannot preserve yet.');
  }
  if (isPhysical) {
    for (const slot of PHYSICAL_MAP_SLOTS) {
      if ((source as unknown as Record<string, unknown>)[slot]) {
        throw new Error('This model uses physical-material texture maps the editor cannot preserve yet.');
      }
    }
  }
  const textures: PartMaterial['textures'] = {};
  const textureChannels: NonNullable<PartMaterial['textureChannels']> = {};
  const textureColorSpaces: NonNullable<PartMaterial['textureColorSpaces']> = {};
  for (const slot of TEXTURE_SLOTS) {
    const tex = (source as unknown as Record<string, Texture | null>)[slot];
    if (tex) {
      textures[slot] = textureToUrl(tex);
      textureChannels[slot] = tex.channel ?? 0;
      textureColorSpaces[slot] = tex.colorSpace ?? '';
    }
  }
  const phys = source as MeshPhysicalMaterial;
  return {
    color: std.color ? `#${std.color.getHexString()}` : DEFAULT_MATERIAL.color,
    roughness: std.roughness ?? DEFAULT_MATERIAL.roughness,
    metalness: std.metalness ?? DEFAULT_MATERIAL.metalness,
    opacity: source.opacity ?? 1,
    transparent: Boolean(source.transparent),
    alphaTest: source.alphaTest ?? 0,
    side: sideName(source.side),
    emissive: std.emissive ? `#${std.emissive.getHexString()}` : '#000000',
    emissiveIntensity: std.emissiveIntensity ?? 1,
    vertexColors: Boolean(std.vertexColors),
    kind: isBasic ? 'unlit' : 'standard',
    physical: isPhysical ? {
      clearcoat: phys.clearcoat ?? 0,
      clearcoatRoughness: phys.clearcoatRoughness ?? 0,
      transmission: phys.transmission ?? 0,
      thickness: phys.thickness ?? 0,
      ior: phys.ior ?? 1.5,
      specularIntensity: phys.specularIntensity ?? 1,
      specularColor: phys.specularColor ? `#${phys.specularColor.getHexString()}` : '#ffffff',
      sheen: phys.sheen ?? 0,
      sheenRoughness: phys.sheenRoughness ?? 0,
      sheenColor: phys.sheenColor ? `#${phys.sheenColor.getHexString()}` : '#000000',
      iridescence: phys.iridescence ?? 0,
      iridescenceIOR: phys.iridescenceIOR ?? 1.3,
      anisotropy: phys.anisotropy ?? 0,
    } : undefined,
    normalScale: std.normalScale ? [std.normalScale.x, std.normalScale.y] : undefined,
    textures,
    textureSourceIds: {},
    textureLocalImport: false,
    textureChannels,
    textureColorSpaces,
  };
}

interface RawGeometry {
  positions: Float32Array;
  normals: Float32Array | null;
  uvs: Float32Array | null;
  uv1s: Float32Array | null;
  colors: Float32Array | null;
  colorItemSize: 3 | 4;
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
    uv1s: carry(raw.uv1s, 2),
    colors: carry(raw.colors, raw.colorItemSize),
    colorItemSize: raw.colorItemSize,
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
    if ((obj as unknown as { isPoints?: boolean }).isPoints
      || (obj as unknown as { isLine?: boolean }).isLine) {
      throw new Error('This model contains points or lines, which the editor cannot preserve yet.');
    }
    if ((obj as unknown as { isInstancedMesh?: boolean }).isInstancedMesh) {
      throw new Error('This model uses GPU instancing, which the editor cannot preserve yet.');
    }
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
        const uv1Attr = geometry.getAttribute('uv1');
        const colorAttr = geometry.getAttribute('color');
        const raw: RawGeometry = {
          positions: new Float32Array(posAttr.array as ArrayLike<number>),
          normals: normalAttr ? new Float32Array(normalAttr.array as ArrayLike<number>) : null,
          uvs: uvAttr ? new Float32Array(uvAttr.array as ArrayLike<number>) : null,
          uv1s: uv1Attr ? new Float32Array(uv1Attr.array as ArrayLike<number>) : null,
          colors: colorAttr ? new Float32Array(colorAttr.array as ArrayLike<number>) : null,
          colorItemSize: colorAttr && colorAttr.itemSize === 4 ? 4 : 3,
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
          const source = materials[group.materialIndex ?? 0] as Material | undefined;
          const { colorItemSize: _colorItemSize, ...geoFields } = geo;
          parts.push({
            id: nextPartId(),
            name: multi
              ? `${mesh.name || 'Part'} [${source?.name || `material ${(group.materialIndex ?? 0) + 1}`}]`
              : mesh.name || `Part ${parts.length + 1}`,
            ...geoFields,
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

export interface TextureLoadOptions {
  /** UV channel the slot samples (0 = TEXCOORD_0, 1 = TEXCOORD_1). */
  channel?: number;
  /** Authored colour space: 'srgb' for colour maps, '' (linear) for data
   *  maps such as normal/roughness. Forcing srgb on a normal map — the
   *  old behaviour — corrupts it. */
  colorSpace?: string;
}

export function loadTexture(url: string, opts: TextureLoadOptions = {}): Promise<Texture> {
  // Only embedded, local-file, or same-origin owned-record images. Never
  // fetch an arbitrary external URL for a texture.
  if (!/^(data:|blob:|\/api\/)/.test(url)) {
    return Promise.reject(new Error('That texture source is not allowed.'));
  }
  const channel = opts.channel ?? 0;
  const colorSpace = opts.colorSpace ?? 'srgb';
  const cacheKey = `${channel}|${colorSpace}|${url}`;
  let pending = textureCache.get(cacheKey);
  if (!pending) {
    pending = new TextureLoader().loadAsync(url).then((tex) => {
      tex.flipY = false;
      tex.channel = channel;
      tex.colorSpace = colorSpace as Texture['colorSpace'];
      return tex;
    });
    textureCache.set(cacheKey, pending);
  }
  return pending;
}

/** Default colour space per slot when the source did not record one. */
export function defaultTextureColorSpace(slot: TextureSlot): string {
  return slot === 'map' || slot === 'emissiveMap' ? 'srgb' : '';
}

export function partToMesh(
  part: ModelPart,
  textures: Partial<Record<TextureSlot, Texture | null>> = {},
): Mesh {
  const geometry = new BufferGeometry();
  // Copy every attribute array: the BVH reorders the index buffer and
  // sculpt refits write positions in place — sharing the part's arrays
  // would mutate editor state (and corrupt the undo base) behind its back.
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(part.positions), 3));
  if (part.normals && part.normals.length === part.positions.length) {
    geometry.setAttribute('normal', new BufferAttribute(new Float32Array(part.normals), 3));
  }
  if (part.uvs && part.uvs.length === (part.positions.length / 3) * 2) {
    geometry.setAttribute('uv', new BufferAttribute(new Float32Array(part.uvs), 2));
  }
  if (part.uv1s && part.uv1s.length === (part.positions.length / 3) * 2) {
    geometry.setAttribute('uv1', new BufferAttribute(new Float32Array(part.uv1s), 2));
  }
  if (part.colors && part.colors.length >= part.positions.length) {
    geometry.setAttribute('color', new BufferAttribute(new Float32Array(part.colors), colorItemSize(part)));
  }
  geometry.setIndex(new BufferAttribute(new Uint32Array(part.indices), 1));
  // Recomputed normals respect split vertices: duplicated seam vertices
  // are distinct indices, so each keeps its own face normal.
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
  const m = part.material;
  const side = m.side === 'double' ? DoubleSide : m.side === 'back' ? BackSide : FrontSide;
  // glTF alphaMode is exclusive (OPAQUE | MASK | BLEND): a material
  // with an alpha cutoff exports as MASK, otherwise blending wins.
  const transparent = m.alphaTest > 0 ? false : m.transparent || m.opacity < 1;
  const vertexColors = m.vertexColors && Boolean(geometry.getAttribute('color'));
  let material: Material;
  if (m.kind === 'unlit') {
    material = new MeshBasicMaterial({
      color: new Color(m.color),
      opacity: m.opacity,
      transparent,
      alphaTest: m.alphaTest,
      side,
      vertexColors,
    });
  } else if (m.physical) {
    material = new MeshPhysicalMaterial({
      color: new Color(m.color),
      roughness: m.roughness,
      metalness: m.metalness,
      opacity: m.opacity,
      transparent,
      alphaTest: m.alphaTest,
      side,
      emissive: new Color(m.emissive),
      emissiveIntensity: m.emissiveIntensity,
      vertexColors,
      clearcoat: m.physical.clearcoat,
      clearcoatRoughness: m.physical.clearcoatRoughness,
      transmission: m.physical.transmission,
      thickness: m.physical.thickness,
      ior: m.physical.ior,
      specularIntensity: m.physical.specularIntensity,
      specularColor: new Color(m.physical.specularColor),
      sheen: m.physical.sheen,
      sheenRoughness: m.physical.sheenRoughness,
      sheenColor: new Color(m.physical.sheenColor),
      iridescence: m.physical.iridescence,
      iridescenceIOR: m.physical.iridescenceIOR,
      anisotropy: m.physical.anisotropy,
    });
  } else {
    material = new MeshStandardMaterial({
      color: new Color(m.color),
      roughness: m.roughness,
      metalness: m.metalness,
      opacity: m.opacity,
      transparent,
      alphaTest: m.alphaTest,
      side,
      emissive: new Color(m.emissive),
      emissiveIntensity: m.emissiveIntensity,
      vertexColors,
    });
  }
  if (m.normalScale && (material as MeshStandardMaterial).normalScale) {
    (material as MeshStandardMaterial).normalScale = new Vector2(m.normalScale[0], m.normalScale[1]);
  }
  for (const slot of TEXTURE_SLOTS) {
    const tex = textures[slot];
    const channel = m.textureChannels?.[slot] ?? tex?.channel ?? 0;
    const uvAttr = channel === 1 ? geometry.getAttribute('uv1') : geometry.getAttribute('uv');
    if (tex && uvAttr) {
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
    // glTF has no back-face-only material: exporting would silently flip
    // it to front-facing. Refuse honestly until the side is changed.
    if (part.material.side === 'back') {
      throw new Error(`"${part.name}" is back-face-only, which GLB cannot represent. Change its side to Front or Double-sided before saving.`);
    }
    const textures: Partial<Record<TextureSlot, Texture | null>> = {};
    for (const slot of TEXTURE_SLOTS) {
      const url = part.material.textures[slot];
      if (!url) continue;
      const channel = part.material.textureChannels?.[slot] ?? 0;
      if (channel === 1 ? !part.uv1s : !part.uvs) {
        throw new Error(`"${part.name}" has a texture but no UV map for it, so exporting would silently drop the texture. Remove the texture first.`);
      }
      textures[slot] = await loadTexture(url, {
        channel,
        colorSpace: part.material.textureColorSpaces?.[slot] ?? defaultTextureColorSpace(slot),
      });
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
