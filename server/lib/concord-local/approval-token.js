// Concord Local phone-approval token — THE shared format contract.
//
// Lane B (daemon, tools/concord-local/) verifies tokens minted here.
// This module is deliberately dependency-light (node:crypto + the
// sorted-json-v1 canonical form) so the daemon can copy it verbatim
// into tools/concord-local/lib/approval-token.mjs; keep the two in
// sync by schema version, never by silent drift.
//
// ── Format ────────────────────────────────────────────────────────────
//   clat1.<base64url(canonicalJson(payload))>.<base64url(signature)>
//   signature = Ed25519 sign over
//               "concord-local-approval-token/1\n" + canonicalJson(payload)
//               (domain-separated; converged with Lane B's daemon
//               verifier tools/concord-local/lib/approval-token.mjs —
//               a cross-import test pins mint↔daemon-verify).
//   payload = {
//     v: 1, typ: "concord-local-approval", decision: "approved",
//     jti,                    // unique per mint; daemon claims single-use
//     approvalId, userId, deviceId,
//     kind: "file_write" | "code_execute",
//     workspaceId,            // daemon grant id the approval binds to
//     argsHash,               // approvalArgsHash(kind, workspaceId, args)
//     keyId,                  // server signing key id (see below)
//     iat, exp,               // unix SECONDS; lifetime <= 600s hard cap
//   }
//
// ── Keys ──────────────────────────────────────────────────────────────
// Minted with the server's Ed25519 signing key (CONCORD_LOCAL_APPROVAL_
// SIGNING_KEY, falling back to the receipt key CONCORD_RECEIPT_SIGNING_
// KEY — same key material attest.js publishes). The daemon verifies
// against the server public keys it learned at pairing (pair/claim and
// heartbeat responses carry `serverPublicKeys: { keyId: rawB64 }`, the
// same document as /api/receipts/public-keys). keyId is
// sha256(rawPublic).slice(0,16), exactly as attest.js.
//
// ── Daemon verification duties (Lane B) ───────────────────────────────
// A token is necessary, never sufficient. Before applying a write/exec
// the daemon MUST: (1) verifyApprovalToken with its pinned server keys
// and expect { deviceId: own id, kind, workspaceId, argsHash:
// approvalArgsHash(kind, workspaceId, the exact args about to run) };
// (2) claim the approvalId single-use locally (approvals.mjs claim
// marker — a replayed token must fail even inside its TTL); (3) keep
// every local gate (grant mode, never-list, containment, exec
// allowlist, pause) — a phone approval widens nothing. Then report
// consumption: POST /api/local/device/approvals/:id/consume.
// The model can never mint or fetch a token: minting needs the server
// key + a signed-in user's decide call; fetching needs device auth.

import crypto from "node:crypto";
import { canonicalJson, keyIdForRawPublic, loadSigningKey, publicKeyFromRaw, sha256Hex } from "../receipts/attest.js";

export const APPROVAL_TOKEN_SCHEMA = "concord-local-approval-token/1";
export const APPROVAL_TOKEN_PREFIX = "clat1";
export const MAX_TOKEN_TTL_MS = 5 * 60 * 1000; // mint cap (daemon hard-caps lifetime at 600s)
export const APPROVAL_KINDS = new Set(["file_write", "code_execute", "file_read_binary", "printer_print"]);

const b64url = (buf) => Buffer.from(buf).toString("base64url");

/**
 * Args binding hash — byte-identical to the daemon's
 * approvals.mjs approvalArgsHash (sorted-json-v1 canonical form).
 * Pinned by a cross-import test so the two cannot drift.
 */
export function approvalArgsHash(kind, workspaceId, args) {
  return sha256Hex(canonicalJson({ kind, workspaceId: workspaceId ?? null, args }));
}

/**
 * The server key phone approvals are minted with, or null when none is
 * configured (phone approval then honestly reports unavailable; the
 * local CLI approval path is unaffected). Dedicated env wins over the
 * receipt key so an institution can rotate them independently.
 */
let dedicatedCache; // undefined = unread, null = none/invalid
export function approvalSigningKey() {
  if (dedicatedCache === undefined) {
    const pem = process.env.CONCORD_LOCAL_APPROVAL_SIGNING_KEY;
    if (pem && pem.trim()) {
      try {
        const privateKey = crypto.createPrivateKey(pem.replace(/\\n/g, "\n"));
        if (privateKey.asymmetricKeyType !== "ed25519") throw new Error("not Ed25519");
        const der = crypto.createPublicKey(privateKey).export({ format: "der", type: "spki" });
        const raw = Buffer.from(der.subarray(der.length - 32));
        dedicatedCache = { privateKey, keyId: keyIdForRawPublic(raw), publicKeyB64: raw.toString("base64") };
      } catch {
        dedicatedCache = null;
      }
    } else {
      dedicatedCache = null;
    }
  }
  if (dedicatedCache) return dedicatedCache;
  const receiptKey = loadSigningKey();
  return receiptKey && receiptKey.privateKey ? receiptKey : null;
}

