/**
 * Creative Artifact Marketplace Service — Federation v1.2
 *
 * Core Principle: Creators Keep IP. Always. Only Usage Rights Are Sold.
 *
 * Handles:
 *   - Publishing artifacts (original and derivative)
 *   - Derivative declaration with lineage validation
 *   - Purchase flow with royalty cascade
 *   - Usage license granting
 *   - Artist discovery (local-first)
 *   - Artifact ratings
 *   - Promotion through federation tiers
 *   - Creative XP and quest completion
 */

import { randomUUID, createHash } from "crypto";
import { alternativeMusicDenial } from "../lib/dtu-product.js";
import { marketplaceLicenseDenial, actualContentInfo, confineAssetPath } from "../lib/asset-license-gate.js";
import { recordTransactionBatch, generateTxId } from "./ledger.js";
import { PLATFORM_ACCOUNT_ID } from "./fees.js";
import { assertPaidPurchaseAllowed, moneyLive } from "./money-gate.js";
import { storesEnabled, recordOnlyPurchase } from "../lib/storefront-record.js";
import { distributeFee } from "./fee-split.js";
import { economyAudit } from "./audit.js";
import { validateBalance } from "./validators.js";
import { grantLicense as grantDtuLicense } from "./rights-enforcement.js";
import { validatePricing as validateTierPricing, getTier as getLicenseTier } from "./license-tiers.js";
import { getAncestorChain } from "./royalty-cascade.js";
import { batchLookup } from "./_batch-lookup.js";
import { getOrganization, getOrgMembers, getOrgsForUser } from "../lib/world-organizations.js";
import {
  ARTIFACT_TYPES, CREATIVE_MARKETPLACE, CREATIVE_FEDERATION,
  CREATIVE_QUESTS, CREATIVE_LEADERBOARD, CREATOR_RIGHTS, LICENSE_TYPES,
} from "../lib/creative-marketplace-constants.js";

// ── Helpers ─────────────────────────────────────────────────────────────

function uid(prefix = "ca") {
  return `${prefix}_` + randomUUID().replace(/-/g, "").slice(0, 16);
}

function nowISO() {
  return new Date().toISOString().replace("T", " ").replace("Z", "");
}

/**
 * Idempotently ensure the per-tier pricing column exists on
 * creative_artifacts. Called on every write path so older deployments
 * upgrade in place.
 */
function ensureTierPricingColumn(db) {
  try {
    const cols = db.prepare("PRAGMA table_info(creative_artifacts)").all();
    const hasColumn = cols.some((c) => c.name === "tier_prices_json");
    if (!hasColumn) {
      db.exec("ALTER TABLE creative_artifacts ADD COLUMN tier_prices_json TEXT");
    }
  } catch {
    /* table might not exist yet — first-boot safe */
  }
}

/**
 * Idempotently ensure the org-scoped licensing columns exist on
 * creative_usage_licenses. Called on every read/write path that touches
 * them so older deployments (and hand-rolled test schemas built before
 * migration 381) upgrade in place — same pattern as
 * ensureTierPricingColumn above.
 */
function ensureLicenseeOrgColumns(db) {
  try {
    const cols = db.prepare("PRAGMA table_info(creative_usage_licenses)").all();
    const names = new Set(cols.map((c) => c.name));
    if (!names.has("licensee_type")) {
      db.exec(
        "ALTER TABLE creative_usage_licenses ADD COLUMN licensee_type TEXT NOT NULL DEFAULT 'user' CHECK (licensee_type IN ('user','org'))"
      );
    }
    if (!names.has("licensee_org_id")) {
      db.exec("ALTER TABLE creative_usage_licenses ADD COLUMN licensee_org_id TEXT");
    }
  } catch {
    /* table might not exist yet — first-boot safe */
  }
}

/**
 * Map our loose content type strings (music/art/code/...) to the
 * UPPERCASE content type keys the license-tiers module uses.
 */
const CONTENT_TYPE_TO_TIER_KEY = {
  music: "MUSIC",
  art: "ART",
  code: "CODE",
  document: "DOCUMENT",
  "3d_asset": "3D_ASSET",
  "3d": "3D_ASSET",
  film: "FILM",
  video: "FILM",
};
function _tierKeyForType(type) {
  if (!type) return null;
  const normalized = String(type).toLowerCase();
  return CONTENT_TYPE_TO_TIER_KEY[normalized] || null;
}

// ═══════════════════════════════════════════════════════════════════════════
// INSTITUTIONAL (ORG-SCOPED) LICENSING — minimal version, owner-approved
// ═══════════════════════════════════════════════════════════════════════════
//
// creative_usage_licenses (migration 381) gained licensee_type ('user'|'org')
// + licensee_org_id. The purchase flow is UNCHANGED for money: the buyer's
// own real wallet is always debited (see purchaseArtifact) — there is no
// org wallet. What widens is only the resulting license row: it can grant
// to an org, and any REAL member of that org then has access. Membership is
// verified LIVE against world-organizations.js's in-memory graph every time
// — never trusted from a client-supplied id, and never cached/replicated
// onto a per-member row that could go stale as the roster changes.

// Only these roles may spend their own wallet to buy an org-scoped license.
// world-organizations.js already gates its own elevated actions (setMemberRole)
// to leader/officer — org-scoped purchasing follows the same precedent
// ("an officer's personal wallet pays for a purchase" per the owner's spec).
const ORG_PURCHASE_ROLES = new Set(["leader", "officer"]);

/**
 * Verify that `userId` may spend their own wallet to buy a license on
 * behalf of `orgId` — the org must be real and userId must hold a
 * leader/officer role in it RIGHT NOW (live read of the in-memory roster,
 * never trusted from caller input alone).
 *
 * @returns {{ ok: true, role: string } | { ok: false, error: string }}
 */
function _verifyOrgPurchaseAuthority(db, orgId, userId) {
  if (!orgId) return { ok: false, error: "missing_licensee_org_id" };
  const org = getOrganization(db, orgId);
  if (!org) return { ok: false, error: "org_not_found" };

  const members = getOrgMembers(db, orgId); // live roster — [{ userId, role }]
  const membership = members.find((m) => m.userId === userId);
  if (!membership) return { ok: false, error: "not_org_member" };
  if (!ORG_PURCHASE_ROLES.has(membership.role)) {
    return { ok: false, error: "insufficient_org_role", requiredRoles: [...ORG_PURCHASE_ROLES] };
  }
  return { ok: true, role: membership.role };
}

/**
 * Canonical "does user X have access to artifact Y" check for the
 * creative-marketplace rail. Returns true if X holds a direct per-user
 * license, OR if X is a CURRENT member of an org that holds an org-scoped
 * license for the artifact. Org membership is re-checked live on every call
 * (server/lib/world-organizations.js#getOrgMembers) — a license granted to
 * an org yesterday doesn't grant access to someone who joined that org
 * today via a stale snapshot; it grants access because they are a member
 * *now*.
 *
 * @param {object} db
 * @param {object} opts
 * @param {string} opts.userId
 * @param {string} opts.artifactId
 * @param {string} [opts.tier] — restrict to a specific license_type; when
 *   omitted, ANY active license (any tier) counts as access.
 * @returns {{ hasAccess: boolean, via?: 'personal'|'org', orgId?: string, tier?: string }}
 */
export function hasArtifactAccess(db, { userId, artifactId, tier } = {}) {
  if (!userId || !artifactId) return { hasAccess: false };
  ensureLicenseeOrgColumns(db);

  // 1. Direct per-user license.
  {
    let sql = "SELECT license_type FROM creative_usage_licenses WHERE artifact_id = ? AND licensee_id = ? AND status = 'active'";
    const params = [artifactId, userId];
    if (tier) { sql += " AND license_type = ?"; params.push(tier); }
    const personal = db.prepare(sql).get(...params);
    if (personal) return { hasAccess: true, via: "personal", tier: personal.license_type };
  }

  // 2. Org-scoped licenses on this artifact — verify live membership.
  let orgSql = "SELECT license_type, licensee_org_id FROM creative_usage_licenses WHERE artifact_id = ? AND status = 'active' AND licensee_type = 'org'";
  const orgParams = [artifactId];
  if (tier) { orgSql += " AND license_type = ?"; orgParams.push(tier); }
  const orgLicenses = db.prepare(orgSql).all(...orgParams);

  for (const lic of orgLicenses) {
    if (!lic.licensee_org_id) continue;
    const members = getOrgMembers(db, lic.licensee_org_id);
    if (members.some((m) => m.userId === userId)) {
      return { hasAccess: true, via: "org", orgId: lic.licensee_org_id, tier: lic.license_type };
    }
  }

  return { hasAccess: false };
}


// ── Material licence: actual bytes, never declared hashes ─────────────────
// Publish and purchase both hash the actual file/artifact bytes
// server-side (asset-license-gate actualContentInfo). A declared
// fileHash/glbSha256 in the request body or in license_json is never
// evidence: a copied gen3d provenance id + copied hash on different
// bytes fails verification, and the hash stored on the listing is the
// server-computed hash of the bytes that were actually published.

/** Licence/provenance fields a seller may declare. Everything else in
 * creative/license — filePath, glb_b64, content, url, hashes, … — is
 * stripped before the gate and before storage: seller-controlled bytes
 * or paths must never substitute for the server-resolved sold content. */
const LICENSE_WHITELIST = [
  "source", "generator", "provider", "assetSource", "provenance",
  "licenseClass", "license_class", "gen3dProvenanceId", "provenanceId",
  "design_origin", "label", "labels", "tags", "isRawAsset", "kind",
];
function _whitelistLicenseFields(obj) {
  const out = {};
  if (!obj || typeof obj !== "object") return out;
  for (const f of LICENSE_WHITELIST) if (obj[f] !== undefined) out[f] = obj[f];
  return out;
}

/** Server-held DTU behind a dtu:// file path, with its owner, or null. */
function _serverDtu(db, filePath) {
  if (!db || typeof filePath !== "string" || !filePath.startsWith("dtu://")) return null;
  const dtuId = filePath.slice("dtu://".length);
  if (!dtuId) return null;
  try {
    const row = db.prepare("SELECT body_json, owner_user_id FROM dtus WHERE id = ?").get(dtuId);
    if (!row) return { missing: true, dtuId };
    let artifact = null;
    try { artifact = JSON.parse(row.body_json || "null"); } catch { /* bytes still hash */ }
    return { artifact, bytes: row.body_json || null, ownerId: row.owner_user_id || null, dtuId };
  } catch {
    return null; // no dtus table in this deployment: no server-held bytes
  }
}

/**
 * Resolve the actual SOLD content for a licence check, server-side only:
 * the DTU behind a dtu:// path (owned by the seller) or a file
 * realpath-confined to the asset roots. Seller-supplied bytes/paths in
 * creative/license/body are stripped upstream and never resolved here.
 * @returns {{ actual, serverArtifact, contentBytes, filePath, ownerMismatch }}
 */
