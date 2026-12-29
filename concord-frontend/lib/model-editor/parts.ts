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
  };
}

export function clonePart(part: ModelPart): ModelPart {
  return {
    ...part,
    positions: new Float32Array(part.positions),
    normals: part.normals ? new Float32Array(part.normals) : null,
    uvs: part.uvs ? new Float32Array(part.uvs) : null,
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
