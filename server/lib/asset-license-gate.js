// server/lib/asset-license-gate.js
//
// CI-17 — licence-class enforcement on listings (CONCORDIA_PLAN.md §5.4,
// plan row CI-17, step 154). Composes with lib/marketplace-action-gate.js at
// the same choke point: `marketplace.sell` in server/server.js calls this
// after the owner gate, before the artifact is marked listed.
//
// The rule (§5.4, binding):
//   * `in_game_only` assets (all Mixamo) may be used in-game but never sold
//     as a raw asset. A DTU that IS a Mixamo FBX is refused; a creation BUILT
//     ON Mixamo content (a spell-book, a game item) is not the raw file and
//     is fine.
//   * `blocked_pending` assets (Meshy-sourced assets with no declared
//     licence class; Tripo until its licence is known; Megascans-sourced
//     plates) are refused as raw-asset listings while blocked.
//   * `owned` assets are primary-provider generations with a server
//     generation record (gen3d_generations) bound to the asset's content
//     hash; they list freely. A declaration/tag alone never makes an
//     asset owned: older assets without a verified record stay
//     `blocked_pending` until reviewed, never unblocked by source alone.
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
// (meta/data source, generator, design_origin, raw-file signals). An
// artifact that declares no provenance classifies "unknown" and is NOT
// refused — no evidence, no refusal.
//
// A declaration or `license:` tag NEVER overrides a restrictive marker
// class (in_game_only / blocked_pending): both are artifact-controlled
// strings, so honouring them would let any blocked asset relabel itself
// owned/tradeable. The one upgrade path is a server generation record
// (gen3d_generations, written only by remote-3d.js at generation time)
// verified against the db AND bound to this artifact's content hash —
// a copied provenance id on different bytes does not verify. Mixamo
// (in_game_only) has no upgrade path at all.

const _refused = (code, error) => ({ ok: false, status: 403, code, error });

/** FF_ASSET_LICENSE_GATE: "1" or "true" (case-insensitive) arms the gate. */
export function licenseGateEnabled(env = process.env) {
  const v = String(env?.FF_ASSET_LICENSE_GATE ?? "").trim().toLowerCase();
  return v === "1" || v === "true";
}

const IN_GAME_ONLY_MARKERS = ["mixamo"];
const BLOCKED_PENDING_MARKERS = ["meshy", "tripo", "megascans"];
const TRADEABLE_MARKERS = [
  "cc0", "mit", "apache", "kenney", "quaternius", "kaykit", "kay lousberg",
  "poly haven", "polyhaven", "ambientcg", "rocketbox", "concord", "organic",
  "hubkit", "flux", "trellis", "aura",
];
const RAW_FILE_EXTENSIONS = [".fbx", ".glb", ".gltf"];

function provenanceStrings(artifact) {
  const meta = artifact?.meta ?? {};
  const data = artifact?.data ?? {};
  const parts = [
    meta.source, meta.generator, meta.assetSource, meta.provenance,
    data.source, data.generator, data.assetSource, data.provenance,
    meta.file, meta.fileName, meta.path, data.file, data.fileName, data.path,
  ];
  return parts.filter((p) => typeof p === "string").map((p) => p.toLowerCase());
}

function isRawAsset(artifact, strings) {
  const meta = artifact?.meta ?? {};
  const data = artifact?.data ?? {};
  if (data.isRawAsset === true || meta.isRawAsset === true) return true;
  if (meta.kind === "raw_asset" || data.kind === "raw_asset") return true;
  // A declared file that is itself a raw model file (the DTU IS the file).
  return strings.some((s) => RAW_FILE_EXTENSIONS.some((ext) => s.includes(ext)));
}

function provenanceIdOf(artifact) {
  const meta = artifact?.meta ?? {};
  const data = artifact?.data ?? {};
  const direct = meta.gen3dProvenanceId ?? meta.provenanceId
    ?? data.gen3dProvenanceId ?? data.provenanceId;
  if (typeof direct === "string" && direct) return direct;
  const tags = [...(Array.isArray(meta.tags) ? meta.tags : []),
    ...(Array.isArray(data.tags) ? data.tags : [])];
  for (const t of tags) {
    const m = /^gen3d-provenance:(.+)$/.exec(String(t));
    if (m) return m[1];
  }
  return null;
}