function _resolveActualContent(db, filePath, { sellerId = null, maxBytes } = {}) {
  const dtu = _serverDtu(db, filePath);
  if (dtu && !dtu.missing) {
    const ownerMismatch = !!(sellerId && dtu.ownerId && String(dtu.ownerId) !== String(sellerId));
    const serverArtifact = dtu.artifact || null;
    let actual = actualContentInfo(null, { serverArtifact, maxBytes });
    let contentBytes = null;
    if (!actual && dtu.bytes) {
      contentBytes = dtu.bytes;
      actual = actualContentInfo(null, { serverArtifact, contentBytes, maxBytes });
    }
    return { actual, serverArtifact, contentBytes, filePath: null, ownerMismatch, dtuMissing: false };
  }
  const confined = confineAssetPath(filePath);
  const actual = confined ? actualContentInfo(null, { filePath: confined, maxBytes }) : null;
  return {
    actual, serverArtifact: null, contentBytes: null,
    filePath: confined, ownerMismatch: false, dtuMissing: !!dtu?.missing,
  };
}

/** Licence fields persisted on the listing so purchase can re-verify.
 * Whitelist only — a stored license_json can never smuggle substitute
 * bytes/paths/hashes into the purchase gate. */
function _storedLicense(creative, license, actual) {
  const stored = {
    ..._whitelistLicenseFields(creative),
    ..._whitelistLicenseFields(license),
  };
  if (typeof license?.type === "string") stored.type = license.type;
  if (actual?.sha256) stored.serverContentHash = actual.sha256;
  return stored;
}

// ═══════════════════════════════════════════════════════════════════════════
// PUBLISH ARTIFACT (Original work)
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Publish a creative artifact to the marketplace.
 * Validates type, file constraints, and dedup.
 *
 * @param {object} db
 * @param {object} opts
 * @param {string} opts.creatorId
 * @param {string} opts.type — from ARTIFACT_TYPES
 * @param {string} opts.title
 * @param {string} opts.description
 * @param {string} opts.filePath
 * @param {number} opts.fileSize — bytes
 * @param {string} opts.fileHash — SHA-256 content hash
 * @param {number} opts.price — in Concord Coin
 * @param {object} [opts.creative] — creative metadata
 * @param {object} [opts.license] — license configuration
 * @param {string} [opts.previewPath]
 */
