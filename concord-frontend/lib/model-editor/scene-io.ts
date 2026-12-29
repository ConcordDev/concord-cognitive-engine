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
  LinearFilter,
  LoadingManager,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NearestFilter,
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
  type TextureTransformState,
} from './parts';

export const MAX_GLB_BYTES = 64 * 1024 * 1024;
export const MAX_GLB_TRIANGLES = 5_000_000;
// Accessor budget: total declared scalar components and declared bytes
// across every accessor, including zero-filled accessors (no bufferView)
// and sparse overrides. The triangle budget alone does not bound loader
// allocation: an accessor with no bufferView is zero-filled at its full
// declared count, so a small file could declare a huge array behind a
// handful of indices. The element cap bounds scalar count (and any later
// float conversion of it); the byte cap bounds declared allocation.
// Both sit well above typical attribute sets at the large-model warning
// threshold, and below the file-size cap's implied allocation.
export const MAX_GLB_ACCESSOR_ELEMENTS = 16_000_000;
export const MAX_GLB_ACCESSOR_BYTES = 48 * 1024 * 1024;
// Cumulative index-value validation work across every primitive. One
// scan is bounded by the accessor budget, but reusing one index
// accessor against decreasing POSITION counts would otherwise rescan
// it once per primitive and make inspection itself the denial of
// service. The cap allows any single in-budget scan and refuses the
// cumulative rescan shape honestly instead of scanning without bound.
export const MAX_GLB_INDEX_SCAN_ELEMENTS = 16_000_000;
// Total decoded image pixels across every declared image. Encoded
// size does not bound bitmap allocation: a tiny PNG/JPEG/WebP header
// can declare tens of thousands of pixels per side. 16.7M pixels is
// one 4096x4096 texture (64 MiB as RGBA before mipmaps); dimensions
// are read from the image header, never by decoding the bitmap.
export const MAX_GLB_IMAGE_PIXELS = 16_777_216;
// Cumulative image-header byte reads across every declared image.
// Per-image segment caps do not bound many-image files, and data-URI
// header reads decode base64 quartets, so total header work gets its
// own budget: inspection must never become the denial of service.
export const MAX_GLB_IMAGE_HEADER_READS = 262_144;

/**
 * Structural pre-guard before the parser ever sees untrusted bytes:
 * size, magic, JSON chunk bounds, external buffer/image URIs (refused —
 * the loader must never fetch the network), triangle budget, and an
 * accessor element/byte budget over every declared accessor
 * (zero-filled and sparse included) so loader allocation is bounded
 * regardless of triangle count.
 */
export const MAX_NODE_DEPTH = 256;

// Required extensions the loader + editor can actually honour. Anything
// else required would be silently ignored/dropped on load, so refuse it.
const SUPPORTED_REQUIRED_EXTENSIONS = new Set([
  'KHR_texture_transform', 'KHR_materials_unlit', 'KHR_materials_clearcoat',
  'KHR_materials_transmission', 'KHR_materials_volume', 'KHR_materials_ior',
  'KHR_materials_specular', 'KHR_materials_sheen', 'KHR_materials_iridescence',
  'KHR_materials_anisotropy', 'KHR_materials_dispersion',
  'KHR_materials_emissive_strength', 'KHR_mesh_quantization', 'EXT_texture_webp',
]);

