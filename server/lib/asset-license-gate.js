// server/lib/asset-license-gate.js
//
// CI-17 — licence-class enforcement on listings (CONCORDIA_PLAN.md §5.4,
// plan row CI-17, step 154). Composes with lib/marketplace-action-gate.js at
// the same choke point: `marketplace.sell` in server/server.js calls this
// after the owner gate, before the artifact is marked listed. The creative
// marketplace calls it at publish AND at purchase (economy/
// creative-marketplace.js), so a listing that slipped in under one state
// is re-verified against the server-held content before money/record moves.
//
// The rule (§5.4, binding):
//   * `in_game_only` assets (all Mixamo) may be used in-game but never sold
//     as a raw asset. A DTU that IS a Mixamo FBX is refused; a creation BUILT
//     ON Mixamo content (a spell-book, a game item) is not the raw file and
//     is fine. Mixamo has no upgrade path at all.
//   * `blocked_pending` assets (Meshy/Tripo/Megascans sources without a
//     verified owned record; fal TRELLIS and Hugging Face TRELLIS, whose
//     licence class is not evidenced in-repo) are refused as raw-asset
//     listings while blocked. The registry source for a fal/HF generation
//     is the provider name (fal/huggingface), never bare "trellis", and
//     "trellis" itself classifies blocked_pending — a registry/listing row
//     that lost its `license:blocked_pending` tag does not become
//     tradeable by source alone.
//   * `owned` assets are primary-provider generations with a server
//     generation record (gen3d_generations) bound to the asset's ACTUAL
//     bytes. They list freely. A declaration/tag alone never makes an
//     asset owned, and neither does a copied provenance id plus a copied
//     declared hash: the hash compared against the server record is
//     computed here, server-side, from the actual file/artifact bytes
//     (the file at the server-held path, the inline GLB bytes on the
//     server-held artifact, or bytes the server caller resolved from its
//     own store). Declared `fileHash`/`glbSha256`/`sha256:` meta is never
//     evidence. Older assets without a verified record and actual-byte
//     match stay `blocked_pending` until reviewed.
//   * Creative-mode items (design_origin "conkay_creative", §5.3) are CC
//     DTUs whose listing must carry the label "Concordia design via ConKay —
//     game item, not a real-world plan." A Creative listing without the
//     label is refused.
//   * `tradeable` assets (Concord-made, CC0, MIT, Apache) list freely.
//
// Enforcement is ARMED BY DEFAULT: FF_ASSET_LICENSE_GATE unset/1/true
// enforces; only an explicit 0/false/off disarms (documented in
// .env.example). A licence gate that ships off protects nothing.
//
// Raw-asset detection sniffs the ACTUAL bytes, never the declared type,
// kind, filename or extension: GLB/FBX/OBJ/STL (and glTF/BLEND/PLY)
// magic is recognised in raw bytes, byte arrays, byte-objects
// ({0:103,...}), base64/base64url, hex, data URIs and raw strings, under
// any carrier name (meshData/payload/attachment/modelData/blob/fileData
// included). Every decodable payload under a model-ish carrier is a
// content candidate, so a genuine owned GLB cannot launder a second,
// different payload sitting beside it. A restrictive source plus
// server-resolved bytes that are a raw format — or unrecognised binary
// — is a raw asset whatever type the listing declares ("image" included);
// recognisably non-raw bytes (a real PNG/JSON/text creation built on the
// source) are not made raw by the source alone.
//
// The artifact scan is ONE bounded iterative pass. If the bound truncates
// the walk (depth/node budget) or an unrecognised byte-object appears in
// an artifact that claims provenance, declares a class, carries a
// restrictive marker, is itself raw, or must match a recorded hash, the
// content is ambiguous and fails closed as blocked_pending — a conflict
// hidden past the bound never verifies as owned.
//
// HONEST LIMIT: classification reads the provenance the artifact DECLARES
// (meta/data source, generator, provider, tags, design_origin, raw-file
// signals) plus, for an owned claim, the server generation record and the
// actual bytes. An artifact that declares no provenance, makes no
// owned/provenance claim, and carries no raw bytes classifies "unknown"
// and is NOT refused — no evidence, no refusal. But an owned declaration
// or a gen3d provenance id IS a claim: unverified, it classifies
// blocked_pending, never owned and never tradeable, whatever else the
// artifact declares.
//
// A declaration or `license:` tag NEVER overrides a restrictive marker
// class (in_game_only / blocked_pending): both are artifact-controlled
// strings, so honouring them would let any blocked asset relabel itself
// owned/tradeable. The one upgrade path is a server generation record
// (gen3d_generations, written only by remote-3d.js at generation time)
// verified against the db AND bound to the actual bytes being listed.

import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";

const _refused = (code, error) => ({ ok: false, status: 403, code, error });

/** FF_ASSET_LICENSE_GATE: "1" or "true" (case-insensitive) arms the gate. */
export function licenseGateEnabled(env = process.env) {
  const v = String(env?.FF_ASSET_LICENSE_GATE ?? "").trim().toLowerCase();
  return !["0", "false", "off", "no"].includes(v);
}

const IN_GAME_ONLY_MARKERS = ["mixamo"];
// fal/HF TRELLIS has no evidenced licence class in-repo (remote-3d.js
// records those generations blocked_pending), so every spelling of that
// source is restrictive here too — including the legacy registry source
// "trellis" on rows written before the provider-name source mapping.
const BLOCKED_PENDING_MARKERS = [
  "meshy", "tripo", "megascans", "trellis", "huggingface", "hugging face",
];
const BLOCKED_PENDING_PATTERNS = [/(^|[^a-z])fal([^a-z]|$)/, /(^|[^a-z])hf([^a-z]|$)/];
const TRADEABLE_MARKERS = [
  "cc0", "mit", "apache", "kenney", "quaternius", "kaykit", "kay lousberg",
  "poly haven", "polyhaven", "ambientcg", "rocketbox", "concord", "hubkit",
  "aura",
];
const RAW_FILE_EXTENSIONS = [".fbx", ".glb", ".gltf", ".obj", ".stl"];
const RAW_KINDS = new Set([
  "raw_asset", "mesh", "model", "3d_asset", "3d_model", "threed_model",
]);
export const MAX_HASH_BYTES = 128 * 1024 * 1024;

const MAX_WALK_DEPTH = 12;
const MAX_WALK_NODES = 200_000;
const MAX_JSON_STRING = 32 * 1024 * 1024;

// ── Format sniffing: actual bytes, never declared type/name ────────────────

const RAW_FORMATS = new Set(["glb", "gltf", "fbx", "obj", "stl", "blend", "ply", "dae"]);

/**
 * Sniff a byte head (plus total length when known, for binary STL).
 * Returns a format name: a RAW_FORMATS member, a recognisably non-raw
 * format ("png", "jpeg", "json", "text", …), or null for unrecognised
 * binary. Detection only — never evidence of ownership.
 */
