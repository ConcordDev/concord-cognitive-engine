// server/lib/model-editor-routes.js
//
// In-browser 3D model editor, server side. Editing itself is client-side;
// this module only persists results and reports optional capabilities.
//
//   GET  /api/model-editor/capabilities  — optional AI operation flags
//        (signed-in callers only). Flags are true only when an endpoint
//        and a key are configured in the environment. The key itself is
//        never returned.
//   GET  /api/model-editor/owned?kind=model|texture
//        The caller's own models / images for merge and texture pickers,
//        across every real record shape (generation media DTUs, artifact
//        uploads, saved versions), each with the stream URL that actually
//        serves its bytes. Records without bytes are not listed.
//   POST /api/model-editor/save-version  — raw GLB body. Headers:
//        x-parent-dtu-id (optional; absent = local-file import),
//        x-merged-source-ids / x-texture-source-ids (comma-separated ids
//        of owned records merged in / used as textures),
//        x-local-import: "1" when any merged/texture content came from a
//        local file, x-title. Stores a NEW record; version numbers are
//        derived server-side (monotonic per parent, client claims are
//        ignored) and parents' lineage.children are updated. The saved
//        record carries the MOST RESTRICTIVE licence class and the full
//        raw-asset / creative provenance of everything that went into it,
//        so an edit or merge can never upgrade a restricted asset.
//   POST /api/model-editor/ai/:op        — optional remote operation
//        (retexture | remesh). Refused unless configured and the caller
//        confirms the stated credit cost. Credits are Sparks (gameplay
//        currency, no real-world value; Concord Coin / payments are not
//        touched). The debit and the persisted usage-ledger reservation
//        happen atomically before the upstream call and are refunded on
//        any failure, so usage is only ever charged on success. A finite
//        per-user cap applies by default whenever AI is configured.
//
// Saved GLBs are inspected before storage (size, triangle and accessor
// budgets, external URIs refused — nothing is ever fetched) and pass
// through the existing glb-normalize path.

import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";
import { storeArtifact } from "./artifact-store.js";
import { classifyProvenance } from "./asset-license-gate.js";
import { normalizeGlb } from "./asset-gen/organic/glb-normalize.js";

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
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
const CREATIVE_LABEL = "Concordia design via ConKay — game item, not a real-world plan.";

function fail(res, status, error, extra = {}) {
  return res.status(status).json({ ok: false, error, ...extra });
}

export function aiConfig(env = process.env) {
  const endpoint = String(env?.MODEL_EDITOR_AI_ENDPOINT || "").trim();
  const key = String(env?.MODEL_EDITOR_AI_KEY || "").trim();
  const creditCost = Number(env?.MODEL_EDITOR_AI_CREDIT_COST);
  const perUserCap = Number(env?.MODEL_EDITOR_AI_PER_USER_CAP);
  const windowDays = Number(env?.MODEL_EDITOR_AI_CAP_WINDOW_DAYS);
  const timeoutMs = Number(env?.MODEL_EDITOR_AI_TIMEOUT_MS);
  return {
    configured: Boolean(endpoint && key),
    endpoint,
    key,
    creditCost: Number.isFinite(creditCost) && creditCost > 0 ? Math.ceil(creditCost) : 1,
    // Finite by default: configuring an endpoint must never silently mean
    // unlimited spend. An explicit env value overrides the default.
    perUserCap: Number.isFinite(perUserCap) && perUserCap > 0 ? perUserCap : 20,
    capWindowDays: Number.isFinite(windowDays) && windowDays > 0 ? windowDays : 30,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0
      ? Math.min(300_000, Math.max(1_000, timeoutMs)) : 60_000,
  };
}

/** Capability flags for the client. Never includes the key or endpoint. */
export function modelEditorCapabilities(env = process.env, usage = null) {
  const cfg = aiConfig(env);
  return {
    ok: true,
    aiRetexture: cfg.configured,
    aiRemesh: cfg.configured,
    creditCost: cfg.configured ? cfg.creditCost : null,
    perUserCap: cfg.configured ? cfg.perUserCap : null,
    capWindowDays: cfg.configured ? cfg.capWindowDays : null,
    used: cfg.configured && usage ? usage.used : null,
    remaining: cfg.configured && usage ? Math.max(0, cfg.perUserCap - usage.used) : null,
    sparksBalance: usage ? usage.sparksBalance : null,
  };
}

export function ownerOf(dtu) {
  return dtu?.ownerId || dtu?.createdBy || dtu?.authorId || dtu?.author
    || dtu?.meta?.ownerId || dtu?.meta?.createdBy || null;
}

// ── Record shapes ────────────────────────────────────────────────────────
// Generation results are media DTUs (type "media", author, mediaType,
// mimeType, storageRef.artifactRef). Uploads and saved versions are
// artifact DTUs (artifact.type, machine.verifier.format). The stream URL
// differs per shape; a media URL for an artifact record (or vice versa)
// serves nothing.

export function recordMime(dtu) {
  // Every declared mime field must agree. A record whose fields disagree
  // (mimeType image/png, artifact.type model/gltf-binary) is neither a
  // model nor a texture: trusting the first field let it pose in the
  // picker / as a parent while its stream served something else.
  const values = [dtu?.mimeType, dtu?.artifact?.type,
    dtu?.storageRef?.artifactRef?.type, dtu?.machine?.verifier?.format]
    .filter((v) => typeof v === "string" && v.trim())
    .map((v) => v.split(";")[0].trim().toLowerCase());
  const distinct = [...new Set(values)];
  return distinct.length === 1 ? distinct[0] : "";
}

export function isMediaRecord(dtu) {
  return dtu?.type === "media" || typeof dtu?.mediaType === "string";
}

export function hasBytes(dtu) {
  // Consistent with the stream URL streamUrlFor() hands out: media
  // records stream from storageRef.artifactRef.diskPath, artifact
  // records from artifact.diskPath (retrieveArtifact needs diskPath —
  // a hash alone streams nothing, so it is not bytes).
  const diskPath = isMediaRecord(dtu)
    ? dtu?.storageRef?.artifactRef?.diskPath
    : dtu?.artifact?.diskPath;
  return typeof diskPath === "string" && diskPath.length > 0;
}

export function isModelRecord(dtu) {
  if (!dtu) return false;
  // Exact verified GLB mime only. A PNG (or a model/gltf+json record)
  // labelled "model" in meta/mediaType is not a GLB the editor can open:
  // trusting the label made it a dead picker entry and let it pose as a
  // save parent whose provenance the saved GLB would inherit.
  return recordMime(dtu) === "model/gltf-binary";
}

const TEXTURE_MIMES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"]);

export function isTextureRecord(dtu) {
  if (!dtu) return false;
  return TEXTURE_MIMES.has(recordMime(dtu));
}

/** The URL that actually streams this record's bytes. */
export function streamUrlFor(dtu) {
  return isMediaRecord(dtu)
    ? `/api/media/${encodeURIComponent(dtu.id)}/stream`
    : `/api/artifact/${encodeURIComponent(dtu.id)}/stream`;
}

export function ownedItems(STATE, userId, kind) {
  const out = [];
  for (const dtu of STATE.dtus.values()) {
    if (ownerOf(dtu) !== userId) continue;
    if (kind === "model" ? !isModelRecord(dtu) : !isTextureRecord(dtu)) continue;
    // A picker entry whose URL serves metadata JSON instead of bytes is a
    // dead control; only list records that really stream.
    if (!hasBytes(dtu)) continue;
    out.push({
      dtuId: dtu.id,
      title: dtu.title || dtu.originalFilename || "Untitled",
      version: Number(dtu?.meta?.version) || 1,
      parentDtuId: dtu?.meta?.parentDtuId || null,
      url: streamUrlFor(dtu),
      licenseClass: classifyProvenance(dtu).licenseClass,
      createdAt: dtu.createdAt || dtu?.meta?.createdAt || null,
    });
  }
  out.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  return out.slice(0, 200);
}

// ── Licence / provenance ─────────────────────────────────────────────────

const RESTRICTIVENESS = { tradeable: 0, unknown: 1, in_game_only: 2, blocked_pending: 3 };

