// Phone approval tokens: signed, args-bound, single-use, expiring.
//
// A person approving from their phone (authenticated Concord session) causes
// the server to mint one of these; the daemon verifies it on-device before it
// can satisfy a write/exec approval gate. The token ONLY satisfies the
// approval gate for the exact action it names — it is checked after grant
// mode, never-list, containment and the exec allowlist have already passed
// (tools.mjs), so it cannot widen grants, the never-list, or the allowlist.
// Local CLI approval (`approvals approve <id>`) always still works; a token
// that fails verification is recorded on the approval record and the local
// wait continues.
//
// Wire format (documented for the server lane in docs/APPROVAL-TOKEN.md):
//   clat1.<base64url(canonical-json payload)>.<base64url(ed25519 signature)>
// Signature input: "concord-local-approval-token/1\n" + canonical-json payload
// (canonical = sorted-json-v1, receipts.mjs). Payload:
//   { v:1, typ:'concord-local-approval', jti, deviceId, approvalId?,
//     kind:'file_write'|'code_execute', workspaceId, argsHash,
//     decision:'approved', iat, exp }        // iat/exp: unix seconds
// argsHash = approvalArgsHash(kind, workspaceId, args) (approvals.mjs), with
// the exact args shapes tools.mjs binds (see docs/APPROVAL-TOKEN.md).
//
// Trust anchor: the approver public key pinned locally in device.json
// (`approvalPublicKeyB64`, set at pairing when the server returns one, or by
// the local person via `concord-local approvals trust-key <b64>`), or
// CONCORD_LOCAL_APPROVAL_PUBKEY in the daemon's own environment. No pinned
// key = remote approval refused (fail closed). The daemon never holds an
// approver private key; there is deliberately no mint function here.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { configPaths, loadDevice } from './config.mjs';
import { canonicalStringify, publicKeyObjectFromRawB64, sha256Hex } from './receipts.mjs';

export const APPROVAL_TOKEN_PREFIX = 'clat1';
export const APPROVAL_TOKEN_TYP = 'concord-local-approval';
export const MAX_APPROVAL_TOKEN_LIFETIME_S = 600; // 10 minutes, hard cap
const CLOCK_SKEW_S = 60;

export function approvalTokenSigningBytes(payload) {
  return Buffer.from(`concord-local-approval-token/1\n${canonicalStringify(payload)}`, 'utf8');
}

function b64urlDecode(text) {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) throw new Error('bad base64url');
  return Buffer.from(text, 'base64url');
}

/** Parse without trusting: returns payload or throws. Verify before use. */
export function parseApprovalToken(token) {
  if (typeof token !== 'string' || token.length > 8192) throw new Error('bad token');
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== APPROVAL_TOKEN_PREFIX) throw new Error('bad token format');
  const payload = JSON.parse(b64urlDecode(parts[1]).toString('utf8'));
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('bad payload');
  return { payload, signature: b64urlDecode(parts[2]) };
}

/**
 * The pinned approver key + this device's id, from local state only.
 * Returns { publicKeyB64: string|null, deviceId: string|null }.
 */
export function approvalTrust(configDir, env = process.env) {
  const device = loadDevice(configDir);
  return {
    publicKeyB64: env.CONCORD_LOCAL_APPROVAL_PUBKEY || device?.approvalPublicKeyB64 || null,
    // keyId -> raw public key, pinned at pairing / refreshed on heartbeat
    // (server PHONE-APPROVALS-AND-POLICY.md). Never fetched at approval time.
    publicKeys: device?.serverPublicKeys ?? {},
    deviceId: device?.deviceId ?? null,
  };
}

export function keyIdForPublicKeyB64(publicKeyB64) {
  return sha256Hex(Buffer.from(publicKeyB64, 'base64')).slice(0, 16);
}

/**
 * Verify a token against the exact action awaiting approval.
 * expect: { kind, workspaceId, argsHash, approvalId? }
 * trust:  { publicKeyB64, deviceId }
 * Returns { valid:true, payload } | { valid:false, reason }.
 * Does NOT claim single-use — call claimApprovalTokenJti when consuming.
 */
export function verifyApprovalToken(token, { expect, trust, publicKeys, now = Date.now() } = {}) {
  const fail = (reason) => ({ valid: false, reason });
  const pinnedKeys = publicKeys ?? trust?.publicKeys ?? {};
  if (!trust?.publicKeyB64 && Object.keys(pinnedKeys).length === 0) {
    return fail('no_approval_key_pinned');
  }
  let payload;
  let signature;
  try {
    ({ payload, signature } = parseApprovalToken(token));
  } catch {
    return fail('malformed_token');
  }
  if (payload.v !== 1 || payload.typ !== APPROVAL_TOKEN_TYP) return fail('bad_token_type');
  if (payload.decision !== 'approved') return fail('not_an_approval');
  if (typeof payload.jti !== 'string' || payload.jti.length < 8 || payload.jti.length > 128) {
    return fail('bad_jti');
  }
  // Signature first among the semantic checks: nothing in the payload is
  // trusted until it verifies against a locally pinned key. Server-minted
  // tokens carry keyId and verify against that pinned key (keyId must match
  // the key material); otherwise the singular pinned approver key is used.
  let verifyKeyB64 = trust?.publicKeyB64 ?? null;
  if (payload.keyId != null && pinnedKeys[payload.keyId]) {
    verifyKeyB64 = pinnedKeys[payload.keyId];
    if (keyIdForPublicKeyB64(verifyKeyB64) !== payload.keyId) return fail('unknown_key');
  } else if (payload.keyId != null && !verifyKeyB64) {
    return fail('unknown_key');
  }
  if (!verifyKeyB64) return fail('no_approval_key_pinned');
  try {
    const ok = crypto.verify(
      null,
      approvalTokenSigningBytes(payload),
      publicKeyObjectFromRawB64(verifyKeyB64),
      signature,
    );
    if (!ok) return fail('bad_signature');
  } catch {
    return fail('bad_signature');
  }
  const nowS = Math.floor(now / 1000);
  if (!Number.isFinite(payload.iat) || !Number.isFinite(payload.exp)) return fail('bad_timestamps');
  if (payload.exp - payload.iat > MAX_APPROVAL_TOKEN_LIFETIME_S) return fail('lifetime_too_long');
  if (payload.iat > nowS + CLOCK_SKEW_S) return fail('not_yet_valid');
  if (payload.exp <= nowS) return fail('expired');
  const expectedDevice = expect?.deviceId ?? trust?.deviceId;
  if (!expectedDevice || payload.deviceId !== expectedDevice) return fail('wrong_device');
  if (payload.kind !== expect?.kind) return fail('wrong_kind');
  if (payload.workspaceId !== expect?.workspaceId) return fail('wrong_workspace');
  if (payload.argsHash !== expect?.argsHash) return fail('args_mismatch');
  if (payload.approvalId != null && expect?.approvalId != null
    && payload.approvalId !== expect.approvalId) return fail('wrong_approval');
  return { valid: true, payload };
}

/**
 * Single-use claim for a token jti: exclusive marker file in approvals/.
 * Returns true, or false if this jti was already consumed (replay).
 */
export function claimApprovalTokenJti(configDir, jti) {
  const dir = configPaths(configDir).approvalsDir;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const marker = path.join(dir, `token-${sha256Hex(jti)}.claimed`);
  try {
    fs.writeFileSync(marker, `${new Date().toISOString()}\n`, { mode: 0o600, flag: 'wx' });
    return true;
  } catch {
    return false;
  }
}
