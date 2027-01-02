// Person-issued confirmation tokens for actions that cannot be undone.
//
// The split is by reversibility:
//   read / compute          -> no confirmation; nothing changes.
//   write, or declared      -> runs now and registers its reversal in
//     reversible               the undo journal (lib/tool-actions/undo-journal.js).
//   high risk and not       -> runs only with a confirmation a person
//     declared reversible      issued for this exact call, or a stored
//                              person approval from the run confirm flow.
//
// A confirmation token is minted only by a signed-in person's session
// (the mint route refuses API-key and bypass callers), is signed with
// the server signing key, binds the actor, the tool, and a hash of the
// exact arguments, expires within five minutes, and is single-use: the
// first presentation claims it in tool_confirmation_claims and a replay
// is refused. A caller-supplied boolean or an unsigned string is never
// a confirmation.
//
// Token format: cct1.<base64url(canonicalJson(payload))>.<base64url(sig)>
// signature = Ed25519 over "tool-confirmation/1\n" + canonicalJson(payload)

import crypto from "node:crypto";
import {
  canonicalJson, sha256Hex, keyIdForRawPublic, publicKeyFromRaw, loadSigningKey, publishedPublicKeys,
} from "../receipts/attest.js";

export const CONFIRMATION_TOKEN_PREFIX = "cct1";
export const MAX_CONFIRMATION_TTL_MS = 5 * 60 * 1000;

/**
 * @returns {"none"|"journal"|"token"}
 *   none    — read/compute, no confirmation and no journal entry needed
 *   journal — reversible: run now, register the reversal
 *   token   — not reversible: a person-issued confirmation is required
 */
export function confirmationRequirement({ risk, reversible } = {}) {
  if (risk === "read" || risk === "compute" || !risk) return "none";
  if (reversible === true) return "journal";
  // Declared irreversible (reversible: false) needs a person token at
  // any acting risk. Only a legacy write with no declaration at all
  // (reversible undefined) keeps the journal path.
  if (reversible === false) return "token";
  if (risk === "write") return "journal";
  return "token";
}

/** Hash binding a confirmation to the exact arguments of one call. */
export function confirmationArgsHash(args) {
  return sha256Hex(canonicalJson(args ?? {}));
}

const b64url = (buf) => Buffer.from(buf).toString("base64url");

export function confirmationSigningBytes(payload) {
  return Buffer.from(`tool-confirmation/1\n${canonicalJson(payload)}`, "utf8");
}

/**
 * Mint a token for one exact call. `key` is { privateKey, keyId }; the
 * default is the server signing key. Throws with code
 * "confirmation_signing_unavailable" when no key is configured, so the
 * mint route can answer honestly instead of issuing something weaker.
 */
export function mintConfirmationToken(
  { actorId, tool, args, sessionId = null, ttlMs = MAX_CONFIRMATION_TTL_MS, now } = {},
  key = loadSigningKey(),
) {
  if (!key || !key.privateKey) {
    const err = new Error("No server signing key is configured for confirmations.");
    err.code = "confirmation_signing_unavailable";
    throw err;
  }
  if (!actorId || !tool) throw new Error("actorId and tool are required");
  const t = typeof now === "number" && Number.isFinite(now) ? now : Date.now();
  const iat = Math.floor(t / 1000);
  const ttlS = Math.round(Math.min(Math.max(Number(ttlMs) || MAX_CONFIRMATION_TTL_MS, 1000), MAX_CONFIRMATION_TTL_MS) / 1000);
  const payload = {
    v: 1,
    typ: "tool-confirmation",
    decision: "approved",
    jti: crypto.randomBytes(16).toString("hex"),
    actorId: String(actorId),
    tool: String(tool),
    argsHash: confirmationArgsHash(args),
    ...(sessionId ? { sessionId: String(sessionId).slice(0, 256) } : {}),
    keyId: key.keyId,
    iat,
    exp: iat + ttlS,
  };
  const signature = crypto.sign(null, confirmationSigningBytes(payload), key.privateKey);
  return { token: `${CONFIRMATION_TOKEN_PREFIX}.${b64url(canonicalJson(payload))}.${b64url(signature)}`, payload };
}

export function signedApprovalRecord(
  { actorId, tool, args, sessionId = null, ttlMs = MAX_CONFIRMATION_TTL_MS, now } = {},
  key = loadSigningKey(),
) {
  const issued = mintConfirmationToken({ actorId, tool, args, sessionId, ttlMs, now }, key);
  return {
    schema: "cockpit-approval-record/1",
    signed: true,
    token: issued.token,
    payload: issued.payload,
    actorId: String(issued.payload.actorId),
    tool: String(issued.payload.tool),
    sessionId: sessionId ? String(sessionId).slice(0, 256) : null,
    keyId: issued.payload.keyId,
    expiresAt: issued.payload.exp,
  };
}