export function inspectGlbBytes(data: ArrayBuffer): { triangles: number } {
  if (data.byteLength > MAX_GLB_BYTES) {
    throw new Error(`This model is larger than ${MAX_GLB_BYTES / (1024 * 1024)} MB and cannot be opened in the editor.`);
  }
  if (data.byteLength < 20) throw new Error('This file is not a binary glTF (GLB) model.');
  const view = new DataView(data);
  if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2) {
    throw new Error('This file is not a binary glTF (GLB) model.');
  }
  const malformed = () => new Error('This GLB file is malformed.');
  if (view.getUint32(8, true) !== data.byteLength) throw malformed();
  // Chunk framing is exact: aligned JSON chunk, then optionally one
  // aligned BIN chunk, and nothing else. Trailing garbage, a truncated
  // or mistyped BIN chunk, or unaligned lengths are corruption, not a
  // model the parser should be left to choke on.
  const jsonLength = view.getUint32(12, true);
  if (view.getUint32(16, true) !== 0x4e4f534a || jsonLength % 4 !== 0
    || 20 + jsonLength > data.byteLength) {
    throw malformed();
  }
  let binLength: number | null = null;
  const rest = data.byteLength - (20 + jsonLength);
  if (rest > 0) {
    if (rest < 8) throw malformed();
    binLength = view.getUint32(20 + jsonLength, true);
    if (view.getUint32(20 + jsonLength + 4, true) !== 0x004e4942
      || binLength % 4 !== 0 || 20 + jsonLength + 8 + binLength !== data.byteLength) {
      throw malformed();
    }
  }
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 20, jsonLength)));
  } catch {
    throw malformed();
  }
  // Malformed TYPES get the same honest malformed error, never a raw
  // TypeError from walking a string/object where an array belongs.
  const isObj = (v: unknown): v is Record<string, unknown> =>
    Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  if (!isObj(json) || !isObj(json.asset)
    || typeof json.asset.version !== 'string' || !json.asset.version.startsWith('2')) {
    throw new Error('This file is not a glTF 2.0 model.');
  }
  const objList = (value: unknown): Array<Record<string, unknown>> => {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.some((e) => !isObj(e))) throw malformed();
    return value as Array<Record<string, unknown>>;
  };
  const buffers = objList(json.buffers);
  const bufferViews = objList(json.bufferViews);
  const images = objList(json.images);
  const textures = objList(json.textures);
  const samplers = objList(json.samplers);
  const materials = objList(json.materials);
  const accessors = objList(json.accessors);
  const meshes = objList(json.meshes);
  const nodes = objList(json.nodes);
  const scenes = objList(json.scenes);
  const skins = objList(json.skins);
  const cameras = objList(json.cameras);
  const animations = objList(json.animations);
  for (const key of ['extensionsUsed', 'extensionsRequired'] as const) {
    if (json[key] !== undefined
      && (!Array.isArray(json[key]) || (json[key] as unknown[]).some((e) => typeof e !== 'string'))) {
      throw malformed();
    }
  }
  const extensionsUsed = (json.extensionsUsed as string[] | undefined) || [];
  const extensionsRequired = (json.extensionsRequired as string[] | undefined) || [];
  const nonNegInt = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
  const finiteNums = (v: unknown, n: number): boolean =>
    Array.isArray(v) && v.length === n
    && v.every((e) => typeof e === 'number' && Number.isFinite(e));
  const refOk = (ref: unknown, list: unknown[]): ref is number =>
    Number.isInteger(ref) && (ref as number) >= 0 && (ref as number) < list.length;
  // Embedded data URIs must be well-formed base64; a corrupt payload is
  // malformed here, not a decoder crash later.
  const dataUriBytes = (uri: string): number => {
    const match = /^data:[^,]*;base64,([A-Za-z0-9+/]+={0,2})$/.exec(uri);
    if (!match || match[1].length % 4 === 1) throw malformed();
    const padding = match[1].endsWith('==') ? 2 : match[1].endsWith('=') ? 1 : 0;
    return Math.floor(match[1].length / 4) * 3 - padding;
  };
  for (const list of [buffers, images]) {
    for (const entry of list) {
      if (entry.uri !== undefined && typeof entry.uri !== 'string') throw malformed();
      if (typeof entry.uri === 'string' && entry.uri && !entry.uri.startsWith('data:')) {
        throw new Error('This model references external files, which the editor will not fetch. Export it as a self-contained GLB first.');
      }
      if (typeof entry.uri === 'string' && entry.uri.startsWith('data:')) dataUriBytes(entry.uri);
    }
  }
  if (extensionsRequired.includes('KHR_draco_mesh_compression')) {
    throw new Error('This model uses Draco compression, which the editor cannot decode yet.');
  }
  // GPU instancing would silently collapse to one copy in the editor
  // (and bypass the triangle budget uncounted): refuse it.
  if ([...extensionsUsed, ...extensionsRequired].includes('EXT_mesh_gpu_instancing')
    || nodes.some((n) => isObj(n.extensions) && n.extensions.EXT_mesh_gpu_instancing)) {
    throw new Error('This model uses GPU instancing, which the editor cannot preserve yet.');
  }
  for (const ext of extensionsRequired) {
    if (!SUPPORTED_REQUIRED_EXTENSIONS.has(ext)) {
      throw new Error(`This model requires the ${ext} extension, which the editor cannot preserve yet.`);
    }
  }
  // Buffers: declared lengths must fit the bytes actually present.
  buffers.forEach((buffer, i) => {
    if (!nonNegInt(buffer.byteLength)) throw malformed();
    const byteLength = buffer.byteLength as number;
    if (typeof buffer.uri === 'string' && buffer.uri.startsWith('data:')) {
      if (dataUriBytes(buffer.uri) < byteLength) throw malformed();
    } else if (i === 0) {
      if (byteLength > 0 && (binLength === null || byteLength > binLength)) throw malformed();
    } else {
      throw malformed(); // only buffer 0 may live in the BIN chunk
    }
  });
  for (const bv of bufferViews) {
    if (!refOk(bv.buffer, buffers) || !Number.isInteger(bv.byteLength)
      || (bv.byteLength as number) < 1) throw malformed();
    const byteOffset = bv.byteOffset ?? 0;
    if (!nonNegInt(byteOffset)) throw malformed();
    if (bv.byteStride !== undefined
      && (!Number.isInteger(bv.byteStride) || (bv.byteStride as number) < 4
        || (bv.byteStride as number) > 252 || (bv.byteStride as number) % 4 !== 0)) {
      throw malformed();
    }
    if (bv.target !== undefined && bv.target !== 34962 && bv.target !== 34963) throw malformed();
    const buffer = buffers[bv.buffer as number];
    if ((byteOffset as number) + (bv.byteLength as number) > (buffer.byteLength as number)) {
      throw malformed();
    }
  }
  // Maps, not plain objects: an accessor type/componentType such as
  // "constructor" or "__proto__" must miss the allowlist, never
  // resolve through Object.prototype and poison budget arithmetic
  // with a function/NaN.
  const COMPONENT_BYTES = new Map<number, number>([
    [5120, 1], [5121, 1], [5122, 2], [5123, 2], [5125, 4], [5126, 4],
  ]);
  const TYPE_COMPONENTS = new Map<string, number>([
    ['SCALAR', 1], ['VEC2', 2], ['VEC3', 3], ['VEC4', 4],
    ['MAT2', 4], ['MAT3', 9], ['MAT4', 16],
  ]);
  // Declared shape of an accessor. A missing type/componentType is
  // counted at the largest element size: the budget must bound the
  // allocation a loader could make from the declaration, never assume
  // the smallest reading of an underspecified accessor.
  const accessorShape = (accessor: Record<string, unknown>) => {
    const components = TYPE_COMPONENTS.get(accessor.type as string) ?? 16;
    const componentBytes = COMPONENT_BYTES.get(accessor.componentType as number) ?? 4;
    return { components, componentBytes, elemBytes: components * componentBytes };
  };
  // Buffer bytes on demand, only for the bounded value scans below
  // (sparse override positions, mesh index values). Buffer 0 reads the
  // BIN chunk in place; a data-URI buffer is decoded once and cached.
  const bufferBytesCache = new Map<number, Uint8Array | null>();
  const bufferBytes = (index: number): Uint8Array | null => {
    if (!bufferBytesCache.has(index)) {
      const buffer = buffers[index];
      let bytes: Uint8Array | null = null;
      if (typeof buffer.uri === 'string' && buffer.uri.startsWith('data:')) {
        const binary = atob(buffer.uri.slice(buffer.uri.indexOf(',') + 1));
        bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      } else if (index === 0 && binLength !== null) {
        bytes = new Uint8Array(data, 20 + jsonLength + 8, binLength);
      }
      bufferBytesCache.set(index, bytes);
    }
    return bufferBytesCache.get(index) ?? null;
  };
  const readUnsigned = (bytes: Uint8Array | null, offset: number,
    componentType: number): number => {
    const size = COMPONENT_BYTES.get(componentType);
    if (!size || !bytes || offset < 0 || offset + size > bytes.length) throw malformed();
    if (size === 1) return bytes[offset];
    if (size === 2) return bytes[offset] + bytes[offset + 1] * 256;
    return bytes[offset] + bytes[offset + 1] * 256
      + bytes[offset + 2] * 65536 + bytes[offset + 3] * 16777216;
  };
  // Accessor budget totals, saturated just past each cap. Thrown after
  // the triangle budget so an over-triangle model keeps that error;
  // structural corruption found along the way still wins over both.
  let accessorElements = 0;
  let accessorBytes = 0;
  let sparseScanned = 0;
  const countAccessor = (elements: number, bytes: number) => {
    // Finite guard: overflow to Infinity, or any NaN that ever reached
    // here, saturates both budgets instead of disabling comparisons.
    if (!Number.isFinite(elements) || !Number.isFinite(bytes)) {
      accessorElements = MAX_GLB_ACCESSOR_ELEMENTS + 1;
      accessorBytes = MAX_GLB_ACCESSOR_BYTES + 1;
      return;
    }
    accessorElements = Math.min(MAX_GLB_ACCESSOR_ELEMENTS + 1, accessorElements + elements);
    accessorBytes = Math.min(MAX_GLB_ACCESSOR_BYTES + 1, accessorBytes + bytes);
  };
  for (const accessor of accessors) {
    if (!nonNegInt(accessor.count)) throw malformed();
    if (accessor.componentType !== undefined
      && !COMPONENT_BYTES.has(accessor.componentType as number)) throw malformed();
    if (accessor.type !== undefined
      && !TYPE_COMPONENTS.has(accessor.type as string)) throw malformed();
    if (accessor.byteOffset !== undefined && !nonNegInt(accessor.byteOffset)) throw malformed();
    if (accessor.normalized !== undefined && typeof accessor.normalized !== 'boolean') {
      throw malformed();
    }
    if (accessor.bufferView !== undefined && !refOk(accessor.bufferView, bufferViews)) {
      throw malformed();
    }
    for (const key of ['min', 'max'] as const) {
      if (accessor[key] !== undefined
        && (!Array.isArray(accessor[key])
          || (accessor[key] as unknown[]).some((e) => typeof e !== 'number' || !Number.isFinite(e))
          || (typeof accessor.type === 'string'
            && (accessor[key] as unknown[]).length !== TYPE_COMPONENTS.get(accessor.type as string)))) {
        throw malformed();
      }
    }
    const { components, componentBytes, elemBytes } = accessorShape(accessor);
    // A typed-array view at an unaligned offset throws in the loader;
    // declared offsets are aligned to the component size.
    if (accessor.componentType !== undefined
      && ((accessor.byteOffset as number | undefined) ?? 0) % componentBytes !== 0) {
      throw malformed();
    }
    // Every declared element counts toward the budget, bufferView or
    // not: a zero-filled accessor is allocated at full declared count.
    countAccessor((accessor.count as number) * components,
      (accessor.count as number) * elemBytes);
    if (accessor.sparse !== undefined) {
      const sparse = accessor.sparse;
      if (!isObj(sparse) || !nonNegInt(sparse.count)
        || !isObj(sparse.indices) || !refOk(sparse.indices.bufferView, bufferViews)
        || !isObj(sparse.values) || !refOk(sparse.values.bufferView, bufferViews)) {
        throw malformed();
      }
      // Sparse overrides are tightly packed in their own views: the
      // indices at their component size, the values at this accessor's
      // element size. An unbounded sparse.count over tiny views is the
      // same allocation shape as a zero-filled accessor, so capacity
      // is checked exactly and the overrides count toward the budget.
      const sparseCount = sparse.count as number;
      const sparseIndices = sparse.indices as Record<string, unknown>;
      const sparseValues = sparse.values as Record<string, unknown>;
      if (sparseCount > (accessor.count as number)) throw malformed();
      if (![5121, 5123, 5125].includes(sparseIndices.componentType as number)) {
        throw malformed();
      }
      for (const part of [sparseIndices, sparseValues]) {
        if (part.byteOffset !== undefined && !nonNegInt(part.byteOffset)) throw malformed();
      }
      const indicesBytes = COMPONENT_BYTES.get(sparseIndices.componentType as number) as number;
      if (((sparseIndices.byteOffset as number | undefined) ?? 0) % indicesBytes !== 0
        || ((sparseValues.byteOffset as number | undefined) ?? 0) % componentBytes !== 0) {
        throw malformed();
      }
      const indicesView = bufferViews[sparseIndices.bufferView as number];
      const valuesView = bufferViews[sparseValues.bufferView as number];
      if (((sparseIndices.byteOffset as number | undefined) ?? 0)
        + sparseCount * indicesBytes > (indicesView.byteLength as number)) {
        throw malformed();
      }
      if (((sparseValues.byteOffset as number | undefined) ?? 0)
        + sparseCount * elemBytes > (valuesView.byteLength as number)) {
        throw malformed();
      }
      countAccessor(sparseCount * components + sparseCount,
        sparseCount * elemBytes + sparseCount * indicesBytes);
      // Override positions must name an element of this accessor. The
      // scan is skipped only when the budget is already busted (the
      // budget refusal below still applies), so aliased sparse views
      // cannot make inspection itself scan without bound.
      if (sparseCount <= MAX_GLB_ACCESSOR_ELEMENTS
        && !(sparseScanned + sparseCount > MAX_GLB_ACCESSOR_ELEMENTS
          && (accessorElements > MAX_GLB_ACCESSOR_ELEMENTS
            || accessorBytes > MAX_GLB_ACCESSOR_BYTES))) {
        sparseScanned += sparseCount;
        const bytes = bufferBytes(indicesView.buffer as number);
        const base = ((indicesView.byteOffset as number | undefined) ?? 0)
          + ((sparseIndices.byteOffset as number | undefined) ?? 0);
        for (let i = 0; i < sparseCount; i += 1) {
          if (readUnsigned(bytes, base + i * indicesBytes,
            sparseIndices.componentType as number) >= (accessor.count as number)) {
            throw malformed();
          }
        }
      }
    }
    // Capacity: the accessor's elements must fit inside its bufferView.
    // An inflated count on a real file is corruption the loader would
    // otherwise read past the end of the buffer.
    if (accessor.bufferView !== undefined
      && typeof accessor.componentType === 'number' && typeof accessor.type === 'string') {
      const bv = bufferViews[accessor.bufferView as number];
      const stride = (bv.byteStride as number | undefined) ?? elemBytes;
      if (stride < elemBytes) throw malformed();
      const count = accessor.count as number;
      const needed = count === 0
        ? ((accessor.byteOffset as number | undefined) ?? 0)
        : ((accessor.byteOffset as number | undefined) ?? 0) + (count - 1) * stride + elemBytes;
      if (needed > (bv.byteLength as number)) throw malformed();
    }
  }
  // Image dimensions come from the encoded header (PNG IHDR, JPEG
  // SOF, WebP VP8/VP8L/VP8X), never from decoding: encoded bytes do
  // not bound the bitmap a loader allocates. Only the three glTF
  // image formats are accepted, the declared type must match the
  // actual header, and total decoded pixels are budgeted across
  // every declared image. Data-URI bytes are read a base64 quartet
  // at a time so header parsing never materialises the whole image.
  interface ImageReader {
    length: number;
    declared: string[];
    byteAt: (index: number) => number;
  }
  let imageHeaderReads = 0;
  const chargeImageRead = () => {
    imageHeaderReads += 1;
    if (imageHeaderReads > MAX_GLB_IMAGE_HEADER_READS) {
      throw new Error(`This model needs over ${MAX_GLB_IMAGE_HEADER_READS.toLocaleString()} image header reads to validate and is too large for the editor.`);
    }
  };
  const imageReader = (image: Record<string, unknown>): ImageReader => {
    if (image.bufferView !== undefined && image.uri !== undefined) throw malformed();
    if (image.bufferView !== undefined) {
      if (!refOk(image.bufferView, bufferViews) || typeof image.mimeType !== 'string'
        || !image.mimeType) throw malformed();
      const view = bufferViews[image.bufferView as number];
      const all = bufferBytes(view.buffer as number);
      if (!all) throw malformed();
      const start = (view.byteOffset as number | undefined) ?? 0;
      const bytes = all.subarray(start, start + (view.byteLength as number));
      return { length: bytes.length,
        byteAt: (i) => { chargeImageRead(); return bytes[i]; },
        declared: [(image.mimeType as string).trim().toLowerCase()] };
    }
    if (typeof image.uri !== 'string' || !image.uri.startsWith('data:')) {
      throw malformed();
    }
    const uri = image.uri;
    const payload = uri.slice(uri.indexOf(',') + 1);
    const length = dataUriBytes(uri);
    const mediaType = uri.slice(5, uri.indexOf(';')).trim().toLowerCase();
    const declared: string[] = [];
    if (mediaType) declared.push(mediaType);
    if (image.mimeType !== undefined) {
      if (typeof image.mimeType !== 'string' || !image.mimeType) throw malformed();
      declared.push(image.mimeType.trim().toLowerCase());
    }
    let cachedQuartetAt = -1;
    let cachedQuartet = '';
    return { length, declared, byteAt: (i) => {
      chargeImageRead();
      const quartetAt = Math.floor(i / 3) * 4;
      if (quartetAt !== cachedQuartetAt) {
        cachedQuartetAt = quartetAt;
        cachedQuartet = atob(payload.slice(quartetAt, quartetAt + 4).padEnd(4, '='));
      }
      const byte = cachedQuartet.charCodeAt(i % 3);
      if (!Number.isInteger(byte)) throw malformed();
      return byte;
    } };
  };
  const imageDimensions = (reader: ImageReader) => {
    const { length, byteAt } = reader;
    const need = (offset: number, count: number) => {
      if (offset < 0 || count < 0 || offset + count > length) throw malformed();
    };
    const ascii = (offset: number, count: number) => {
      need(offset, count);
      let out = '';
      for (let i = 0; i < count; i += 1) out += String.fromCharCode(byteAt(offset + i));
      return out;
    };
    const u16be = (offset: number) => { need(offset, 2); return byteAt(offset) * 256 + byteAt(offset + 1); };
    const u16le = (offset: number) => { need(offset, 2); return byteAt(offset) + byteAt(offset + 1) * 256; };
    const u24le = (offset: number) => {
      need(offset, 3);
      return byteAt(offset) + byteAt(offset + 1) * 256 + byteAt(offset + 2) * 65536;
    };
    const u32be = (offset: number) => {
      need(offset, 4);
      return byteAt(offset) * 16777216 + byteAt(offset + 1) * 65536
        + byteAt(offset + 2) * 256 + byteAt(offset + 3);
    };
    const u32le = (offset: number) => {
      need(offset, 4);
      return byteAt(offset) + byteAt(offset + 1) * 256
        + byteAt(offset + 2) * 65536 + byteAt(offset + 3) * 16777216;
    };
    // PNG: signature, then IHDR as the first chunk.
    if (length >= 8 && byteAt(0) === 0x89 && ascii(1, 3) === 'PNG'
      && byteAt(4) === 0x0d && byteAt(5) === 0x0a
      && byteAt(6) === 0x1a && byteAt(7) === 0x0a) {
      if (length < 33 || u32be(8) !== 13 || ascii(12, 4) !== 'IHDR') throw malformed();
      const width = u32be(16);
      const height = u32be(20);
      const bitDepth = byteAt(24);
      const colorType = byteAt(25);
      const validDepths = new Map<number, number[]>([
        [0, [1, 2, 4, 8, 16]], [2, [8, 16]], [3, [1, 2, 4, 8]],
        [4, [8, 16]], [6, [8, 16]],
      ]);
      if (!width || !height || !validDepths.get(colorType)?.includes(bitDepth)
        || byteAt(26) !== 0 || byteAt(27) !== 0 || byteAt(28) > 1) {
        throw malformed();
      }
      return { format: 'image/png', width, height };
    }
    // JPEG: walk marker segments to the start-of-frame header. The
    // segment count is capped so a file of tiny segments cannot make
    // header parsing itself scan without bound.
    if (length >= 2 && byteAt(0) === 0xff && byteAt(1) === 0xd8) {
      const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7,
        0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
      let offset = 2;
      for (let segment = 0; segment < 4096; segment += 1) {
        need(offset, 2);
        if (byteAt(offset) !== 0xff) throw malformed();
        let markerAt = offset + 1;
        while (markerAt < length && byteAt(markerAt) === 0xff) {
          markerAt += 1;
          if (markerAt - offset > 16) throw malformed();
        }
        need(markerAt, 1);
        const marker = byteAt(markerAt);
        offset = markerAt + 1;
        if (marker === 0x00 || marker === 0xd9 || marker === 0xda) throw malformed();
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
        const segmentLength = u16be(offset);
        if (segmentLength < 2 || offset + segmentLength > length) throw malformed();
        if (SOF.has(marker)) {
          if (segmentLength < 8) throw malformed();
          const precision = byteAt(offset + 2);
          const height = u16be(offset + 3);
          const width = u16be(offset + 5);
          const components = byteAt(offset + 7);
          if (!precision || !width || !height || !components
            || segmentLength !== 8 + components * 3) throw malformed();
          return { format: 'image/jpeg', width, height };
        }
        offset += segmentLength;
      }
      throw malformed();
    }
    // WebP: RIFF container, dimensions from VP8X canvas, VP8L packed
    // header, or the VP8 keyframe header.
    if (length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
      const riffEnd = 8 + u32le(4);
      if (riffEnd < 20 || riffEnd > length) throw malformed();
      const chunk = ascii(12, 4);
      const chunkSize = u32le(16);
      if (20 + chunkSize > riffEnd) throw malformed();
      if (chunk === 'VP8X') {
        if (chunkSize < 10) throw malformed();
        return { format: 'image/webp',
          width: u24le(24) + 1, height: u24le(27) + 1 };
      }
      if (chunk === 'VP8L') {
        if (chunkSize < 5 || byteAt(20) !== 0x2f) throw malformed();
        const bits = u32le(21);
        if ((bits >>> 29) !== 0) throw malformed();
        return { format: 'image/webp',
          width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
      }
      if (chunk === 'VP8 ') {
        if (chunkSize < 10 || (byteAt(20) & 1) !== 0
          || byteAt(23) !== 0x9d || byteAt(24) !== 0x01 || byteAt(25) !== 0x2a) {
          throw malformed();
        }
        const width = u16le(26) & 0x3fff;
        const height = u16le(28) & 0x3fff;
        if (!width || !height) throw malformed();
        return { format: 'image/webp', width, height };
      }
      throw malformed();
    }
    throw malformed();
  };
  let imagePixels = 0;
  for (const image of images) {
    const reader = imageReader(image);
    const { format, width, height } = imageDimensions(reader);
    if (reader.declared.some((mime) => mime !== format)) throw malformed();
    if (width > Math.floor((MAX_GLB_IMAGE_PIXELS - imagePixels) / height)) {
      throw new Error(`This model declares over ${MAX_GLB_IMAGE_PIXELS.toLocaleString()} image pixels and is too large for the editor.`);
    }
    imagePixels += width * height;
  }
  const MAG_FILTERS = new Set([9728, 9729]);
  const MIN_FILTERS = new Set([9728, 9729, 9984, 9985, 9986, 9987]);
  const WRAPS = new Set([33071, 33648, 10497]);
  for (const sampler of samplers) {
    if (sampler.magFilter !== undefined && !MAG_FILTERS.has(sampler.magFilter as number)) throw malformed();
    if (sampler.minFilter !== undefined && !MIN_FILTERS.has(sampler.minFilter as number)) throw malformed();
    if (sampler.wrapS !== undefined && !WRAPS.has(sampler.wrapS as number)) throw malformed();
    if (sampler.wrapT !== undefined && !WRAPS.has(sampler.wrapT as number)) throw malformed();
  }
  for (const texture of textures) {
    if (texture.source !== undefined && !refOk(texture.source, images)) throw malformed();
    if (texture.sampler !== undefined && !refOk(texture.sampler, samplers)) throw malformed();
    const webp = isObj(texture.extensions) ? texture.extensions.EXT_texture_webp : undefined;
    if (webp !== undefined && (!isObj(webp) || !refOk(webp.source, images))) throw malformed();
    if (texture.source === undefined && webp === undefined) throw malformed();
  }
  const checkTextureInfo = (info: unknown) => {
    if (info === undefined) return;
    if (!isObj(info) || !refOk(info.index, textures)) throw malformed();
    if (info.texCoord !== undefined && !nonNegInt(info.texCoord)) throw malformed();
    const transform = isObj(info.extensions) ? info.extensions.KHR_texture_transform : undefined;
    if (transform !== undefined) {
      if (!isObj(transform)) throw malformed();
      if (transform.offset !== undefined && !finiteNums(transform.offset, 2)) throw malformed();
      if (transform.scale !== undefined && !finiteNums(transform.scale, 2)) throw malformed();
      if (transform.rotation !== undefined
        && (typeof transform.rotation !== 'number' || !Number.isFinite(transform.rotation))) {
        throw malformed();
      }
      if (transform.texCoord !== undefined && !nonNegInt(transform.texCoord)) throw malformed();
    }
  };
  const EXT_TEXTURE_KEYS = [
    'clearcoatTexture', 'clearcoatRoughnessTexture', 'clearcoatNormalTexture',
    'transmissionTexture', 'thicknessTexture', 'specularTexture', 'specularColorTexture',
    'sheenColorTexture', 'sheenRoughnessTexture', 'iridescenceTexture',
    'iridescenceThicknessTexture', 'anisotropyTexture',
  ];
  for (const material of materials) {
    if (material.alphaMode !== undefined
      && !['OPAQUE', 'MASK', 'BLEND'].includes(material.alphaMode as string)) throw malformed();
    if (material.alphaCutoff !== undefined
      && (typeof material.alphaCutoff !== 'number' || !Number.isFinite(material.alphaCutoff)
        || material.alphaCutoff < 0)) throw malformed();
    if (material.doubleSided !== undefined && typeof material.doubleSided !== 'boolean') {
      throw malformed();
    }
    if (material.pbrMetallicRoughness !== undefined
      && !isObj(material.pbrMetallicRoughness)) throw malformed();
    const pbr = (material.pbrMetallicRoughness || {}) as Record<string, unknown>;
    checkTextureInfo(pbr.baseColorTexture);
    checkTextureInfo(pbr.metallicRoughnessTexture);
    checkTextureInfo(material.normalTexture);
    checkTextureInfo(material.occlusionTexture);
    checkTextureInfo(material.emissiveTexture);
    if (material.extensions !== undefined) {
      if (!isObj(material.extensions)) throw malformed();
      for (const ext of Object.values(material.extensions)) {
        if (!isObj(ext)) continue;
        for (const key of EXT_TEXTURE_KEYS) checkTextureInfo(ext[key]);
      }
    }
  }
  const meshTriangles: number[] = [];
  // Index-value scans are memoised per index accessor at the smallest
  // position count validated, skipped entirely once the accessor
  // budget is busted (that refusal still applies below), and charged
  // to a cumulative scan budget: memoisation alone does not bound
  // decreasing POSITION counts, which rescan the same accessor once
  // per primitive.
  const accessorBudgetBusted = accessorElements > MAX_GLB_ACCESSOR_ELEMENTS
    || accessorBytes > MAX_GLB_ACCESSOR_BYTES;
  const validatedIndexScans = new Map<number, number>();
  let indexScanned = 0;
  for (const mesh of meshes) {
    if (!Array.isArray(mesh.primitives) || mesh.primitives.length === 0
      || mesh.primitives.some((prim) => !isObj(prim))) throw malformed();
    let meshTotal = 0;
    for (const prim of mesh.primitives as Array<Record<string, unknown>>) {
      const mode = (prim.mode as number | undefined) ?? 4;
      if (!Number.isInteger(mode) || mode < 0 || mode > 6) throw malformed();
      if (prim.material !== undefined && !refOk(prim.material, materials)) throw malformed();
      if (prim.attributes !== undefined && !isObj(prim.attributes)) throw malformed();
      const attributes = (prim.attributes || {}) as Record<string, unknown>;
      for (const ref of Object.values(attributes)) {
        if (!refOk(ref, accessors)) throw malformed();
      }
      const accessorAt = (ref: unknown) => {
        if (ref === undefined) return null;
        if (!refOk(ref, accessors)) return undefined;
        return accessors[ref];
      };
      const idx = accessorAt(prim.indices);
      const pos = accessorAt(attributes.POSITION);
      if (idx === undefined || !pos) throw malformed(); // POSITION is required
      if (idx) {
        if (idx.type !== undefined && idx.type !== 'SCALAR') throw malformed();
        if (idx.componentType !== undefined
          && ![5121, 5123, 5125].includes(idx.componentType as number)) throw malformed();
      }
      // POSITION is VEC3 float, or a quantized integer type under the
      // supported quantization extension. A missing type/componentType
      // stays accepted here and is budget-counted at the largest size.
      if (pos.type !== undefined && pos.type !== 'VEC3') throw malformed();
      if (pos.componentType !== undefined
        && ![5126, 5120, 5121, 5122, 5123].includes(pos.componentType as number)) {
        throw malformed();
      }
      // Index values must reference a declared position. The scan is
      // skipped only when the accessor budget is already busted (that
      // refusal below still applies), when this accessor was already
      // validated against a position count no larger than this one, or
      // when the index accessor is underspecified (budget-counted at
      // the largest size; no typed array can be allocated from it).
      if (idx && !accessorBudgetBusted && (idx.count as number) > 0
        && (idx.count as number) <= MAX_GLB_ACCESSOR_ELEMENTS
        && idx.type === 'SCALAR' && idx.componentType !== undefined
        && !(isObj(idx.sparse)
          && (idx.sparse.count as number) > MAX_GLB_ACCESSOR_ELEMENTS)
        && !((validatedIndexScans.get(prim.indices as number) ?? Infinity)
          <= (pos.count as number))) {
        const scanWork = (isObj(idx.sparse) ? (idx.sparse.count as number) : 0)
          + (idx.bufferView !== undefined ? (idx.count as number) : 0);
        if (indexScanned + scanWork > MAX_GLB_INDEX_SCAN_ELEMENTS) {
          throw new Error(`This model needs over ${MAX_GLB_INDEX_SCAN_ELEMENTS.toLocaleString()} index scan elements to validate and is too large for the editor.`);
        }
        indexScanned += scanWork;
        const posCount = pos.count as number;
        const idxCount = idx.count as number;
        const overridden = new Set<number>();
        if (isObj(idx.sparse)) {
          const sparseIndices = idx.sparse.indices as Record<string, unknown>;
          const sparseValues = idx.sparse.values as Record<string, unknown>;
          const indicesView = bufferViews[sparseIndices.bufferView as number];
          const indicesBytes = COMPONENT_BYTES.get(sparseIndices.componentType as number) as number;
          const indicesData = bufferBytes(indicesView.buffer as number);
          const indicesBase = ((indicesView.byteOffset as number | undefined) ?? 0)
            + ((sparseIndices.byteOffset as number | undefined) ?? 0);
          const valuesView = bufferViews[sparseValues.bufferView as number];
          const valuesData = bufferBytes(valuesView.buffer as number);
          const valuesBase = ((valuesView.byteOffset as number | undefined) ?? 0)
            + ((sparseValues.byteOffset as number | undefined) ?? 0);
          const valueBytes = COMPONENT_BYTES.get(idx.componentType as number) as number;
          for (let i = 0; i < (idx.sparse.count as number); i += 1) {
            overridden.add(readUnsigned(indicesData,
              indicesBase + i * indicesBytes, sparseIndices.componentType as number));
            if (readUnsigned(valuesData, valuesBase + i * valueBytes,
              idx.componentType as number) >= posCount) throw malformed();
          }
        }
        if (idx.bufferView !== undefined) {
          const bv = bufferViews[idx.bufferView as number];
          const valueBytes = COMPONENT_BYTES.get(idx.componentType as number) as number;
          const stride = (bv.byteStride as number | undefined) ?? valueBytes;
          const dataBytes = bufferBytes(bv.buffer as number);
          const base = ((bv.byteOffset as number | undefined) ?? 0)
            + ((idx.byteOffset as number | undefined) ?? 0);
          for (let i = 0; i < idxCount; i += 1) {
            if (overridden.has(i)) continue;
            if (readUnsigned(dataBytes, base + i * stride,
              idx.componentType as number) >= posCount) throw malformed();
          }
        } else if (posCount === 0 && overridden.size < idxCount) {
          throw malformed(); // zero-filled indices reference position 0
        }
        validatedIndexScans.set(prim.indices as number, posCount);
      }
      for (const ref of Object.values(attributes)) {
        if (accessors[ref as number].count !== pos.count) throw malformed();
      }
      if (prim.targets !== undefined) {
        if (!Array.isArray(prim.targets) || prim.targets.some((t) => !isObj(t))) throw malformed();
        for (const target of prim.targets as Array<Record<string, unknown>>) {
          for (const ref of Object.values(target)) {
            if (!refOk(ref, accessors) || accessors[ref].count !== pos.count) throw malformed();
          }
        }
      }
      const count = idx ? idx.count : pos.count;
      if (!nonNegInt(count)) throw malformed();
      if (mode === 4) meshTotal += Math.floor((count as number) / 3);
      else if (mode === 5 || mode === 6) meshTotal += Math.max(0, (count as number) - 2);
      else {
        throw new Error('This model contains points or lines, which the editor cannot preserve yet.');
      }
    }
    meshTriangles.push(meshTotal);
  }
  // Node graph shape: refs and transform types. A reused subtree (one
  // node under two parents) stays allowed — the triangle budget counts
  // every visit, which is the conservative direction.
  for (const node of nodes) {
    if (node.mesh !== undefined && !refOk(node.mesh, meshes)) throw malformed();
    if (node.skin !== undefined && !refOk(node.skin, skins)) throw malformed();
    if (node.camera !== undefined && !refOk(node.camera, cameras)) throw malformed();
    if (node.matrix !== undefined && !finiteNums(node.matrix, 16)) throw malformed();
    if (node.translation !== undefined && !finiteNums(node.translation, 3)) throw malformed();
    if (node.rotation !== undefined && !finiteNums(node.rotation, 4)) throw malformed();
    if (node.scale !== undefined && !finiteNums(node.scale, 3)) throw malformed();
    if (node.weights !== undefined
      && (!Array.isArray(node.weights)
        || node.weights.some((w) => typeof w !== 'number' || !Number.isFinite(w)))) {
      throw malformed();
    }
    if (node.children !== undefined
      && (!Array.isArray(node.children)
        || node.children.some((r) => !refOk(r, nodes)))) throw malformed();
  }
  for (const skin of skins) {
    if (!Array.isArray(skin.joints) || skin.joints.length === 0
      || skin.joints.some((r) => !refOk(r, nodes))) throw malformed();
    if (skin.inverseBindMatrices !== undefined
      && !refOk(skin.inverseBindMatrices, accessors)) throw malformed();
    if (skin.skeleton !== undefined && !refOk(skin.skeleton, nodes)) throw malformed();
  }
  for (const camera of cameras) {
    if (camera.type !== 'perspective' && camera.type !== 'orthographic') throw malformed();
    if (!isObj(camera[camera.type as string])) throw malformed();
  }
  for (const animation of animations) {
    if (!Array.isArray(animation.channels) || !Array.isArray(animation.samplers)
      || animation.channels.some((c) => !isObj(c))
      || animation.samplers.some((s) => !isObj(s))) throw malformed();
    for (const sampler of animation.samplers as Array<Record<string, unknown>>) {
      if (!refOk(sampler.input, accessors) || !refOk(sampler.output, accessors)) throw malformed();
      if (sampler.interpolation !== undefined
        && !['LINEAR', 'STEP', 'CUBICSPLINE'].includes(sampler.interpolation as string)) {
        throw malformed();
      }
    }
    for (const channel of animation.channels as Array<Record<string, unknown>>) {
      if (!refOk(channel.sampler, animation.samplers as unknown[])) throw malformed();
      if (!isObj(channel.target)) throw malformed();
      if (channel.target.node !== undefined && !refOk(channel.target.node, nodes)) throw malformed();
    }
  }
  // A default-scene index must reference a declared scene, including
  // when there are no scenes at all.
  if (json.scene !== undefined && !refOk(json.scene, scenes)) throw malformed();
  // Node multiplicity: a mesh referenced by N nodes becomes N parts, so
  // the budget counts every scene-graph visit. The traversal is
  // iterative with memoised subtree counts/heights — a deeply nested
  // chain must never overflow the call stack — and depth is bounded
  // with an honest error because the parser itself recurses.
  let triangles: number;
  if (scenes.length === 0) {
    triangles = meshTriangles.reduce((a, b) => a + b, 0);
  } else {
    for (const scene of scenes) {
      if (scene.nodes !== undefined
        && (!Array.isArray(scene.nodes) || scene.nodes.some((r) => !refOk(r, nodes)))) {
        throw malformed();
      }
    }
    const memo = new Map<number, { total: number; height: number }>();
    const visiting = new Set<number>();
    const subtree = (root: number): { total: number; height: number } => {
      const cachedRoot = memo.get(root);
      if (cachedRoot) return cachedRoot;
      interface Frame { index: number; childAt: number; total: number; height: number }
      const stack: Frame[] = [];
      const push = (index: number) => {
        visiting.add(index);
        const node = nodes[index];
        stack.push({
          index, childAt: 0,
          total: node.mesh !== undefined ? meshTriangles[node.mesh as number] : 0,
          height: 1,
        });
      };
      push(root);
      let result = { total: 0, height: 1 };
      while (stack.length > 0) {
        const frame = stack[stack.length - 1];
        const children = (nodes[frame.index].children as number[] | undefined) || [];
        if (frame.childAt < children.length) {
          const child = children[frame.childAt];
          const cached = memo.get(child);
          if (cached) {
            frame.total = Math.min(MAX_GLB_TRIANGLES + 1, frame.total + cached.total);
            frame.height = Math.max(frame.height, 1 + cached.height);
            frame.childAt += 1;
          } else if (visiting.has(child)) {
            throw malformed(); // cycle
          } else {
            push(child);
          }
        } else {
          stack.pop();
          visiting.delete(frame.index);
          result = { total: frame.total, height: frame.height };
          memo.set(frame.index, result);
          const parent = stack[stack.length - 1];
          if (parent) {
            parent.total = Math.min(MAX_GLB_TRIANGLES + 1, parent.total + result.total);
            parent.height = Math.max(parent.height, 1 + result.height);
            parent.childAt += 1;
          }
        }
      }
      return result;
    };
    triangles = 0;
    for (const scene of scenes) {
      for (const root of (scene.nodes as number[] | undefined) || []) {
        const sub = subtree(root);
        if (sub.height > MAX_NODE_DEPTH) {
          throw new Error(`This model is nested more than ${MAX_NODE_DEPTH} levels deep, which the editor cannot open safely.`);
        }
        triangles += sub.total;
        if (triangles > MAX_GLB_TRIANGLES) break;
      }
      if (triangles > MAX_GLB_TRIANGLES) break;
    }
  }
  if (triangles > MAX_GLB_TRIANGLES) {
    throw new Error(`This model has over ${MAX_GLB_TRIANGLES.toLocaleString()} triangles and is too large for the editor.`);
  }
  if (accessorElements > MAX_GLB_ACCESSOR_ELEMENTS
    || accessorBytes > MAX_GLB_ACCESSOR_BYTES) {
    throw new Error(`This model declares over ${MAX_GLB_ACCESSOR_ELEMENTS.toLocaleString()} accessor elements or ${MAX_GLB_ACCESSOR_BYTES / (1024 * 1024)} MB of accessor data and is too large for the editor.`);
  }
  return { triangles };
}

