/**
 * Editable part state for the model editor. A model is a flat list of
 * parts; each part owns its geometry arrays and material settings, so a
 * whole-model snapshot is a plain structured clone (undo/redo).
 *
 * Material state carries everything load → edit → save must preserve:
 * base colour, emissive, roughness/metalness, opacity/transparency,
 * alpha test, side (double-sided), vertex colours and every texture
 * slot. Texture provenance (which owned record a texture came from, or
 * a local file) rides along so a save can declare its sources and the
 * server can enforce the most restrictive licence class.
 */

export type TextureSlot =
  | 'map' | 'emissiveMap' | 'normalMap' | 'roughnessMap' | 'metalnessMap' | 'aoMap';

export const TEXTURE_SLOTS: TextureSlot[] = [
  'map', 'emissiveMap', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap',
];

export type MaterialSide = 'front' | 'back' | 'double';

/** Scalar MeshPhysicalMaterial properties the editor preserves verbatim.
 *  Physical texture slots beyond TEXTURE_SLOTS are refused at load. */
export interface PhysicalMaterialProps {
  clearcoat: number;
  clearcoatRoughness: number;
  transmission: number;
  thickness: number;
  ior: number;
  specularIntensity: number;
  specularColor: string;
  sheen: number;
  sheenRoughness: number;
  sheenColor: string;
  iridescence: number;
  iridescenceIOR: number;
  iridescenceThicknessMinimum: number;
  iridescenceThicknessMaximum: number;
  anisotropy: number;
  anisotropyRotation: number;
  dispersion: number;
  /** KHR_materials_volume attenuation distance; null = Infinity (none). */
  attenuationDistance: number | null;
  attenuationColor: string;
  clearcoatNormalScale: [number, number];
}

/** KHR_texture_transform + sampler state (wrap + filters) for one slot. */
export interface TextureTransformState {
  offset: [number, number];
  repeat: [number, number];
  rotation: number;
  center: [number, number];
  wrapS: number;
  wrapT: number;
  /** Sampler magnification filter (three.js constant); absent = default. */
  magFilter?: number;
  /** Sampler minification filter (three.js constant); absent = default. */
  minFilter?: number;
}

export interface PartMaterial {
  color: string;
  roughness: number;
  metalness: number;
  opacity: number;
  transparent: boolean;
  alphaTest: number;
  side: MaterialSide;
  emissive: string;
  emissiveIntensity: number;
  vertexColors: boolean;
  /** 'unlit' = KHR_materials_unlit (MeshBasicMaterial); default standard. */
  kind?: 'standard' | 'unlit';
  /** Present when the source material was MeshPhysicalMaterial. */
  physical?: PhysicalMaterialProps;
  /** Normal-map scale (x, y), preserved from the source material. */
  normalScale?: [number, number];
  /** UV channel each texture slot samples (0 = TEXCOORD_0, 1 = TEXCOORD_1). */
  textureChannels?: Partial<Record<TextureSlot, number>>;
  /** Colour space each texture slot was authored in ('srgb' | ''). */
  textureColorSpaces?: Partial<Record<TextureSlot, string>>;
  /** Texture transform / wrap each slot was authored with. */
  textureTransforms?: Partial<Record<TextureSlot, TextureTransformState>>;
  /** Occlusion-map strength (glTF occlusionTexture.strength). */
  aoMapIntensity?: number;
  /** Texture image per slot: data URL (embedded), blob URL (local file)
   *  or same-origin stream URL (the user's own uploaded image). */
  textures: Partial<Record<TextureSlot, string>>;
  /** Owned record id each texture came from; null = embedded/local. */
  textureSourceIds: Partial<Record<TextureSlot, string | null>>;
  /** True when any texture came from a local file (licence unknown). */
  textureLocalImport: boolean;
}

export interface ModelPart {
  id: string;
  name: string;
  positions: Float32Array;
  normals: Float32Array | null;
  uvs: Float32Array | null;
  /** TEXCOORD_1, when present (textures may sample it via channel 1). */
  uv1s?: Float32Array | null;
  /** Vertex colours, 3 (RGB) or 4 (RGBA) components per vertex. */
  colors: Float32Array | null;
  indices: Uint32Array;
  material: PartMaterial;
  visible: boolean;
  /** Owned record this part was merged from, if any. */
  sourceDtuId: string | null;
  /** True when this part came from a local file (licence unknown). */
  localImport: boolean;
}

export interface ModelState {
  parts: ModelPart[];
}