export function publishArtifact(db, {
  creatorId, type, title, description, filePath, fileSize, fileHash,
  price, tierPrices, creative = {}, license = {}, previewPath,
  // contentBytes/glb_b64 in a request body are seller-controlled
  // substitutes for the sold content and are deliberately NOT accepted:
  // the hash verified/stored comes only from server-resolved content
  // (owned dtu:// DTU, or a file confined to the asset roots).
}) {
  // CI-17: licence-class enforcement on the listing path (the storefront
  // path CI-04 builds on), same gate as marketplace.sell. Behind
  // FF_ASSET_LICENSE_GATE (default off = unchanged). The hash verified
  // and stored is computed here from the actual bytes — the file at
  // filePath, the server-held DTU behind a dtu:// path, or supplied
  // content bytes — never the declared fileHash/meta. A refusal returns
  // before any write, so it never half-lists.
  const gateArtifact = {
    meta: {
      ..._whitelistLicenseFields(creative),
      ..._whitelistLicenseFields(license),
      kind: type, file: typeof filePath === "string" ? filePath : null,
      tags: creative?.tags || license?.tags || [],
    },
    data: { ..._whitelistLicenseFields(creative?.data), kind: type },
  };
  const typeCapBytes = ARTIFACT_TYPES[type]
    ? ARTIFACT_TYPES[type].maxSizeMB * 1024 * 1024 : undefined;
  // Validate before hashing: a restrictive class with no provenance
  // claim is denied on markers alone, without touching the file.
  const preDenied = marketplaceLicenseDenial(gateArtifact, {
    db, sellerId: creatorId, _actual: null,
  });
  const hasProvenanceClaim = !!(gateArtifact.meta.gen3dProvenanceId
    || gateArtifact.meta.provenanceId
    || gateArtifact.meta.licenseClass === "owned"
    || gateArtifact.meta.license_class === "owned");
  if (preDenied && !hasProvenanceClaim) return preDenied;
  const resolved = _resolveActualContent(db, filePath, { sellerId: creatorId, maxBytes: typeCapBytes });
  if (resolved.ownerMismatch) {
    return { ok: false, error: "dtu_not_owned", status: 403 };
  }
  const { actual, serverArtifact, contentBytes: gateBytes } = resolved;
  const licenseDenied = marketplaceLicenseDenial(gateArtifact, {
    db, serverArtifact, sellerId: creatorId, needContentHash: true,
    // Server-resolved bytes/path so the gate sniffs the actual format:
    // a GLB file named preview.png listed as type image with a
    // restrictive source is a raw asset, whatever the listing declares.
    filePath: resolved.filePath, contentBytes: gateBytes,
    _actual: actual, maxBytes: typeCapBytes,
  });
  if (licenseDenied) return licenseDenied;
  // A raw-model listing must point at server-resolved content: an
  // unconfined path / missing DTU cannot be hashed, delivered, or
  // licence-verified, so it cannot be sold as a raw asset.
  const rawModelType = ["threed_model", "3d_asset", "model", "mesh"].includes(String(type || ""));
  if (rawModelType && !actual) {
    return { ok: false, error: "file_not_server_resolved", status: 400 };
  }
  if (actual) {
    // Server-computed identity of the published bytes: dedup, storage
    // and later purchase verification all key on this, not the body's.
    fileHash = actual.sha256;
    fileSize = actual.size;
    // Store the confined real path, never a seller path that could be
    // re-pointed (symlink/traversal) between publish and delivery.
    if (resolved.filePath) filePath = resolved.filePath;
  }
  ensureTierPricingColumn(db);

  if (!creatorId) return { ok: false, error: "missing_creator_id" };
  const musicDenied = alternativeMusicDenial({ type });
  if (musicDenied) return musicDenied;
  if (!type || !ARTIFACT_TYPES[type]) {
    return { ok: false, error: "invalid_artifact_type", validTypes: Object.keys(ARTIFACT_TYPES) };
  }
  if (!title || title.length < 1) return { ok: false, error: "missing_title" };
  // Virtual artifacts (e.g. recipe DTUs) carry their data inside a DTU
  // record, not a filesystem file. The caller still supplies a synthetic
  // dtu:// path + computed size + hash so the rest of the pipeline (royalty
  // cascade citation chains, transaction ledger) is identical.
  const isVirtual = !!ARTIFACT_TYPES[type].virtual;
  if (!filePath) return { ok: false, error: isVirtual ? "missing_dtu_ref" : "missing_file_path" };
  if (!fileSize || fileSize <= 0) return { ok: false, error: "invalid_file_size" };
  if (!fileHash) return { ok: false, error: "missing_file_hash" };

  // Per-tier pricing support. Creators can now set separate prices for
  // each tier (e.g. Music: listen=0, download=3, remix=15, commercial=60).
  // A single `price` is still accepted for backwards compat — it becomes
  // the "headline" price and defaults the highest interactive tier.
  let normalizedTierPrices = null;
  const tierKey = _tierKeyForType(type);
  if (tierPrices && typeof tierPrices === "object" && tierKey) {
    const validation = validateTierPricing(tierKey, tierPrices);
    if (!validation.valid) {
      return { ok: false, error: "invalid_tier_pricing", errors: validation.errors };
    }
    normalizedTierPrices = { ...tierPrices };
  }

  // If only a single `price` was passed, we still require it to be valid
  // so listings have at least one purchase entry point.
  if (!normalizedTierPrices) {
    // Price-0 free listings are valid (standing rule); only negative or
    // non-numeric prices are invalid.
    if (typeof price !== "number" || !Number.isFinite(price) || price < 0) return { ok: false, error: "invalid_price" };
    if (price > 50000) return { ok: false, error: "price_exceeds_maximum", maxPrice: 50000 };
  } else {
    // Headline price = max non-zero tier, or fallback to caller-supplied
    if (!price || price <= 0) {
      const vals = Object.values(normalizedTierPrices).filter((v) => typeof v === "number" && v > 0);
      price = vals.length ? Math.max(...vals) : 0;
    }
    if (price > 50000) return { ok: false, error: "price_exceeds_maximum", maxPrice: 50000 };
  }

  // Validate file size against type limit
  const typeConfig = ARTIFACT_TYPES[type];
  const maxBytes = typeConfig.maxSizeMB * 1024 * 1024;
  if (fileSize > maxBytes) {
    return { ok: false, error: "file_too_large", maxMB: typeConfig.maxSizeMB, actualBytes: fileSize };
  }

  // Description length check for regional listing
  if (description && description.length < CREATIVE_FEDERATION.regional.qualityGate.minDescriptionLength) {
    return { ok: false, error: "description_too_short", minLength: CREATIVE_FEDERATION.regional.qualityGate.minDescriptionLength };
  }

  // Dedup check: same file hash
  const existingHash = db.prepare(
    "SELECT id, creator_id, title FROM creative_artifacts WHERE file_hash = ? AND marketplace_status = 'active'"
  ).get(fileHash);

  if (existingHash) {
    return {
      ok: false,
      error: "duplicate_content",
      existingArtifact: { id: existingHash.id, creatorId: existingHash.creator_id, title: existingHash.title },
    };
  }

  // Get creator location
  const creator = db.prepare("SELECT declared_regional, declared_national FROM users WHERE id = ?").get(creatorId);
  const locationRegional = creator?.declared_regional || null;
  const locationNational = creator?.declared_national || null;

  const licenseType = license.type || "standard";
  if (!["standard", "exclusive", "custom", "personal-use"].includes(licenseType)) {
    return { ok: false, error: "invalid_license_type" };
  }

  const id = uid("ca");
  const now = nowISO();

  try {
    db.prepare(`
      INSERT INTO creative_artifacts (
        id, creator_id, type, title, description, tags_json,
        genre, medium, language, duration_seconds, width, height,
        file_path, file_size, file_hash, preview_path,
        location_regional, location_national, federation_tier,
        license_type, license_json,
        is_derivative, lineage_depth,
        marketplace_status, price, tier_prices_json, dedup_verified,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'regional', ?, ?, 0, 0, 'active', ?, ?, 1, ?, ?)
    `).run(
      id, creatorId, type, title, description || null,
      JSON.stringify(creative.tags || []),
      creative.genre || null, creative.medium || null,
      creative.language || null, creative.duration || null,
      creative.dimensions?.width || null, creative.dimensions?.height || null,
      filePath, fileSize, fileHash, previewPath || null,
      locationRegional, locationNational,
      licenseType, JSON.stringify(_storedLicense(creative, license, actual)),
      price,
      normalizedTierPrices ? JSON.stringify(normalizedTierPrices) : null,
      now, now,
    );

    return {
      ok: true,
      artifact: {
        id, creatorId, type, title, price,
        tierPrices: normalizedTierPrices,
        federationTier: "regional",
        marketplaceStatus: "active",
        licenseType,
        fileHash, fileSize,
        serverContentHash: actual?.sha256 || null,
        locationRegional,
        locationNational,
        createdAt: now,
      },
    };
  } catch (err) {
    console.error("[economy] publish_failed:", err.message);
    return { ok: false, error: "publish_failed" };
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// PUBLISH DERIVATIVE ARTIFACT
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Publish a derivative artifact. The creator MUST declare all parent artifacts.
 * This is constitutional — undeclared derivatives violate the immutable tier.
 *
 * @param {object} db
 * @param {object} opts
 * @param {string} opts.creatorId
 * @param {object} opts.artifact — same fields as publishArtifact
 * @param {Array} opts.parentDeclarations — [{ artifactId, derivativeType }]
 */
export function publishDerivativeArtifact(db, { creatorId, artifact, parentDeclarations }) {
  if (!creatorId) return { ok: false, error: "missing_creator_id" };
  if (!Array.isArray(parentDeclarations) || parentDeclarations.length === 0) {
    return { ok: false, error: "derivative_must_declare_parents" };
  }

  // Phase 2 perf fix: batched IN-list lookups replace per-iteration .get()
  const parentIds = parentDeclarations.map(p => p.artifactId);
  const parentArtifacts = batchLookup(db, "creative_artifacts", "id", parentIds, {
    columns: ["id", "creator_id", "type", "lineage_depth"],
  });
  // Build (artifactId, licensee) lookup in one shot per artifact list.
  const licenseRows = (() => {
    if (parentIds.length === 0) return [];
    const placeholders = parentIds.map(() => "?").join(",");
    return db.prepare(
      `SELECT id, artifact_id FROM creative_usage_licenses
        WHERE licensee_id = ? AND status = 'active' AND artifact_id IN (${placeholders})`,
    ).all(creatorId, ...parentIds);
  })();
  const licensedSet = new Set(licenseRows.map(r => r.artifact_id));

  // Validate all declared parents exist and creator has usage rights
  for (const parent of parentDeclarations) {
    const parentArtifact = parentArtifacts.get(parent.artifactId);
    if (!parentArtifact) {
      return { ok: false, error: "parent_artifact_not_found", artifactId: parent.artifactId };
    }

    // Creator of parent doesn't need a license to their own work.
    // The batched query above only covers direct per-user licenses (the
    // common case, kept perf-optimized); fall back to the org-aware
    // hasArtifactAccess() check (real, live org-membership lookup) only
    // when the fast path didn't already find a personal license.
    let hasLicense = licensedSet.has(parent.artifactId);
    if (!hasLicense) {
      hasLicense = hasArtifactAccess(db, { userId: creatorId, artifactId: parent.artifactId }).hasAccess;
    }
    if (!hasLicense && parentArtifact.creator_id !== creatorId) {
      return {
        ok: false,
        error: "missing_usage_license",
        artifactId: parent.artifactId,
        message: "Creator must purchase usage rights before creating derivative",
      };
    }

    // Validate derivative type is valid for the parent's artifact type
    const parentType = ARTIFACT_TYPES[parentArtifact.type];
    if (parentType && !parentType.derivativeTypes.includes(parent.derivativeType)) {
      return {
        ok: false,
        error: "invalid_derivative_type",
        artifactId: parent.artifactId,
        validTypes: parentType.derivativeTypes,
      };
    }
  }

  // Calculate lineage depth (max depth of any parent + 1) — reuse batch lookup
  const parentDepths = parentDeclarations.map(p =>
    parentArtifacts.get(p.artifactId)?.lineage_depth || 0,
  );
  const maxParentDepth = Math.max(...parentDepths);

  // Check for cycles
  const artifactTempId = uid("ca");
  for (const parent of parentDeclarations) {
    if (wouldCreateCycle(db, artifactTempId, parent.artifactId)) {
      return { ok: false, error: "circular_derivative_chain_detected" };
    }
  }

  // Publish the artifact itself
  const result = publishArtifact(db, {
    ...artifact,
    creatorId, // session-bound creator wins; artifact.creatorId is stripped
  });

  if (!result.ok) return result;

  const newArtifactId = result.artifact.id;

  // Mark as derivative and set lineage depth
  db.prepare(`
    UPDATE creative_artifacts
    SET is_derivative = 1, lineage_depth = ?
    WHERE id = ?
  `).run(maxParentDepth + 1, newArtifactId);

  // Record derivative relationships — single batched INSERT + single batched
  // UPDATE replace the per-parent loop (was 2N queries → 2 queries).
  if (parentDeclarations.length > 0) {
    const ts = nowISO();
    const insertCols = "(id, child_artifact_id, parent_artifact_id, derivative_type, generation, created_at)";
    const insertRow = "(?, ?, ?, ?, ?, ?)";
    const insertPlaceholders = parentDeclarations.map(() => insertRow).join(", ");
    const insertParams = [];
    for (const parent of parentDeclarations) {
      const pa = parentArtifacts.get(parent.artifactId);
      insertParams.push(
        uid("cad"), newArtifactId, parent.artifactId, parent.derivativeType,
        (pa?.lineage_depth || 0) + 1, ts,
      );
    }
    db.prepare(
      `INSERT INTO creative_artifact_derivatives ${insertCols} VALUES ${insertPlaceholders}`,
    ).run(...insertParams);

    // Increment derivative_count for every parent in one UPDATE.
    const parentIds = parentDeclarations.map(p => p.artifactId);
    const updPlaceholders = parentIds.map(() => "?").join(",");
    db.prepare(
      `UPDATE creative_artifacts SET derivative_count = derivative_count + 1, updated_at = ? WHERE id IN (${updPlaceholders})`,
    ).run(ts, ...parentIds);
  }

  result.artifact.isDerivative = true;
  result.artifact.lineageDepth = maxParentDepth + 1;
  result.artifact.parentArtifacts = parentDeclarations;

  return result;
}

// ═══════════════════════════════════════════════════════════════════════════
// PURCHASE ARTIFACT (with royalty cascade)
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Process an artifact purchase with full royalty cascade.
 *
 * Fee breakdown:
 *   - Coin fee: 2%
 *   - Marketplace fee: 4%
 *   - Total fees: 6% (split 80/10/10)
 *   - Remaining 94% goes to creator minus cascade royalties
 *
 * Royalty cascade for derivatives:
 *   - Gen 0 (immediate parent): 21%
 *   - Gen 1: 10.5%
 *   - Gen 2: 5.25%
 *   - ... halves each generation, floor 0.05%
 *
 * Institutional (org-scoped) licensing — minimal, owner-approved version:
 * pass `{ licenseeType: 'org', licenseeOrgId }` to have the resulting
 * license grant to an ORG instead of just the purchasing user. The wallet
 * debit is UNCHANGED — `buyerId`'s own real wallet still pays, exactly as
 * a normal purchase would (no org wallet, no new billing entity). The
 * purchasing user must be a REAL, CURRENT leader/officer of that org
 * (verified live against server/lib/world-organizations.js — never trusted
 * from the caller); every member of the org then has real access via
 * hasArtifactAccess().
 *
 * @param {object} db
 * @param {object} opts
 * @param {string} opts.buyerId
 * @param {string} opts.artifactId
 * @param {'user'|'org'} [opts.licenseeType='user']
 * @param {string} [opts.licenseeOrgId] — required when licenseeType='org'
 */
export function purchaseArtifact(db, {
  buyerId, artifactId, tier, requestId, ip,
  licenseeType = "user", licenseeOrgId,
}) {
  ensureTierPricingColumn(db);
  ensureLicenseeOrgColumns(db);

  if (!buyerId) return { ok: false, error: "missing_buyer_id" };
  if (!artifactId) return { ok: false, error: "missing_artifact_id" };
  if (licenseeType !== "user" && licenseeType !== "org") {
    return { ok: false, error: "invalid_licensee_type" };
  }

  // Org-scoped purchase: verify the buyer's authority to spend on the org's
  // behalf BEFORE doing anything else. This is a live read of the real
  // in-memory org roster — a client-supplied orgId is never trusted on its
  // own, and role (not mere membership) is required, matching the owner's
  // "an officer's personal wallet pays" framing.
  let orgAuthority = null;
  if (licenseeType === "org") {
    orgAuthority = _verifyOrgPurchaseAuthority(db, licenseeOrgId, buyerId);
    if (!orgAuthority.ok) return orgAuthority;
  }

  const artifact = db.prepare(
    "SELECT * FROM creative_artifacts WHERE id = ? AND marketplace_status = 'active'"
  ).get(artifactId);

  if (!artifact) return { ok: false, error: "artifact_not_found_or_inactive" };
  const musicDenied = alternativeMusicDenial(artifact);
  if (musicDenied) return musicDenied;
  if (artifact.creator_id === buyerId) return { ok: false, error: "cannot_buy_own_artifact" };

  // CI-17 material licence, re-verified at purchase on every rail
  // (record-only and settlement alike): provenance/licence fields come
  // from the server-held listing row, and the hash they are verified
  // against is computed from the server-held content — the file at the
  // row's file_path or the DTU behind a dtu:// path — never from a
  // hash in the request body or license_json. A listing whose bytes
  // were swapped after publish, or whose owned claim was copied onto
  // different bytes, is refused here even if it was listed earlier.
  {
    let lic = {};
    try { lic = JSON.parse(artifact.license_json || "{}"); } catch { lic = {}; }
    let tags = [];
    try {
      const parsed = JSON.parse(artifact.tags_json || "[]");
      if (Array.isArray(parsed)) tags = parsed;
    } catch { tags = []; }
    // Stored licence fields are whitelisted again at purchase: a forged
    // license_json carrying substitute glb_b64/filePath/content is
    // stripped, and only the server-held file/DTU behind the listing
    // row is hashed, bound to the hash recorded at publish.
    const gateArtifact = {
      meta: { ..._whitelistLicenseFields(lic), kind: artifact.type, file: artifact.file_path, tags },
      data: { kind: artifact.type, tags },
    };
    const typeCapBytes = ARTIFACT_TYPES[artifact.type]
      ? ARTIFACT_TYPES[artifact.type].maxSizeMB * 1024 * 1024 : undefined;
    const preDenied = marketplaceLicenseDenial(gateArtifact, {
      db, sellerId: artifact.creator_id, _actual: null,
    });
    const hasClaim = !!(gateArtifact.meta.gen3dProvenanceId
      || gateArtifact.meta.provenanceId || lic.serverContentHash);
    if (preDenied && !hasClaim) return preDenied;
    const resolved = _resolveActualContent(db, artifact.file_path, {
      sellerId: artifact.creator_id, maxBytes: typeCapBytes,
    });
    if (resolved.ownerMismatch) return { ok: false, error: "dtu_not_owned", status: 403 };
    const denied = marketplaceLicenseDenial(gateArtifact, {
      db, serverArtifact: resolved.serverArtifact,
      sellerId: artifact.creator_id,
      expectedHash: typeof lic.serverContentHash === "string" ? lic.serverContentHash : null,
      filePath: resolved.filePath, contentBytes: resolved.contentBytes,
      _actual: resolved.actual, maxBytes: typeCapBytes,
    });
    if (denied) return denied;
  }

  // ── Resolve tier + price ────────────────────────────────────────────
  // Buyers pick which right they want at purchase time (download vs
  // usage vs commercial vs exclusive vs stems/source). If the listing
  // has per-tier prices, we look up that tier's price. Otherwise the
  // legacy single `price` applies and we map the listing's license_type
  // to a reasonable default tier.
  let tierPrices = null;
  try {
    if (artifact.tier_prices_json) tierPrices = JSON.parse(artifact.tier_prices_json);
  } catch { tierPrices = null; }

  const tierKey = _tierKeyForType(artifact.type);
  let resolvedTier = tier || null;
  let tierPrice = null;

  if (tierPrices && Object.keys(tierPrices).length > 0) {
    // Per-tier priced listing — buyer MUST pick a tier.
    if (!resolvedTier) {
      return {
        ok: false,
        error: "tier_required",
        message: "This listing offers per-tier pricing — specify which tier you want to buy.",
        availableTiers: Object.keys(tierPrices),
      };
    }
    if (!(resolvedTier in tierPrices)) {
      return {
        ok: false,
        error: "unknown_tier",
        availableTiers: Object.keys(tierPrices),
      };
    }
    if (tierKey && !getLicenseTier(tierKey, resolvedTier)) {
      return { ok: false, error: "invalid_tier_for_content_type", contentType: artifact.type, tier: resolvedTier };
    }
    tierPrice = tierPrices[resolvedTier];
    if (typeof tierPrice !== "number" || tierPrice < 0) {
      return { ok: false, error: "invalid_tier_price" };
    }
  } else {
    // Legacy single-price listing.
    resolvedTier = resolvedTier || artifact.license_type || "standard";
    tierPrice = artifact.price;
  }

  // Check buyer hasn't already purchased THIS SPECIFIC TIER. Same
  // buyer can still upgrade from e.g. `download` to `commercial` by
  // buying the higher tier separately (the rights-enforcement layer
  // already handles hierarchical access).
  const existingLicense = db.prepare(
    "SELECT id, license_type FROM creative_usage_licenses WHERE artifact_id = ? AND licensee_id = ? AND status = 'active' AND license_type = ?"
  ).get(artifactId, buyerId, resolvedTier);
  if (existingLicense) return { ok: false, error: "already_licensed", tier: resolvedTier };

  // For an org-scoped purchase, also block a duplicate grant to the SAME
  // org at the same tier (regardless of which officer buys it) — otherwise
  // every officer could separately pay for the same org-wide access.
  if (licenseeType === "org") {
    const existingOrgLicense = db.prepare(
      "SELECT id FROM creative_usage_licenses WHERE artifact_id = ? AND licensee_type = 'org' AND licensee_org_id = ? AND status = 'active' AND license_type = ?"
    ).get(artifactId, licenseeOrgId, resolvedTier);
    if (existingOrgLicense) return { ok: false, error: "org_already_licensed", tier: resolvedTier };
  }

  // Exclusive is still a one-holder-ever constraint
  if (resolvedTier === "exclusive" || artifact.license_type === "exclusive") {
    const exclusiveHolder = db.prepare(
      "SELECT id FROM creative_usage_licenses WHERE artifact_id = ? AND license_type = 'exclusive' AND status = 'active'"
    ).get(artifactId);
    if (exclusiveHolder) return { ok: false, error: "exclusive_license_already_held" };
  }

  // Wash trade prevention
  const washCheck = checkWashTrade(db, buyerId, artifact.creator_id, artifactId);
  if (!washCheck.ok) return washCheck;

  const price = tierPrice;
  if (typeof price !== "number" || !Number.isFinite(price) || price < 0) {
    return { ok: false, error: "invalid_price" };
  }

  // CI-04 storefront record-only guard: cf.econ.stores on + money off =>
  // record licence intent + labelled cascade estimate, move NO coin.
  // (CI-17 licence re-verification already ran above, on every rail.)
  // Flag off: legacy behaviour below is unchanged (money_off refusal for
  // paid, invalid_price for price-0 on this settlement path).
  if (storesEnabled() && !moneyLive()) {
    return recordOnlyPurchase(db, {
      buyerId, creatorId: artifact.creator_id, artifactId,
      tier: resolvedTier, price,
    });
  }
  if (!price) return { ok: false, error: "invalid_price" };

  // Money-off hard gate (money-gate.js): this rail settles directly via
  // recordTransactionBatch, so it gates here, before balance/settlement.
  const moneyGate = assertPaidPurchaseAllowed(price);
  if (!moneyGate.ok) return moneyGate;

  // Validate buyer has sufficient balance before proceeding
  const balanceCheck = validateBalance(db, buyerId, price);
  if (!balanceCheck.ok) return balanceCheck;

  const purchaseId = uid("cap");

  // Calculate fees
  const platformFee = Math.round(price * CREATIVE_MARKETPLACE.PLATFORM_FEE_RATE * 100) / 100;
  const marketplaceFee = Math.round(price * CREATIVE_MARKETPLACE.MARKETPLACE_FEE_RATE * 100) / 100;
  const totalFees = Math.round((platformFee + marketplaceFee) * 100) / 100;
  const remainingAfterFees = Math.round((price - totalFees) * 100) / 100;

  // Calculate cascade payments for derivatives
  let cascadePayments = [];
  let totalCascade = 0;

  // Seller protection: royalties never exceed 30% of sale price
  // Seller always keeps at least 64% (100% - 6% fees - 30% max royalties)
  const MAX_ROYALTY_RATE = 0.30;
  const maxRoyaltyPool = Math.round(price * MAX_ROYALTY_RATE * 100) / 100;

  // Cascade source: rail-B's own creative_artifact_derivatives, OR — cross-rail
  // bridge — a DTU-backed asset's royalty_lineage ancestors (Increment 1's
  // registerCitation remix lineage), so a remixed asset sold on THIS rail
  // genuinely pays the remix-parent via the SAME canonical cascade (30% cap,
  // halving). Mutually exclusive (is_derivative -> derivatives table; a
  // non-derivative DTU-backed asset -> royalty_lineage); never both, no double-pay.
  let rawCascade = [];
  if (artifact.is_derivative) {
    rawCascade = calculateCascadePayments(db, artifactId, remainingAfterFees);
  } else {
    const dtuId = _dtuIdFromArtifact(artifact);
    if (dtuId) rawCascade = _lineageCascadePayments(db, dtuId, remainingAfterFees);
  }
  if (rawCascade.length > 0) {
    // Anti-gaming: filter out self-citing (creator earning royalties on their own chain)
    cascadePayments = rawCascade.filter(p => p.recipientId !== artifact.creator_id && p.recipientId !== buyerId);

    // Apply 30% cap — trim payments from deepest generation first
    cascadePayments.sort((a, b) => a.generation - b.generation); // pay closest ancestors first
    let capped = 0;
    cascadePayments = cascadePayments.filter(p => {
      if (capped + p.amount > maxRoyaltyPool) {
        const remaining = Math.round((maxRoyaltyPool - capped) * 100) / 100;
        if (remaining >= 0.01) {
          p.amount = remaining;
          capped += remaining;
          return true;
        }
        return false; // drop this payment
      }
      capped += p.amount;
      return true;
    });

    totalCascade = Math.round(cascadePayments.reduce((sum, p) => sum + p.amount, 0) * 100) / 100;
  }

  // Concord 30/70 split for emergent-created content
  const concordSplit = calculateConcordSplit(db, artifact, remainingAfterFees);
  let concordDeduction = 0;
  if (concordSplit) {
    // Concord split also counts against the 30% cap
    const concordAllowance = Math.round((maxRoyaltyPool - totalCascade) * 100) / 100;
    if (concordAllowance > 0) {
      concordDeduction = Math.min(concordSplit.totalConcordRoyalty, concordAllowance);
      // Proportionally adjust passthrough payments if capped
      const ratio = concordDeduction / (concordSplit.totalConcordRoyalty || 1);
      for (const pp of concordSplit.passthroughPayments) {
        cascadePayments.push({
          recipientId: pp.recipientId,
          recipientArtifactId: pp.contentId,
          amount: Math.round(pp.amount * ratio * 100) / 100,
          generation: 0,
          rate: 0.21,
          reason: "concord_passthrough",
        });
      }
      totalCascade = Math.round((totalCascade + concordDeduction) * 100) / 100;
    }
  }

  const creatorEarnings = Math.round((remainingAfterFees - totalCascade) * 100) / 100;

  // Execute atomically
  const doPurchase = db.transaction(() => {
    // Re-check balance inside transaction to prevent race conditions
    const txBalanceCheck = validateBalance(db, buyerId, price);
    if (!txBalanceCheck.ok) throw new Error(`insufficient_balance:${txBalanceCheck.balance}:${price}`);

    // Re-verify org purchase authority inside the transaction too — same
    // race-condition-guard shape as the balance/exclusive re-checks below.
    // world-organizations.js is now DB-backed (world_organizations +
    // org_members), but better-sqlite3 is synchronous and this whole
    // callback runs inside one `db.transaction()`, so there's still no
    // interleaving within it; this re-check exists so the membership
    // verification and the license-row insert are unmistakably one atomic
    // unit, not a check followed by a separate un-atomic write.
    if (licenseeType === "org") {
      const txOrgAuthority = _verifyOrgPurchaseAuthority(db, licenseeOrgId, buyerId);
      if (!txOrgAuthority.ok) throw new Error(`org_authority_lost:${txOrgAuthority.error}`);
    }

    // Re-check exclusive availability inside transaction (race condition guard)
    // Two users clicking "Buy" at the same millisecond: second one gets "already sold"
    if (artifact.license_type === "exclusive") {
      const exclusiveHeld = db.prepare(
        "SELECT id FROM creative_usage_licenses WHERE artifact_id = ? AND license_type = 'exclusive' AND status = 'active'"
      ).get(artifactId);
      if (exclusiveHeld) throw new Error("exclusive_already_sold");
    }

    const batchId = generateTxId();
    const now = nowISO();
    const entries = [];

    // 1. Buyer pays platform
    entries.push({
      id: generateTxId(),
      type: "MARKETPLACE_PURCHASE",
      from: buyerId,
      // Direct buyer->creator debit (canonical two-row pattern, mirrors
      // transfer.js) — NOT buyer->platform. The old platform-intermediated
      // topology did not conserve under CREDIT_ROW_PREDICATE: the platform's
      // incoming credit was excluded while its outgoing rows counted as
      // debits, so the platform read negative and the creator's earnings were
      // invisible. Fees + royalties are now their own from:null credit rows.
      to: artifact.creator_id,
      amount: price,
      fee: totalFees,
      net: remainingAfterFees,
      status: "complete",
      refId: `creative:${purchaseId}`,
      metadata: {
        batchId, role: "creative_purchase", artifactId, purchaseId,
        // Auditability: an org-scoped purchase is still paid by buyerId's
        // own wallet (unchanged debit above) — this just records, honestly,
        // that it was made on behalf of an org.
        licenseeType, licenseeOrgId: licenseeType === "org" ? licenseeOrgId : null,
      },
      requestId, ip,
    });

    // 2. Creator credit — from:null credit-half of the two-row pattern, so
    // CREDIT_ROW_PREDICATE counts it and the creator's earnings are VISIBLE.
    entries.push({
      id: generateTxId(),
      type: "MARKETPLACE_PURCHASE",
      from: null,
      to: artifact.creator_id,
      amount: creatorEarnings,
      fee: 0,
      net: creatorEarnings,
      status: "complete",
      refId: `creative_seller:${purchaseId}`,
      metadata: {
        batchId, role: "creative_seller_credit", artifactId, purchaseId,
        grossPrice: price, fees: totalFees, cascadePaid: totalCascade,
      },
      requestId, ip,
    });

    // 2b. Platform fee credit (6% = 2% coin fee + 4% marketplace).
    // from:null credit — the platform's ONLY take now that the buyer pays the
    // creator directly. This is what conserves the sale to the penny.
    if (totalFees > 0) {
      entries.push({
        id: generateTxId(),
        type: "FEE",
        from: null,
        to: PLATFORM_ACCOUNT_ID,
        amount: totalFees,
        fee: 0,
        net: totalFees,
        status: "complete",
        refId: `creative_fee:${purchaseId}`,
        metadata: { batchId, role: "creative_platform_fee", artifactId, purchaseId, platformFee, marketplaceFee },
        requestId, ip,
      });
    }

    // 3. Cascade royalty payments.
    // Type MUST be "ROYALTY_PAYOUT" — economy_ledger CHECK constraint
    // (migration 002) only accepts the canonical enum. The previous
    // "ROYALTY" value silently failed every cascade write at the CHECK
    // boundary; auditors can still distinguish creative-marketplace
    // royalties via metadata.role = "creative_royalty_cascade".
    for (const payment of cascadePayments) {
      entries.push({
        id: generateTxId(),
        type: "ROYALTY_PAYOUT",
        from: null,
        to: payment.recipientId,
        amount: payment.amount,
        fee: 0,
        net: payment.amount,
        status: "complete",
        refId: `creative_royalty:${purchaseId}:${payment.recipientArtifactId}`,
        metadata: {
          batchId, role: "creative_royalty_cascade",
          artifactId, purchaseId,
          generation: payment.generation,
          rate: payment.rate,
          recipientArtifactId: payment.recipientArtifactId,
        },
        requestId, ip,
      });
    }

    // 3b. Concord keeps (9% of sale for emergent-created content).
    // Same canonical enum requirement; auditors distinguish via
    // metadata.role = "concord_keeps".
    if (concordSplit && concordSplit.concordKeeps > 0) {
      entries.push({
        id: generateTxId(),
        type: "ROYALTY_PAYOUT",
        from: null,
        to: "__CONCORD__",
        amount: concordSplit.concordKeeps,
        fee: 0,
        net: concordSplit.concordKeeps,
        status: "complete",
        refId: `concord_royalty:${purchaseId}`,
        metadata: {
          batchId, role: "concord_keeps",
          artifactId, purchaseId,
          totalConcordRoyalty: concordSplit.totalConcordRoyalty,
          passthroughToCreators: concordSplit.passthroughPayments.reduce((s, p) => s + p.amount, 0),
        },
        requestId, ip,
      });
    }

    const results = recordTransactionBatch(db, entries);

    // 4. Record cascade in immutable ledger
    for (const payment of cascadePayments) {
      db.prepare(`
        INSERT INTO creative_royalty_cascade_ledger (
          id, triggering_purchase_id, triggering_artifact_id,
          recipient_id, recipient_artifact_id,
          generation, rate, amount,
          federation_tier, regional, national, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        uid("crcl"), purchaseId, artifactId,
        payment.recipientId, payment.recipientArtifactId,
        payment.generation, payment.rate, payment.amount,
        artifact.federation_tier,
        artifact.location_regional, artifact.location_national,
        now,
      );
    }

    // 5. Grant usage license — for the specific tier the buyer purchased.
    //    We write to BOTH license tables so every downstream checker
    //    (creative-marketplace derivative gate AND rights-enforcement
    //    checkAccess / downloadGuard / streamingGuard) sees the
    //    entitlement, regardless of which one it queries.
    //    licensee_id is ALWAYS the purchasing user (buyerId) — even for an
    //    org-scoped grant, so the row honestly records WHO paid; the org
    //    grant is layered on top via licensee_type/licensee_org_id, and
    //    hasArtifactAccess() is what widens access to every real org member.
    db.prepare(`
      INSERT INTO creative_usage_licenses (
        id, artifact_id, licensee_id, license_type,
        status, purchase_price, purchase_id, granted_at,
        licensee_type, licensee_org_id
      ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)
    `).run(
      uid("cul"), artifactId, buyerId, resolvedTier, price, purchaseId, now,
      licenseeType, licenseeType === "org" ? licenseeOrgId : null,
    );

    // Mirror into dtu_licenses (the rights-enforcement table). Using the
    // creative_artifact id as dtu_id here — they are the same identity
    // in the DTU lattice. content_type is normalized to lowercase to
    // match the TIER_HIERARCHY map in rights-enforcement.js.
    // NOTE: dtu_licenses has no org concept (schema is per-user only) — it
    // deliberately mirrors ONLY the purchasing buyerId, same as a personal
    // purchase. Org-wide access is resolved dynamically at check-time via
    // hasArtifactAccess() against the LIVE org roster (creative_usage_licenses
    // is authoritative for org grants); replicating a static row per current
    // member here would go stale the moment the roster changes.
    try {
      grantDtuLicense(db, {
        dtuId: artifactId,
        userId: buyerId,
        contentType: String(artifact.type || "").toLowerCase(),
        licenseTier: resolvedTier,
        txId: purchaseId,
        expiresAt: null,
      });
    } catch (e) {
      // Don't roll back the purchase if the mirror write fails —
      // creative_usage_licenses is still authoritative for this flow.
      console.error("[economy] grantDtuLicense mirror failed:", e?.message);
    }

    // 6. Update artifact stats + auto-delist exclusive items
    if (artifact.license_type === "exclusive") {
      db.prepare(`
        UPDATE creative_artifacts
        SET purchase_count = purchase_count + 1, marketplace_status = 'delisted', updated_at = ?
        WHERE id = ?
      `).run(now, artifactId);
    } else {
      db.prepare(`
        UPDATE creative_artifacts
        SET purchase_count = purchase_count + 1, updated_at = ?
        WHERE id = ?
      `).run(now, artifactId);
    }

    // 7. Distribute fees through 80/10/10 split
    distributeFee(db, {
      feeAmount: totalFees,
      sourceTxId: batchId,
      refId: `creative_fee:${purchaseId}`,
      requestId, ip,
    });

    return { batchId, results };
  });

  try {
    const { batchId } = doPurchase();

    economyAudit(db, {
      action: "creative_artifact_purchase",
      userId: buyerId,
      amount: price,
      txId: batchId,
      details: {
        purchaseId, artifactId,
        sellerId: artifact.creator_id,
        fees: totalFees,
        creatorEarnings,
        cascadeTotal: totalCascade,
        cascadePayments: cascadePayments.length,
      },
      requestId, ip,
    });

    return {
      ok: true,
      purchaseId,
      artifactId,
      buyerId,
      sellerId: artifact.creator_id,
      price,
      fees: totalFees,
      creatorEarnings,
      cascade: {
        total: totalCascade,
        payments: cascadePayments,
      },
      licenseeType,
      licenseeOrgId: licenseeType === "org" ? licenseeOrgId : null,
      batchId,
    };
  } catch (err) {
    // Surface specific race-condition errors to callers
    if (err.message?.startsWith("insufficient_balance:")) {
      return { ok: false, error: "insufficient_balance" };
    }
    if (err.message === "exclusive_already_sold") {
      return { ok: false, error: "exclusive_license_already_held" };
    }
    if (err.message?.startsWith("org_authority_lost:")) {
      return { ok: false, error: err.message.split(":")[1] || "org_authority_lost" };
    }
    console.error("[economy] purchase_failed:", err.message);
    return { ok: false, error: "purchase_failed" };
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// WASH TRADE PREVENTION
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Block wash trading patterns between buyer-seller pairs.
 *
 * 1. Ping-pong: Same artifact sold back and forth within 30 days → reject
 * 2. Excessive pair trading: >3 transactions between same pair in 7 days → reject
 */
function checkWashTrade(db, buyerId, sellerId, artifactId) {
  // Ping-pong: has buyer previously sold this exact artifact TO the seller?
  const pingPong = db.prepare(`
    SELECT COUNT(*) AS c FROM economy_ledger
    WHERE type = 'MARKETPLACE_PURCHASE'
      AND from_user_id = ?
      AND to_user_id = ?
      AND metadata_json LIKE ?
      AND created_at > datetime('now', '-30 days')
  `).get(sellerId, buyerId, `%"artifactId":"${artifactId}"%`)?.c || 0;

  if (pingPong > 0) {
    return {
      ok: false,
      error: "wash_trade_detected",
      detail: "This artifact was recently traded between these accounts.",
    };
  }

  // Excessive pair trading: >3 transactions between same pair in 7 days
  const pairCount = db.prepare(`
    SELECT COUNT(*) AS c FROM economy_ledger
    WHERE type = 'MARKETPLACE_PURCHASE'
      AND (
        (from_user_id = ? AND to_user_id = ?)
        OR (from_user_id = ? AND to_user_id = ?)
      )
      AND created_at > datetime('now', '-7 days')
  `).get(buyerId, sellerId, sellerId, buyerId)?.c || 0;

  if (pairCount > 3) {
    return {
      ok: false,
      error: "excessive_pair_trading",
      detail: "Too many transactions between this buyer-seller pair in the last 7 days.",
    };
  }

  return { ok: true };
}

// ═══════════════════════════════════════════════════════════════════════════
// CONCORD 30/70 ROYALTY SPLIT (Emergent-Created Content)
// ═══════════════════════════════════════════════════════════════════════════

/**
 * When a Concord emergent creates a DTU that gets sold:
 * - Concord receives 30% royalty on the sale (from seller's share)
 * - 70% of that (21% of sale) flows to human creators whose work was cited
 * - Concord keeps 30% of that (9% of sale)
 *
 * This is the mechanism that pays creators for feeding the emergents.
 *
 * @param {object} db
 * @param {object} artifact - the artifact being sold
 * @param {number} remainingAfterFees - price minus platform/marketplace fees
 * @returns {{ concordKeeps: number, passthroughPayments: Array, totalConcordRoyalty: number }}
 */
function calculateConcordSplit(db, artifact, remainingAfterFees) {
  const CONCORD_ROYALTY_RATE = 0.30;
  const CONCORD_PASSTHROUGH_RATE = 0.70;

  // Check if creator is an emergent/system entity
  const creatorId = artifact.creator_id || "";
  const isEmergent = creatorId.startsWith("ent_") || creatorId.startsWith("__") || creatorId === "__CONCORD__";

  if (!isEmergent) return null; // Not emergent-created, skip

  const concordRoyalty = Math.round(remainingAfterFees * CONCORD_ROYALTY_RATE * 100) / 100;
  const passthroughTotal = Math.round(concordRoyalty * CONCORD_PASSTHROUGH_RATE * 100) / 100;
  const concordKeeps = Math.round((concordRoyalty - passthroughTotal) * 100) / 100;

  // Find cited human creators from lineage
  const citations = db.prepare(`
    SELECT parent_id, parent_creator FROM royalty_lineage
    WHERE child_id = ? AND parent_creator NOT LIKE 'ent_%' AND parent_creator != '__CONCORD__' AND parent_creator != 'system'
  `).all(artifact.dtu_id || artifact.id);

  if (citations.length === 0) {
    // Emergent with no human citations — Concord keeps full 30%
    return {
      concordKeeps: concordRoyalty,
      passthroughPayments: [],
      totalConcordRoyalty: concordRoyalty,
    };
  }

  // Distribute passthrough proportionally among cited human creators
  const perCreator = Math.round((passthroughTotal / citations.length) * 100) / 100;
  const passthroughPayments = citations.map(c => ({
    recipientId: c.parent_creator,
    contentId: c.parent_id,
    amount: perCreator,
    reason: "concord_passthrough",
  }));

  // Adjust rounding: give any remaining cents to first creator
  const distributed = passthroughPayments.reduce((s, p) => s + p.amount, 0);
  const rounding = Math.round((passthroughTotal - distributed) * 100) / 100;
  if (rounding > 0 && passthroughPayments.length > 0) {
    passthroughPayments[0].amount = Math.round((passthroughPayments[0].amount + rounding) * 100) / 100;
  }

  return {
    concordKeeps,
    passthroughPayments,
    totalConcordRoyalty: concordRoyalty,
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// ROYALTY CASCADE CALCULATION
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Cross-rail bridge helpers — a marketplace artifact whose file_path is a
 * `dtu://<id>` reference (Increment 1 building blueprints + other DTU-backed
 * assets listed via list-on-marketplace) resolves its ancestors from the
 * canonical `royalty_lineage` table (populated by registerCitation on remix),
 * NOT from creative_artifact_derivatives. This is what makes a remixed asset
 * sold on this rail actually pay the remix-parent per the owner's model.
 */
function _dtuIdFromArtifact(artifact) {
  const fp = artifact?.file_path || "";
  return fp.startsWith("dtu://") ? fp.slice("dtu://".length) : null;
}

/**
 * royalty_lineage-sourced cascade payments, shaped identically to
 * calculateCascadePayments so both flow through the same filter/cap/ledger
 * path. Rate is the canonical generational rate from getAncestorChain; amount
 * is rate × remainingAfterFees (the 30% cap is applied by the caller). Never
 * throws — a missing royalty_lineage table (minimal builds) yields no payments.
 */
function _lineageCascadePayments(db, dtuId, remainingAfterFees) {
  let ancestors = [];
  try { ancestors = getAncestorChain(db, dtuId); } catch { return []; }
  const payments = [];
  for (const a of ancestors) {
    const amount = Math.round(remainingAfterFees * a.rate * 100) / 100;
    if (amount >= 0.01) {
      payments.push({
        recipientId: a.creatorId,
        recipientArtifactId: a.contentId,
        amount,
        generation: a.generation,
        rate: a.rate,
      });
    }
  }
  return payments;
}

/**
 * Calculate cascade payments for all ancestors of a derivative artifact.
 * Walks up the lineage tree, halving royalty rate each generation.
 */
function calculateCascadePayments(db, artifactId, remainingAfterFees) {
  const payments = [];
  const visited = new Set();

  // Get all direct parents
  const parents = db.prepare(
    "SELECT parent_artifact_id, derivative_type FROM creative_artifact_derivatives WHERE child_artifact_id = ?"
  ).all(artifactId);

  for (const parent of parents) {
    walkAncestors(db, parent.parent_artifact_id, 0, remainingAfterFees, payments, visited);
  }

  return payments;
}

/**
 * Recursively walk up the lineage tree, calculating royalties for each ancestor.
 */
function walkAncestors(db, currentArtifactId, generation, remainingAfterFees, payments, visited) {
  if (generation > CREATIVE_MARKETPLACE.MAX_CASCADE_DEPTH) return;
  if (visited.has(currentArtifactId)) return;
  visited.add(currentArtifactId);

  const current = db.prepare(
    "SELECT id, creator_id, is_derivative FROM creative_artifacts WHERE id = ?"
  ).get(currentArtifactId);

  if (!current) return;

  const royaltyRate = Math.max(
    CREATIVE_MARKETPLACE.INITIAL_ROYALTY_RATE / Math.pow(CREATIVE_MARKETPLACE.ROYALTY_HALVING, generation),
    CREATIVE_MARKETPLACE.ROYALTY_FLOOR,
  );
  const royaltyAmount = Math.round(remainingAfterFees * royaltyRate * 100) / 100;

  if (royaltyAmount >= 0.01) {
    payments.push({
      recipientId: current.creator_id,
      recipientArtifactId: current.id,
      amount: royaltyAmount,
      generation,
      rate: royaltyRate,
    });
  }

  // If this ancestor is also a derivative, walk further up
  if (current.is_derivative) {
    const grandparents = db.prepare(
      "SELECT parent_artifact_id FROM creative_artifact_derivatives WHERE child_artifact_id = ?"
    ).all(current.id);

    for (const gp of grandparents) {
      walkAncestors(db, gp.parent_artifact_id, generation + 1, remainingAfterFees, payments, visited);
    }
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// ARTIFACT QUERIES
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Get a single artifact by ID.
 */
export function getArtifact(db, artifactId) {
  const row = db.prepare("SELECT * FROM creative_artifacts WHERE id = ?").get(artifactId);
  if (!row) return null;
  return formatArtifact(row);
}

/**
 * Search/browse creative artifacts on the marketplace.
 */
export function searchArtifacts(db, {
  type, types, genre, creatorId, federationTier, locationRegional, locationNational,
  minPrice, maxPrice, minRating, status = "active",
  sortBy = "newest", limit = 50, offset = 0,
} = {}) {
  let sql = "SELECT * FROM creative_artifacts WHERE 1=1";
  const params = [];

  if (status) { sql += " AND marketplace_status = ?"; params.push(status); }
  // Single-type filter (legacy) or multi-type filter via comma-separated
  // string / array. Both cohabit so existing callers don't break.
  if (type && !types) { sql += " AND type = ?"; params.push(type); }
  if (types) {
    const list = Array.isArray(types)
      ? types
      : String(types).split(",").map((s) => s.trim()).filter(Boolean);
    if (list.length > 0) {
      sql += ` AND type IN (${list.map(() => "?").join(",")})`;
      params.push(...list);
    }
  }
  if (genre) { sql += " AND genre = ?"; params.push(genre); }
  if (creatorId) { sql += " AND creator_id = ?"; params.push(creatorId); }
  if (federationTier) { sql += " AND federation_tier = ?"; params.push(federationTier); }
  if (locationRegional) { sql += " AND location_regional = ?"; params.push(locationRegional); }
  if (locationNational) { sql += " AND location_national = ?"; params.push(locationNational); }
  if (minPrice != null) { sql += " AND price >= ?"; params.push(minPrice); }
  if (maxPrice != null) { sql += " AND price <= ?"; params.push(maxPrice); }
  if (minRating != null) { sql += " AND rating >= ?"; params.push(minRating); }

  const countSql = sql.replace("SELECT *", "SELECT COUNT(*) as c");
  const total = db.prepare(countSql).get(...params)?.c || 0;

  const orderMap = {
    newest: "created_at DESC",
    oldest: "created_at ASC",
    most_sold: "purchase_count DESC",
    highest_rated: "rating DESC",
    most_derivatives: "derivative_count DESC",
    price_low: "price ASC",
    price_high: "price DESC",
  };
  sql += ` ORDER BY ${orderMap[sortBy] || "created_at DESC"} LIMIT ? OFFSET ?`;
  params.push(limit, offset);

  const items = db.prepare(sql).all(...params).map(formatArtifact);
  return { items, total, limit, offset };
}

/**
 * Discover local artists in a region.
 */
export function discoverLocalArtists(db, { userId, artifactType, genre, sortBy = "trending", limit = 20 }) {
  const user = db.prepare("SELECT declared_regional FROM users WHERE id = ?").get(userId);
  if (!user?.declared_regional) return { ok: false, error: "user_has_no_declared_region" };

  let sql = `
    SELECT
      u.id as artist_id,
      u.username as display_name,
      u.declared_regional,
      COUNT(DISTINCT a.id) as total_artifacts,
      COALESCE(SUM(a.purchase_count), 0) as total_sales,
      COALESCE(AVG(CASE WHEN a.rating > 0 THEN a.rating END), 0) as avg_rating,
      COALESCE(SUM(a.derivative_count), 0) as total_derivatives
    FROM users u
    JOIN creative_artifacts a ON a.creator_id = u.id
    WHERE u.declared_regional = ?
      AND a.federation_tier IN ('regional', 'national', 'global')
      AND a.marketplace_status = 'active'
  `;
  const params = [user.declared_regional];

  if (artifactType) { sql += " AND a.type = ?"; params.push(artifactType); }
  if (genre) { sql += " AND a.genre = ?"; params.push(genre); }

  sql += " GROUP BY u.id";

  const sortMap = {
    trending: "total_sales DESC",
    newest: "MAX(a.created_at) DESC",
    most_sold: "total_sales DESC",
    highest_rated: "avg_rating DESC",
  };
  sql += ` ORDER BY ${sortMap[sortBy] || "total_sales DESC"} LIMIT ?`;
  params.push(limit);

  const artists = db.prepare(sql).all(...params);
  return { ok: true, artists, region: user.declared_regional };
}

/**
 * Browse artifacts from a specific region (e.g., leaderboard winner region).
 */
export function browseRegionArt(db, { regionalId, artifactType, sortBy = "most_sold", limit = 50 }) {
  let sql = `
    SELECT a.*, u.username as artist_name, u.declared_regional
    FROM creative_artifacts a
    JOIN users u ON a.creator_id = u.id
    WHERE u.declared_regional = ?
      AND a.marketplace_status = 'active'
      AND a.dedup_verified = 1
  `;
  const params = [regionalId];

  if (artifactType) { sql += " AND a.type = ?"; params.push(artifactType); }

  const sortMap = {
    most_sold: "a.purchase_count DESC",
    newest: "a.created_at DESC",
    highest_rated: "a.rating DESC",
    most_derivatives: "a.derivative_count DESC",
  };
  sql += ` ORDER BY ${sortMap[sortBy] || "a.purchase_count DESC"} LIMIT ?`;
  params.push(limit);

  const items = db.prepare(sql).all(...params).map(formatArtifact);
  return { ok: true, items, regionalId };
}

// ═══════════════════════════════════════════════════════════════════════════
// DERIVATIVE TREE
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Get the full derivative tree for an artifact.
 * Returns both ancestors (parents up) and descendants (children down).
 */
export function getDerivativeTree(db, artifactId) {
  const artifact = db.prepare("SELECT * FROM creative_artifacts WHERE id = ?").get(artifactId);
  if (!artifact) return { ok: false, error: "artifact_not_found" };

  // Ancestors (walk up)
  const ancestors = [];
  const ancestorVisited = new Set();
  walkUp(db, artifactId, 0, ancestors, ancestorVisited);

  // Descendants (walk down)
  const descendants = [];
  const descendantVisited = new Set();
  walkDown(db, artifactId, 0, descendants, descendantVisited);

  return {
    ok: true,
    artifactId,
    ancestors,
    descendants,
    lineageDepth: artifact.lineage_depth,
  };
}

function walkUp(db, currentId, generation, results, visited) {
  if (visited.has(currentId)) return;
  visited.add(currentId);

  const parents = db.prepare(`
    SELECT cad.parent_artifact_id, cad.derivative_type, cad.generation,
           ca.creator_id, ca.title, ca.type
    FROM creative_artifact_derivatives cad
    JOIN creative_artifacts ca ON ca.id = cad.parent_artifact_id
    WHERE cad.child_artifact_id = ?
  `).all(currentId);

  for (const p of parents) {
    results.push({
      artifactId: p.parent_artifact_id,
      creatorId: p.creator_id,
      title: p.title,
      type: p.type,
      derivativeType: p.derivative_type,
      generation: generation + 1,
    });
    walkUp(db, p.parent_artifact_id, generation + 1, results, visited);
  }
}

function walkDown(db, currentId, generation, results, visited) {
  if (visited.has(currentId)) return;
  visited.add(currentId);

  const children = db.prepare(`
    SELECT cad.child_artifact_id, cad.derivative_type,
           ca.creator_id, ca.title, ca.type
    FROM creative_artifact_derivatives cad
    JOIN creative_artifacts ca ON ca.id = cad.child_artifact_id
    WHERE cad.parent_artifact_id = ?
  `).all(currentId);

  for (const c of children) {
    results.push({
      artifactId: c.child_artifact_id,
      creatorId: c.creator_id,
      title: c.title,
      type: c.type,
      derivativeType: c.derivative_type,
      generation: generation + 1,
    });
    walkDown(db, c.child_artifact_id, generation + 1, results, visited);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// RATINGS
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Rate an artifact. Only buyers who have a usage license can rate.
 */
export function rateArtifact(db, { artifactId, raterId, rating, review }) {
  if (!artifactId) return { ok: false, error: "missing_artifact_id" };
  if (!raterId) return { ok: false, error: "missing_rater_id" };
  if (!rating || rating < 1 || rating > 5) return { ok: false, error: "invalid_rating", validRange: "1-5" };

  // Check rater has license (purchased the artifact) — either directly, or
  // via CURRENT membership in an org that holds an org-scoped license (real,
  // live membership check — see hasArtifactAccess above).
  const hasLicense = Boolean(
    db.prepare(
      "SELECT id FROM creative_usage_licenses WHERE artifact_id = ? AND licensee_id = ?"
    ).get(artifactId, raterId)
    || hasArtifactAccess(db, { userId: raterId, artifactId }).hasAccess,
  );

  if (!hasLicense) return { ok: false, error: "must_purchase_before_rating" };

  // Check not already rated
  const existing = db.prepare(
    "SELECT id FROM creative_artifact_ratings WHERE artifact_id = ? AND rater_id = ?"
  ).get(artifactId, raterId);

  if (existing) return { ok: false, error: "already_rated" };

  const now = nowISO();
  db.prepare(`
    INSERT INTO creative_artifact_ratings (id, artifact_id, rater_id, rating, review, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(uid("car"), artifactId, raterId, rating, review || null, now);

  // Update artifact aggregate rating
  const stats = db.prepare(`
    SELECT AVG(rating) as avg_rating, COUNT(*) as count
    FROM creative_artifact_ratings WHERE artifact_id = ?
  `).get(artifactId);

  db.prepare(`
    UPDATE creative_artifacts SET rating = ?, rating_count = ?, updated_at = ? WHERE id = ?
  `).run(Math.round(stats.avg_rating * 100) / 100, stats.count, now, artifactId);

  return { ok: true, artifactId, rating, avgRating: stats.avg_rating, totalRatings: stats.count };
}

// ═══════════════════════════════════════════════════════════════════════════
// PROMOTION THROUGH TIERS
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Check if an artifact is eligible for promotion to the next tier.
 */
export function checkArtifactPromotionEligibility(db, artifactId) {
  const artifact = db.prepare("SELECT * FROM creative_artifacts WHERE id = ?").get(artifactId);
  if (!artifact) return { ok: false, error: "artifact_not_found" };

  const tier = artifact.federation_tier;
  const checks = {};

  if (tier === "regional") {
    const promo = CREATIVE_FEDERATION.regional.promotionToNational;
    checks.minPurchases = { required: promo.minPurchases, actual: artifact.purchase_count, met: artifact.purchase_count >= promo.minPurchases };
    checks.minDerivatives = { required: promo.minDerivatives, actual: artifact.derivative_count, met: artifact.derivative_count >= promo.minDerivatives };
    checks.minRating = { required: promo.minRating, actual: artifact.rating, met: artifact.rating >= promo.minRating };

    const ageHours = (Date.now() - new Date(artifact.created_at).getTime()) / 3600000;
    checks.minAgeHours = { required: promo.minAgeHours, actual: Math.floor(ageHours), met: ageHours >= promo.minAgeHours };
  } else if (tier === "national") {
    const promo = CREATIVE_FEDERATION.national.promotionToGlobal;
    checks.minPurchases = { required: promo.minPurchases, actual: artifact.purchase_count, met: artifact.purchase_count >= promo.minPurchases };
    checks.minDerivatives = { required: promo.minDerivatives, actual: artifact.derivative_count, met: artifact.derivative_count >= promo.minDerivatives };
    checks.minRating = { required: promo.minRating, actual: artifact.rating, met: artifact.rating >= promo.minRating };

    const ageDays = (Date.now() - new Date(artifact.created_at).getTime()) / 86400000;
    checks.minAgeDays = { required: promo.minAgeDays, actual: Math.floor(ageDays), met: ageDays >= promo.minAgeDays };

    // Cross-regional presence check
    const crossRegional = db.prepare(`
      SELECT COUNT(DISTINCT u.declared_regional) as regions
      FROM creative_usage_licenses l
      JOIN users u ON u.id = l.licensee_id
      WHERE l.artifact_id = ?
    `).get(artifactId);
    checks.crossRegionalPresence = {
      required: promo.minCrossRegionalPresence,
      actual: crossRegional?.regions || 0,
      met: (crossRegional?.regions || 0) >= promo.minCrossRegionalPresence,
    };
  } else if (tier === "global") {
    return { ok: true, eligible: false, reason: "already_global", checks: {} };
  }

  const eligible = Object.values(checks).every(c => c.met);
  return { ok: true, artifactId, currentTier: tier, eligible, checks };
}

/**
 * Promote an artifact to the next federation tier.
 */
export function promoteArtifact(db, { artifactId, promotedBy }) {
  const eligibility = checkArtifactPromotionEligibility(db, artifactId);
  if (!eligibility.ok) return eligibility;
  if (!eligibility.eligible) return { ok: false, error: "not_eligible", checks: eligibility.checks };

  const tierMap = { regional: "national", national: "global" };
  const newTier = tierMap[eligibility.currentTier];
  if (!newTier) return { ok: false, error: "cannot_promote_beyond_global" };

  const now = nowISO();
  db.prepare(
    "UPDATE creative_artifacts SET federation_tier = ?, updated_at = ? WHERE id = ?"
  ).run(newTier, now, artifactId);

  return {
    ok: true,
    artifactId,
    previousTier: eligibility.currentTier,
    newTier,
    promotedBy,
    promotedAt: now,
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// CREATIVE XP & QUESTS
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Award creative XP to a user. No coins — XP and badges only.
 */
export function awardCreativeXP(db, { userId, federationTier, regional, national, xpAmount, season }) {
  if (!userId) return { ok: false, error: "missing_user_id" };
  if (!federationTier) return { ok: false, error: "missing_federation_tier" };
  if (!xpAmount || xpAmount <= 0) return { ok: false, error: "invalid_xp_amount" };

  const now = nowISO();

  db.prepare(`
    INSERT INTO creative_xp (user_id, federation_tier, regional, national, total_xp, level, season, updated_at)
    VALUES (?, ?, ?, ?, ?, 1, ?, ?)
    ON CONFLICT (user_id, federation_tier, regional, national, season)
    DO UPDATE SET
      total_xp = total_xp + ?,
      updated_at = ?
  `).run(userId, federationTier, regional || "", national || "", xpAmount, season || "", now, xpAmount, now);

  // Get updated XP and calculate level
  const row = db.prepare(`
    SELECT total_xp FROM creative_xp
    WHERE user_id = ? AND federation_tier = ?
      AND regional = ? AND national = ? AND season = ?
  `).get(userId, federationTier, regional || "", national || "", season || "");

  const totalXP = row?.total_xp || xpAmount;
  const level = calculateCreativeLevel(totalXP);

  db.prepare(`
    UPDATE creative_xp SET level = ?
    WHERE user_id = ? AND federation_tier = ?
      AND regional = ? AND national = ? AND season = ?
  `).run(level, userId, federationTier, regional || "", national || "", season || "");

  return { ok: true, userId, totalXP, level, xpAwarded: xpAmount };
}

/**
 * Complete a creative quest. Awards XP and badge — never coins.
 */
export function completeCreativeQuest(db, { userId, questId, federationTier, regional, national }) {
  if (!userId || !questId || !federationTier) {
    return { ok: false, error: "missing_required_fields" };
  }

  // Find quest definition
  const tierQuests = CREATIVE_QUESTS[federationTier];
  if (!tierQuests) return { ok: false, error: "invalid_federation_tier" };

  const questDef = tierQuests.find(q => q.id === questId);
  if (!questDef) return { ok: false, error: "quest_not_found", questId };

  // Check not already completed
  const existing = db.prepare(
    "SELECT id FROM creative_quest_completions WHERE user_id = ? AND quest_id = ? AND federation_tier = ?"
  ).get(userId, questId, federationTier);

  if (existing) return { ok: false, error: "quest_already_completed" };

  const now = nowISO();

  // Record completion (no coin_awarded field — constitutional invariant)
  db.prepare(`
    INSERT INTO creative_quest_completions (id, user_id, quest_id, federation_tier, regional, national, xp_awarded, badge_awarded, completed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(uid("cqc"), userId, questId, federationTier, regional || null, national || null, questDef.xpReward, questDef.badge, now);

  // Award XP
  awardCreativeXP(db, {
    userId, federationTier, regional, national,
    xpAmount: questDef.xpReward,
  });

  return {
    ok: true,
    userId, questId,
    xpAwarded: questDef.xpReward,
    badgeAwarded: questDef.badge,
    completedAt: now,
  };
}

/**
 * Get creative XP for a user.
 */
export function getCreativeXP(db, { userId, federationTier, regional, national, season }) {
  const row = db.prepare(`
    SELECT * FROM creative_xp
    WHERE user_id = ? AND federation_tier = ?
      AND regional = ? AND national = ? AND season = ?
  `).get(userId, federationTier, regional || "", national || "", season || "");

  if (!row) return { ok: true, userId, totalXP: 0, level: 1 };
  return { ok: true, userId, totalXP: row.total_xp, level: row.level };
}

/**
 * Get creative quest completions for a user.
 */
export function getCreativeQuestCompletions(db, { userId, federationTier }) {
  let sql = "SELECT * FROM creative_quest_completions WHERE user_id = ?";
  const params = [userId];
  if (federationTier) { sql += " AND federation_tier = ?"; params.push(federationTier); }
  sql += " ORDER BY completed_at DESC";

  const items = db.prepare(sql).all(...params);
  return { ok: true, items, count: items.length };
}

// ═══════════════════════════════════════════════════════════════════════════
// USAGE LICENSE MANAGEMENT
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Get all active licenses for an artifact — this is the creator-facing
 * sales view. An org-scoped sale (licensee_type='org') is enriched with the
 * org's real (live) name and never rendered as an indistinguishable
 * individual sale — the row honestly shows it was "purchased by X on
 * behalf of <org>", per the owner's honesty requirement.
 */
export function getArtifactLicenses(db, artifactId) {
  ensureLicenseeOrgColumns(db);
  const licenses = db.prepare(
    "SELECT * FROM creative_usage_licenses WHERE artifact_id = ? ORDER BY granted_at DESC"
  ).all(artifactId);

  const enriched = licenses.map((lic) => {
    if (lic.licensee_type !== "org" || !lic.licensee_org_id) {
      return { ...lic, purchasedOnBehalfOf: null };
    }
    const org = getOrganization(db, lic.licensee_org_id);
    return {
      ...lic,
      purchasedOnBehalfOf: {
        orgId: lic.licensee_org_id,
        orgName: org?.name || null,
        purchasedByUserId: lic.licensee_id,
      },
    };
  });

  return { ok: true, licenses: enriched };
}

/**
 * Get all licenses held by a user — direct per-user purchases PLUS any
 * org-scoped license granted to an org this user is a CURRENT member of
 * (live membership lookup, not a stale snapshot). Org-derived entries are
 * tagged `accessVia: 'org'` so a caller/UI never conflates "I bought this"
 * with "my org bought this and I have access."
 */
export function getUserLicenses(db, userId) {
  ensureLicenseeOrgColumns(db);
  const personal = db.prepare(`
    SELECT l.*, a.title, a.type, a.creator_id
    FROM creative_usage_licenses l
    JOIN creative_artifacts a ON a.id = l.artifact_id
    WHERE l.licensee_id = ?
    ORDER BY l.granted_at DESC
  `).all(userId).map((lic) => ({ ...lic, accessVia: "personal" }));

  const memberOrgs = getOrgsForUser(db, userId); // [{ orgId, role }]
  let orgDerived = [];
  if (memberOrgs.length > 0) {
    const orgIds = memberOrgs.map((o) => o.orgId);
    const placeholders = orgIds.map(() => "?").join(",");
    const orgRows = db.prepare(`
      SELECT l.*, a.title, a.type, a.creator_id
      FROM creative_usage_licenses l
      JOIN creative_artifacts a ON a.id = l.artifact_id
      WHERE l.licensee_type = 'org' AND l.status = 'active'
        AND l.licensee_org_id IN (${placeholders})
      ORDER BY l.granted_at DESC
    `).all(...orgIds);
    orgDerived = orgRows.map((lic) => {
      const org = getOrganization(db, lic.licensee_org_id);
      return {
        ...lic,
        accessVia: "org",
        orgId: lic.licensee_org_id,
        orgName: org?.name || null,
        purchasedByUserId: lic.licensee_id,
      };
    });
  }

  return { ok: true, licenses: [...personal, ...orgDerived] };
}

// ═══════════════════════════════════════════════════════════════════════════
// CASCADE EARNINGS QUERY
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Get total cascade royalty earnings for an artifact.
 */
export function getArtifactCascadeEarnings(db, artifactId) {
  const earnings = db.prepare(`
    SELECT
      recipient_id,
      SUM(amount) as total_earned,
      COUNT(*) as payment_count,
      MIN(generation) as closest_generation,
      MAX(generation) as furthest_generation
    FROM creative_royalty_cascade_ledger
    WHERE recipient_artifact_id = ?
    GROUP BY recipient_id
    ORDER BY total_earned DESC
  `).all(artifactId);

  const totalEarned = db.prepare(
    "SELECT COALESCE(SUM(amount), 0) as total FROM creative_royalty_cascade_ledger WHERE recipient_artifact_id = ?"
  ).get(artifactId)?.total || 0;

  return { ok: true, artifactId, totalEarned, recipients: earnings };
}

/**
 * Get total cascade earnings for a creator across all their artifacts.
 */
export function getCreatorCascadeEarnings(db, creatorId) {
  const earnings = db.prepare(`
    SELECT
      recipient_artifact_id,
      SUM(amount) as total_earned,
      COUNT(*) as payment_count
    FROM creative_royalty_cascade_ledger
    WHERE recipient_id = ?
    GROUP BY recipient_artifact_id
    ORDER BY total_earned DESC
  `).all(creatorId);

  const totalEarned = db.prepare(
    "SELECT COALESCE(SUM(amount), 0) as total FROM creative_royalty_cascade_ledger WHERE recipient_id = ?"
  ).get(creatorId)?.total || 0;

  return { ok: true, creatorId, totalEarned, byArtifact: earnings };
}

// ═══════════════════════════════════════════════════════════════════════════
// ARTIFACT LIFECYCLE
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Pause a marketplace listing (creator action).
 */
export function pauseArtifact(db, { artifactId, creatorId }) {
  const artifact = db.prepare(
    "SELECT * FROM creative_artifacts WHERE id = ? AND creator_id = ?"
  ).get(artifactId, creatorId);

  if (!artifact) return { ok: false, error: "artifact_not_found_or_not_owner" };
  if (artifact.marketplace_status !== "active") return { ok: false, error: "artifact_not_active" };

  db.prepare(
    "UPDATE creative_artifacts SET marketplace_status = 'paused', updated_at = ? WHERE id = ?"
  ).run(nowISO(), artifactId);
  return { ok: true, artifactId, status: "paused" };
}

/**
 * Resume a paused marketplace listing (creator action).
 */
export function resumeArtifact(db, { artifactId, creatorId }) {
  const artifact = db.prepare(
    "SELECT * FROM creative_artifacts WHERE id = ? AND creator_id = ?"
  ).get(artifactId, creatorId);

  if (!artifact) return { ok: false, error: "artifact_not_found_or_not_owner" };
  if (artifact.marketplace_status !== "paused") return { ok: false, error: "artifact_not_paused" };

  db.prepare(
    "UPDATE creative_artifacts SET marketplace_status = 'active', updated_at = ? WHERE id = ?"
  ).run(nowISO(), artifactId);
  return { ok: true, artifactId, status: "active" };
}

/**
 * Delist an artifact from the marketplace (creator action).
 * Existing licenses are honored — only prevents new purchases.
 */
export function delistArtifact(db, { artifactId, creatorId }) {
  const artifact = db.prepare(
    "SELECT * FROM creative_artifacts WHERE id = ? AND creator_id = ?"
  ).get(artifactId, creatorId);

  if (!artifact) return { ok: false, error: "artifact_not_found_or_not_owner" };
  if (artifact.marketplace_status === "delisted") return { ok: false, error: "already_delisted" };

  db.prepare(
    "UPDATE creative_artifacts SET marketplace_status = 'delisted', updated_at = ? WHERE id = ?"
  ).run(nowISO(), artifactId);
  return { ok: true, artifactId, status: "delisted" };
}

/**
 * Update artifact price (creator action).
 */
export function updateArtifactPrice(db, { artifactId, creatorId, newPrice }) {
  if (!newPrice || newPrice <= 0) return { ok: false, error: "invalid_price" };

  const artifact = db.prepare(
    "SELECT * FROM creative_artifacts WHERE id = ? AND creator_id = ?"
  ).get(artifactId, creatorId);

  if (!artifact) return { ok: false, error: "artifact_not_found_or_not_owner" };
  if (artifact.marketplace_status !== "active") return { ok: false, error: "artifact_not_active" };

  db.prepare(
    "UPDATE creative_artifacts SET price = ?, updated_at = ? WHERE id = ?"
  ).run(newPrice, nowISO(), artifactId);

  return { ok: true, artifactId, oldPrice: artifact.price, newPrice };
}

// ═══════════════════════════════════════════════════════════════════════════
// INTERNALS
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Check if adding a parent link would create a cycle. Single recursive
 * CTE walks the ancestor chain in one round-trip, replacing the BFS
 * loop that issued one query per node (was N+1).
 */
function wouldCreateCycle(db, childId, parentId) {
  // The proposed edge is parentId → childId. A cycle exists iff childId
  // already appears as an ancestor of parentId.
  const maxDepth = CREATIVE_MARKETPLACE.MAX_CASCADE_DEPTH || 50;
  const row = db.prepare(`
    WITH RECURSIVE ancestors(id, depth) AS (
      SELECT ?, 0
      UNION
      SELECT cad.parent_artifact_id, ancestors.depth + 1
        FROM creative_artifact_derivatives cad
        JOIN ancestors ON cad.child_artifact_id = ancestors.id
       WHERE ancestors.depth < ?
    )
    SELECT 1 AS hit FROM ancestors WHERE id = ? LIMIT 1
  `).get(parentId, maxDepth, childId);
  return !!row;
}

/**
 * Calculate creative level from XP.
 */
function calculateCreativeLevel(totalXP) {
  const levels = [
    { level: 1, xpRequired: 0 },
    { level: 2, xpRequired: 100 },
    { level: 3, xpRequired: 350 },
    { level: 4, xpRequired: 800 },
    { level: 5, xpRequired: 2000 },
    { level: 6, xpRequired: 5000 },
    { level: 7, xpRequired: 12000 },
    { level: 8, xpRequired: 30000 },
    { level: 9, xpRequired: 75000 },
    { level: 10, xpRequired: 200000 },
  ];

  let currentLevel = 1;
  for (const l of levels) {
    if (totalXP >= l.xpRequired) currentLevel = l.level;
    else break;
  }
  return currentLevel;
}

/**
 * Format a raw DB row into a clean artifact object.
 */
function formatArtifact(row) {
  return {
    id: row.id,
    dtuId: row.dtu_id,
    creatorId: row.creator_id,
    type: row.type,
    title: row.title,
    description: row.description,
    tags: safeJsonParse(row.tags_json),
    genre: row.genre,
    medium: row.medium,
    language: row.language,
    durationSeconds: row.duration_seconds,
    width: row.width,
    height: row.height,
    filePath: row.file_path,
    fileSize: row.file_size,
    fileHash: row.file_hash,
    previewPath: row.preview_path,
    locationRegional: row.location_regional,
    locationNational: row.location_national,
    federationTier: row.federation_tier,
    licenseType: row.license_type,
    license: safeJsonParse(row.license_json),
    isDerivative: !!row.is_derivative,
    lineageDepth: row.lineage_depth,
    marketplaceStatus: row.marketplace_status,
    price: row.price,
    purchaseCount: row.purchase_count,
    derivativeCount: row.derivative_count,
    rating: row.rating,
    ratingCount: row.rating_count,
    dedupVerified: !!row.dedup_verified,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function safeJsonParse(str) {
  try { return JSON.parse(str); } catch (err) { console.debug('[creative-marketplace] JSON parse failed', err?.message); return []; }
}

// ═══════════════════════════════════════════════════════════════════════════
// CONSTANTS RE-EXPORT (for route layer convenience)
// ═══════════════════════════════════════════════════════════════════════════

export {
  ARTIFACT_TYPES, CREATIVE_MARKETPLACE, CREATIVE_FEDERATION,
  CREATIVE_QUESTS, CREATIVE_LEADERBOARD, CREATOR_RIGHTS,
  LICENSE_TYPES,
};