/** keyId → base64 raw public key for every key a token may carry. */
export function approvalPublicKeys() {
  const keys = {};
  const key = approvalSigningKey();
  if (key) keys[key.keyId] = key.publicKeyB64;
  return keys;
}

/** The single approver public key the daemon pins at pairing (or null). */
export function approvalPublicKeyB64() {
  return approvalSigningKey()?.publicKeyB64 ?? null;
}

/** Test seam: re-read the dedicated-key env. */
export function _resetApprovalKeyCacheForTests() {
  dedicatedCache = undefined;
}

/**
 * Mint a token. `key` is { privateKey, keyId } (approvalSigningKey());
 * throws when absent — callers turn that into the honest 503.
 */
export function mintApprovalToken({ approvalId, userId, deviceId, kind, workspaceId, argsHash, ttlMs = MAX_TOKEN_TTL_MS, now } = {}, key = approvalSigningKey()) {
  if (!key || !key.privateKey) {
    const err = new Error("No server signing key is configured for phone approvals.");
    err.code = "approval_signing_unavailable";
    throw err;
  }
  if (!APPROVAL_KINDS.has(kind)) throw new Error(`unknown approval kind: ${kind}`);
  if (!/^[0-9a-f]{64}$/.test(String(argsHash || ""))) throw new Error("argsHash must be sha256 hex");
  const t = typeof now === "number" && Number.isFinite(now) ? now : Date.now();
  const iat = Math.floor(t / 1000);
  const ttlS = Math.round(Math.min(Math.max(Number(ttlMs) || MAX_TOKEN_TTL_MS, 1000), MAX_TOKEN_TTL_MS) / 1000);
  const payload = {
    v: 1,
    typ: "concord-local-approval",
    decision: "approved",
    jti: crypto.randomBytes(16).toString("hex"),
    approvalId: String(approvalId),
    userId: String(userId),
    deviceId: String(deviceId),
    kind,
    workspaceId: workspaceId ?? null,
    argsHash,
    keyId: key.keyId,
    iat,
    exp: iat + ttlS,
  };
  const signature = crypto.sign(null, approvalTokenSigningBytes(payload), key.privateKey);
  return { token: `${APPROVAL_TOKEN_PREFIX}.${b64url(canonicalJson(payload))}.${b64url(signature)}`, payload };
}

export function approvalTokenSigningBytes(payload) {
  return Buffer.from(`concord-local-approval-token/1\n${canonicalJson(payload)}`, "utf8");
}

/** Parse without trusting: returns payload or null. */
export function parseApprovalToken(token) {
  if (typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== APPROVAL_TOKEN_PREFIX) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return payload && typeof payload === "object" && !Array.isArray(payload) ? payload : null;
  } catch {
    return null;
  }
}

/**
 * Verify a token end to end. `publicKeys` is keyId → base64 raw public
 * key (daemon: pinned at pairing). `expect` binds the token to the act
 * about to run — any mismatch is a refusal, never a warning.
 * Returns { valid, reason, payload }.
 */
export function verifyApprovalToken(token, { publicKeys = {}, expect = {}, now } = {}) {
  const bad = (reason, payload = null) => ({ valid: false, reason, payload });
  if (typeof token !== "string") return bad("malformed_token");
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== APPROVAL_TOKEN_PREFIX) return bad("malformed_token");
  const payload = parseApprovalToken(token);
  if (!payload) return bad("malformed_token");
  if (payload.v !== 1 || payload.typ !== "concord-local-approval") return bad("unsupported_schema", payload);
  if (payload.decision !== "approved") return bad("not_an_approval", payload);
  if (!APPROVAL_KINDS.has(payload.kind)) return bad("unknown_kind", payload);
  const tS = Math.floor((typeof now === "number" && Number.isFinite(now) ? now : Date.now()) / 1000);
  if (!Number.isFinite(payload.iat) || !Number.isFinite(payload.exp)) return bad("malformed_token", payload);
  if (payload.exp - payload.iat > 600) return bad("ttl_too_long", payload);
  if (payload.exp <= tS) return bad("expired", payload);
  if (payload.iat > tS + 60) return bad("not_yet_valid", payload);
  for (const field of ["approvalId", "userId", "deviceId", "kind", "workspaceId", "argsHash"]) {
    if (expect[field] !== undefined && String(payload[field] ?? "") !== String(expect[field] ?? "")) {
      return bad(`${field}_mismatch`, payload);
    }
  }
  const rawB64 = publicKeys[payload.keyId];
  if (!rawB64) return bad("unknown_key", payload);
  const raw = Buffer.from(String(rawB64), "base64");
  if (raw.length !== 32 || keyIdForRawPublic(raw) !== payload.keyId) return bad("unknown_key", payload);
  let signature;
  try { signature = Buffer.from(parts[2], "base64url"); } catch { return bad("bad_signature", payload); }
  if (signature.length !== 64) return bad("bad_signature", payload);
  try {
    const ok = crypto.verify(null, approvalTokenSigningBytes(payload), publicKeyFromRaw(raw), signature);
    if (!ok) return bad("bad_signature", payload);
  } catch {
    return bad("bad_signature", payload);
  }
  return { valid: true, reason: null, payload };
}
