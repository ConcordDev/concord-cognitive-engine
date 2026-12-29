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
// Enforcement is behind FF_ASSET_LICENSE_GATE (default OFF, the fleet's
// arm-deliberately gate convention): with the flag off this module allows
// everything and changes no behaviour.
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
import crypto from "crypto";

const _refused = (code, error) => ({ ok: false, status: 403, code, error });

/** FF_ASSET_LICENSE_GATE: "1" or "true" (case-insensitive) arms the gate. */
export function licenseGateEnabled(env = process.env) {
  const v = String(env?.FF_ASSET_LICENSE_GATE ?? "").trim().toLowerCase();
  return v === "1" || v === "true";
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
const MAX_HASH_FILE_BYTES = 512 * 1024 * 1024;

/**
 * Every object layer provenance/bytes may live on: the artifact itself
 * (registry rows and chat mesh artifacts are flat), its meta/data, and a
 * server-resolved linked artifact (opts.serverArtifact — e.g. the DTU a
 * marketplace listing points at, resolved by the server, never by the
 * request body).
 */
function layersOf(artifact, opts = {}) {
  const layers = [];
  const push = (o) => {
    if (!o || typeof o !== "object") return;
    layers.push(o);
    if (o.meta && typeof o.meta === "object") layers.push(o.meta);
    if (o.data && typeof o.data === "object") layers.push(o.data);
  };
  push(artifact);
  push(opts.serverArtifact);
  return layers;
}

function tagsOf(artifact, opts = {}) {
  const tags = [];
  for (const layer of layersOf(artifact, opts)) {
    if (Array.isArray(layer.tags)) tags.push(...layer.tags.map(String));
    const raw = layer.tags_json ?? layer.tagsJson;
    if (typeof raw === "string" && raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) tags.push(...parsed.map(String));
      } catch { /* a malformed tags_json confers nothing */ }
    } else if (Array.isArray(raw)) {
      tags.push(...raw.map(String));
    }
  }
  return tags;
}

function provenanceStrings(artifact, opts = {}) {
  const parts = [];
  for (const layer of layersOf(artifact, opts)) {
    parts.push(
      layer.source, layer.generator, layer.provider, layer.assetSource,
      layer.provenance, layer.file, layer.fileName, layer.filePath,
      layer.file_path, layer.localPath, layer.local_path, layer.path,
    );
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

function isRawAsset(artifact, strings, opts = {}) {
  for (const layer of layersOf(artifact, opts)) {
    if (layer.isRawAsset === true) return true;
    const kind = String(layer.kind ?? layer.type ?? "").toLowerCase();
    if (RAW_KINDS.has(kind)) return true;
    // Inline model bytes on the artifact: the DTU IS the file.
    if (typeof layer.glb_b64 === "string" && layer.glb_b64) return true;
    if (typeof layer.glbB64 === "string" && layer.glbB64) return true;
    if (Buffer.isBuffer(layer.glb) || Buffer.isBuffer(layer.glbBuffer)) return true;
  }
  // A declared file that is itself a raw model file (the DTU IS the file).
  return strings.some((s) => RAW_FILE_EXTENSIONS.some((ext) => s.includes(ext)));
}

function provenanceIdOf(artifact, opts = {}) {
  for (const layer of layersOf(artifact, opts)) {
    const direct = layer.gen3dProvenanceId ?? layer.provenanceId;
    if (typeof direct === "string" && direct) return direct;
  }
  for (const t of tagsOf(artifact, opts)) {
    const m = /^gen3d-provenance:(.+)$/.exec(String(t));
    if (m) return m[1];
  }
  return null;
}

function hashBytes(bytes) {
  const buf = Buffer.isBuffer(bytes) ? bytes
    : bytes instanceof Uint8Array ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : bytes instanceof ArrayBuffer ? Buffer.from(bytes)
    : typeof bytes === "string" ? Buffer.from(bytes, "utf8")
    : null;
  if (!buf || buf.length === 0) return null;
  return { sha256: crypto.createHash("sha256").update(buf).digest("hex"), size: buf.length };
}

function hashFile(filePath) {
  // Only a path the server can actually open counts, and a bare filename
  // is a label, not a location — never hash whatever same-named file the
  // process cwd happens to hold.
  if (typeof filePath !== "string" || !filePath) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(filePath)) return null; // dtu://, https://…
  if (!filePath.includes("/") && !filePath.includes("\\")) return null;
  let fd;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_HASH_FILE_BYTES) return null;
    fd = fs.openSync(filePath, "r");
    const hash = crypto.createHash("sha256");
    const chunk = Buffer.alloc(1024 * 1024);
    let size = 0;
    for (;;) {
      const read = fs.readSync(fd, chunk, 0, chunk.length, null);
      if (read === 0) break;
      size += read;
      hash.update(chunk.subarray(0, read));
    }
    if (size === 0 || size !== stat.size) return null;
    return { sha256: hash.digest("hex"), size };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* already closed */ } }
  }
}

const B64_FIELDS = [
  "glb_b64", "glbB64", "glbBase64", "contentB64", "contentBase64",
  "fileB64", "fileBase64", "dataB64", "bytesB64", "modelB64",
];
const BYTE_FIELDS = ["glb", "glbBuffer", "contentBytes", "fileBytes", "bytes", "buffer"];

