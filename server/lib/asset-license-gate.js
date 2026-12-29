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
// HONEST LIMIT: classification reads the provenance the artifact DECLARES
// (meta/data source, generator, provider, tags, design_origin, raw-file
// signals) plus, for an owned claim, the server generation record and the
// actual bytes. An artifact that declares no provenance and makes no
// owned/provenance claim classifies "unknown" and is NOT refused — no
// evidence, no refusal. But an owned declaration or a gen3d provenance id
// IS a claim: unverified, it classifies blocked_pending, never owned and
// never tradeable, whatever else the artifact declares.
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

/**
 * Recursive, bounded walk of every object layer provenance/bytes may
 * live on: the artifact itself, its meta/data, nested payloads, arrays,
 * JSON-encoded strings, and a server-resolved linked artifact
 * (opts.serverArtifact). Field-name lists are not the boundary — a raw
 * model or a provenance claim does not stop being one because it was
 * nested or renamed. Numeric arrays (mesh positions/indices) are
 * yielded as one node, never walked element by element.
 */
const MAX_WALK_DEPTH = 12;
const MAX_WALK_NODES = 200_000;
const MAX_JSON_STRING = 32 * 1024 * 1024;

function* walkValue(value, key = "", depth = 0, seen = new WeakSet(), budget = { n: MAX_WALK_NODES }, pathKeys = []) {
  if (budget.n-- <= 0) return;
  yield { key, value, pathKeys };
  if (depth >= MAX_WALK_DEPTH || value === null || typeof value !== "object") {
    if (typeof value === "string" && value.length <= MAX_JSON_STRING) {
      const t = value.trim();
      if ((t.startsWith("{") && t.endsWith("}")) || (t.startsWith("[") && t.endsWith("]"))) {
        try {
          yield* walkValue(JSON.parse(t), key, depth + 1, seen, budget, pathKeys);
        } catch { /* not JSON: the string itself was already yielded */ }
      }
    }
    return;
  }
  if (Buffer.isBuffer(value) || value instanceof Uint8Array || value instanceof ArrayBuffer) return;
  if (seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    if (value.every((v) => typeof v === "number")) return;
    for (const item of value) yield* walkValue(item, key, depth + 1, seen, budget, pathKeys);
    return;
  }
  for (const [k, v] of Object.entries(value)) {
    yield* walkValue(v, k, depth + 1, seen, budget, [...pathKeys, k]);
  }
}

function* walkArtifact(artifact, opts = {}) {
  const budget = { n: MAX_WALK_NODES };
  if (artifact && typeof artifact === "object") yield* walkValue(artifact, "", 0, new WeakSet(), budget);
  const server = opts.serverArtifact;
  if (server && typeof server === "object" && server !== artifact) {
    yield* walkValue(server, "", 0, new WeakSet(), budget);
  }
}

function tagsOf(artifact, opts = {}) {
  const tags = [];
  for (const { key, value } of walkArtifact(artifact, opts)) {
    if (key === "tags" && Array.isArray(value)) tags.push(...value.map(String));
    if (key === "tags_json" || key === "tagsJson") {
      if (typeof value === "string" && value) {
        try {
          const parsed = JSON.parse(value);
          if (Array.isArray(parsed)) tags.push(...parsed.map(String));
        } catch { /* a malformed tags_json confers nothing */ }
      } else if (Array.isArray(value)) tags.push(...value.map(String));
    }
  }
  return tags;
}

const PROVENANCE_KEYS = new Set([
  "source", "generator", "provider", "assetSource", "provenance",
  "file", "fileName", "filePath", "file_path", "localPath", "local_path",
  "path", "download", "href", "url", "src",
]);

function provenanceStrings(artifact, opts = {}) {
  const parts = [];
  for (const { key, value } of walkArtifact(artifact, opts)) {
    if (PROVENANCE_KEYS.has(key) && typeof value === "string") parts.push(value);
  }
  // Restrictive provider tags are evidence (a registry row tagged "fal"
  // is a fal asset even if its source column was rewritten); tags never
  // confer tradeable — "concord-organic-pipeline" is a pipeline label on
  // provider generations, not a licence.
  for (const tag of tagsOf(artifact, opts)) {
    const t = tag.toLowerCase();
    if (IN_GAME_ONLY_MARKERS.some((m) => t.includes(m))
      || BLOCKED_PENDING_MARKERS.some((m) => t.includes(m))
      || BLOCKED_PENDING_PATTERNS.some((re) => re.test(t))) {
      parts.push(t);
    }
  }
  return parts.filter((p) => typeof p === "string")
    .map((p) => p.toLowerCase().replaceAll("concord-organic-pipeline", "organic-pipeline"));
}