/**
 * Bounded fetch for owned-record bytes: content-length pre-check plus a
 * streaming cap, so a huge/corrupt source record cannot exhaust memory
 * before inspectGlbBytes ever runs. Never an unbounded arrayBuffer().
 */
export async function fetchBoundedArrayBuffer(
  url: string,
  limit: number = MAX_GLB_BYTES,
  fetchFn: typeof fetch = fetch,
): Promise<ArrayBuffer> {
  const res = await fetchFn(url, { credentials: 'include' });
  if (!res.ok) throw new Error(`Could not load that file (${res.status}).`);
  const declared = Number(res.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > limit) {
    throw new Error(`That file is larger than ${Math.round(limit / (1024 * 1024))} MB and cannot be opened in the editor.`);
  }
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > limit) {
        try { await reader.cancel(); } catch { /* already closed */ }
        throw new Error(`That file is larger than ${Math.round(limit / (1024 * 1024))} MB and cannot be opened in the editor.`);
      }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.length; }
    return out.buffer;
  }
  const buf = await res.arrayBuffer();
  if (buf.byteLength > limit) {
    throw new Error(`That file is larger than ${Math.round(limit / (1024 * 1024))} MB and cannot be opened in the editor.`);
  }
  return buf;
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
  'transmissionMap', 'thicknessMap', 'specularIntensityMap', 'specularColorMap',
  'sheenColorMap', 'sheenRoughnessMap', 'iridescenceMap',
  'iridescenceThicknessMap', 'anisotropyMap', 'diffuseRoughnessMap',
] as const;