/** Most restrictive class wins; unknown outranks tradeable (unproven ≠ free). */
export function mostRestrictiveLicenseClass(classes) {
  let worst = "tradeable";
  for (const c of classes || []) {
    const cls = RESTRICTIVENESS[c] !== undefined ? c : "unknown";
    if (RESTRICTIVENESS[cls] > RESTRICTIVENESS[worst]) worst = cls;
  }
  return worst;
}

/** Licence class an edited version inherits from its parent alone. */
export function inheritedLicenseClass(parent) {
  return classifyProvenance(parent).licenseClass;
}

function provenanceFields(record) {
  const meta = record?.meta ?? {};
  const data = record?.data ?? {};
  const pick = (...vals) => vals.find((v) => typeof v === "string" && v) || null;
  return {
    source: pick(meta.source, data.source, record?.source),
    generator: pick(meta.generator, data.generator),
    assetSource: pick(meta.assetSource, data.assetSource),
    provenance: pick(meta.provenance, data.provenance),
    file: pick(meta.file, data.file, meta.fileName, data.fileName, record?.originalFilename),
    design_origin: pick(meta.design_origin, data.design_origin),
    label: pick(meta.label, data.label),
    labels: [...(Array.isArray(meta.labels) ? meta.labels : []),
      ...(Array.isArray(data.labels) ? data.labels : [])].filter((l) => typeof l === "string"),
  };
}

/**
 * Provenance meta for a saved version: the most restrictive licence class
 * across parent + every declared merged/texture source (+ local-file
 * imports, honestly "unknown"), with raw-asset and creative markers
 * carried so the marketplace licence gate keeps refusing what it refused
 * before the edit.
 */
export function provenanceForSave({ parent = null, sources = [], localImport = false, title = "model" }) {
  const records = [parent, ...sources].filter(Boolean);
  const classes = records.map((r) => classifyProvenance(r).licenseClass);
  if (localImport || records.length === 0) classes.push("unknown");
  const licenseClass = mostRestrictiveLicenseClass(classes);
  const fields = records.map(provenanceFields);
  const isCreative = records.some((r) => classifyProvenance(r).isCreative);
  const labels = [...new Set(fields.flatMap((f) => [f.label, ...f.labels]).filter(Boolean))];
  if (isCreative && !labels.some((l) => l.includes("Concordia design via ConKay"))) {
    labels.push(CREATIVE_LABEL);
  }
  const join = (key) => {
    const vals = [...new Set(fields.map((f) => f[key]).filter(Boolean))];
    if (localImport && key === "source") vals.push("local file import (user-declared, unverified)");
    return vals.length ? vals.join(" + ") : null;
  };
  const meta = {
    license_class: licenseClass,
    // The saved record IS a raw GLB file; say so, with its file name, so
    // raw-asset licence rules apply to it exactly as to its sources.
    isRawAsset: true,
    file: `${String(title || "model").replace(/[^\w-]+/g, "-")}.glb`,
    provenance_sources: records.map((r) => ({
      dtuId: r.id,
      licenseClass: classifyProvenance(r).licenseClass,
      source: provenanceFields(r).source,
      generator: provenanceFields(r).generator,
    })),
    ...(localImport ? { localImport: true } : {}),
  };
  for (const key of ["source", "generator", "assetSource", "provenance"]) {
    const v = join(key);
    if (v) meta[key] = v;
  }
  if (isCreative) meta.design_origin = "conkay_creative";
  else {
    const origin = fields.map((f) => f.design_origin).find(Boolean);
    if (origin) meta.design_origin = origin;
  }
  if (labels.length) {
    meta.label = labels[0];
    meta.labels = labels;
  }
  return { licenseClass, meta };
}

// ── GLB inspection (import safety) ───────────────────────────────────────

export function isGlb(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 20 && buf.readUInt32LE(0) === GLB_MAGIC;
}

