/**
 * Editable part state for the model editor. A model is a flat list of
 * parts; each part owns its geometry arrays and material settings, so a
 * whole-model snapshot is a plain structured clone (undo/redo).
 */

export interface PartMaterial {
  color: string;
  roughness: number;
  metalness: number;
  opacity: number;
  /** Object URL or same-origin URL of the user's own uploaded image. */
  textureUrl: string | null;
}

export interface ModelPart {
  id: string;
  name: string;
  positions: Float32Array;
  normals: Float32Array | null;
  uvs: Float32Array | null;
  indices: Uint32Array;
  material: PartMaterial;
  visible: boolean;
}

export interface ModelState {
  parts: ModelPart[];
}

export function clonePart(part: ModelPart): ModelPart {
  return {
    ...part,
    positions: new Float32Array(part.positions),
    normals: part.normals ? new Float32Array(part.normals) : null,
    uvs: part.uvs ? new Float32Array(part.uvs) : null,
    indices: new Uint32Array(part.indices),
    material: { ...part.material },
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
  textureUrl: null,
};
