// Auto-update check: signed manifest verification only.
//
// The update channel is a trust surface (DESIGN §7), so this module verifies
// and reports — it never downloads-and-runs anything on its own, and it never
// pretends an unsigned manifest is trustworthy:
//   - manifest must carry an Ed25519 signature over its canonical JSON,
//     verified against a locally pinned update key (device.json
//     `updatePublicKeyB64` or CONCORD_LOCAL_UPDATE_PUBKEY). No pinned key =
//     check refused, plainly.
//   - manifest URL must be https (loopback http allowed for local testing).
//   - a newer version is reported with the platform artifact's URL + sha256;
//     installing stays a deliberate local act (packaging/ scripts), and
//     verifyArtifactSha256 must pass on the downloaded bytes first.
//
// Manifest shape (docs/SIGNING.md):
//   { schema:'concord-local-update/1', version, releasedAt,
//     artifacts:[{ platform:'darwin'|'win32'|'linux', url, sha256, size }],
//     signature:{ alg:'Ed25519', canon:'sorted-json-v1', signature:<b64> } }
// Signature input: "concord-local-update/1\n" + canonical JSON of the
// manifest without its `signature` field.
import crypto from 'node:crypto';
import { loadDevice, VERSION } from './config.mjs';
import { canonicalStringify, publicKeyObjectFromRawB64, sha256Hex } from './receipts.mjs';
import { ToolError } from './grants.mjs';

export const UPDATE_SCHEMA = 'concord-local-update/1';

export function updateManifestSigningBytes(manifest) {
  const { signature: _drop, ...body } = manifest;
  return Buffer.from(`concord-local-update/1\n${canonicalStringify(body)}`, 'utf8');
}

export function pinnedUpdateKey(configDir, env = process.env) {
  return env.CONCORD_LOCAL_UPDATE_PUBKEY || loadDevice(configDir)?.updatePublicKeyB64 || null;
}

/** Numeric dotted-version compare: -1 | 0 | 1. Non-numeric parts fail closed. */
export function compareVersions(a, b) {
  const parse = (v) => {
    const parts = String(v).split('.').map((n) => (/^\d+$/.test(n) ? Number(n) : NaN));
    if (parts.length === 0 || parts.some(Number.isNaN)) throw new ToolError('bad_version', `bad version: ${v}`);
    return parts;
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

export function verifyUpdateManifest(manifest, publicKeyB64) {
  const fail = (reason) => ({ valid: false, reason });
  if (!publicKeyB64) return fail('no_update_key_pinned');
  if (!manifest || typeof manifest !== 'object' || manifest.schema !== UPDATE_SCHEMA) {
    return fail('bad_schema');
  }
  const sig = manifest.signature;
  if (!sig || sig.alg !== 'Ed25519' || sig.canon !== 'sorted-json-v1' || !sig.signature) {
    return fail('unsigned_manifest');
  }
  try {
    const ok = crypto.verify(
      null,
      updateManifestSigningBytes(manifest),
      publicKeyObjectFromRawB64(publicKeyB64),
      Buffer.from(sig.signature, 'base64'),
    );
    return ok ? { valid: true } : fail('bad_signature');
  } catch {
    return fail('bad_signature');
  }
}

function assertManifestUrl(url) {
  let parsed;
  try { parsed = new URL(url); } catch { throw new ToolError('bad_update_url', `bad manifest URL: ${url}`); }
  const loopback = ['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback)) {
    throw new ToolError('bad_update_url', 'update manifest must be fetched over https');
  }
  return parsed.toString();
}

/**
 * Check for an update. Pass `manifest` directly (tests) or `manifestUrl`.
 * Returns { verified:true, currentVersion, latestVersion, updateAvailable,
 *           artifact|null } — artifact is this platform's entry, if present.
 * Throws ToolError on unverifiable input; never returns an unverified yes.
 */
export async function checkForUpdate({
  configDir,
  manifest = null,
  manifestUrl = null,
  fetchImpl = fetch,
  currentVersion = VERSION,
  platform = process.platform,
  publicKeyB64 = undefined,
  env = process.env,
} = {}) {
  const key = publicKeyB64 === undefined ? pinnedUpdateKey(configDir, env) : publicKeyB64;
  if (!key) {
    throw new ToolError('no_update_key_pinned',
      'no update signing key pinned locally; refusing to trust any update manifest');
  }
  let doc = manifest;
  if (!doc) {
    if (!manifestUrl) throw new ToolError('bad_update_url', 'manifestUrl required');
    const res = await fetchImpl(assertManifestUrl(manifestUrl));
    if (!res.ok) throw new ToolError('update_fetch_failed', `manifest fetch HTTP ${res.status}`);
    doc = await res.json();
  }
  const verdict = verifyUpdateManifest(doc, key);
  if (!verdict.valid) {
    throw new ToolError('update_unverified', `update manifest failed verification: ${verdict.reason}`);
  }
  const cmp = compareVersions(doc.version, currentVersion);
  const artifact = Array.isArray(doc.artifacts)
    ? doc.artifacts.find((a) => a && a.platform === platform) ?? null
    : null;
  if (artifact && !/^[0-9a-f]{64}$/.test(artifact.sha256 ?? '')) {
    throw new ToolError('update_unverified', 'artifact sha256 missing/malformed in signed manifest');
  }
  return {
    verified: true,
    currentVersion,
    latestVersion: doc.version,
    releasedAt: doc.releasedAt ?? null,
    updateAvailable: cmp > 0,
    artifact: cmp > 0 ? artifact : null,
  };
}

/** Downloaded bytes must match the signed manifest before anything installs. */
export function verifyArtifactSha256(bytes, artifact) {
  if (!artifact?.sha256) return false;
  return sha256Hex(bytes) === artifact.sha256;
}