// Material maps outside TEXTURE_SLOTS the editor cannot preserve.
const EXTRA_MAP_SLOTS = ['lightMap', 'bumpMap', 'displacementMap', 'alphaMap', 'envMap'] as const;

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
  for (const slot of EXTRA_MAP_SLOTS) {
    if ((source as unknown as Record<string, unknown>)[slot]) {
      throw new Error('This model uses material texture maps the editor cannot preserve yet.');
    }
  }
  const textures: PartMaterial['textures'] = {};
  const textureChannels: NonNullable<PartMaterial['textureChannels']> = {};
  const textureColorSpaces: NonNullable<PartMaterial['textureColorSpaces']> = {};
  const textureTransforms: NonNullable<PartMaterial['textureTransforms']> = {};
  for (const slot of TEXTURE_SLOTS) {
    const tex = (source as unknown as Record<string, Texture | null>)[slot];
    if (tex) {
      const channel = tex.channel ?? 0;
      // TEXCOORD_2+ has no geometry slot in the editor; sampling UV0
      // instead would silently corrupt the texture placement.
      if (!Number.isInteger(channel) || channel < 0 || channel > 1) {
        throw new Error('This model has a texture on a third UV channel, which the editor cannot preserve yet.');
      }
      textures[slot] = textureToUrl(tex);
      textureChannels[slot] = channel;
      textureColorSpaces[slot] = tex.colorSpace ?? '';
      textureTransforms[slot] = {
        offset: [tex.offset?.x ?? 0, tex.offset?.y ?? 0],
        repeat: [tex.repeat?.x ?? 1, tex.repeat?.y ?? 1],
        rotation: tex.rotation ?? 0,
        center: [tex.center?.x ?? 0, tex.center?.y ?? 0],
        wrapS: tex.wrapS,
        wrapT: tex.wrapT,
        // Sampler filters are part of the authored look (nearest-filtered
        // pixel art must not come back blurred after an edit round-trip).
        magFilter: tex.magFilter,
        minFilter: tex.minFilter,
      };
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
      iridescenceThicknessMinimum: phys.iridescenceThicknessMinimum ?? 100,
      iridescenceThicknessMaximum: phys.iridescenceThicknessMaximum ?? 400,
      anisotropy: phys.anisotropy ?? 0,
      anisotropyRotation: phys.anisotropyRotation ?? 0,
      dispersion: phys.dispersion ?? 0,
      attenuationDistance: Number.isFinite(phys.attenuationDistance)
        ? phys.attenuationDistance : null,
      attenuationColor: phys.attenuationColor
        ? `#${phys.attenuationColor.getHexString()}` : '#ffffff',
      clearcoatNormalScale: phys.clearcoatNormalScale
        ? [phys.clearcoatNormalScale.x, phys.clearcoatNormalScale.y] : [1, 1],
    } : undefined,
    aoMapIntensity: std.aoMapIntensity ?? 1,
    normalScale: std.normalScale ? [std.normalScale.x, std.normalScale.y] : undefined,
    textures,
    textureSourceIds: {},
    textureLocalImport: false,
    textureChannels,
    textureColorSpaces,
    textureTransforms,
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
  const parts: ModelPart[] = [];
  // Iterative preorder walk with iterative world-matrix updates:
  // Object3D.updateMatrixWorld and a recursive walk both overflow the
  // call stack on a deeply nested scene graph.
  interface Frame { obj: Object3D; ancestorVisible: boolean; parentMatrixWorld: Object3D['matrixWorld'] | null }
  const stack: Frame[] = [{
    obj: root, ancestorVisible: true,
    parentMatrixWorld: root.parent ? root.parent.matrixWorld : null,
  }];
  while (stack.length > 0) {
    const { obj, ancestorVisible, parentMatrixWorld } = stack.pop() as Frame;
    if (obj.matrixAutoUpdate) obj.updateMatrix();
    if (parentMatrixWorld) {
      obj.matrixWorld.multiplyMatrices(parentMatrixWorld, obj.matrix);
    } else {
      obj.matrixWorld.copy(obj.matrix);
    }
    obj.matrixWorldNeedsUpdate = false;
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
    for (let i = obj.children.length - 1; i >= 0; i--) {
      stack.push({ obj: obj.children[i], ancestorVisible: visible, parentMatrixWorld: obj.matrixWorld });
    }
  }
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
  let gltf;
  try {
    gltf = await loader.parseAsync(data, '');
  } catch (e) {
    // Corruption the structural guard cannot see (undecodable image
    // bytes, broken accessor payloads) fails closed with the same
    // honest malformed error — never a raw parser TypeError/RangeError.
    if (e instanceof Error && /external files/.test(e.message)) throw e;
    throw new Error('This GLB file is malformed.');
  }
  return sceneToState(gltf.scene, { animations: gltf.animations });
}