/**
 * Structural pre-guard for an untrusted GLB: header/chunk bounds, JSON
 * parse, external buffer/image URIs refused (nothing is ever fetched),
 * triangle budget from accessor counts, and an accessor element/byte
 * budget over every declared accessor (zero-filled and sparse included)
 * so loader allocation is bounded regardless of triangle count. Errors
 * are generic codes; no parser internals leak to the caller.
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

export function inspectGlb(buf, { maxTriangles = MAX_GLB_TRIANGLES } = {}) {
  const bad = (error, status = 400) => ({ ok: false, status, error });
  try {
    return inspectGlbInner(buf, maxTriangles);
  } catch (e) {
    if (e && e.glbCode) return bad(e.glbCode, e.glbStatus);
    throw e;
  }
}

function inspectGlbInner(buf, maxTriangles) {
  const glbFail = (glbCode, glbStatus = 400) => {
    const e = new Error(glbCode); e.glbCode = glbCode; e.glbStatus = glbStatus; return e;
  };
  if (!Buffer.isBuffer(buf) || buf.length < 20) throw glbFail("invalid_glb");
  if (buf.readUInt32LE(0) !== GLB_MAGIC || buf.readUInt32LE(4) !== 2) {
    throw glbFail("invalid_glb");
  }
  const malformed = () => glbFail("invalid_glb");
  if (buf.readUInt32LE(8) !== buf.length) throw malformed();
  // Chunk framing is exact: aligned JSON chunk, then optionally one
  // aligned BIN chunk, and nothing else. Trailing garbage, a truncated
  // or mistyped BIN chunk, or unaligned lengths are corruption, not a
  // model the parser should be left to choke on.
  const jsonLength = buf.readUInt32LE(12);
  if (buf.readUInt32LE(16) !== CHUNK_JSON || jsonLength % 4 !== 0
    || 20 + jsonLength > buf.length) {
    throw malformed();
  }
  let binLength = null;
  const rest = buf.length - (20 + jsonLength);
  if (rest > 0) {
    if (rest < 8) throw malformed();
    binLength = buf.readUInt32LE(20 + jsonLength);
    if (buf.readUInt32LE(20 + jsonLength + 4) !== CHUNK_BIN
      || binLength % 4 !== 0 || 20 + jsonLength + 8 + binLength !== buf.length) {
      throw malformed();
    }
  }
  let json;
  try {
    json = JSON.parse(buf.subarray(20, 20 + jsonLength).toString("utf8"));
  } catch {
    throw malformed();
  }
  // Malformed TYPES get the same honest malformed error, never a raw
  // TypeError from walking a string/object where an array belongs.
  const isObj = (v) =>
    Boolean(v) && typeof v === "object" && !Array.isArray(v);
  if (!isObj(json) || !isObj(json.asset)
    || typeof json.asset.version !== "string" || !json.asset.version.startsWith("2")) {
    throw glbFail("invalid_glb");
  }
  const objList = (value) => {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.some((e) => !isObj(e))) throw malformed();
    return value;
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
  for (const key of ["extensionsUsed", "extensionsRequired"]) {
    if (json[key] !== undefined
      && (!Array.isArray(json[key]) || json[key].some((e) => typeof e !== "string"))) {
      throw malformed();
    }
  }
  const extensionsUsed = json.extensionsUsed || [];
  const extensionsRequired = json.extensionsRequired || [];
  const nonNegInt = (v) => Number.isInteger(v) && v >= 0;
  const finiteNums = (v, n) =>
    Array.isArray(v) && v.length === n
    && v.every((e) => typeof e === "number" && Number.isFinite(e));
  const refOk = (ref, list) => Number.isInteger(ref) && ref >= 0 && ref < list.length;
  // Embedded data URIs must be well-formed base64; a corrupt payload is
  // malformed here, not a decoder crash later.
  const dataUriBytes = (uri) => {
    const match = /^data:[^,]*;base64,([A-Za-z0-9+/]+={0,2})$/.exec(uri);
    if (!match || match[1].length % 4 === 1) throw malformed();
    const padding = match[1].endsWith('==') ? 2 : match[1].endsWith('=') ? 1 : 0;
    return Math.floor(match[1].length / 4) * 3 - padding;
  };
  for (const list of [buffers, images]) {
    for (const entry of list) {
      if (entry.uri !== undefined && typeof entry.uri !== "string") throw malformed();
      if (typeof entry.uri === "string" && entry.uri && !entry.uri.startsWith('data:')) {
        throw glbFail("external_uri_refused");
      }
      if (typeof entry.uri === "string" && entry.uri.startsWith('data:')) dataUriBytes(entry.uri);
    }
  }
  // GPU instancing would silently collapse to one copy in the editor
  // (and bypass the triangle budget uncounted): refuse it.
  if ([...extensionsUsed, ...extensionsRequired].includes("EXT_mesh_gpu_instancing")
    || nodes.some((n) => isObj(n.extensions) && n.extensions.EXT_mesh_gpu_instancing)) {
    throw glbFail("instancing_not_supported", 422);
  }
  for (const ext of extensionsRequired) {
    if (!SUPPORTED_REQUIRED_EXTENSIONS.has(ext)) {
      throw glbFail("unsupported_required_extension", 422);
    }
  }
  // Buffers: declared lengths must fit the bytes actually present.
  buffers.forEach((buffer, i) => {
    if (!nonNegInt(buffer.byteLength)) throw malformed();
    const byteLength = buffer.byteLength;
    if (typeof buffer.uri === "string" && buffer.uri.startsWith('data:')) {
      if (dataUriBytes(buffer.uri) < byteLength) throw malformed();
    } else if (i === 0) {
      if (byteLength > 0 && (binLength === null || byteLength > binLength)) throw malformed();
    } else {
      throw malformed(); // only buffer 0 may live in the BIN chunk
    }
  });
  for (const bv of bufferViews) {
    if (!refOk(bv.buffer, buffers) || !Number.isInteger(bv.byteLength)
      || bv.byteLength < 1) throw malformed();
    const byteOffset = bv.byteOffset ?? 0;
    if (!nonNegInt(byteOffset)) throw malformed();
    if (bv.byteStride !== undefined
      && (!Number.isInteger(bv.byteStride) || bv.byteStride < 4
        || bv.byteStride > 252 || bv.byteStride % 4 !== 0)) {
      throw malformed();
    }
    if (bv.target !== undefined && bv.target !== 34962 && bv.target !== 34963) throw malformed();
    const buffer = buffers[bv.buffer];
    if (byteOffset + bv.byteLength > buffer.byteLength) {
      throw malformed();
    }
  }
  // Maps, not plain objects: an accessor type/componentType such as
  // "constructor" or "__proto__" must miss the allowlist, never
  // resolve through Object.prototype and poison budget arithmetic
  // with a function/NaN.
  const COMPONENT_BYTES = new Map([
    [5120, 1], [5121, 1], [5122, 2], [5123, 2], [5125, 4], [5126, 4],
  ]);
  const TYPE_COMPONENTS = new Map([
    ["SCALAR", 1], ["VEC2", 2], ["VEC3", 3], ["VEC4", 4],
    ["MAT2", 4], ["MAT3", 9], ["MAT4", 16],
  ]);
  // Declared shape of an accessor. A missing type/componentType is
  // counted at the largest element size: the budget must bound the
  // allocation a loader could make from the declaration, never assume
  // the smallest reading of an underspecified accessor.
  const accessorShape = (accessor) => {
    const components = TYPE_COMPONENTS.get(accessor.type) ?? 16;
    const componentBytes = COMPONENT_BYTES.get(accessor.componentType) ?? 4;
    return { components, componentBytes, elemBytes: components * componentBytes };
  };
  // Buffer bytes on demand, only for the bounded value scans below
  // (sparse override positions, mesh index values). Buffer 0 reads the
  // BIN chunk in place; a data-URI buffer is decoded once and cached.
  const bufferBytesCache = new Map();
  const bufferBytes = (index) => {
    if (!bufferBytesCache.has(index)) {
      const buffer = buffers[index];
      let bytes = null;
      if (typeof buffer.uri === "string" && buffer.uri.startsWith('data:')) {
        bytes = Buffer.from(buffer.uri.slice(buffer.uri.indexOf(',') + 1), 'base64');
      } else if (index === 0 && binLength !== null) {
        const binStart = 20 + jsonLength + 8;
        bytes = buf.subarray(binStart, binStart + binLength);
      }
      bufferBytesCache.set(index, bytes);
    }
    return bufferBytesCache.get(index);
  };
  const readUnsigned = (bytes, offset, componentType) => {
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
  const countAccessor = (elements, bytes) => {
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
      && !COMPONENT_BYTES.has(accessor.componentType)) throw malformed();
    if (accessor.type !== undefined
      && !TYPE_COMPONENTS.has(accessor.type)) throw malformed();
    if (accessor.byteOffset !== undefined && !nonNegInt(accessor.byteOffset)) throw malformed();
    if (accessor.normalized !== undefined && typeof accessor.normalized !== "boolean") {
      throw malformed();
    }
    if (accessor.bufferView !== undefined && !refOk(accessor.bufferView, bufferViews)) {
      throw malformed();
    }
    for (const key of ["min", "max"]) {
      if (accessor[key] !== undefined
        && (!Array.isArray(accessor[key])
          || accessor[key].some((e) => typeof e !== "number" || !Number.isFinite(e))
          || (typeof accessor.type === "string"
            && accessor[key].length !== TYPE_COMPONENTS.get(accessor.type)))) {
        throw malformed();
      }
    }
    const { components, componentBytes, elemBytes } = accessorShape(accessor);
    // A typed-array view at an unaligned offset throws in the loader;
    // declared offsets are aligned to the component size.
    if (accessor.componentType !== undefined
      && (accessor.byteOffset ?? 0) % componentBytes !== 0) throw malformed();
    // Every declared element counts toward the budget, bufferView or
    // not: a zero-filled accessor is allocated at full declared count.
    countAccessor(accessor.count * components, accessor.count * elemBytes);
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
      if (sparse.count > accessor.count) throw malformed();
      if (![5121, 5123, 5125].includes(sparse.indices.componentType)) throw malformed();
      for (const part of [sparse.indices, sparse.values]) {
        if (part.byteOffset !== undefined && !nonNegInt(part.byteOffset)) throw malformed();
      }
      const indicesBytes = COMPONENT_BYTES.get(sparse.indices.componentType);
      if ((sparse.indices.byteOffset ?? 0) % indicesBytes !== 0
        || (sparse.values.byteOffset ?? 0) % componentBytes !== 0) throw malformed();
      const indicesView = bufferViews[sparse.indices.bufferView];
      const valuesView = bufferViews[sparse.values.bufferView];
      if ((sparse.indices.byteOffset ?? 0) + sparse.count * indicesBytes
        > indicesView.byteLength) throw malformed();
      if ((sparse.values.byteOffset ?? 0) + sparse.count * elemBytes
        > valuesView.byteLength) throw malformed();
      countAccessor(sparse.count * components + sparse.count,
        sparse.count * elemBytes + sparse.count * indicesBytes);
      // Override positions must name an element of this accessor. The
      // scan is skipped only when the budget is already busted (the
      // budget refusal below still applies), so aliased sparse views
      // cannot make inspection itself scan without bound.
      if (sparse.count <= MAX_GLB_ACCESSOR_ELEMENTS
        && !(sparseScanned + sparse.count > MAX_GLB_ACCESSOR_ELEMENTS
          && (accessorElements > MAX_GLB_ACCESSOR_ELEMENTS
            || accessorBytes > MAX_GLB_ACCESSOR_BYTES))) {
        sparseScanned += sparse.count;
        const bytes = bufferBytes(indicesView.buffer);
        const base = (indicesView.byteOffset ?? 0) + (sparse.indices.byteOffset ?? 0);
        for (let i = 0; i < sparse.count; i += 1) {
          if (readUnsigned(bytes, base + i * indicesBytes, sparse.indices.componentType)
            >= accessor.count) throw malformed();
        }
      }
    }
    // Capacity: the accessor's elements must fit inside its bufferView.
    // An inflated count on a real file is corruption the loader would
    // otherwise read past the end of the buffer.
    if (accessor.bufferView !== undefined
      && typeof accessor.componentType === "number" && typeof accessor.type === "string") {
      const bv = bufferViews[accessor.bufferView];
      const stride = bv.byteStride ?? elemBytes;
      if (stride < elemBytes) throw malformed();
      const count = accessor.count;
      const needed = count === 0 ? (accessor.byteOffset ?? 0)
        : (accessor.byteOffset ?? 0) + (count - 1) * stride + elemBytes;
      if (needed > bv.byteLength) throw malformed();
    }
  }
  // Image dimensions come from the encoded header (PNG IHDR, JPEG
  // SOF, WebP VP8/VP8L/VP8X), never from decoding: encoded bytes do
  // not bound the bitmap a loader allocates. Only the three glTF
  // image formats are accepted, the declared type must match the
  // actual header, and total decoded pixels are budgeted across
  // every declared image. Data-URI bytes are read a base64 quartet
  // at a time so header parsing never materialises the whole image.
  let imageHeaderReads = 0;
  const chargeImageRead = () => {
    imageHeaderReads += 1;
    if (imageHeaderReads > MAX_GLB_IMAGE_HEADER_READS) {
      throw glbFail("image_header_budget_exceeded", 413);
    }
  };
  const imageReader = (image) => {
    if (image.bufferView !== undefined && image.uri !== undefined) throw malformed();
    if (image.bufferView !== undefined) {
      if (!refOk(image.bufferView, bufferViews) || typeof image.mimeType !== "string"
        || !image.mimeType) throw malformed();
      const view = bufferViews[image.bufferView];
      const all = bufferBytes(view.buffer);
      if (!all) throw malformed();
      const start = view.byteOffset ?? 0;
      const bytes = all.subarray(start, start + view.byteLength);
      return { length: bytes.length,
        byteAt: (i) => { chargeImageRead(); return bytes[i]; },
        declared: [image.mimeType.trim().toLowerCase()] };
    }
    if (typeof image.uri !== "string" || !image.uri.startsWith("data:")) {
      throw malformed();
    }
    const payload = image.uri.slice(image.uri.indexOf(",") + 1);
    const length = dataUriBytes(image.uri);
    const mediaType = image.uri.slice(5, image.uri.indexOf(";")).trim().toLowerCase();
    const declared = [];
    if (mediaType) declared.push(mediaType);
    if (image.mimeType !== undefined) {
      if (typeof image.mimeType !== "string" || !image.mimeType) throw malformed();
      declared.push(image.mimeType.trim().toLowerCase());
    }
    let cachedQuartetAt = -1;
    let cachedQuartet = null;
    return { length, declared, byteAt: (i) => {
      chargeImageRead();
      const quartetAt = Math.floor(i / 3) * 4;
      if (quartetAt !== cachedQuartetAt) {
        cachedQuartetAt = quartetAt;
        cachedQuartet = Buffer.from(
          payload.slice(quartetAt, quartetAt + 4).padEnd(4, "="), "base64");
      }
      return cachedQuartet[i % 3];
    } };
  };
  const imageDimensions = (reader) => {
    const { length, byteAt } = reader;
    const need = (offset, count) => {
      if (offset < 0 || count < 0 || offset + count > length) throw malformed();
    };
    const ascii = (offset, count) => {
      need(offset, count);
      let out = "";
      for (let i = 0; i < count; i += 1) out += String.fromCharCode(byteAt(offset + i));
      return out;
    };
    const u16be = (offset) => { need(offset, 2); return byteAt(offset) * 256 + byteAt(offset + 1); };
    const u16le = (offset) => { need(offset, 2); return byteAt(offset) + byteAt(offset + 1) * 256; };
    const u24le = (offset) => {
      need(offset, 3);
      return byteAt(offset) + byteAt(offset + 1) * 256 + byteAt(offset + 2) * 65536;
    };
    const u32be = (offset) => {
      need(offset, 4);
      return byteAt(offset) * 16777216 + byteAt(offset + 1) * 65536
        + byteAt(offset + 2) * 256 + byteAt(offset + 3);
    };
    const u32le = (offset) => {
      need(offset, 4);
      return byteAt(offset) + byteAt(offset + 1) * 256
        + byteAt(offset + 2) * 65536 + byteAt(offset + 3) * 16777216;
    };
    // PNG: signature, then IHDR as the first chunk.
    if (length >= 8 && byteAt(0) === 0x89 && ascii(1, 3) === "PNG"
      && byteAt(4) === 0x0d && byteAt(5) === 0x0a
      && byteAt(6) === 0x1a && byteAt(7) === 0x0a) {
      if (length < 33 || u32be(8) !== 13 || ascii(12, 4) !== "IHDR") throw malformed();
      const width = u32be(16);
      const height = u32be(20);
      const bitDepth = byteAt(24);
      const colorType = byteAt(25);
      const validDepths = new Map([
        [0, [1, 2, 4, 8, 16]], [2, [8, 16]], [3, [1, 2, 4, 8]],
        [4, [8, 16]], [6, [8, 16]],
      ]);
      if (!width || !height || !validDepths.get(colorType)?.includes(bitDepth)
        || byteAt(26) !== 0 || byteAt(27) !== 0 || byteAt(28) > 1) {
        throw malformed();
      }
      return { format: "image/png", width, height };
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
          return { format: "image/jpeg", width, height };
        }
        offset += segmentLength;
      }
      throw malformed();
    }
    // WebP: RIFF container, dimensions from VP8X canvas, VP8L packed
    // header, or the VP8 keyframe header.
    if (length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") {
      const riffEnd = 8 + u32le(4);
      if (riffEnd < 20 || riffEnd > length) throw malformed();
      const chunk = ascii(12, 4);
      const chunkSize = u32le(16);
      if (20 + chunkSize > riffEnd) throw malformed();
      if (chunk === "VP8X") {
        if (chunkSize < 10) throw malformed();
        return { format: "image/webp",
          width: u24le(24) + 1, height: u24le(27) + 1 };
      }
      if (chunk === "VP8L") {
        if (chunkSize < 5 || byteAt(20) !== 0x2f) throw malformed();
        const bits = u32le(21);
        if ((bits >>> 29) !== 0) throw malformed();
        return { format: "image/webp",
          width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
      }
      if (chunk === "VP8 ") {
        if (chunkSize < 10 || (byteAt(20) & 1) !== 0
          || byteAt(23) !== 0x9d || byteAt(24) !== 0x01 || byteAt(25) !== 0x2a) {
          throw malformed();
        }
        const width = u16le(26) & 0x3fff;
        const height = u16le(28) & 0x3fff;
        if (!width || !height) throw malformed();
        return { format: "image/webp", width, height };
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
      throw glbFail("too_many_image_pixels", 413);
    }
    imagePixels += width * height;
  }
  const MAG_FILTERS = new Set([9728, 9729]);
  const MIN_FILTERS = new Set([9728, 9729, 9984, 9985, 9986, 9987]);
  const WRAPS = new Set([33071, 33648, 10497]);
  for (const sampler of samplers) {
    if (sampler.magFilter !== undefined && !MAG_FILTERS.has(sampler.magFilter)) throw malformed();
    if (sampler.minFilter !== undefined && !MIN_FILTERS.has(sampler.minFilter)) throw malformed();
    if (sampler.wrapS !== undefined && !WRAPS.has(sampler.wrapS)) throw malformed();
    if (sampler.wrapT !== undefined && !WRAPS.has(sampler.wrapT)) throw malformed();
  }
  for (const texture of textures) {
    if (texture.source !== undefined && !refOk(texture.source, images)) throw malformed();
    if (texture.sampler !== undefined && !refOk(texture.sampler, samplers)) throw malformed();
    const webp = isObj(texture.extensions) ? texture.extensions.EXT_texture_webp : undefined;
    if (webp !== undefined && (!isObj(webp) || !refOk(webp.source, images))) throw malformed();
    if (texture.source === undefined && webp === undefined) throw malformed();
  }
  const checkTextureInfo = (info) => {
    if (info === undefined) return;
    if (!isObj(info) || !refOk(info.index, textures)) throw malformed();
    if (info.texCoord !== undefined && !nonNegInt(info.texCoord)) throw malformed();
    const transform = isObj(info.extensions) ? info.extensions.KHR_texture_transform : undefined;
    if (transform !== undefined) {
      if (!isObj(transform)) throw malformed();
      if (transform.offset !== undefined && !finiteNums(transform.offset, 2)) throw malformed();
      if (transform.scale !== undefined && !finiteNums(transform.scale, 2)) throw malformed();
      if (transform.rotation !== undefined
        && (typeof transform.rotation !== "number" || !Number.isFinite(transform.rotation))) {
        throw malformed();
      }
      if (transform.texCoord !== undefined && !nonNegInt(transform.texCoord)) throw malformed();
    }
  };
  const EXT_TEXTURE_KEYS = [
    "clearcoatTexture", "clearcoatRoughnessTexture", "clearcoatNormalTexture",
    "transmissionTexture", "thicknessTexture", "specularTexture", "specularColorTexture",
    "sheenColorTexture", "sheenRoughnessTexture", "iridescenceTexture",
    "iridescenceThicknessTexture", "anisotropyTexture",
  ];
  for (const material of materials) {
    if (material.alphaMode !== undefined
      && !["OPAQUE", "MASK", "BLEND"].includes(material.alphaMode)) throw malformed();
    if (material.alphaCutoff !== undefined
      && (typeof material.alphaCutoff !== "number" || !Number.isFinite(material.alphaCutoff)
        || material.alphaCutoff < 0)) throw malformed();
    if (material.doubleSided !== undefined && typeof material.doubleSided !== "boolean") {
      throw malformed();
    }
    if (material.pbrMetallicRoughness !== undefined
      && !isObj(material.pbrMetallicRoughness)) throw malformed();
    const pbr = material.pbrMetallicRoughness || {};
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
  const meshTriangles = [];
  // Index-value scans are memoised per index accessor at the smallest
  // position count validated, skipped entirely once the accessor
  // budget is busted (that refusal still applies below), and charged
  // to a cumulative scan budget: memoisation alone does not bound
  // decreasing POSITION counts, which rescan the same accessor once
  // per primitive.
  const accessorBudgetBusted = accessorElements > MAX_GLB_ACCESSOR_ELEMENTS
    || accessorBytes > MAX_GLB_ACCESSOR_BYTES;
  const validatedIndexScans = new Map();
  let indexScanned = 0;
  for (const mesh of meshes) {
    if (!Array.isArray(mesh.primitives) || mesh.primitives.length === 0
      || mesh.primitives.some((prim) => !isObj(prim))) throw malformed();
    let meshTotal = 0;
    for (const prim of mesh.primitives) {
      const mode = prim.mode ?? 4;
      if (!Number.isInteger(mode) || mode < 0 || mode > 6) throw malformed();
      if (prim.material !== undefined && !refOk(prim.material, materials)) throw malformed();
      if (prim.attributes !== undefined && !isObj(prim.attributes)) throw malformed();
      const attributes = prim.attributes || {};
      for (const ref of Object.values(attributes)) {
        if (!refOk(ref, accessors)) throw malformed();
      }
      const accessorAt = (ref) => {
        if (ref === undefined) return null;
        if (!refOk(ref, accessors)) return undefined;
        return accessors[ref];
      };
      const idx = accessorAt(prim.indices);
      const pos = accessorAt(attributes.POSITION);
      if (idx === undefined || !pos) throw malformed(); // POSITION is required
      if (idx) {
        if (idx.type !== undefined && idx.type !== "SCALAR") throw malformed();
        if (idx.componentType !== undefined
          && ![5121, 5123, 5125].includes(idx.componentType)) throw malformed();
      }
      // POSITION is VEC3 float, or a quantized integer type under the
      // supported quantization extension. A missing type/componentType
      // stays accepted here and is budget-counted at the largest size.
      if (pos.type !== undefined && pos.type !== "VEC3") throw malformed();
      if (pos.componentType !== undefined
        && ![5126, 5120, 5121, 5122, 5123].includes(pos.componentType)) throw malformed();
      // Index values must reference a declared position. The scan is
      // skipped only when the accessor budget is already busted (that
      // refusal below still applies), when this accessor was already
      // validated against a position count no larger than this one, or
      // when the index accessor is underspecified (budget-counted at
      // the largest size; no typed array can be allocated from it).
      if (idx && !accessorBudgetBusted && idx.count > 0
        && idx.count <= MAX_GLB_ACCESSOR_ELEMENTS
        && idx.type === "SCALAR" && idx.componentType !== undefined
        && !(idx.sparse && idx.sparse.count > MAX_GLB_ACCESSOR_ELEMENTS)
        && !(validatedIndexScans.get(prim.indices) <= pos.count)) {
        const scanWork = (idx.sparse ? idx.sparse.count : 0)
          + (idx.bufferView !== undefined ? idx.count : 0);
        if (indexScanned + scanWork > MAX_GLB_INDEX_SCAN_ELEMENTS) {
          throw glbFail("too_many_index_scan_elements", 413);
        }
        indexScanned += scanWork;
        const overridden = new Set();
        if (idx.sparse) {
          const indicesView = bufferViews[idx.sparse.indices.bufferView];
          const indicesBytes = COMPONENT_BYTES.get(idx.sparse.indices.componentType);
          const indicesData = bufferBytes(indicesView.buffer);
          const indicesBase = (indicesView.byteOffset ?? 0)
            + (idx.sparse.indices.byteOffset ?? 0);
          const valuesView = bufferViews[idx.sparse.values.bufferView];
          const valuesData = bufferBytes(valuesView.buffer);
          const valuesBase = (valuesView.byteOffset ?? 0)
            + (idx.sparse.values.byteOffset ?? 0);
          const valueBytes = COMPONENT_BYTES.get(idx.componentType);
          for (let i = 0; i < idx.sparse.count; i += 1) {
            overridden.add(readUnsigned(indicesData,
              indicesBase + i * indicesBytes, idx.sparse.indices.componentType));
            if (readUnsigned(valuesData, valuesBase + i * valueBytes, idx.componentType)
              >= pos.count) throw malformed();
          }
        }
        if (idx.bufferView !== undefined) {
          const bv = bufferViews[idx.bufferView];
          const valueBytes = COMPONENT_BYTES.get(idx.componentType);
          const stride = bv.byteStride ?? valueBytes;
          const data = bufferBytes(bv.buffer);
          const base = (bv.byteOffset ?? 0) + (idx.byteOffset ?? 0);
          for (let i = 0; i < idx.count; i += 1) {
            if (overridden.has(i)) continue;
            if (readUnsigned(data, base + i * stride, idx.componentType)
              >= pos.count) throw malformed();
          }
        } else if (pos.count === 0 && overridden.size < idx.count) {
          throw malformed(); // zero-filled indices reference position 0
        }
        validatedIndexScans.set(prim.indices, pos.count);
      }
      for (const ref of Object.values(attributes)) {
        if (accessors[ref].count !== pos.count) throw malformed();
      }
      if (prim.targets !== undefined) {
        if (!Array.isArray(prim.targets) || prim.targets.some((t) => !isObj(t))) throw malformed();
        for (const target of prim.targets) {
          for (const ref of Object.values(target)) {
            if (!refOk(ref, accessors) || accessors[ref].count !== pos.count) throw malformed();
          }
        }
      }
      const count = idx ? idx.count : pos.count;
      if (!nonNegInt(count)) throw malformed();
      if (mode === 4) meshTotal += Math.floor(count / 3);
      else if (mode === 5 || mode === 6) meshTotal += Math.max(0, count - 2);
      else {
        throw glbFail("unsupported_primitive_mode", 422);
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
        || node.weights.some((w) => typeof w !== "number" || !Number.isFinite(w)))) {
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
    if (camera.type !== "perspective" && camera.type !== "orthographic") throw malformed();
    if (!isObj(camera[camera.type])) throw malformed();
  }
  for (const animation of animations) {
    if (!Array.isArray(animation.channels) || !Array.isArray(animation.samplers)
      || animation.channels.some((c) => !isObj(c))
      || animation.samplers.some((s) => !isObj(s))) throw malformed();
    for (const sampler of animation.samplers) {
      if (!refOk(sampler.input, accessors) || !refOk(sampler.output, accessors)) throw malformed();
      if (sampler.interpolation !== undefined
        && !["LINEAR", "STEP", "CUBICSPLINE"].includes(sampler.interpolation)) {
        throw malformed();
      }
    }
    for (const channel of animation.channels) {
      if (!refOk(channel.sampler, animation.samplers)) throw malformed();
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
  let triangles;
  if (scenes.length === 0) {
    triangles = meshTriangles.reduce((a, b) => a + b, 0);
  } else {
    for (const scene of scenes) {
      if (scene.nodes !== undefined
        && (!Array.isArray(scene.nodes) || scene.nodes.some((r) => !refOk(r, nodes)))) {
        throw malformed();
      }
    }
    const memo = new Map();
    const visiting = new Set();
    const subtree = (root) => {
      const cachedRoot = memo.get(root);
      if (cachedRoot) return cachedRoot;
      const stack = [];
      const push = (index) => {
        visiting.add(index);
        const node = nodes[index];
        stack.push({
          index, childAt: 0,
          total: node.mesh !== undefined ? meshTriangles[node.mesh] : 0,
          height: 1,
        });
      };
      push(root);
      let result = { total: 0, height: 1 };
      while (stack.length > 0) {
        const frame = stack[stack.length - 1];
        const children = nodes[frame.index].children || [];
        if (frame.childAt < children.length) {
          const child = children[frame.childAt];
          const cached = memo.get(child);
          if (cached) {
            frame.total = Math.min(maxTriangles + 1, frame.total + cached.total);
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
            parent.total = Math.min(maxTriangles + 1, parent.total + result.total);
            parent.height = Math.max(parent.height, 1 + result.height);
            parent.childAt += 1;
          }
        }
      }
      return result;
    };
    triangles = 0;
    for (const scene of scenes) {
      for (const root of scene.nodes || []) {
        const sub = subtree(root);
        if (sub.height > MAX_NODE_DEPTH) {
          throw glbFail("model_too_deeply_nested", 422);
        }
        triangles += sub.total;
        if (triangles > maxTriangles) break;
      }
      if (triangles > maxTriangles) break;
    }
  }
  if (triangles > maxTriangles) throw glbFail("too_many_triangles", 413);
  if (accessorElements > MAX_GLB_ACCESSOR_ELEMENTS
    || accessorBytes > MAX_GLB_ACCESSOR_BYTES) {
    throw glbFail("too_many_accessor_elements", 413);
  }
  return { ok: true, triangles, json };
}

async function readBody(req, limit = MAX_GLB_BYTES) {
  const declared = Number(req.headers?.["content-length"]);
  if (Number.isFinite(declared) && declared > limit) return null;
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > limit) return null;
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

/**
 * Normalize via the shared glb-normalize path; returns stored-ready bytes.
 *
 * The shared path re-writes through @gltf-transform/core, which has no
 * KHR_materials_* / KHR_texture_transform / unlit implementations and
 * silently STRIPS those extensions. Its only job here is WebP texture
 * conversion, so:
 *  - no WebP involved: the inspected bytes are stored verbatim, every
 *    extension preserved exactly as authored;
 *  - WebP + any other extension: honest refusal (converting would
 *    destroy the other extension) instead of a silent strip;
 *  - WebP alone: the shared conversion runs.
 * Required extensions other than EXT_texture_webp are refused either way.
 */