/** GLB magic ("glTF") at the head of a value in any common encoding:
 * raw bytes/string, base64/base64url (the 6th char varies with the
 * byte after the magic), a data URI, hex, or a byte array. Detection
 * only — never evidence, and only the head is examined. */
function hasGlbMagic(value) {
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return value.length >= 4
      && Buffer.from(value.buffer ?? value, value.byteOffset ?? 0, 4).toString("ascii") === "glTF";
  }
  if (Array.isArray(value)) {
    return value.length >= 4 && value[0] === 0x67 && value[1] === 0x6c
      && value[2] === 0x54 && value[3] === 0x46;
  }
  if (typeof value !== "string" || !value) return false;
  let v = value.trim();
  if (v.startsWith("glTF")) return true;
  if (/^676c5446/i.test(v.slice(0, 64).replace(/\s+/g, ""))) return true;
  if (v.startsWith("data:")) {
    const comma = v.indexOf(",");
    if (comma < 0) return false;
    const payload = v.slice(comma + 1).trim();
    if (!/;base64/i.test(v.slice(0, comma))) return payload.startsWith("glTF");
    v = payload;
  }
  return /^Z2xUR[g-v]/.test(v.slice(0, 64).replace(/\s+/g, ""));
}

const FILEISH_KEY = /(file|path|url|href|src|download|attachment|model|mesh|asset|glb|gltf|fbx)/i;
const RAW_EXT_RE = /\.(?:fbx|glb|gltf|obj|stl)(?:[?#]|$)/i;
const BYTE_CARRIER_KEY = /(?:b64|base64|bytes|bytearray|buffer)$/i;

function isRawAsset(artifact, strings, opts = {}) {
  for (const { key, value } of walkArtifact(artifact, opts)) {
    if (key === "isRawAsset" && value === true) return true;
    if ((key === "kind" || key === "type") && typeof value === "string"
      && RAW_KINDS.has(value.toLowerCase())) return true;
    if ((key === "mimeType" || key === "mime" || key === "contentType")
      && typeof value === "string"
      && (value.toLowerCase().includes("gltf") || value.toLowerCase().includes("model/"))) return true;
    // Inline model bytes anywhere, under any name, in any encoding:
    // the DTU IS the file.
    if (hasGlbMagic(value)) return true;
    if (typeof value === "string" && value) {
      if (BYTE_CARRIER_KEY.test(key) && /glb|mesh|model|content|file|data/i.test(key)) return true;
      if (FILEISH_KEY.test(key) && RAW_EXT_RE.test(value.trim())) return true;
      if (/^[^\s]+\.(?:fbx|glb|gltf|obj|stl)(?:[?#]\S*)?$/i.test(value.trim())) return true;
      // GLB bytes buried in a larger string (unparsed JSON, etc.).
      if (value.includes("Z2xUR") || /676c5446/i.test(value)) return true;
    }
    if ((Buffer.isBuffer(value) || value instanceof Uint8Array) && value.length
      && BYTE_CARRIER_KEY.test(key)) return true;
  }
  // A declared file that is itself a raw model file (the DTU IS the file).
  return strings.some((s) => RAW_FILE_EXTENSIONS.some((ext) => s.includes(ext)));
}

function provenanceIdOf(artifact, opts = {}) {
  const ids = new Set();
  for (const { key, value } of walkArtifact(artifact, opts)) {
    if ((key === "gen3dProvenanceId" || key === "provenanceId")
      && typeof value === "string" && value) ids.add(value);
  }
  for (const t of tagsOf(artifact, opts)) {
    const m = /^gen3d-provenance:(.+)$/.exec(String(t));
    if (m) ids.add(m[1]);
  }
  // Two different provenance claims on one artifact verify neither.
  if (ids.size > 1) return "__ambiguous_provenance__";
  return ids.size ? [...ids][0] : null;
}

function hashBytes(bytes, maxBytes = MAX_HASH_BYTES) {
  const buf = Buffer.isBuffer(bytes) ? bytes
    : bytes instanceof Uint8Array ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : bytes instanceof ArrayBuffer ? Buffer.from(bytes)
    : typeof bytes === "string" ? Buffer.from(bytes, "utf8")
    : null;
  if (!buf || buf.length === 0 || buf.length > maxBytes) return null;
  return { sha256: crypto.createHash("sha256").update(buf).digest("hex"), size: buf.length };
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
    let size = 0;
    for (;;) {
      const read = fs.readSync(fd, chunk, 0, chunk.length, null);
      if (read === 0) break;
      size += read;
      if (size > maxBytes) return null;
      hash.update(chunk.subarray(0, read));
    }
    const after = fs.fstatSync(fd);
    if (size === 0 || size !== before.size
      || after.size !== before.size || after.mtimeMs !== before.mtimeMs
      || after.ino !== before.ino) return null;
    return { sha256: hash.digest("hex"), size };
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
    let size = 0;
    for await (const chunk of handle.createReadStream({ autoClose: false })) {
      size += chunk.length;
      if (size > maxBytes) return null;
      hash.update(chunk);
    }
    const after = await handle.stat();
    if (size === 0 || size !== before.size
      || after.size !== before.size || after.mtimeMs !== before.mtimeMs
      || after.ino !== before.ino) return null;
    return { sha256: hash.digest("hex"), size };
  } catch {
    return null;
  } finally {
    if (handle) { try { await handle.close(); } catch { /* already closed */ } }
  }
}

const B64_FIELDS = new Set([
  "glb_b64", "glbB64", "glbBase64", "contentB64", "contentBase64",
  "fileB64", "fileBase64", "dataB64", "bytesB64", "modelB64",
]);
const BYTE_FIELDS = new Set(["glb", "glbBuffer", "contentBytes", "fileBytes", "bytes", "buffer"]);

/** Decode a byte-carrier string in any common encoding (data URI,
 * base64/base64url with or without padding, hex, raw). Bounded before
 * decoding: an over-cap payload is refused without materialising it. */
function decodeEncoded(value, maxBytes = MAX_HASH_BYTES) {
  if (typeof value !== "string" || !value.trim()) return null;
  let v = value.trim();
  if (v.startsWith("data:")) {
    const comma = v.indexOf(",");
    if (comma < 0) return null;
    const payload = v.slice(comma + 1);
    if (!/;base64/i.test(v.slice(0, comma))) {
      const buf = Buffer.from(payload, "latin1");
      return buf.length && buf.length <= maxBytes ? buf : null;
    }
    v = payload;
  }
  if (v.startsWith("glTF")) {
    const buf = Buffer.from(v, "latin1");
    return buf.length <= maxBytes ? buf : null;
  }
  const compact = v.replace(/\s+/g, "");
  if (/^676c5446/i.test(compact) && compact.length % 2 === 0
    && /^[0-9a-fA-F]+$/.test(compact)) {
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

function isExplicitByteCarrier(key, pathKeys) {
  if (B64_FIELDS.has(key) || BYTE_FIELDS.has(key)) return true;
  if (pathKeys.some((k) => BYTE_FIELDS.has(k))) return true;
  return BYTE_CARRIER_KEY.test(key) && /glb|mesh|model|content|file|data/i.test(key);
}

/**
 * Every distinct byte payload the server-resolved artifact carries:
 * explicit byte-carrier fields (any encoding, GLB or not) plus GLB
 * bytes found anywhere under any name. The sold content has ONE
 * identity: two different payloads, or a payload that cannot be
 * decoded within the cap, make the content ambiguous — the first
 * field never wins over a different delivered field.
 */
function collectByteCandidates(serverArtifact, maxBytes) {
  const candidates = [];
  let invalid = false;
  if (!serverArtifact || typeof serverArtifact !== "object") return { candidates, invalid };
  for (const { key, value, pathKeys } of walkValue(serverArtifact)) {
    const explicit = isExplicitByteCarrier(key, pathKeys);
    if (Buffer.isBuffer(value) || value instanceof Uint8Array || value instanceof ArrayBuffer) {
      if (!explicit && !hasGlbMagic(value)) continue;
      const info = hashBytes(value, maxBytes);
      if (info) candidates.push({ ...info, via: "inline-bytes" });
      else if ((value.byteLength ?? value.length) > 0) invalid = true;
      continue;
    }
    if (Array.isArray(value) && value.length
      && value.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
      && (explicit || hasGlbMagic(value))) {
      if (value.length > maxBytes) { invalid = true; continue; }
      const info = hashBytes(Buffer.from(value), maxBytes);
      if (info) candidates.push({ ...info, via: "inline-bytes" });
      continue;
    }
    if (typeof value !== "string" || !value) continue;
    if (explicit || hasGlbMagic(value)) {
      const buf = decodeEncoded(value, maxBytes);
      const info = buf && hashBytes(buf, maxBytes);
      if (info) candidates.push({ ...info, via: "inline-bytes" });
      else invalid = true;
    } else if (value.includes("Z2xUR") || /676c5446/i.test(value)) {
      // GLB bytes buried where they cannot be extracted exactly.
      invalid = true;
    }
  }
  return { candidates, invalid };
}

function serverFilePaths(opts) {
  const paths = [];
  const seen = new Set();
  const add = (v) => {
    if (typeof v === "string" && v && !seen.has(v)) { seen.add(v); paths.push(v); }
  };
  add(opts.filePath);
  if (opts.serverArtifact && typeof opts.serverArtifact === "object") {
    for (const { key, value } of walkValue(opts.serverArtifact)) {
      if (["filePath", "file_path", "localPath", "local_path", "path", "file", "diskPath"].includes(key)) add(value);
      if (key === "diskPath") add(value);
    }
  }
  return paths;
}

/** Content-text identity, only when no byte payload exists at all. */
function contentFallback(serverArtifact, maxBytes) {
  if (!serverArtifact || typeof serverArtifact !== "object") return null;
  for (const { key, value } of walkValue(serverArtifact)) {
    if (["content", "body", "text"].includes(key)
      && typeof value === "string" && value) {
      const info = hashBytes(value, maxBytes);
      if (info) return { ...info, via: "inline-content" };
    }
  }
  return null;
}

function settleCandidates(candidates, invalid, opts, maxBytes) {
  if (invalid) return null;
  const distinct = [...new Map(candidates.map((c) => [c.sha256, c])).values()];
  if (distinct.length > 1) return null; // ambiguous sold content
  if (distinct.length === 1) return distinct[0];
  const content = contentFallback(opts.serverArtifact, maxBytes);
  if (content) return content;
  const fb = hashBytes(opts.fallbackContentBytes, maxBytes);
  return fb ? { ...fb, via: "server-record" } : null;
}

/**
 * Hash the ACTUAL sold bytes, server-side, from server-resolved content
 * ONLY: bytes/path the server caller resolved from its own store
 * (opts.contentBytes / opts.filePath, path realpath-confined to asset
 * roots) or the server-resolved linked artifact (opts.serverArtifact).
 * The listing object's own filePath/glb_b64/content are never hashed —
 * they are seller-controlled substitutes. Declared hashes are never
 * read. Every candidate payload must agree on one hash: a genuine
 * copy in one field cannot launder different bytes in another.
 *
 * @returns {{ sha256: string, size: number, via: string } | null}
 */
export function actualContentInfo(artifact, opts = {}) {
  void artifact;
  const maxBytes = Math.min(opts.maxBytes || MAX_HASH_BYTES, MAX_HASH_BYTES);
  const { candidates, invalid } = collectByteCandidates(opts.serverArtifact, maxBytes);
  let bad = invalid;
  const supplied = opts.contentBytes ?? opts.bytes;
  if (supplied !== undefined && supplied !== null && supplied !== "") {
    const info = hashBytes(supplied, maxBytes);
    if (info) candidates.push({ ...info, via: "server-bytes" });
    else bad = true;
  }
  for (const p of serverFilePaths(opts)) {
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
  return settleCandidates(candidates, bad, opts, maxBytes);
}

/** Async twin: file hashing streams off the event loop. */
export async function actualContentInfoAsync(artifact, opts = {}) {
  void artifact;
  const maxBytes = Math.min(opts.maxBytes || MAX_HASH_BYTES, MAX_HASH_BYTES);
  const { candidates, invalid } = collectByteCandidates(opts.serverArtifact, maxBytes);
  let bad = invalid;
  const supplied = opts.contentBytes ?? opts.bytes;
  if (supplied !== undefined && supplied !== null && supplied !== "") {
    const info = hashBytes(supplied, maxBytes);
    if (info) candidates.push({ ...info, via: "server-bytes" });
    else bad = true;
  }
  for (const p of serverFilePaths(opts)) {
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
  return verifyWithActualHash(
    provenanceIdOf(artifact, opts), actualContentHash(artifact, opts), db, opts);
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
 *             actualContentHash: string|null, provenanceVerified: boolean }}
 */
export function classifyProvenance(artifact, opts = {}) {
  const strings = provenanceStrings(artifact, opts);
  const joined = strings.join(" ");

  const declaredValues = new Set();
  for (const { key, value } of walkArtifact(artifact, opts)) {
    if ((key === "license_class" || key === "licenseClass")
      && typeof value === "string" && value) declaredValues.add(value);
  }
  for (const t of tagsOf(artifact, opts)) {
    const m = /^license:(.+)$/.exec(String(t));
    if (m) declaredValues.add(m[1]);
  }
  // The most restrictive declaration anywhere wins: a nested
  // tradeable/owned label cannot outvote a blocked/in-game-only one.
  const declaredClass = ["in_game_only", "blocked_pending", "owned", "tradeable"]
    .find((c) => declaredValues.has(c)) || null;

  const provenanceId = provenanceIdOf(artifact, opts);
  // Validate before hashing: a restrictive class with no provenance
  // claim is refused on markers alone — never hash a large seller file
  // to reach a denial already decided. Hash only when a provenance
  // claim must verify, a delivery hash must bind, or the caller asks
  // for the content identity (opts.needContentHash, at list/publish).
  const restrictive = IN_GAME_ONLY_MARKERS.some((m) => joined.includes(m))
    || declaredClass === "in_game_only"
    || BLOCKED_PENDING_MARKERS.some((m) => joined.includes(m))
    || BLOCKED_PENDING_PATTERNS.some((re) => re.test(joined))
    || declaredClass === "blocked_pending";
  const needHash = !!(provenanceId || opts.expectedHash || opts.needContentHash
    || declaredClass === "owned");
  const actual = needHash && !(restrictive && !provenanceId && !opts.expectedHash
    && !opts.needContentHash)
    ? (opts._actual !== undefined ? opts._actual : actualContentInfo(artifact, opts))
    : null;
  const provenanceVerified = verifyWithActualHash(provenanceId, actual?.sha256, opts.db, opts);

  // Restrictive marker evidence wins over every declaration/tag. An
  // owned declaration or a provenance id is a claim that only a server
  // record bound to the actual bytes can satisfy; unverified, it is
  // blocked_pending — never owned, never tradeable by relabelling.
  let licenseClass = "unknown";
  if (IN_GAME_ONLY_MARKERS.some((m) => joined.includes(m))) {
    licenseClass = "in_game_only";
  } else if (declaredClass === "in_game_only") {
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

  let designOrigin = "";
  const labels = [];
  for (const { key, value } of walkArtifact(artifact, opts)) {
    if (!designOrigin && key === "design_origin" && typeof value === "string") designOrigin = value;
    if (key === "label" && typeof value === "string") labels.push(value);
    if (key === "labels" && Array.isArray(value)) labels.push(...value.filter((l) => typeof l === "string"));
  }
  const isCreative = designOrigin === "conkay_creative";
  const hasCreativeLabel = labels.some((l) => l.includes("Concordia design via ConKay"));

  return {
    licenseClass,
    isRawAsset: isRawAsset(artifact, strings, opts),
    isCreative,
    hasCreativeLabel,
    actualContentHash: actual?.sha256 ?? null,
    provenanceVerified,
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
  const provenanceId = provenanceIdOf(artifact, opts);
  const needHash = !!(provenanceId || opts.expectedHash || opts.needContentHash);
  // Validate before hashing (async path too): restrictive + no claim
  // to verify decides without touching the file.
  if (needHash && !provenanceId && !opts.expectedHash) {
    const pre = classifyProvenance(artifact, { ...opts, _actual: null });
    if (pre.licenseClass === "in_game_only" || pre.licenseClass === "blocked_pending") return pre;
  }
  const actual = needHash ? await actualContentInfoAsync(artifact, opts) : null;
  return classifyProvenance(artifact, { ...opts, _actual: actual, needContentHash: needHash });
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