function contentHashOf(artifact) {
  const meta = artifact?.meta ?? {};
  const data = artifact?.data ?? {};
  const direct = meta.sha256 ?? meta.contentHash ?? meta.fileHash ?? meta.glbSha256
    ?? data.sha256 ?? data.contentHash ?? data.fileHash ?? data.glbSha256;
  if (typeof direct === "string" && /^[0-9a-f]{64}$/i.test(direct)) return direct.toLowerCase();
  const tags = [...(Array.isArray(meta.tags) ? meta.tags : []),
    ...(Array.isArray(data.tags) ? data.tags : [])];
  for (const t of tags) {
    const m = /^sha256:([0-9a-f]{64})$/i.exec(String(t));
    if (m) return m[1].toLowerCase();
  }
  return null;
}

/**
 * Verify a server generation record for this artifact. True only when
 * the record exists in the db, is a primary-provider owned generation,
 * and the artifact's content hash matches the hash the server bound to
 * that generation (raw or saved-asset hash).
 */
export function verifyGenerationProvenance(artifact, db) {
  if (!db) return false;
  const id = provenanceIdOf(artifact);
  const hash = contentHashOf(artifact);
  if (!id || !hash) return false;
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

/**
 * Classify an artifact's declared provenance.
 * @param {object} artifact
 * @param {{ db?: object }} [opts] db enables server-provenance verification
 * @returns {{ licenseClass: "tradeable"|"owned"|"in_game_only"|"blocked_pending"|"unknown",
 *             isRawAsset: boolean, isCreative: boolean, hasCreativeLabel: boolean }}
 */
export function classifyProvenance(artifact, opts = {}) {
  const meta = artifact?.meta ?? {};
  const data = artifact?.data ?? {};
  const strings = provenanceStrings(artifact);
  const joined = strings.join(" ");

  const tagDeclared = [...(Array.isArray(meta.tags) ? meta.tags : []),
    ...(Array.isArray(data.tags) ? data.tags : [])]
    .map((t) => /^license:(.+)$/.exec(String(t))?.[1]).find(Boolean);
  const declared = String(meta.license_class ?? meta.licenseClass ??
    data.license_class ?? data.licenseClass ?? tagDeclared ?? "");
  const declaredClass = ["tradeable", "owned", "in_game_only", "blocked_pending"].includes(declared)
    ? declared : null;

  // Restrictive marker evidence wins over every declaration/tag.
  let licenseClass = "unknown";
  if (IN_GAME_ONLY_MARKERS.some((m) => joined.includes(m))) {
    licenseClass = "in_game_only";
  } else if (BLOCKED_PENDING_MARKERS.some((m) => joined.includes(m))) {
    licenseClass = verifyGenerationProvenance(artifact, opts.db) ? "owned" : "blocked_pending";
  } else if (declaredClass === "in_game_only" || declaredClass === "blocked_pending") {
    licenseClass = declaredClass;
  } else if (declaredClass) {
    licenseClass = declaredClass;
  } else if (TRADEABLE_MARKERS.some((m) => joined.includes(m))) {
    licenseClass = "tradeable";
  }

  const designOrigin = String(meta.design_origin ?? data.design_origin ?? "");
  const isCreative = designOrigin === "conkay_creative";
  const labels = [meta.label, data.label, ...(Array.isArray(data.labels) ? data.labels : [])]
    .filter((l) => typeof l === "string");
  const hasCreativeLabel = labels.some((l) => l.includes("Concordia design via ConKay"));

  return { licenseClass, isRawAsset: isRawAsset(artifact, strings), isCreative, hasCreativeLabel };
}

/**
 * Licence-class gate for `marketplace.sell`. Returns null when the listing
 * is allowed; otherwise a denial result the caller returns verbatim (the
 * marketplace-action-gate shape). With the flag off, always null.
 * @param {object} artifact  the listing artifact (meta/data carry provenance)
 * @param {{ enabled?: boolean, env?: object, db?: object }} [opts]
 */
export function marketplaceLicenseDenial(artifact, opts = {}) {
  const enabled = opts.enabled ?? licenseGateEnabled(opts.env);
  if (!enabled) return null;
  const c = classifyProvenance(artifact, { db: opts.db });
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
      "refused: this asset's licence class is blocked_pending (Meshy/Tripo-class source) — raw-asset listings stay refused until its licence is confirmed",
    );
  }
  return null;
}