export async function normalizeGlbBytes(buf, normalize = normalizeGlb) {
  const inspected = inspectGlb(buf);
  if (!inspected.ok) return { ok: false, reason: inspected.error };
  const json = inspected.json;
  const required = (json.extensionsRequired || []).filter((e) => e !== "EXT_texture_webp");
  if (required.length) return { ok: false, reason: "unsupported_required_extension" };
  const used = json.extensionsUsed || [];
  const needsWebp = used.includes("EXT_texture_webp")
    || (json.images || []).some((img) => img?.mimeType === "image/webp");
  if (!needsWebp) return { ok: true, bytes: buf, preserved: true };
  if (used.some((e) => e !== "EXT_texture_webp")) {
    return { ok: false, reason: "unsupported_extension_with_webp" };
  }
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "model-editor-"));
  const src = path.join(dir, "in.glb");
  const dest = path.join(dir, "out.glb");
  try {
    await fs.promises.writeFile(src, buf);
    const result = await normalize(src, dest);
    if (!result?.ok) return { ok: false, reason: result?.reason || "normalize_failed" };
    const bytes = await fs.promises.readFile(dest);
    if (bytes.length > MAX_GLB_BYTES) return { ok: false, reason: "too_large" };
    return { ok: true, bytes };
  } catch {
    // Malformed internals the structural guard cannot see (bad texture
    // payloads, broken bufferViews) are a generic 4xx, never a 500
    // with parser internals.
    return { ok: false, reason: "invalid_glb" };
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// ── Version saves ────────────────────────────────────────────────────────

/**
 * Next version for a parent, derived from server records only: the
 * parent's own version and every existing child's version. Client claims
 * never enter into it.
 */
export function nextVersionFor(STATE, parent) {
  let max = Number(parent?.meta?.version) || 1;
  for (const dtu of STATE.dtus.values()) {
    if (dtu?.meta?.parentDtuId === parent.id) {
      max = Math.max(max, Number(dtu.meta.version) || 0);
    }
  }
  for (const childId of parent?.lineage?.children || []) {
    const child = STATE.dtus.get(childId);
    if (child) max = Math.max(max, Number(child?.meta?.version) || 0);
  }
  return max + 1;
}

/**
 * Persist an edited GLB as a new version. `parent` may be null for a
 * local-file import. `sources` are the owned records declared as merged
 * in / used as textures; their licence classes bound the result.
 * The parent record's content is never rewritten — only its
 * lineage.children gains the new id.
 */
export async function saveModelVersion({ deps, userId, parent = null, sources = [], localImport = false, title, glbBytes, signal = null }) {
  const aborted = () => Boolean(signal?.aborted);
  const abortResult = { ok: false, status: 504, error: "upstream_timeout", aborted: true };
  if (aborted()) return abortResult;
  const inspected = inspectGlb(glbBytes);
  if (!inspected.ok) return { ok: false, status: inspected.status, error: inspected.error };
  const normalized = await normalizeGlbBytes(glbBytes, deps.normalizeGlb);
  // Deadline checkpoints: a save that outlives the AI deadline must not
  // insert a version (or lineage) after the caller refunded the credits.
  if (aborted()) return abortResult;
  if (!normalized.ok) {
    const known = ["unsupported_required_extension", "unsupported_extension_with_webp"]
      .includes(normalized.reason);
    return { ok: false, status: normalized.reason === "too_large" ? 413 : 422,
      error: known ? normalized.reason : "invalid_glb" };
  }

  const safeTitle = [...String(title || parent?.title || "Edited model")].slice(0, 200).join("");
  let dtuId = deps.uid("artifact");
  while (deps.STATE.dtus.has(dtuId)) dtuId = deps.uid("artifact");
  const artifactRef = await deps.storeArtifact(dtuId, normalized.bytes, "model/gltf-binary", `${safeTitle}.glb`);
  const { licenseClass, meta: provenanceMeta } = provenanceForSave({
    parent, sources, localImport, title: safeTitle,
  });
  const parents = [...new Set([parent?.id, ...sources.map((s) => s.id)].filter(Boolean))];
  const now = new Date().toISOString();

  // Last checkpoint, in the same synchronous segment as the insert
  // below: if the deadline fired while bytes were being stored, no
  // record and no lineage link may appear after the refund. (The
  // content-addressed artifact file may remain orphaned; deleting it
  // could break another record sharing the same hash.)
  if (aborted()) return abortResult;
  // Critical section: version derivation + insert + lineage links with no
  // await between them, so concurrent saves cannot collide on a version.
  const version = parent ? nextVersionFor(deps.STATE, parent) : 1;
  const parentVersion = parent ? (Number(parent?.meta?.version) || 1) : null;
  const dtu = {
    id: dtuId,
    tier: "regular",
    scope: "local",
    visibility: "private",
    domain: parent?.domain || "general",
    title: safeTitle,
    ownerId: userId,
    createdBy: userId,
    authorId: userId,
    human: { summary: safeTitle, bullets: [] },
    core: { definitions: [], claims: [], examples: [] },
    machine: {
      kind: "model",
      verifier: { format: "model/gltf-binary", sizeBytes: artifactRef.sizeBytes, hash: artifactRef.hash },
    },
    artifact: artifactRef,
    lineage: { parents, children: [] },
    authority: { score: 0.5 },
    meta: {
      createdBy: userId,
      ownerId: userId,
      lens: parent?.domain || "general",
      type: "model",
      kind: "model",
      tags: [parent?.domain || "general"],
      createdAt: now,
      parentDtuId: parent?.id || null,
      parentVersion,
      version,
      ...provenanceMeta,
    },
    createdAt: now,
  };
  deps.STATE.dtus.set(dtuId, dtu);
  for (const record of [parent, ...sources].filter(Boolean)) {
    record.lineage = record.lineage || { parents: [], children: [] };
    record.lineage.children = Array.isArray(record.lineage.children) ? record.lineage.children : [];
    if (!record.lineage.children.includes(dtuId)) record.lineage.children.push(dtuId);
  }
  try {
    deps.recordStorageDelta?.(deps.db, userId, artifactRef.sizeBytes || normalized.bytes.length, deps.STORAGE_REASONS?.UPLOAD, dtuId);
  } catch { /* accounting drift must not fail a stored version */ }
  try { deps.saveState?.(); } catch { /* best-effort persist */ }
  return {
    ok: true, dtuId, parentDtuId: parent?.id || null, parentVersion, version,
    licenseClass, url: streamUrlFor(dtu),
  };
}

// ── AI credit ledger ─────────────────────────────────────────────────────

export function ensureAiUsageTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS model_editor_ai_usage (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    op TEXT NOT NULL,
    credits INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'reserved',
    created_at INTEGER NOT NULL,
    settled_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_model_editor_ai_usage_user
    ON model_editor_ai_usage (user_id, created_at);`);
}

export function aiUsageInWindow(db, userId, windowDays) {
  ensureAiUsageTable(db);
  const since = Date.now() - windowDays * 24 * 60 * 60 * 1000;
  const row = db.prepare(
    `SELECT COALESCE(SUM(credits), 0) AS used FROM model_editor_ai_usage
     WHERE user_id = ? AND status IN ('reserved', 'committed') AND created_at >= ?`,
  ).get(userId, since);
  return Number(row?.used) || 0;
}

/**
 * Atomically reserve credits: cap check + Sparks debit + ledger row in
 * one transaction. The conditional debit (sparks >= cost) makes
 * overspend impossible even across processes. Refund on any failure.
 */
export function reserveAiCredits(db, { userId, op, creditCost, perUserCap, capWindowDays }) {
  if (!db || typeof db.prepare !== "function" || typeof db.transaction !== "function") {
    return { ok: false, status: 503, error: "ai_unavailable" };
  }
  let outcome;
  try {
    ensureAiUsageTable(db);
    const id = `meai_${crypto.randomUUID()}`;
    const tx = db.transaction(() => {
      const used = aiUsageInWindow(db, userId, capWindowDays);
      if (used + creditCost > perUserCap) {
        outcome = { ok: false, status: 429, error: "cap_reached", used, perUserCap, creditCost };
        return;
      }
      const debit = db.prepare(
        `UPDATE users SET sparks = sparks - ? WHERE id = ? AND sparks >= ?`,
      ).run(creditCost, userId, creditCost);
      if (debit.changes !== 1) {
        outcome = { ok: false, status: 402, error: "insufficient_credits", creditCost };
        return;
      }
      db.prepare(
        `INSERT INTO sparks_ledger (id, user_id, delta, reason, world_id) VALUES (?, ?, ?, ?, NULL)`,
      ).run(crypto.randomUUID(), userId, -creditCost, `model_editor_ai:${op}`);
      db.prepare(
        `INSERT INTO model_editor_ai_usage (id, user_id, op, credits, status, created_at)
         VALUES (?, ?, ?, ?, 'reserved', ?)`,
      ).run(id, userId, op, creditCost, Date.now());
      outcome = { ok: true, reservationId: id, used: used + creditCost };
    });
    tx();
  } catch {
    return { ok: false, status: 503, error: "ai_unavailable" };
  }
  return outcome;
}

export function settleAiCredits(db, reservationId, commit) {
  if (!db || !reservationId) return;
  ensureAiUsageTable(db);
  const tx = db.transaction(() => {
    const row = db.prepare(
      `SELECT * FROM model_editor_ai_usage WHERE id = ? AND status = 'reserved'`,
    ).get(reservationId);
    if (!row) return;
    if (commit) {
      db.prepare(`UPDATE model_editor_ai_usage SET status = 'committed', settled_at = ? WHERE id = ?`)
        .run(Date.now(), reservationId);
    } else {
      db.prepare(`UPDATE users SET sparks = sparks + ? WHERE id = ?`).run(row.credits, row.user_id);
      db.prepare(
        `INSERT INTO sparks_ledger (id, user_id, delta, reason, world_id) VALUES (?, ?, ?, ?, NULL)`,
      ).run(crypto.randomUUID(), row.user_id, row.credits, `model_editor_ai_refund:${row.op}`);
      db.prepare(`UPDATE model_editor_ai_usage SET status = 'refunded', settled_at = ? WHERE id = ?`)
        .run(Date.now(), reservationId);
    }
  });
  tx();
}

/**
 * Race a promise against an abort signal, always removing the listener
 * afterwards — a per-chunk listener left behind leaks for the life of
 * the signal (and trips MaxListeners on a long trickle).
 */
function raceWithAbort(signal, promise) {
  if (!signal) return promise;
  if (signal.aborted) {
    const err = new Error("aborted"); err.name = "AbortError";
    return Promise.reject(err);
  }
  let onAbort;
  const aborted = new Promise((_, reject) => {
    onAbort = () => {
      const err = new Error("aborted"); err.name = "AbortError"; reject(err);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
  return Promise.race([promise, aborted])
    .finally(() => signal.removeEventListener("abort", onAbort));
}

async function readBoundedResponse(upstream, limit = MAX_GLB_BYTES, signal = null) {
  const declared = Number(upstream.headers?.get?.("content-length"));
  if (Number.isFinite(declared) && declared > limit) return null;
  if (upstream.body && typeof upstream.body.getReader === "function") {
    const reader = upstream.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      if (signal?.aborted) {
        try { await reader.cancel(); } catch { /* already closed */ }
        const err = new Error("aborted"); err.name = "AbortError"; throw err;
      }
      // A trickling body must not outlive the deadline: race each read
      // against the abort signal, not just the initial fetch.
      let chunk;
      try {
        chunk = await raceWithAbort(signal, reader.read());
      } catch (err) {
        try { await reader.cancel(); } catch { /* already closed */ }
        throw err;
      }
      const { done, value } = chunk;
      if (done) break;
      total += value.length;
      if (total > limit) {
        try { await reader.cancel(); } catch { /* already closed */ }
        return null;
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  }
  const buf = Buffer.from(await raceWithAbort(signal, upstream.arrayBuffer()));
  return buf.length > limit ? null : buf;
}

// ── Routes ───────────────────────────────────────────────────────────────

export const MAX_SOURCE_IDS = 64;

/**
 * Parse a declared-source id list. More than MAX_SOURCE_IDS entries is a
 * hard 4xx, never a truncation: silently dropping the 65th source would
 * drop its licence class from the saved record (licence laundering).
 */
function parseIdList(value) {
  const entries = String(value || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (entries.length > MAX_SOURCE_IDS) return null;
  return [...new Set(entries)];
}

/** Resolve parent + declared sources; every record must be the caller's. */
function resolveSaveRecords(deps, userId, headers, { requireParent }) {
  const parentId = String(headers["x-parent-dtu-id"] || "");
  let parent = null;
  if (parentId) {
    parent = deps.STATE.dtus.get(parentId) || null;
    if (!parent || ownerOf(parent) !== userId) return { error: [404, "Parent model not found."] };
    if (!isModelRecord(parent)) return { error: [422, "parent_not_model"] };
    // Same bar as the picker: a parent/source with no streamable bytes
    // cannot lend provenance to a save.
    if (!hasBytes(parent)) return { error: [422, "parent_no_bytes"] };
  } else if (requireParent) {
    return { error: [404, "Parent model not found."] };
  }
  const mergedIds = parseIdList(headers["x-merged-source-ids"]);
  const textureIds = parseIdList(headers["x-texture-source-ids"]);
  if (mergedIds === null || textureIds === null) {
    return { error: [400, "too_many_sources"] };
  }
  const sources = [];
  const seen = new Set();
  // Kind checks: merged sources must be GLB models, texture sources must
  // be images. A record of the wrong kind cannot lend (or launder)
  // provenance through the wrong slot. Every declared occurrence is
  // checked, even duplicates across lists; only the push is deduped.
  for (const [ids, kindOk] of [[mergedIds, isModelRecord], [textureIds, isTextureRecord]]) {
    for (const id of ids) {
      const record = deps.STATE.dtus.get(id) || null;
      if (!record || ownerOf(record) !== userId) return { error: [404, "Declared source not found."] };
      if (!kindOk(record)) return { error: [422, "source_kind_mismatch"] };
      if (!hasBytes(record)) return { error: [422, "source_no_bytes"] };
      if (id !== parentId && !seen.has(id)) {
        seen.add(id);
        sources.push(record);
      }
    }
  }
  const localImport = String(headers["x-local-import"] || "") === "1" || !parent;
  return { parent, sources, localImport };
}

/** x-title arrives percent-encoded (headers are latin-1; a raw unicode
 *  title throws or mangles client-side). Decode, tolerating raw titles
 *  from older clients. */
export function decodeTitleHeader(value) {
  const raw = String(value || "");
  try { return decodeURIComponent(raw); } catch { return raw; }
}

function quotaCheck(deps, userId, bytes) {
  try {
    deps.assertHasSpaceFor?.(deps.db, userId, bytes);
    return null;
  } catch (e) {
    if (e?.code === "quota_exceeded") {
      return { status: 413, body: e.payload || { ok: false, error: "Storage quota reached." } };
    }
    throw e;
  }
}

export function mountModelEditorRoutes(app, deps) {
  const fullDeps = { storeArtifact, normalizeGlb, ...deps };

  app.get("/api/model-editor/capabilities", (req, res) => {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Sign in to use the model editor.");
    const cfg = aiConfig(fullDeps.env);
    let usage = null;
    if (cfg.configured && fullDeps.db) {
      try {
        const balance = fullDeps.db.prepare(`SELECT sparks FROM users WHERE id = ?`).get(userId);
        usage = {
          used: aiUsageInWindow(fullDeps.db, userId, cfg.capWindowDays),
          sparksBalance: balance ? Number(balance.sparks) || 0 : null,
        };
      } catch { usage = null; }
    }
    return res.json(modelEditorCapabilities(fullDeps.env, usage));
  });

  app.get("/api/model-editor/owned", (req, res) => {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Sign in to list your models.");
    const kind = req.query?.kind === "texture" ? "texture" : "model";
    return res.json({ ok: true, kind, items: ownedItems(fullDeps.STATE, userId, kind) });
  });

  app.post("/api/model-editor/save-version", async (req, res) => {
    try {
      const userId = req.user?.id;
      if (!userId) return fail(res, 401, "Sign in to save a version.");
      const resolved = resolveSaveRecords(fullDeps, userId, req.headers, { requireParent: false });
      if (resolved.error) return fail(res, resolved.error[0], resolved.error[1]);
      const body = await readBody(req);
      if (!body) return fail(res, 413, "Model is too large.");
      const inspected = inspectGlb(body);
      if (!inspected.ok) return fail(res, inspected.status, inspected.error);
      const quota = quotaCheck(fullDeps, userId, body.length);
      if (quota) return res.status(quota.status).json(quota.body);
      const result = await saveModelVersion({
        deps: fullDeps,
        userId,
        parent: resolved.parent,
        sources: resolved.sources,
        localImport: resolved.localImport,
        title: decodeTitleHeader(req.headers["x-title"]),
        glbBytes: body,
      });
      if (!result.ok) return fail(res, result.status || 422, result.error);
      return res.json(result);
    } catch {
      return fail(res, 500, "Save failed.");
    }
  });

  app.post("/api/model-editor/ai/:op", async (req, res) => {
    let reservationId = null;
    try {
      const userId = req.user?.id;
      if (!userId) return fail(res, 401, "Sign in to use this operation.");
      const op = String(req.params.op || "");
      if (op !== "retexture" && op !== "remesh") return fail(res, 404, "Unknown operation.");
      const cfg = aiConfig(fullDeps.env);
      if (!cfg.configured) return fail(res, 404, "not_configured");
      if (String(req.headers["x-confirm-credit-cost"] || "") !== String(cfg.creditCost)) {
        return fail(res, 409, "confirmation_required", { creditCost: cfg.creditCost });
      }
      const resolved = resolveSaveRecords(fullDeps, userId, req.headers, { requireParent: true });
      if (resolved.error) return fail(res, resolved.error[0], resolved.error[1]);
      const body = await readBody(req);
      if (!body) return fail(res, 413, "Model is too large.");
      const inspected = inspectGlb(body);
      if (!inspected.ok) return fail(res, inspected.status, inspected.error);
      const quota = quotaCheck(fullDeps, userId, body.length);
      if (quota) return res.status(quota.status).json(quota.body);

      // Reserve before any upstream spend; refunded on every failure path
      // below, committed only after the result is saved.
      const reservation = reserveAiCredits(fullDeps.db, {
        userId, op, creditCost: cfg.creditCost,
        perUserCap: cfg.perUserCap, capWindowDays: cfg.capWindowDays,
      });
      if (!reservation.ok) {
        return fail(res, reservation.status, reservation.error, {
          creditCost: cfg.creditCost, perUserCap: cfg.perUserCap, used: reservation.used ?? null,
        });
      }
      reservationId = reservation.reservationId;
      const refund = () => {
        try { settleAiCredits(fullDeps.db, reservationId, false); } catch { /* ledger row stays reserved for audit */ }
        reservationId = null;
      };

      const fetchFn = fullDeps.fetch || globalThis.fetch;
      const controller = new AbortController();
      // The deadline stays armed through the upstream body read AND the
      // save: clearing it when headers arrive let a trickling body (or a
      // hanging save) hold the credit reservation forever.
      const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
      const timedOut = () => controller.signal.aborted;
      try {
        let upstream;
        try {
          upstream = await fetchFn(cfg.endpoint, {
            method: "POST",
            headers: {
              "content-type": "model/gltf-binary",
              authorization: `Bearer ${cfg.key}`,
              "x-operation": op,
            },
            body,
            signal: controller.signal,
          });
        } catch (err) {
          refund();
          const wasTimeout = timedOut() || err?.name === "AbortError";
          return fail(res, wasTimeout ? 504 : 502, wasTimeout ? "upstream_timeout" : "upstream_failed");
        }
        if (!upstream.ok) { refund(); return fail(res, 502, "upstream_failed"); }
        let resultBytes;
        try {
          resultBytes = await readBoundedResponse(upstream, MAX_GLB_BYTES, controller.signal);
        } catch (err) {
          refund();
          const wasTimeout = timedOut() || err?.name === "AbortError";
          return fail(res, wasTimeout ? 504 : 502, wasTimeout ? "upstream_timeout" : "upstream_failed");
        }
        if (!resultBytes) { refund(); return fail(res, 502, "upstream_result_too_large"); }
        if (timedOut()) { refund(); return fail(res, 504, "upstream_timeout"); }
        const resultInspected = inspectGlb(resultBytes);
        if (!resultInspected.ok) { refund(); return fail(res, 502, "upstream_failed"); }
        const resultQuota = quotaCheck(fullDeps, userId, resultBytes.length);
        if (resultQuota) { refund(); return res.status(resultQuota.status).json(resultQuota.body); }

        let saved;
        try {
          // Race the save against the same deadline for the RESPONSE;
          // the signal checkpoints inside saveModelVersion guarantee
          // the abandoned save cannot insert after a refund.
          saved = await raceWithAbort(controller.signal, saveModelVersion({
            deps: fullDeps,
            userId,
            parent: resolved.parent,
            sources: resolved.sources,
            localImport: String(req.headers["x-local-import"] || "") === "1",
            title: decodeTitleHeader(req.headers["x-title"]),
            glbBytes: resultBytes,
            signal: controller.signal,
          }));
        } catch (err) {
          refund();
          const wasTimeout = timedOut() || err?.name === "AbortError";
          return fail(res, wasTimeout ? 504 : 500, wasTimeout ? "upstream_timeout" : "Operation failed.");
        }
        if (!saved.ok) { refund(); return fail(res, saved.status || 422, saved.error); }
        // The version IS inserted at this point: commit even if the
        // deadline fired in the same instant — refunding a delivered
        // save would be the mirror-image bug.
        settleAiCredits(fullDeps.db, reservationId, true);
        reservationId = null;
        return res.json({
          ...saved, creditsUsed: cfg.creditCost,
          used: reservation.used, perUserCap: cfg.perUserCap,
        });
      } finally {
        clearTimeout(timer);
      }
    } catch {
      if (reservationId) {
        try { settleAiCredits(fullDeps.db, reservationId, false); } catch { /* audit row remains */ }
      }
      return fail(res, 500, "Operation failed.");
    }
  });
}