/** Parse without trusting: returns the payload or null. */
export function parseConfirmationToken(token) {
  if (typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== CONFIRMATION_TOKEN_PREFIX) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return payload && typeof payload === "object" && !Array.isArray(payload) ? payload : null;
  } catch {
    return null;
  }
}

/**
 * Verify a token against the exact call about to run. `expect` is
 * { actorId, tool, args }; any mismatch is a refusal. Signature keys
 * default to the published server keys.
 * @returns {{ valid: boolean, reason: string|null, payload: object|null }}
 */
export function verifyConfirmationToken(token, { expect = {}, publicKeys = null, now } = {}) {
  const bad = (reason, payload = null) => ({ valid: false, reason, payload });
  if (typeof token !== "string" || !token) return bad("malformed_token");
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== CONFIRMATION_TOKEN_PREFIX) return bad("malformed_token");
  const payload = parseConfirmationToken(token);
  if (!payload) return bad("malformed_token");
  if (payload.v !== 1 || payload.typ !== "tool-confirmation") return bad("unsupported_schema", payload);
  if (payload.decision !== "approved") return bad("not_an_approval", payload);
  const tS = Math.floor((typeof now === "number" && Number.isFinite(now) ? now : Date.now()) / 1000);
  if (!Number.isFinite(payload.iat) || !Number.isFinite(payload.exp)) return bad("malformed_token", payload);
  if (payload.exp - payload.iat > MAX_CONFIRMATION_TTL_MS / 1000) return bad("ttl_too_long", payload);
  if (payload.exp <= tS) return bad("expired", payload);
  if (payload.iat > tS + 60) return bad("not_yet_valid", payload);
  if (expect.actorId !== undefined && String(payload.actorId ?? "") !== String(expect.actorId)) {
    return bad("actor_mismatch", payload);
  }
  if (expect.tool !== undefined && String(payload.tool ?? "") !== String(expect.tool)) {
    return bad("tool_mismatch", payload);
  }
  if (expect.args !== undefined && payload.argsHash !== confirmationArgsHash(expect.args)) {
    return bad("args_mismatch", payload);
  }
  if (expect.sessionId !== undefined && expect.sessionId !== null
    && String(payload.sessionId ?? "") !== String(expect.sessionId)) {
    return bad("session_mismatch", payload);
  }
  const keys = publicKeys || publishedPublicKeys();
  const rawB64 = keys[payload.keyId];
  if (!rawB64) return bad("unknown_key", payload);
  const raw = Buffer.from(String(rawB64), "base64");
  if (raw.length !== 32 || keyIdForRawPublic(raw) !== payload.keyId) return bad("unknown_key", payload);
  let signature;
  try { signature = Buffer.from(parts[2], "base64url"); } catch { return bad("bad_signature", payload); }
  if (signature.length !== 64) return bad("bad_signature", payload);
  try {
    if (!crypto.verify(null, confirmationSigningBytes(payload), publicKeyFromRaw(raw), signature)) {
      return bad("bad_signature", payload);
    }
  } catch {
    return bad("bad_signature", payload);
  }
  return { valid: true, reason: null, payload };
}

// ── Single-use claims ─────────────────────────────────────────────────

const ensured = new WeakSet();

export function ensureConfirmationSchema(db) {
  if (!db || ensured.has(db)) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS tool_confirmation_claims (
      jti TEXT PRIMARY KEY,
      actor_id TEXT NOT NULL,
      tool TEXT NOT NULL,
      claimed_at INTEGER NOT NULL DEFAULT (unixepoch()),
      expires_at INTEGER NOT NULL
    );
  `);
  ensured.add(db);
}

export function forgetConfirmationSchema(db) {
  if (db) ensured.delete(db);
}

/**
 * Verify and claim a token in one step. A token that verifies but was
 * already claimed is refused as a replay. Without a database the claim
 * cannot be recorded, so the token path fails closed.
 */
export function verifyAndClaimConfirmation(db, token, opts = {}) {
  const verified = verifyConfirmationToken(token, opts);
  if (!verified.valid) return verified;
  if (!db) return { valid: false, reason: "claim_unavailable", payload: verified.payload };
  try {
    ensureConfirmationSchema(db);
    try {
      db.prepare("DELETE FROM tool_confirmation_claims WHERE expires_at <= ?")
        .run(Math.floor(Date.now() / 1000));
    } catch { /* cleanup is best-effort */ }
    db.prepare(
      "INSERT INTO tool_confirmation_claims (jti, actor_id, tool, expires_at) VALUES (?, ?, ?, ?)",
    ).run(verified.payload.jti, String(verified.payload.actorId), String(verified.payload.tool), verified.payload.exp);
  } catch (e) {
    if (/constraint/i.test(String(e?.code || e?.message || ""))) {
      return { valid: false, reason: "already_used", payload: verified.payload };
    }
    return { valid: false, reason: "claim_unavailable", payload: verified.payload };
  }
  return verified;
}
