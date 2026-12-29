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
//   * `owned` assets declare that class at generation time (assets the
//     primary 3D provider generated for Concord); they list freely. The
//     declaration is per asset: older assets without it stay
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
// refused — no evidence, no refusal. Provenance stamping at mint time is
// what makes a class assertable; this gate enforces the classes that exist
// (P0-07's regenerated ASSET_MANIFEST carries license_class per asset).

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

/**
 * Classify an artifact's declared provenance.
 * @returns {{ licenseClass: "tradeable"|"owned"|"in_game_only"|"blocked_pending"|"unknown",
 *             isRawAsset: boolean, isCreative: boolean, hasCreativeLabel: boolean }}
 */
export function classifyProvenance(artifact) {
  const meta = artifact?.meta ?? {};
  const data = artifact?.data ?? {};
  const strings = provenanceStrings(artifact);
  const joined = strings.join(" ");

  // A declared license_class (ASSET_MANIFEST row, P0-07) is authoritative
  // over marker inference; markers classify only undeclared provenance.
  const tagDeclared = [...(Array.isArray(meta.tags) ? meta.tags : []),
    ...(Array.isArray(data.tags) ? data.tags : [])]
    .map((t) => /^license:(.+)$/.exec(String(t))?.[1]).find(Boolean);
  const declared = String(meta.license_class ?? meta.licenseClass ??
    data.license_class ?? data.licenseClass ?? tagDeclared ?? "");
  let licenseClass = "unknown";
  if (["tradeable", "owned", "in_game_only", "blocked_pending"].includes(declared)) licenseClass = declared;
  else if (IN_GAME_ONLY_MARKERS.some((m) => joined.includes(m))) licenseClass = "in_game_only";
  else if (BLOCKED_PENDING_MARKERS.some((m) => joined.includes(m))) licenseClass = "blocked_pending";
  else if (TRADEABLE_MARKERS.some((m) => joined.includes(m))) licenseClass = "tradeable";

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
 * @param {{ enabled?: boolean, env?: object }} [opts]
 */
export function marketplaceLicenseDenial(artifact, opts = {}) {
  const enabled = opts.enabled ?? licenseGateEnabled(opts.env);
  if (!enabled) return null;
  const c = classifyProvenance(artifact);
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