export function cloneMaterial(material: PartMaterial): PartMaterial {
  return {
    ...material,
    textures: { ...material.textures },
    textureSourceIds: { ...material.textureSourceIds },
    physical: material.physical ? { ...material.physical } : undefined,
    normalScale: material.normalScale ? [...material.normalScale] : undefined,
    textureChannels: material.textureChannels ? { ...material.textureChannels } : undefined,
    textureColorSpaces: material.textureColorSpaces ? { ...material.textureColorSpaces } : undefined,
    textureTransforms: material.textureTransforms
      ? Object.fromEntries(Object.entries(material.textureTransforms).map(([slot, t]) => [slot, t ? {
          offset: [...t.offset], repeat: [...t.repeat], rotation: t.rotation,
          center: [...t.center], wrapS: t.wrapS, wrapT: t.wrapT,
          magFilter: t.magFilter, minFilter: t.minFilter,
        } : t]))
      : undefined,
  };
}

/** Components per vertex in a part's colour attribute (3 or 4). */
export function colorItemSize(part: Pick<ModelPart, 'positions' | 'colors'>): 3 | 4 {
  if (!part.colors) return 3;
  const vertices = part.positions.length / 3;
  return vertices > 0 && part.colors.length === vertices * 4 ? 4 : 3;
}

export function clonePart(part: ModelPart): ModelPart {
  return {
    ...part,
    positions: new Float32Array(part.positions),
    normals: part.normals ? new Float32Array(part.normals) : null,
    uvs: part.uvs ? new Float32Array(part.uvs) : null,
    uv1s: part.uv1s ? new Float32Array(part.uv1s) : null,
    colors: part.colors ? new Float32Array(part.colors) : null,
    indices: new Uint32Array(part.indices),
    material: cloneMaterial(part.material),
  };
}

export function cloneState(state: ModelState): ModelState {
  return { parts: state.parts.map(clonePart) };
}

export function totalTriangles(state: ModelState): number {
  return state.parts.reduce((n, p) => n + Math.floor(p.indices.length / 3), 0);
}

export const LARGE_MODEL_TRIANGLES = 500_000;

export function isLargeModel(state: ModelState): boolean {
  return totalTriangles(state) > LARGE_MODEL_TRIANGLES;
}

let partSeq = 0;
export function nextPartId(): string {
  partSeq += 1;
  return `part-${Date.now().toString(36)}-${partSeq}`;
}

export const DEFAULT_MATERIAL: PartMaterial = {
  color: '#b8bcc4',
  roughness: 0.55,
  metalness: 0.1,
  opacity: 1,
  transparent: false,
  alphaTest: 0,
  side: 'front',
  emissive: '#000000',
  emissiveIntensity: 1,
  vertexColors: false,
  textures: {},
  textureSourceIds: {},
  textureLocalImport: false,
};

/** Declared save sources for a state: merged/texture record ids + local flag. */
export function declaredSources(state: ModelState): {
  mergedSourceIds: string[];
  textureSourceIds: string[];
  localImport: boolean;
} {
  const merged = new Set<string>();
  const textures = new Set<string>();
  let localImport = false;
  for (const part of state.parts) {
    if (part.sourceDtuId) merged.add(part.sourceDtuId);
    if (part.localImport) localImport = true;
    if (part.material.textureLocalImport) localImport = true;
    for (const slot of TEXTURE_SLOTS) {
      const id = part.material.textureSourceIds[slot];
      if (id) textures.add(id);
    }
  }
  return {
    mergedSourceIds: [...merged],
    textureSourceIds: [...textures],
    localImport,
  };
}

/**
 * Assign (or remove) a texture slot from a NEW source — owned record,
 * local file, or removal. The previous texture's channel, colour space
 * and transform must not leak onto the new image: an owned texture
 * inheriting channel 1 / linear / a repeat transform from the embedded
 * texture it replaced samples the wrong UV set or exports wrong.
 */
export function withTextureSlot(
  material: PartMaterial,
  slot: TextureSlot,
  url: string | undefined,
  sourceId: string | null,
  localImport: boolean,
): PartMaterial {
  const textures = { ...material.textures };
  if (url) textures[slot] = url; else delete textures[slot];
  const textureTransforms = { ...material.textureTransforms };
  delete textureTransforms[slot];
  return {
    ...material,
    textures,
    textureSourceIds: { ...material.textureSourceIds, [slot]: sourceId },
    textureChannels: { ...material.textureChannels, [slot]: 0 },
    textureColorSpaces: {
      ...material.textureColorSpaces,
      [slot]: slot === 'map' || slot === 'emissiveMap' ? 'srgb' : '',
    },
    textureTransforms,
    textureLocalImport: localImport,
  };
}