function sniffBytes(head, totalLength = null) {
  if (!head || head.length === 0) return null;
  const len = totalLength ?? head.length;
  const ascii = head.subarray(0, Math.min(head.length, 8192)).toString("latin1");
  if (ascii.startsWith("glTF")) return "glb";
  if (ascii.startsWith("Kaydara FBX Binary")) return "fbx";
  if (ascii.startsWith("BLENDER")) return "blend";
  if (/^ply\r?\n/.test(ascii)) return "ply";
  const text = ascii.replace(/^\uFEFF/, "");
  const trimmed = text.trimStart();
  if (/^;\s*FBX\b/.test(trimmed) || trimmed.includes("FBXHeaderExtension")) return "fbx";
  if (/^solid\b/i.test(trimmed) && /(\bfacet\s+normal\b|\bvertex\s+-?[\d.]+|\bendsolid\b)/i.test(text)) return "stl";
  // Binary STL: 80-byte header + uint32 triangle count + 50 bytes each.
  if (len >= 84 && (len - 84) % 50 === 0 && head.length >= 84
    && head.readUInt32LE(80) === (len - 84) / 50 && head.readUInt32LE(80) > 0) return "stl";
  // OBJ: vertex lines plus face/normal/texcoord/material structure.
  if (/(^|\n)\s*v\s+-?[\d.]+\s+-?[\d.]+\s+-?[\d.]+/.test(text)
    && (/(^|\n)\s*f\s+\d/.test(text)
      || (/(^|\n)\s*vn\s/.test(text) && /(^|\n)\s*vt\s/.test(text))
      || /(^|\n)\s*mtllib\s/.test(text))) return "obj";
  if (trimmed.startsWith("{") && /"asset"\s*:/.test(text)
    && (/"meshes"\s*:/.test(text) || /"scenes"\s*:/.test(text))) return "gltf";
  if (/<COLLADA[\s>]/.test(text)) return "dae";
  // Recognisably non-raw formats.
  if (head.length >= 8 && head[0] === 0x89 && ascii.slice(1, 4) === "PNG") return "png";
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg";
  if (ascii.startsWith("GIF8")) return "gif";
  if (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP") return "webp";
  if (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WAVE") return "wav";
  if (ascii.startsWith("BM") && len >= 26) return "bmp";
  if (ascii.startsWith("%PDF")) return "pdf";
  if (head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b
    && (head[2] === 0x03 || head[2] === 0x05 || head[2] === 0x07)) return "zip";
  if (head.length >= 2 && head[0] === 0x1f && head[1] === 0x8b) return "gzip";
  if (ascii.startsWith("ID3") || (head.length >= 2 && head[0] === 0xff && (head[1] & 0xe0) === 0xe0)) return "mp3";
  if (ascii.slice(4, 8) === "ftyp") return "mp4";
  if (ascii.startsWith("OggS")) return "ogg";
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return "json";
  if (trimmed.startsWith("<")) return "xml";
  // Plain text: overwhelmingly printable in the head.
  let printable = 0;
  const sample = Math.min(head.length, 1024);
  for (let i = 0; i < sample; i++) {
    const b = head[i];
    if (b === 9 || b === 10 || b === 13 || (b >= 32 && b < 127)) printable++;
  }
  if (sample > 0 && printable / sample > 0.95) return "text";
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(head.subarray(0, Math.max(0, sample - 3)));
    if (sample > 0 && printable / sample > 0.5) return "text";
  } catch { /* not UTF-8 text */ }
  return null;
}

function sniffValueBytes(value) {
  if (Buffer.isBuffer(value)) return sniffBytes(value, value.length);
  if (value instanceof Uint8Array) {
    return sniffBytes(Buffer.from(value.buffer, value.byteOffset, Math.min(value.byteLength, 8192)), value.byteLength);
  }
  if (value instanceof ArrayBuffer) return sniffBytes(Buffer.from(value).subarray(0, 8192), value.byteLength);
  return null;
}

// Buried-magic markers inside a larger non-JSON string: base64/hex heads
// of GLB and FBX. Found buried, the payload cannot be extracted exactly,
// so server-side it is ambiguous content, never silently ignored.
const BURIED_MAGIC_RE = /Z2xUR|S2F5ZGFyYSBGQlgg|676c5446|4b61796461726120464258/i;

/** Sniff a string in any common encoding: raw, data URI, hex, base64. */
function sniffString(value) {
  if (typeof value !== "string" || !value) return null;
  let v = value.trim();
  if (!v) return null;
  let rawFormat = null;
  if (v.startsWith("data:")) {
    const comma = v.indexOf(",");
    if (comma < 0) return null;
    const payload = v.slice(comma + 1).trim();
    if (!/;base64/i.test(v.slice(0, comma))) {
      let plain = payload;
      try { plain = decodeURIComponent(payload.slice(0, 8192)); } catch { /* keep raw */ }
      return sniffBytes(Buffer.from(plain.slice(0, 8192), "latin1"));
    }
    v = payload;
  } else {
    const raw = sniffBytes(Buffer.from(v.slice(0, 8192), "latin1"), v.length);
    if (raw && RAW_FORMATS.has(raw)) return raw;
    // A JSON/text string is not an encoded payload; only fall through to
    // hex/base64 decoding when the whole head is encoding-shaped.
    if (raw === "json" || raw === "xml") return raw;
    rawFormat = raw;
  }
  const compact = v.slice(0, 16384).replace(/\s+/g, "");
  // Exact decoded length (for binary-STL size validation) when cheap.
  const fullCompactLength = v.length <= 4 * 1024 * 1024
    ? v.replace(/\s+/g, "").length : null;
  if (compact.length >= 16 && /^[0-9a-fA-F]+$/.test(compact)) {
    const even = compact.length % 2 ? compact.slice(0, -1) : compact;
    return sniffBytes(Buffer.from(even, "hex"),
      fullCompactLength === null ? null : Math.floor(fullCompactLength / 2));
  }
  if (compact.length >= 16 && /^[A-Za-z0-9+/=_-]+$/.test(compact)) {
    try {
      const b64 = compact.replaceAll("-", "+").replaceAll("_", "/");
      const padding = fullCompactLength === null ? 0
        : (v.trimEnd().match(/=+$/)?.[0].length || 0);
      const total = fullCompactLength === null ? null
        : Math.floor(fullCompactLength / 4) * 3 - padding
          + (fullCompactLength % 4 === 2 ? 1 : fullCompactLength % 4 === 3 ? 2 : 0);
      return sniffBytes(Buffer.from(b64.slice(0, 8192), "base64"), total);
    } catch { /* not base64 */ }
  }
  return rawFormat;
}

/** Decode a byte-carrier string in any common encoding (data URI,
 * base64/base64url with or without padding, hex, raw model text/binary).
 * Bounded before decoding: an over-cap payload is refused without
 * materialising it. */
function decodeEncoded(value, maxBytes = MAX_HASH_BYTES) {
  if (typeof value !== "string" || !value.trim()) return null;
  let v = value.trim();
  if (v.startsWith("data:")) {
    const comma = v.indexOf(",");
    if (comma < 0) return null;
    const payload = v.slice(comma + 1);
    if (!/;base64/i.test(v.slice(0, comma))) {
      let plain = payload;
      try { plain = decodeURIComponent(payload); } catch { /* keep raw */ }
      const buf = Buffer.from(plain, "latin1");
      return buf.length && buf.length <= maxBytes ? buf : null;
    }
    v = payload.trim();
  }
  // Raw model bytes/text carried as a string.
  const rawFmt = sniffBytes(Buffer.from(v.slice(0, 8192), "latin1"));
  if (rawFmt && RAW_FORMATS.has(rawFmt)) {
    const buf = Buffer.from(v, "latin1");
    return buf.length && buf.length <= maxBytes ? buf : null;
  }
  const compact = v.replace(/\s+/g, "");
  if (compact.length >= 16 && compact.length % 2 === 0 && /^[0-9a-fA-F]+$/.test(compact)) {
    if (compact.length / 2 > maxBytes) return null;
    return Buffer.from(compact, "hex");
  }
  const b64 = compact.replaceAll("-", "+").replaceAll("_", "/");
  if (b64.length > Math.ceil(maxBytes / 3) * 4 + 4) return null;
  if (b64.length % 4 === 1 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
  try {
    const buf = Buffer.from(b64 + "=".repeat((4 - (b64.length % 4)) % 4), "base64");
    return buf.length && buf.length <= maxBytes ? buf : null;
  } catch { return null; }
}

/** A decodable payload under a model-ish carrier: data URI, hex,
 * base64 (long enough to be bytes, not a word), or raw model content.
 * Plain prose/paths under such a carrier are not payloads. */
function tryDecodePayload(value, maxBytes) {
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (!v) return null;
  if (v.startsWith("data:")) return decodeEncoded(v, maxBytes);
  const fmt = sniffString(v);
  if (fmt && RAW_FORMATS.has(fmt)) return decodeEncoded(v, maxBytes);
  const compact = v.replace(/\s+/g, "");
  if (compact.length >= 16 && /^[0-9a-fA-F]+$/.test(compact) && compact.length % 2 === 0) {
    return decodeEncoded(v, maxBytes);
  }
  if (compact.length >= 16 && /^[A-Za-z0-9+/=_-]+$/.test(compact)) {
    const buf = decodeEncoded(v, maxBytes);
    return buf && buf.length >= 8 ? buf : null;
  }
  return null;
}

// ── Carriers ────────────────────────────────────────────────────────────────

const B64_FIELDS = new Set([
  "glb_b64", "glbB64", "glbBase64", "contentB64", "contentBase64",
  "fileB64", "fileBase64", "dataB64", "bytesB64", "modelB64",
]);
const BYTE_FIELDS = new Set(["glb", "glbBuffer", "contentBytes", "fileBytes", "bytes", "buffer"]);
const FILEISH_KEY = /(file|path|url|href|src|download|attachment|model|mesh|asset|glb|gltf|fbx)/i;
const RAW_EXT_RE = /\.(?:fbx|glb|gltf|obj|stl)(?:[?#]|$)/i;
const BYTE_CARRIER_KEY = /(?:b64|base64|bytes|bytearray|buffer)$/i;
const BYTE_CARRIER_PREFIX = /glb|gltf|mesh|model|content|file|data|payload|attachment|blob|asset/i;
// Model-ish carriers: a decodable payload under one of these names (or
// nested under one) is sold-content candidate material, whatever the
// declared type says. Image-ish carriers are previews, not the model —
// unless their bytes sniff as a raw format, which always counts.
const MODELISH_KEY = /(mesh|model|payload|attachment|blob|filedata|assetdata|binary|glb|gltf|fbx)/i;
const MODELISH_EXACT = new Set(["data", "content", "file", "asset", "obj", "stl"]);
const IMAGEISH_KEY = /(image|preview|thumb|icon|photo|picture|avatar|banner|cover|screenshot)/i;

const HASH_KEY = /(sha256|sha1|md5|hash|checksum|digest|etag)/i;
function isModelishKey(key) {
  // Hash fields (glbSha256, fileHash) are declared identity, never
  // payload material — collecting their hex as a candidate would
  // conflict with the genuine bytes they describe.
  if (HASH_KEY.test(key)) return false;
  return MODELISH_KEY.test(key) || MODELISH_EXACT.has(key.toLowerCase());
}
function isExplicitCarrierKey(key) {
  if (B64_FIELDS.has(key) || BYTE_FIELDS.has(key)) return true;
  return BYTE_CARRIER_KEY.test(key) && BYTE_CARRIER_PREFIX.test(key);
}

const PROVENANCE_KEYS = new Set([
  "source", "generator", "provider", "assetSource", "provenance",
  "file", "fileName", "filePath", "file_path", "localPath", "local_path",
  "path", "download", "href", "url", "src",
]);
const SERVER_FILE_KEYS = new Set([
  "filePath", "file_path", "localPath", "local_path", "path", "file", "diskPath",
]);

// ── One bounded scan ────────────────────────────────────────────────────────

/**
 * Single iterative pass over the artifact and the server-resolved linked
 * artifact, collecting everything classification needs: provenance
 * strings, tags, declarations, provenance ids, raw signals, candidate
 * payload descriptors (server root only; decoded later, only if the
 * hash is actually needed), server file paths, and truncation /
 * unrecognised-byte-object flags. Field-name lists are not the
 * boundary — a raw model or a provenance claim does not stop being one
 * because it was nested or renamed. Numeric arrays (mesh
 * positions/indices) are leaves, never walked element by element.
 */
function scanArtifacts(artifact, opts = {}) {
  const scan = {
    provenance: [], tags: [], declared: new Set(), provenanceIds: new Set(),
    designOrigin: "", labels: [], isRaw: false, rawFormats: new Set(),
    truncated: false, unrecognisedByteObject: false,
    candidates: [], candidateInvalid: false, serverFilePaths: [],
    contentFallback: null, hasServerCandidate: false,
    serverCandidateUnknownBinary: false,
  };
  const seenCandidateStrings = new Set();
  let budget = MAX_WALK_NODES;
  const roots = [];
  if (artifact && typeof artifact === "object") {
    roots.push({ value: artifact, server: opts.serverArtifact === artifact });
  }
  if (opts.serverArtifact && typeof opts.serverArtifact === "object"
    && opts.serverArtifact !== artifact) {
    roots.push({ value: opts.serverArtifact, server: true });
  }
  for (const root of roots) {
    const seen = new WeakSet();
    const stack = [{
      value: root.value, key: "", depth: 0, server: root.server,
      explicit: false, modelish: false, imageish: false,
    }];
    while (stack.length) {
      if (budget-- <= 0) { scan.truncated = true; break; }
      const node = stack.pop();
      const { value, key, depth, server } = node;
      if (depth > MAX_WALK_DEPTH) { scan.truncated = true; continue; }

      if (typeof value === "string") {
        if (value) {
          if (PROVENANCE_KEYS.has(key)) scan.provenance.push(value);
          if ((key === "license_class" || key === "licenseClass")) scan.declared.add(value);
          if ((key === "gen3dProvenanceId" || key === "provenanceId")) scan.provenanceIds.add(value);
          if (!scan.designOrigin && key === "design_origin") scan.designOrigin = value;
          if (key === "label") scan.labels.push(value);
          if (key === "isRawAsset") { /* boolean handled below */ }
          if ((key === "kind" || key === "type") && RAW_KINDS.has(value.toLowerCase())) scan.isRaw = true;
          if ((key === "mimeType" || key === "mime" || key === "contentType")
            && (value.toLowerCase().includes("gltf") || value.toLowerCase().includes("model/"))) scan.isRaw = true;
          if (server && SERVER_FILE_KEYS.has(key) && !scan.serverFilePaths.includes(value)) {
            scan.serverFilePaths.push(value);
          }
          if (server && scan.contentFallback === null
            && (key === "content" || key === "body" || key === "text")) {
            scan.contentFallback = value;
          }
          if (key === "tags_json" || key === "tagsJson") {
            try {
              const parsed = JSON.parse(value);
              if (Array.isArray(parsed)) scan.tags.push(...parsed.map(String));
            } catch { /* a malformed tags_json confers nothing */ }
          }
          const fmt = sniffString(value);
          const rawFmt = fmt && RAW_FORMATS.has(fmt) ? fmt : null;
          if (rawFmt) { scan.isRaw = true; scan.rawFormats.add(rawFmt); }
          if (BYTE_CARRIER_KEY.test(key) && BYTE_CARRIER_PREFIX.test(key)) scan.isRaw = true;
          if (!fmt && (node.explicit || node.modelish) && !node.imageish
            && !HASH_KEY.test(key)
            && (value.trimStart().startsWith("data:")
              || /^[A-Za-z0-9+/=_\s-]{16,}$/.test(value.trim()))) {
            // Encoded unrecognised binary under a model carrier: raw
            // whatever the declared type (e.g. a large binary STL whose
            // head alone cannot prove its size identity).
            scan.isRaw = true;
          }
          if (FILEISH_KEY.test(key) && RAW_EXT_RE.test(value.trim())) scan.isRaw = true;
          if (/^[^\s]+\.(?:fbx|glb|gltf|obj|stl)(?:[?#]\S*)?$/i.test(value.trim())) scan.isRaw = true;
          // JSON-encoded layer: walk the parsed value in place. Buried
          // magic inside parseable JSON is judged by the parsed walk.
          const t = value.trim();
          const isJsonShape = value.length <= MAX_JSON_STRING
            && ((t.startsWith("{") && t.endsWith("}")) || (t.startsWith("[") && t.endsWith("]")));
          let parsedJson = false;
          if (isJsonShape) {
            try {
              const parsed = JSON.parse(t);
              parsedJson = true;
              stack.push({
                value: parsed, key, depth: depth + 1, server,
                explicit: node.explicit, modelish: node.modelish, imageish: node.imageish,
              });
            } catch { /* not JSON: the string itself was judged above */ }
          }
          if (!parsedJson && BURIED_MAGIC_RE.test(value)) {
            scan.isRaw = true;
            if (server && !rawFmt) scan.candidateInvalid = true;
          }
          if (server) {
            const collect = !HASH_KEY.test(key) && (node.explicit || rawFmt
              || ((node.modelish || isModelishKey(key)) && !node.imageish && !IMAGEISH_KEY.test(key)));
            if (collect && !seenCandidateStrings.has(value)) {
              seenCandidateStrings.add(value);
              scan.candidates.push({
                kind: "string", value, explicit: node.explicit, rawFmt,
                modelish: node.modelish || isModelishKey(key),
              });
              scan.hasServerCandidate = true;
              if (!rawFmt && !fmt) scan.serverCandidateUnknownBinary = true;
            }
          }
        }
        continue;
      }
      if (value === null || typeof value !== "object") {
        if (key === "isRawAsset" && value === true) scan.isRaw = true;
        continue;
      }
      if (Buffer.isBuffer(value) || value instanceof Uint8Array || value instanceof ArrayBuffer) {
        const fmt = sniffValueBytes(value);
        const rawFmt = fmt && RAW_FORMATS.has(fmt) ? fmt : null;
        if (rawFmt) { scan.isRaw = true; scan.rawFormats.add(rawFmt); }
        if (BYTE_CARRIER_KEY.test(key) && BYTE_CARRIER_PREFIX.test(key)) scan.isRaw = true;
        if ((node.modelish || isModelishKey(key)) && !node.imageish && !fmt) scan.isRaw = true;
        if (server && (node.explicit || rawFmt
          || ((node.modelish || isModelishKey(key)) && !node.imageish && !IMAGEISH_KEY.test(key)))) {
          scan.candidates.push({ kind: "bytes", value, explicit: node.explicit, rawFmt, modelish: true });
          scan.hasServerCandidate = true;
          if (!rawFmt && !fmt) scan.serverCandidateUnknownBinary = true;
        }
        continue;
      }
      if (seen.has(value)) continue;
      seen.add(value);
      if (Array.isArray(value)) {
        if (key === "tags") scan.tags.push(...value.map(String));
        if (key === "labels") scan.labels.push(...value.filter((l) => typeof l === "string"));
        if ((key === "tags_json" || key === "tagsJson")) scan.tags.push(...value.map(String));
        // Numeric arrays are leaves. A byte array (all ints 0..255) is
        // payload material when explicit/modelish or raw-sniffing.
        let numeric = value.length > 0;
        for (let i = 0; i < value.length; i++) {
          if (typeof value[i] !== "number") { numeric = false; break; }
        }
        if (numeric) {
          const headFmt = value.length >= 4
            && value.slice(0, 8).every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
            ? sniffBytes(Buffer.from(value.slice(0, 8192)), value.length) : null;
          const rawFmt = headFmt && RAW_FORMATS.has(headFmt) ? headFmt : null;
          const collectable = node.explicit || rawFmt
            || ((node.modelish || isModelishKey(key)) && !node.imageish && !IMAGEISH_KEY.test(key));
          if (rawFmt) { scan.isRaw = true; scan.rawFormats.add(rawFmt); }
          if (collectable) {
            const allBytes = value.every((n) => Number.isInteger(n) && n >= 0 && n <= 255);
            if (allBytes && value.length) {
              if (server) {
                scan.candidates.push({ kind: "byteArray", value, explicit: node.explicit, rawFmt, modelish: true });
                scan.hasServerCandidate = true;
                if (!rawFmt && !headFmt) scan.serverCandidateUnknownBinary = true;
              }
              if ((node.modelish || isModelishKey(key)) && !headFmt) scan.isRaw = true;
            } else if (rawFmt && server) {
              scan.candidateInvalid = true;
            }
          }
          continue;
        }
        for (let i = value.length - 1; i >= 0; i--) {
          if (budget - stack.length <= 0) { scan.truncated = true; break; }
          stack.push({
            value: value[i], key, depth: depth + 1, server,
            explicit: node.explicit, modelish: node.modelish, imageish: node.imageish,
          });
        }
        continue;
      }
      // Byte-object {0:103,1:108,...}: payload in object clothing. A
      // well-formed one is bytes; a malformed numeric-key object is
      // unrecognised payload material and fails closed on a claim.
      const keys = Object.keys(value);
      if (keys.length >= 4 && keys[0].charCodeAt(0) >= 48 && keys[0].charCodeAt(0) <= 57
        && keys.every((k) => /^(0|[1-9]\d*)$/.test(k))) {
        const nums = keys.map((k) => [Number(k), value[k]]);
        let minKey = Infinity; let maxKey = -Infinity;
        for (const [k] of nums) { if (k < minKey) minKey = k; if (k > maxKey) maxKey = k; }
        if (minKey === 0) {
          const wellFormed = nums.length === maxKey + 1
            && nums.every(([, v]) => Number.isInteger(v) && v >= 0 && v <= 255);
          if (wellFormed) {
            const bytes = Buffer.alloc(nums.length);
            for (const [k, v] of nums) bytes[k] = v;
            const fmt = sniffBytes(bytes.subarray(0, 8192), bytes.length);
            const rawFmt = fmt && RAW_FORMATS.has(fmt) ? fmt : null;
            if (rawFmt) { scan.isRaw = true; scan.rawFormats.add(rawFmt); }
            if ((node.modelish || isModelishKey(key) || node.explicit) && !fmt) scan.isRaw = true;
            if (server && (node.explicit || rawFmt
              || ((node.modelish || isModelishKey(key)) && !node.imageish))) {
              scan.candidates.push({ kind: "bytes", value: bytes, explicit: node.explicit, rawFmt, modelish: true });
              scan.hasServerCandidate = true;
              if (!rawFmt && !fmt) scan.serverCandidateUnknownBinary = true;
            }
          } else if (nums.length >= 16 || node.explicit || node.modelish || isModelishKey(key)) {
            scan.unrecognisedByteObject = true;
            if (server && (node.explicit || node.modelish || isModelishKey(key))) {
              scan.candidateInvalid = true;
            }
          }
          continue;
        }
      }
      for (let i = keys.length - 1; i >= 0; i--) {
        if (budget - stack.length <= 0) { scan.truncated = true; break; }
        const k = keys[i];
        stack.push({
          value: value[k], key: k, depth: depth + 1, server,
          explicit: node.explicit || isExplicitCarrierKey(k),
          // Regex carriers (meshData/payload/attachment/…) make their
          // subtree model-ish; exact carriers (data/content/file) only
          // describe their own value, not every child beneath them.
          modelish: node.modelish || (!HASH_KEY.test(k) && MODELISH_KEY.test(k)),
          imageish: node.imageish || IMAGEISH_KEY.test(k),
        });
      }
    }
    if (scan.truncated && budget <= 0) break;
  }
  // Restrictive provider tags are evidence (a registry row tagged "fal"
  // is a fal asset even if its source column was rewritten); tags never
  // confer tradeable — "concord-organic-pipeline" is a pipeline label on
  // provider generations, not a licence.
  for (const tag of scan.tags) {
    const t = tag.toLowerCase();
    if (IN_GAME_ONLY_MARKERS.some((m) => t.includes(m))
      || BLOCKED_PENDING_MARKERS.some((m) => t.includes(m))
      || BLOCKED_PENDING_PATTERNS.some((re) => re.test(t))) {
      scan.provenance.push(t);
    }
    const lic = /^license:(.+)$/.exec(tag);
    if (lic) scan.declared.add(lic[1]);
    const prov = /^gen3d-provenance:(.+)$/.exec(tag);
    if (prov) scan.provenanceIds.add(prov[1]);
  }
  scan.provenance = scan.provenance
    .map((p) => p.toLowerCase().replaceAll("concord-organic-pipeline", "organic-pipeline"));
  if (scan.provenance.some((s) => RAW_FILE_EXTENSIONS.some((ext) => s.includes(ext)))) {
    scan.isRaw = true;
  }
  return scan;
}

function provenanceIdFromScan(scan) {
  // Two different provenance claims on one artifact verify neither.
  if (scan.provenanceIds.size > 1) return "__ambiguous_provenance__";
  return scan.provenanceIds.size ? [...scan.provenanceIds][0] : null;
}

// ── Actual content identity ─────────────────────────────────────────────────

function hashBytes(bytes, maxBytes = MAX_HASH_BYTES) {
  const buf = Buffer.isBuffer(bytes) ? bytes
    : bytes instanceof Uint8Array ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : bytes instanceof ArrayBuffer ? Buffer.from(bytes)
    : typeof bytes === "string" ? Buffer.from(bytes, "utf8")
    : null;
  if (!buf || buf.length === 0 || buf.length > maxBytes) return null;
  return {
    sha256: crypto.createHash("sha256").update(buf).digest("hex"),
    size: buf.length,
    format: sniffBytes(buf.subarray(0, 8192), buf.length),
  };
}

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_DIR = path.resolve(SERVER_DIR, "..");

/** Directories sold asset files may live under. CONCORD_ASSET_ROOTS
 * (path.delimiter-separated) extends the defaults: DATA_DIR, server/data,
 * and the Concordia Generated models dir. */
export function assetRoots(env = process.env) {
  const roots = [];
  for (const r of String(env?.CONCORD_ASSET_ROOTS || "").split(path.delimiter)) {
    if (r.trim()) roots.push(r.trim());
  }
  if (env?.DATA_DIR) roots.push(env.DATA_DIR);
  roots.push(path.join(SERVER_DIR, "data"));
  if (env?.CONCORD_ORGANIC_UNITY_DIR) roots.push(env.CONCORD_ORGANIC_UNITY_DIR);
  roots.push(path.join(REPO_DIR, "apps/concordia-living-world/unity-client/Assets/Concordia/Models/Generated"));
  return roots;
}

/**
 * Realpath-confine a candidate asset path: it must exist, be a regular
 * file, and its REAL path (symlinks resolved) must sit under an asset
 * root's real path. Anything else — /etc/passwd, a symlink out of the
 * root, a bare label, a URL — is not server-resolved sold content.
 * @returns {string|null} the confined real path
 */
export function confineAssetPath(filePath, env = process.env) {
  if (typeof filePath !== "string" || !filePath) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(filePath)) return null; // dtu://, https://…
  if (!filePath.includes("/") && !filePath.includes("\\")) return null;
  let real;
  try {
    real = fs.realpathSync(filePath);
    if (!fs.statSync(real).isFile()) return null;
  } catch { return null; }
  for (const root of assetRoots(env)) {
    let realRoot;
    try { realRoot = fs.realpathSync(root); } catch { continue; }
    if (real === realRoot || real.startsWith(realRoot + path.sep)) return real;
  }
  return null;
}

/** Sniff the head of a confined server file (bounded read). */
function sniffConfinedFile(filePath, env) {
  const confined = confineAssetPath(filePath, env);
  if (!confined) return null;
  let fd;
  try {
    fd = fs.openSync(confined, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size === 0) return null;
    const head = Buffer.alloc(Math.min(8192, st.size));
    const read = fs.readSync(fd, head, 0, head.length, 0);
    return sniffBytes(head.subarray(0, read), st.size);
  } catch { return null; } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* already closed */ } }
  }
}

function hashFile(filePath, { env, maxBytes = MAX_HASH_BYTES } = {}) {
  const confined = confineAssetPath(filePath, env);
  if (!confined) return null;
  let fd;
  try {
    // O_NOFOLLOW + fstat on the opened fd + /proc/self/fd re-check:
    // the bytes hashed are the confined file's, even if the path is
    // swapped between confinement and open (TOCTOU).
    fd = fs.openSync(confined, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const before = fs.fstatSync(fd);
    if (!before.isFile() || before.size === 0 || before.size > maxBytes) return null;
    try {
      const fdReal = fs.realpathSync(`/proc/self/fd/${fd}`);
      if (fdReal !== confined) return null;
    } catch { /* non-Linux: confinement + O_NOFOLLOW still apply */ }
    const hash = crypto.createHash("sha256");
    const chunk = Buffer.alloc(1024 * 1024);
    let head = null;
    let size = 0;
    for (;;) {
      const read = fs.readSync(fd, chunk, 0, chunk.length, null);
      if (read === 0) break;
      if (!head) head = Buffer.from(chunk.subarray(0, Math.min(read, 8192)));
      size += read;
      if (size > maxBytes) return null;
      hash.update(chunk.subarray(0, read));
    }
    const after = fs.fstatSync(fd);
    if (size === 0 || size !== before.size
      || after.size !== before.size || after.mtimeMs !== before.mtimeMs
      || after.ino !== before.ino) return null;
    return { sha256: hash.digest("hex"), size, format: sniffBytes(head, size) };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* already closed */ } }
  }
}

async function hashFileAsync(filePath, { env, maxBytes = MAX_HASH_BYTES } = {}) {
  const confined = confineAssetPath(filePath, env);
  if (!confined) return null;
  let handle;
  try {
    handle = await fs.promises.open(confined,
      fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const before = await handle.stat();
    if (!before.isFile() || before.size === 0 || before.size > maxBytes) return null;
    try {
      const fdReal = await fs.promises.realpath(`/proc/self/fd/${handle.fd}`);
      if (fdReal !== confined) return null;
    } catch { /* non-Linux */ }
    const hash = crypto.createHash("sha256");
    let head = null;
    let size = 0;
    for await (const chunk of handle.createReadStream({ autoClose: false })) {
      if (!head) head = Buffer.from(chunk.subarray(0, Math.min(chunk.length, 8192)));
      size += chunk.length;
      if (size > maxBytes) return null;
      hash.update(chunk);
    }
    const after = await handle.stat();
    if (size === 0 || size !== before.size
      || after.size !== before.size || after.mtimeMs !== before.mtimeMs
      || after.ino !== before.ino) return null;
    return { sha256: hash.digest("hex"), size, format: sniffBytes(head, size) };
  } catch {
    return null;
  } finally {
    if (handle) { try { await handle.close(); } catch { /* already closed */ } }
  }
}

/**
 * Materialise candidate descriptors into hashed payloads. The sold
 * content has ONE identity: two different payloads, a payload that
 * cannot be decoded within the cap, a buried unextractable payload, or
 * a truncated/unrecognised scan of the server artifact make the content
 * ambiguous — the first field never wins over a different delivered
 * field, and a genuine copy cannot launder different bytes beside it.
 */
function materialiseCandidates(scan, maxBytes) {
  const candidates = [];
  let invalid = scan.candidateInvalid || scan.truncated || scan.unrecognisedByteObject;
  const distinct = new Set();
  for (const cand of scan.candidates) {
    if (distinct.size > 1) { invalid = true; break; }
    let info = null;
    if (cand.kind === "string") {
      const buf = cand.explicit || cand.rawFmt
        ? decodeEncoded(cand.value, maxBytes)
        : tryDecodePayload(cand.value, maxBytes);
      if (buf) info = hashBytes(buf, maxBytes);
      else if (cand.explicit || cand.rawFmt) invalid = true;
      // A model-ish string that is not a decodable payload (a label, a
      // path) is not content and confers nothing.
    } else if (cand.kind === "byteArray") {
      if (cand.value.length > maxBytes) invalid = true;
      else info = hashBytes(Buffer.from(cand.value), maxBytes);
    } else {
      const len = cand.value.byteLength ?? cand.value.length;
      info = hashBytes(cand.value, maxBytes);
      if (!info && len > 0) invalid = true;
    }
    if (info) {
      candidates.push({ ...info, via: "inline-bytes" });
      distinct.add(info.sha256);
    }
  }
  if (distinct.size > 1) invalid = true;
  return { candidates, invalid };
}

function settleCandidates(candidates, invalid, scan, opts, maxBytes) {
  if (invalid) return null;
  const distinct = [...new Map(candidates.map((c) => [c.sha256, c])).values()];
  if (distinct.length > 1) return null; // ambiguous sold content
  if (distinct.length === 1) return distinct[0];
  if (scan?.contentFallback) {
    const info = hashBytes(scan.contentFallback, maxBytes);
    if (info) return { ...info, via: "inline-content" };
  }
  const fb = hashBytes(opts.fallbackContentBytes, maxBytes);
  return fb ? { ...fb, via: "server-record" } : null;
}

function suppliedBytesInfo(opts, maxBytes) {
  const supplied = opts.contentBytes ?? opts.bytes;
  if (supplied === undefined || supplied === null || supplied === "") {
    return { info: null, bad: false };
  }
  const info = hashBytes(supplied, maxBytes);
  return { info: info ? { ...info, via: "server-bytes" } : null, bad: !info };
}

/**
 * Hash the ACTUAL sold bytes, server-side, from server-resolved content
 * ONLY: bytes/path the server caller resolved from its own store
 * (opts.contentBytes / opts.filePath, path realpath-confined to asset
 * roots) or the server-resolved linked artifact (opts.serverArtifact).
 * The listing object's own filePath/glb_b64/content are never hashed —
 * they are seller-controlled substitutes. Declared hashes are never
 * read. Every candidate payload must agree on one hash.
 *
 * @returns {{ sha256: string, size: number, via: string, format: string|null } | null}
 */
export function actualContentInfo(artifact, opts = {}) {
  void artifact;
  const maxBytes = Math.min(opts.maxBytes || MAX_HASH_BYTES, MAX_HASH_BYTES);
  const scan = opts._scan || scanArtifacts(null, opts);
  const { candidates, invalid } = materialiseCandidates(scan, maxBytes);
  let bad = invalid;
  const supplied = suppliedBytesInfo(opts, maxBytes);
  if (supplied.info) candidates.push(supplied.info);
  if (supplied.bad) bad = true;
  const paths = [...new Set([opts.filePath, ...scan.serverFilePaths].filter(Boolean))];
  for (const p of paths) {
    const confined = confineAssetPath(p, opts.env);
    if (!confined) {
      // An explicitly supplied server path that does not confine is a
      // broken claim; a bare file label on the artifact is not.
      if (p === opts.filePath) bad = true;
      continue;
    }
    const info = hashFile(confined, { env: opts.env, maxBytes });
    if (info) candidates.push({ ...info, via: "file" });
    else bad = true;
  }
  return settleCandidates(candidates, bad, scan, opts, maxBytes);
}

/** Async twin: file hashing streams off the event loop. */
export async function actualContentInfoAsync(artifact, opts = {}) {
  void artifact;
  const maxBytes = Math.min(opts.maxBytes || MAX_HASH_BYTES, MAX_HASH_BYTES);
  const scan = opts._scan || scanArtifacts(null, opts);
  const { candidates, invalid } = materialiseCandidates(scan, maxBytes);
  let bad = invalid;
  const supplied = suppliedBytesInfo(opts, maxBytes);
  if (supplied.info) candidates.push(supplied.info);
  if (supplied.bad) bad = true;
  const paths = [...new Set([opts.filePath, ...scan.serverFilePaths].filter(Boolean))];
  for (const p of paths) {
    const confined = confineAssetPath(p, opts.env);
    if (!confined) {
      if (p === opts.filePath) bad = true;
      continue;
    }
    const info = await hashFileAsync(confined, { env: opts.env, maxBytes });
    if (info) candidates.push({ ...info, via: "file" });
    else bad = true;
  }
  return settleCandidates(candidates, bad, opts, maxBytes);
}

/** SHA-256 of the actual sold bytes, or null when none are held. */
export function actualContentHash(artifact, opts = {}) {
  return actualContentInfo(artifact, opts)?.sha256 ?? null;
}

/**
 * Verify a server generation record for this artifact. True only when
 * the record exists in the db, is a primary-provider owned generation,
 * and the hash of the ACTUAL bytes being listed/bought matches the hash
 * the server bound to that generation (raw or saved-asset hash). A
 * copied provenance id on different bytes — however faithfully the
 * declared hash was copied with it — does not verify.
 */
function verifyWithActualHash(id, hash, db, opts = {}) {
  if (!db || !id || !hash) return false;
  let row;
  try {
    row = db.prepare(
      "SELECT provider, license_class, raw_sha256, asset_sha256, user_id, asset_ref FROM gen3d_generations WHERE id = ?",
    ).get(id);
  } catch { return false; }
  if (!row || row.provider !== "meshy" || row.license_class !== "owned") return false;
  if (hash !== String(row.raw_sha256 || "").toLowerCase()
    && hash !== String(row.asset_sha256 || "").toLowerCase()) return false;
  // Provenance is bound to the generating user, exactly. A copied
  // assetRef/evoAssetId (public, artifact-controlled strings) never
  // substitutes for the seller match, and verification without a
  // seller identity never succeeds: sale paths pass the authenticated
  // seller (or the explicit anonymous bucket for local-first flows).
  // assetRef, when a server caller supplies it, is only an additional
  // mismatch check.
  const sellerId = opts.sellerId ?? opts.ownerId ?? null;
  const assetRef = opts.assetRef ?? null;
  if (!sellerId || String(row.user_id || "") !== String(sellerId)) return false;
  if (assetRef && row.asset_ref && String(row.asset_ref) !== String(assetRef)) return false;
  return true;
}

export function verifyGenerationProvenance(artifact, db, opts = {}) {
  const scan = scanArtifacts(artifact, opts);
  return verifyWithActualHash(
    provenanceIdFromScan(scan), actualContentHash(artifact, { ...opts, _scan: scan }), db, opts);
}

/**
 * Classify an artifact's provenance.
 * @param {object} artifact
 * @param {{ db?: object, contentBytes?: Buffer|string, filePath?: string,
 *           serverArtifact?: object }} [opts]
 *   db enables server-provenance verification against the actual bytes;
 *   contentBytes/filePath/serverArtifact are server-resolved content.
 * @returns {{ licenseClass: "tradeable"|"owned"|"in_game_only"|"blocked_pending"|"unknown",
 *             isRawAsset: boolean, isCreative: boolean, hasCreativeLabel: boolean,
 *             actualContentHash: string|null, provenanceVerified: boolean,
 *             ambiguous: boolean, rawFormat: string|null }}
 */
export function classifyProvenance(artifact, opts = {}) {
  const scan = opts._scan || scanArtifacts(artifact, opts);
  const joined = scan.provenance.join(" ");
  // The most restrictive declaration anywhere wins: a nested
  // tradeable/owned label cannot outvote a blocked/in-game-only one.
  // A declared "unknown" is authoritative over tradeable/markers too:
  // an edit that merged in a local file must not be reclassified tradeable
  // by a freer marker elsewhere in its provenance strings.
  const declaredClass = ["in_game_only", "blocked_pending", "owned", "unknown", "tradeable"]
    .find((c) => scan.declared.has(c)) || null;
  const provenanceId = provenanceIdFromScan(scan);
  const inGameOnly = IN_GAME_ONLY_MARKERS.some((m) => joined.includes(m))
    || declaredClass === "in_game_only";
  const restrictive = inGameOnly
    || BLOCKED_PENDING_MARKERS.some((m) => joined.includes(m))
    || BLOCKED_PENDING_PATTERNS.some((re) => re.test(joined))
    || declaredClass === "blocked_pending";
  // Validate before hashing: a restrictive class with no provenance
  // claim is refused on markers alone — never hash a large seller file
  // to reach a denial already decided. Hash only when a provenance
  // claim must verify, a delivery hash must bind, or the caller asks
  // for the content identity (opts.needContentHash, at list/publish).
  const needHash = !!(provenanceId || opts.expectedHash || opts.needContentHash
    || declaredClass === "owned");
  const actual = opts._actual !== undefined ? opts._actual
    : needHash && !(restrictive && !provenanceId && !opts.expectedHash
      && !opts.needContentHash)
      ? actualContentInfo(artifact, { ...opts, _scan: scan })
      : null;

  // Raw determination from actual bytes, regardless of declared type:
  // sniffed raw format anywhere; supplied server bytes sniffing raw (or
  // unrecognised binary under a restrictive source); a confined server
  // file whose head sniffs raw/unknown under a restrictive source; the
  // resolved content identity's format.
  let isRaw = scan.isRaw;
  let rawFormat = scan.rawFormats.size ? [...scan.rawFormats][0] : null;
  const supplied = opts.contentBytes ?? opts.bytes;
  if (supplied !== undefined && supplied !== null && supplied !== "") {
    let fmt = typeof supplied === "string"
      ? sniffString(supplied) : sniffValueBytes(supplied);
    if (!fmt && typeof supplied === "string") {
      fmt = sniffBytes(Buffer.from(supplied.slice(0, 8192), "utf8"));
    }
    if (fmt && RAW_FORMATS.has(fmt)) { isRaw = true; rawFormat = rawFormat || fmt; }
    else if (restrictive && !fmt) isRaw = true;
  }
  if (actual?.format && RAW_FORMATS.has(actual.format)) {
    isRaw = true; rawFormat = rawFormat || actual.format;
  } else if (restrictive && actual && !actual.format
    && ["file", "server-bytes", "inline-bytes"].includes(actual.via)) {
    // Restrictive source + server-resolved unrecognised binary: the
    // declared type ("image") does not make it a picture.
    isRaw = true;
  }
  if (restrictive && scan.serverCandidateUnknownBinary) isRaw = true;
  if ((restrictive || provenanceId) && !isRaw) {
    const paths = [...new Set([opts.filePath, ...scan.serverFilePaths].filter(Boolean))];
    for (const p of paths) {
      const fmt = sniffConfinedFile(p, opts.env);
      if (fmt && RAW_FORMATS.has(fmt)) { isRaw = true; rawFormat = rawFormat || fmt; break; }
      if (restrictive && p === opts.filePath && fmt === null
        && confineAssetPath(p, opts.env)) { isRaw = true; break; }
    }
  }

  // Fail closed on an incomplete scan of a claiming/restrictive/raw
  // artifact: what sits past the bound could be the conflicting
  // payload or the restrictive marker, so nothing verifies.
  const ambiguous = (scan.truncated || scan.unrecognisedByteObject)
    && !!(provenanceId || declaredClass || restrictive || isRaw || opts.expectedHash);
  const provenanceVerified = !ambiguous
    && verifyWithActualHash(provenanceId, actual?.sha256, opts.db, opts);

  // Restrictive marker evidence wins over every declaration/tag. An
  // owned declaration or a provenance id is a claim that only a server
  // record bound to the actual bytes can satisfy; unverified, it is
  // blocked_pending — never owned, never tradeable by relabelling.
  let licenseClass = "unknown";
  if (inGameOnly) {
    licenseClass = "in_game_only";
  } else if (
    BLOCKED_PENDING_MARKERS.some((m) => joined.includes(m))
    || BLOCKED_PENDING_PATTERNS.some((re) => re.test(joined))
    || provenanceId
    || declaredClass === "owned"
    || declaredClass === "blocked_pending"
  ) {
    licenseClass = provenanceVerified ? "owned" : "blocked_pending";
  } else if (declaredClass) {
    licenseClass = declaredClass;
  } else if (TRADEABLE_MARKERS.some((m) => joined.includes(m))) {
    licenseClass = "tradeable";
  }
  if (ambiguous && licenseClass !== "in_game_only") licenseClass = "blocked_pending";

  const isCreative = scan.designOrigin === "conkay_creative";
  const hasCreativeLabel = scan.labels.some((l) => l.includes("Concordia design via ConKay"));

  return {
    licenseClass,
    isRawAsset: isRaw,
    isCreative,
    hasCreativeLabel,
    actualContentHash: ambiguous || !needHash ? null : (actual?.sha256 ?? null),
    provenanceVerified,
    ambiguous,
    rawFormat,
  };
}

/**
 * Licence-class gate for a listing/purchase. Returns null when allowed;
 * otherwise a denial result the caller returns verbatim (the
 * marketplace-action-gate shape). With the flag off, always null.
 * @param {object} artifact  the listing artifact (meta/data carry provenance)
 * @param {{ enabled?: boolean, env?: object, db?: object,
 *           contentBytes?: Buffer|string, filePath?: string,
 *           serverArtifact?: object }} [opts]
 */
function denialFromClassification(c, opts = {}) {
  if (c.isCreative && !c.hasCreativeLabel) {
    return _refused(
      "CREATIVE_LABEL_REQUIRED",
      "refused: ConKay Creative items must carry the label 'Concordia design via ConKay — game item, not a real-world plan.' on their listing",
    );
  }
  if (c.ambiguous) {
    return _refused(
      c.licenseClass === "in_game_only" ? "LICENSE_IN_GAME_ONLY" : "LICENSE_BLOCKED_PENDING",
      "refused: this asset's content could not be fully inspected within bounds (truncated scan or unrecognised byte payload) while it claims provenance or a restrictive source — ambiguous content fails closed until it can be verified",
    );
  }
  if (c.isRawAsset && c.licenseClass === "in_game_only") {
    return _refused(
      "LICENSE_IN_GAME_ONLY",
      "refused: this asset's licence class is in_game_only (Mixamo) — usable in-game, never sold as a raw asset",
    );
  }
  if (c.isRawAsset && c.licenseClass === "blocked_pending") {
    return _refused(
      "LICENSE_BLOCKED_PENDING",
      "refused: this asset's licence class is blocked_pending (Meshy/Tripo/fal/Hugging Face-class source, or an owned/provenance claim not verified against the actual bytes) — raw-asset listings stay refused until its licence is confirmed",
    );
  }
  // Delivery-hash binding: when the listing stored a server-computed
  // content hash at list/publish time, the bytes delivered at purchase
  // must be those bytes. Swapped or missing content is refused even
  // for an otherwise tradeable/unknown class.
  if (opts.expectedHash) {
    if (!c.actualContentHash
      || c.actualContentHash !== String(opts.expectedHash).toLowerCase()) {
      return _refused(
        "CONTENT_HASH_MISMATCH",
        "refused: the content behind this listing no longer matches the server-computed hash recorded when it was listed",
      );
    }
  }
  return null;
}

export function marketplaceLicenseDenial(artifact, opts = {}) {
  const enabled = opts.enabled ?? licenseGateEnabled(opts.env);
  if (!enabled) return null;
  return denialFromClassification(classifyProvenance(artifact, opts), opts);
}

/** Async twin for macro paths: classification with streamed file hash. */
export async function marketplaceLicenseDenialAsync(artifact, opts = {}) {
  const enabled = opts.enabled ?? licenseGateEnabled(opts.env);
  if (!enabled) return null;
  const c = await classifyProvenanceAsync(artifact, opts);
  return denialFromClassification(c, opts);
}

/** classifyProvenance with the actual-content hash computed async. */
export async function classifyProvenanceAsync(artifact, opts = {}) {
  const scan = scanArtifacts(artifact, opts);
  const provenanceId = provenanceIdFromScan(scan);
  const needHash = !!(provenanceId || opts.expectedHash || opts.needContentHash);
  // Validate before hashing (async path too): restrictive + no claim
  // to verify decides without touching the file.
  if (needHash && !provenanceId && !opts.expectedHash) {
    const pre = classifyProvenance(artifact, { ...opts, _scan: scan, _actual: null });
    if (pre.licenseClass === "in_game_only" || pre.licenseClass === "blocked_pending") return pre;
  }
  const actual = needHash
    ? await actualContentInfoAsync(artifact, { ...opts, _scan: scan }) : null;
  return classifyProvenance(artifact, {
    ...opts, _scan: scan, _actual: actual, needContentHash: needHash,
  });
}

/** One-pass async gate: denial (or null) plus the classification,
 * so callers can bind the server content hash without hashing twice. */
export async function licenseGateCheckAsync(artifact, opts = {}) {
  const enabled = opts.enabled ?? licenseGateEnabled(opts.env);
  const classification = await classifyProvenanceAsync(artifact, opts);
  return {
    denied: enabled ? denialFromClassification(classification, opts) : null,
    classification,
  };
}