function decodeB64(value) {
  if (typeof value !== "string" || !value) return null;
  const clean = value.replace(/\s+/g, "");
  if (clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) return null;
  try {
    const buf = Buffer.from(clean, "base64");
    return buf.length ? buf : null;
  } catch { return null; }
}

/**
 * Hash the ACTUAL bytes of the artifact being listed/bought, server-side.
 * Declared hashes (fileHash, glbSha256, sha256 meta/tags) are never read.
 * Resolution order: bytes/path the server caller resolved from its own
 * store (opts.contentBytes / opts.filePath), then the file at the
 * artifact's server-held path, then inline model bytes on the artifact,
 * then a stored-artifact disk path, then inline text content.
 *
 * @returns {{ sha256: string, size: number, via: string } | null}
 *   null when no actual bytes are server-held — an owned/provenance claim
 *   then cannot verify and classifies blocked_pending.
 */
export function actualContentInfo(artifact, opts = {}) {
  const fromOpts = hashBytes(opts.contentBytes ?? opts.bytes);
  if (fromOpts) return { ...fromOpts, via: "server-bytes" };
  const fromOptsPath = hashFile(opts.filePath);
  if (fromOptsPath) return { ...fromOptsPath, via: "server-file" };

  const layers = layersOf(artifact, opts);
  // The file the listing actually points at wins over inline bytes, so a
  // genuine inline copy cannot launder a different file on disk.
  for (const layer of layers) {
    for (const field of ["filePath", "file_path", "localPath", "local_path", "path", "file"]) {
      const info = hashFile(layer[field]);
      if (info) return { ...info, via: "file" };
    }
  }
  for (const layer of layers) {
    for (const field of B64_FIELDS) {
      const buf = decodeB64(layer[field]);
      const info = buf && hashBytes(buf);
      if (info) return { ...info, via: "inline-bytes" };
    }
    for (const field of BYTE_FIELDS) {
      const info = hashBytes(layer[field]);
      if (info) return { ...info, via: "inline-bytes" };
    }
    const url = typeof layer.url === "string" ? layer.url
      : typeof layer.dataUrl === "string" ? layer.dataUrl : "";
    const comma = url.indexOf(",");
    if (url.startsWith("data:") && comma > 0 && /;base64/i.test(url.slice(0, comma))) {
      const buf = decodeB64(url.slice(comma + 1));
      const info = buf && hashBytes(buf);
      if (info) return { ...info, via: "inline-bytes" };
    }
  }
  for (const layer of layers) {
    const diskPath = layer.diskPath
      ?? layer.artifactRef?.diskPath
      ?? layer.storageRef?.artifactRef?.diskPath;
    const info = hashFile(diskPath);
    if (info) return { ...info, via: "stored-file" };
  }
  for (const layer of layers) {
    for (const field of ["content", "body", "text"]) {
      if (typeof layer[field] === "string" && layer[field]) {
        const info = hashBytes(layer[field]);
        if (info) return { ...info, via: "inline-content" };
      }
    }
  }
  return null;
}

/** SHA-256 of the actual artifact bytes, or null when none are held. */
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
function verifyWithActualHash(id, hash, db) {
  if (!db || !id || !hash) return false;
  let row;
  try {
    row = db.prepare(
      "SELECT provider, license_class, raw_sha256, asset_sha256 FROM gen3d_generations WHERE id = ?",
    ).get(id);
  } catch { return false; }
  if (!row || row.provider !== "meshy" || row.license_class !== "owned") return false;
  return hash === String(row.raw_sha256 || "").toLowerCase()
    || hash === String(row.asset_sha256 || "").toLowerCase();
}

export function verifyGenerationProvenance(artifact, db, opts = {}) {
  return verifyWithActualHash(
    provenanceIdOf(artifact, opts), actualContentHash(artifact, opts), db);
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
  const layers = layersOf(artifact, opts);
  const strings = provenanceStrings(artifact, opts);
  const joined = strings.join(" ");

  const tagDeclared = tagsOf(artifact, opts)
    .map((t) => /^license:(.+)$/.exec(String(t))?.[1]).find(Boolean);
  let declared = "";
  for (const layer of layers) {
    const v = layer.license_class ?? layer.licenseClass;
    if (typeof v === "string" && v) { declared = v; break; }
  }
  if (!declared && tagDeclared) declared = tagDeclared;
  const declaredClass = ["tradeable", "owned", "in_game_only", "blocked_pending"].includes(declared)
    ? declared : null;

  const provenanceId = provenanceIdOf(artifact, opts);
  const actual = actualContentInfo(artifact, opts);
  const provenanceVerified = verifyWithActualHash(provenanceId, actual?.sha256, opts.db);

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
  for (const layer of layers) {
    if (!designOrigin && typeof layer.design_origin === "string") designOrigin = layer.design_origin;
    if (typeof layer.label === "string") labels.push(layer.label);
    if (Array.isArray(layer.labels)) labels.push(...layer.labels.filter((l) => typeof l === "string"));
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
export function marketplaceLicenseDenial(artifact, opts = {}) {
  const enabled = opts.enabled ?? licenseGateEnabled(opts.env);
  if (!enabled) return null;
  const c = classifyProvenance(artifact, opts);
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
  return null;
}
