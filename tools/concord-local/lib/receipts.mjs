// Device-signed receipts: concord-local-tier2-receipt/1.
//
// The daemon signs what it actually did (tool, args hash, workspace,
// before/after hashes, exit code) with the device Ed25519 key. No file
// content ever enters a receipt: content-bearing args are hashed first.
import crypto from 'node:crypto';

export const RECEIPT_SCHEMA = 'concord-local-tier2-receipt/1';
export const CANON = 'sorted-json-v1';

/** Canonical JSON: object keys sorted recursively, arrays preserved. */
export function canonicalStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(value[k])}`).join(',')}}`;
}

export function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

/**
 * Args prepared for hashing: binds the call without storing content.
 * `content` is replaced by its hash; approval-shaped fields are dropped
 * (they are never honoured, so they are not part of the act either).
 */
export function sanitizeArgsForHash(input) {
  if (!input || typeof input !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    if (APPROVAL_FIELDS.has(k)) continue;
    if (k === 'content' && typeof v === 'string') { out.contentSha256 = sha256Hex(v); continue; }
    out[k] = v;
  }
  return out;
}

export const APPROVAL_FIELDS = new Set([
  'approval', 'approved', 'approvedBy', 'approval_token', 'approvalToken',
  'actor', 'cockpitApproved', 'confirm', 'confirmed', 'preApproved',
]);

/** Strip anything that smells like self-approval from a tool input. */
export function stripApprovalFields(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    if (APPROVAL_FIELDS.has(k)) continue;
    out[k] = v;
  }
  return out;
}

export function argsHashFor(tool, input) {
  return sha256Hex(canonicalStringify({ tool, input: sanitizeArgsForHash(input) }));
}

/**
 * Build + sign a receipt. `signer` is (Buffer) => Buffer (Ed25519).
 * Only the whitelisted fields below are picked from `result`.
 */
export function createReceipt({ deviceId, callId = null, tool, input, workspaceId = null, result = {}, signer, publicKeyB64, issuedAt = new Date().toISOString() }) {
  const body = {
    receiptSchema: RECEIPT_SCHEMA,
    receiptId: `rcpt_${crypto.randomBytes(12).toString('hex')}`,
    callId,
    deviceId: deviceId ?? null,
    tool,
    workspaceId: workspaceId ?? null,
    argsHash: argsHashFor(tool, input),
    outcome: {
      ok: result.ok === true,
      ...(result.ok === true ? {} : { errorCode: result.errorCode ?? result.error ?? 'error' }),
    },
    beforeHash: result.beforeHash ?? null,
    afterHash: result.afterHash ?? null,
    exitCode: typeof result.exitCode === 'number' ? result.exitCode : null,
    snapshotId: result.snapshotId ?? null,
    approvalVia: result.approvalVia ?? null,
    approvalId: result.approvalId ?? null,
    // Exec sandbox label, signed: never claim a sandbox that was not
    // applied. Only {kind, applied, reason} — limits stay in the result.
    sandbox: result.sandbox
      ? {
        kind: result.sandbox.kind ?? 'none',
        applied: result.sandbox.applied === true,
        ...(result.sandbox.reason ? { reason: result.sandbox.reason } : {}),
      }
      : null,
    // local.challenge spot-check binding: the root hash (never the
    // root path) and the server nonce, inside the signed body so the
    // statement cannot be re-pointed at another workspace/root.
    rootHash: typeof result.rootHash === 'string' ? result.rootHash : null,
    nonce: typeof result.nonce === 'string' ? result.nonce : null,
    execution: 'DEVICE_EXECUTED',
    attestedBy: 'device',
    issuedAt,
  };
  const canonical = Buffer.from(canonicalStringify(body), 'utf8');
  const digest = sha256Hex(canonical);
  const signature = signer ? signer(canonical).toString('base64') : null;
  return {
    ...body,
    signature: {
      alg: 'Ed25519',
      canon: CANON,
      keyId: publicKeyB64 ? sha256Hex(Buffer.from(publicKeyB64, 'base64')).slice(0, 16) : null,
      publicKeyB64: publicKeyB64 ?? null,
      digest,
      signature,
      ...(signature ? {} : { reason: 'no_device_key' }),
    },
  };
}

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

export function publicKeyObjectFromRawB64(publicKeyB64) {
  const raw = Buffer.from(publicKeyB64, 'base64');
  if (raw.length !== 32) throw new Error('public key must be raw 32-byte Ed25519');
  return crypto.createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
}

/** Verify digest + signature. Any tampered field fails. */
export function verifyReceipt(receipt, expectedPublicKeyB64 = null) {
  try {
    if (!receipt || receipt.receiptSchema !== RECEIPT_SCHEMA) return { valid: false, reason: 'bad_schema' };
    const sig = receipt.signature;
    if (!sig || sig.alg !== 'Ed25519' || sig.canon !== CANON || !sig.signature || !sig.publicKeyB64) {
      return { valid: false, reason: 'unsigned' };
    }
    if (expectedPublicKeyB64 && sig.publicKeyB64 !== expectedPublicKeyB64) {
      return { valid: false, reason: 'key_mismatch' };
    }
    const { signature: _drop, ...body } = receipt;
    const canonical = Buffer.from(canonicalStringify(body), 'utf8');
    if (sha256Hex(canonical) !== sig.digest) return { valid: false, reason: 'digest_mismatch' };
    const ok = crypto.verify(null, canonical, publicKeyObjectFromRawB64(sig.publicKeyB64), Buffer.from(sig.signature, 'base64'));
    return ok ? { valid: true } : { valid: false, reason: 'bad_signature' };
  } catch (err) {
    return { valid: false, reason: `verify_error:${err.message}` };
  }
}