const textureCache = new Map<string, Promise<Texture>>();
const TEXTURE_CACHE_MAX = 64;
export const MAX_TEXTURE_BYTES = 32 * 1024 * 1024;

export interface TextureLoadOptions {
  /** UV channel the slot samples (0 = TEXCOORD_0, 1 = TEXCOORD_1). */
  channel?: number;
  /** Authored colour space: 'srgb' for colour maps, '' (linear) for data
   *  maps such as normal/roughness. Forcing srgb on a normal map — the
   *  old behaviour — corrupts it. */
  colorSpace?: string;
  /** KHR_texture_transform + sampler wrap the slot was authored with. */
  transform?: TextureTransformState;
}

/**
 * Cache identity without embedding the image: a data URL key duplicated
 * megabytes per slot. Hash + length + load options identify the entry.
 */
export function textureCacheKey(url: string, opts: TextureLoadOptions = {}): string {
  let hash = 5381;
  for (let i = 0; i < url.length; i++) hash = ((hash << 5) + hash + url.charCodeAt(i)) >>> 0;
  const t = opts.transform;
  const transformKey = t
    ? [t.offset, t.repeat, t.rotation, t.center, t.wrapS, t.wrapT,
      t.magFilter ?? '', t.minFilter ?? ''].flat().join(',')
    : '';
  return `${opts.channel ?? 0}|${opts.colorSpace ?? 'srgb'}|${transformKey}|${url.length}:${hash.toString(36)}`;
}

