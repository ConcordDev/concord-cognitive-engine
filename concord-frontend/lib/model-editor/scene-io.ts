/**
 * Convert between GLB bytes and the editor's part list.
 * Loading bakes node transforms into part geometry so every later
 * operation works in one coordinate space. Export goes through
 * GLTFExporter (binary), preserving part count and names.
 */

import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Mesh,
  MeshStandardMaterial,
  TextureLoader,
  type Object3D,
  type Texture,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { DEFAULT_MATERIAL, nextPartId, type ModelPart, type ModelState } from './parts';

function colorHex(material: MeshStandardMaterial): string {
  return `#${material.color.getHexString()}`;
}

export function sceneToState(root: Object3D): ModelState {
  root.updateMatrixWorld(true);
  const parts: ModelPart[] = [];
  root.traverse((obj) => {
    const mesh = obj as Mesh;
    if (!mesh.isMesh) return;
    const geometry = (mesh.geometry as BufferGeometry).clone();
    geometry.applyMatrix4(mesh.matrixWorld);
    const posAttr = geometry.getAttribute('position');
    if (!posAttr) return;
    const positions = new Float32Array(posAttr.array as ArrayLike<number>);
    const normalAttr = geometry.getAttribute('normal');
    const uvAttr = geometry.getAttribute('uv');
    // Keep the index when present: shared vertices are what smoothing and
    // sculpting move together.
    const indices = geometry.index
      ? new Uint32Array(geometry.index.array as ArrayLike<number>)
      : Uint32Array.from({ length: posAttr.count }, (_, i) => i);
    const source = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as
      | MeshStandardMaterial
      | undefined;
    parts.push({
      id: nextPartId(),
      name: mesh.name || `Part ${parts.length + 1}`,
      positions,
      normals: normalAttr ? new Float32Array(normalAttr.array as ArrayLike<number>) : null,
      uvs: uvAttr ? new Float32Array(uvAttr.array as ArrayLike<number>) : null,
      indices,
      material: {
        color: source?.color ? colorHex(source) : DEFAULT_MATERIAL.color,
        roughness: source?.roughness ?? DEFAULT_MATERIAL.roughness,
        metalness: source?.metalness ?? DEFAULT_MATERIAL.metalness,
        opacity: source?.opacity ?? 1,
        textureUrl: null,
      },
      visible: mesh.visible !== false,
    });
  });
  return { parts };
}

export async function loadGlbState(data: ArrayBuffer): Promise<ModelState> {
  const loader = new GLTFLoader();
  const gltf = await loader.parseAsync(data, '');
  return sceneToState(gltf.scene);
}

const textureCache = new Map<string, Promise<Texture>>();

export function loadTexture(url: string): Promise<Texture> {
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

export function partToMesh(part: ModelPart, texture: Texture | null): Mesh {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(part.positions, 3));
  if (part.normals && part.normals.length === part.positions.length) {
    geometry.setAttribute('normal', new BufferAttribute(part.normals, 3));
  }
  if (part.uvs && part.uvs.length === (part.positions.length / 3) * 2) {
    geometry.setAttribute('uv', new BufferAttribute(part.uvs, 2));
  }
  geometry.setIndex(new BufferAttribute(part.indices, 1));
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
  const material = new MeshStandardMaterial({
    color: new Color(part.material.color),
    roughness: part.material.roughness,
    metalness: part.material.metalness,
    opacity: part.material.opacity,
    transparent: part.material.opacity < 1,
    map: texture && geometry.getAttribute('uv') ? texture : null,
  });
  const mesh = new Mesh(geometry, material);
  mesh.name = part.name;
  mesh.visible = part.visible;
  return mesh;
}

/** Export the visible and hidden parts alike; visibility rides on the node. */
export async function exportGlb(state: ModelState): Promise<ArrayBuffer> {
  const group = new Group();
  for (const part of state.parts) {
    const texture = part.material.textureUrl ? await loadTexture(part.material.textureUrl) : null;
    group.add(partToMesh(part, texture));
  }
  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(group, { binary: true });
  if (!(result instanceof ArrayBuffer)) throw new Error('export_not_binary');
  return result;
}