export function loadTexture(
  url: string,
  opts: TextureLoadOptions = {},
  loadAsync: (u: string) => Promise<Texture> = (u) => new TextureLoader().loadAsync(u),
): Promise<Texture> {
  // Only embedded, local-file, or same-origin owned-record images. Never
  // fetch an arbitrary external URL for a texture.
  if (!/^(data:|blob:|\/api\/)/.test(url)) {
    return Promise.reject(new Error('That texture source is not allowed.'));
  }
  const channel = opts.channel ?? 0;
  if (!Number.isInteger(channel) || channel < 0 || channel > 1) {
    return Promise.reject(new Error('That texture uses a UV channel the editor cannot preserve.'));
  }
  const colorSpace = opts.colorSpace ?? 'srgb';
  const cacheKey = textureCacheKey(url, opts);
  let pending = textureCache.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      // Owned-record textures are fetched bounded first; the image
      // element never streams an unbounded response.
      let loadUrl = url;
      if (url.startsWith('/api/')) {
        const bytes = await fetchBoundedArrayBuffer(url, MAX_TEXTURE_BYTES);
        loadUrl = URL.createObjectURL(new Blob([bytes]));
      }
      const tex = await loadAsync(loadUrl);
      tex.flipY = false;
      tex.channel = channel;
      tex.colorSpace = colorSpace as Texture['colorSpace'];
      const t = opts.transform;
      if (t) {
        tex.offset.set(t.offset[0], t.offset[1]);
        tex.repeat.set(t.repeat[0], t.repeat[1]);
        tex.rotation = t.rotation;
        tex.center.set(t.center[0], t.center[1]);
        tex.wrapS = t.wrapS as Texture['wrapS'];
        tex.wrapT = t.wrapT as Texture['wrapT'];
        if (t.magFilter !== undefined) tex.magFilter = t.magFilter as Texture['magFilter'];
        if (t.minFilter !== undefined) {
          tex.minFilter = t.minFilter as Texture['minFilter'];
          // Mipmaps only exist for mipmap min filters; generating them
          // for a nearest/linear sampler (or skipping them for a mipmap
          // sampler) changes how the texture renders and exports.
          tex.generateMipmaps = t.minFilter !== NearestFilter && t.minFilter !== LinearFilter;
        }
      }
      tex.needsUpdate = true;
      return tex;
    })();
    textureCache.set(cacheKey, pending);
    // A rejected load must not poison the cache forever: evict it so a
    // retry (after the record streams again) can succeed.
    pending.catch(() => {
      if (textureCache.get(cacheKey) === pending) textureCache.delete(cacheKey);
    });
    while (textureCache.size > TEXTURE_CACHE_MAX) {
      const oldest = textureCache.keys().next().value as string;
      textureCache.delete(oldest);
    }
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
  // Colour attribute only when vertex colours are ON: exporting COLOR_0
  // for a vertexColors=false material flips it on at reload (the loader
  // enables vertex colours from the attribute's presence).
  if (part.material.vertexColors && part.colors && part.colors.length >= part.positions.length) {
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
      iridescenceThicknessMinimum: m.physical.iridescenceThicknessMinimum ?? 100,
      iridescenceThicknessMaximum: m.physical.iridescenceThicknessMaximum ?? 400,
      anisotropy: m.physical.anisotropy,
      anisotropyRotation: m.physical.anisotropyRotation ?? 0,
      dispersion: m.physical.dispersion ?? 0,
      attenuationDistance: m.physical.attenuationDistance ?? Infinity,
      attenuationColor: new Color(m.physical.attenuationColor ?? '#ffffff'),
    });
    if (m.physical.clearcoatNormalScale) {
      (material as MeshPhysicalMaterial).clearcoatNormalScale = new Vector2(
        m.physical.clearcoatNormalScale[0], m.physical.clearcoatNormalScale[1]);
    }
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
  if (m.aoMapIntensity !== undefined && (material as MeshStandardMaterial).aoMapIntensity !== undefined) {
    (material as MeshStandardMaterial).aoMapIntensity = m.aoMapIntensity;
  }
  if (m.normalScale && (material as MeshStandardMaterial).normalScale) {
    (material as MeshStandardMaterial).normalScale = new Vector2(m.normalScale[0], m.normalScale[1]);
  }
  for (const slot of TEXTURE_SLOTS) {
    const tex = textures[slot];
    const channel = m.textureChannels?.[slot] ?? tex?.channel ?? 0;
    // Channel >= 2 must never fall back to sampling UV0.
    if (!Number.isInteger(channel) || channel < 0 || channel > 1) continue;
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
      if (!Number.isInteger(channel) || channel < 0 || channel > 1) {
        throw new Error(`"${part.name}" has a texture on a third UV channel, which the editor cannot preserve. Remove the texture first.`);
      }
      if (channel === 1 ? !part.uv1s : !part.uvs) {
        throw new Error(`"${part.name}" has a texture but no UV map for it, so exporting would silently drop the texture. Remove the texture first.`);
      }
      textures[slot] = await loadTexture(url, {
        channel,
        colorSpace: part.material.textureColorSpaces?.[slot] ?? defaultTextureColorSpace(slot),
        transform: part.material.textureTransforms?.[slot],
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
