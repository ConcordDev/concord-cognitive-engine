// server/lib/mcp-result-downloads.js
//
// Large MCP tool results: the full payload is stored in SQL (never in
// in-memory STATE) and the caller gets a truncated summary plus a
// short-lived signed download URL. The signed URL is the credential:
// an HMAC-SHA256 over the download id, its expiry, and the owner it was
// minted for. Verification failures are indistinguishable (one
// "not_found" for tampered, expired, revoked, or owner-mismatched
// links) so the endpoint is not an oracle.
//
// Honesty rules:
//   - No database => honest error, never an in-memory fallback.
//   - No (or too short) CONCORD_MCP_DOWNLOAD_SECRET => honest
//     "download_not_configured"; no row is stored and no URL is faked.
//   - The receipt goes through the signing gate as a stored-file receipt
//     (these are the bytes we kept, not that the numbers were checked): signed
//     when a signing key is configured, honestly unsigned (with the
//     reason) otherwise. It binds the payload digest, byte count,
//     tool, download id, and expiry.

import crypto from "node:crypto";
import { signStoredFileReceipt } from "./receipts/declarations.js";
import { receiptBaseUrl } from "./receipts/calc-receipt.js";

export const MCP_DOWNLOAD_SCHEMA = "concord-mcp-result/1";
export const MCP_DOWNLOAD_MAX_BYTES = 2 * 1024 * 1024;
export const MCP_DOWNLOAD_ID_RE = /^mdl_[a-f0-9]{32}$/;

const SECRET_MIN_LENGTH = 32;
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
const MIN_TTL_MS = 60 * 1000;
const MAX_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_MAX_PER_OWNER = 50;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS mcp_result_downloads (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  payload_sha256 TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  receipt_json TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  download_count INTEGER NOT NULL DEFAULT 0,
  revoked INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_mcp_result_downloads_owner
  ON mcp_result_downloads(owner_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_mcp_result_downloads_expiry
  ON mcp_result_downloads(expires_at);
`;

const _schemaReady = new WeakSet();

/** Create the download table when absent (migration 596 fallback). */
export function ensureMcpDownloadSchema(db, opts = {}) {
  if (!db) return;
  if (_schemaReady.has(db) && !opts.force) return;
  db.exec(SCHEMA_SQL);
  _schemaReady.add(db);
}

export function forgetMcpDownloadSchema(db) {
  if (db) _schemaReady.delete(db);
}

function downloadSecret() {
  const raw = process.env.CONCORD_MCP_DOWNLOAD_SECRET;
  const secret = typeof raw === "string" ? raw.trim() : "";
  return secret.length >= SECRET_MIN_LENGTH ? secret : null;
}

export function mcpDownloadsConfigured() {
  return downloadSecret() !== null;
}

function ttlMs(opts = {}) {
  if (Number.isFinite(opts.ttlMs) && opts.ttlMs > 0) {
    return Math.min(Math.max(Math.floor(opts.ttlMs), MIN_TTL_MS), MAX_TTL_MS);
  }
  const hours = Number(process.env.CONCORD_MCP_DOWNLOAD_TTL_HOURS);
  if (Number.isFinite(hours) && hours > 0) {
    return Math.min(Math.max(Math.floor(hours * 60 * 60 * 1000), MIN_TTL_MS), MAX_TTL_MS);
  }
  return DEFAULT_TTL_MS;
}

function maxPerOwner() {
  const n = Number(process.env.CONCORD_MCP_DOWNLOAD_MAX_PER_OWNER);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 1000) : DEFAULT_MAX_PER_OWNER;
}

function signDownload(secret, id, expiresAtMs, ownerId) {
  return crypto.createHmac("sha256", secret)
    .update(`v1.${id}.${expiresAtMs}.${ownerId}`)
    .digest("base64url");
}

/** Delete expired rows. Returns how many were swept. */
export function sweepExpiredMcpDownloads(db, nowMs = Date.now()) {
  if (!db) return 0;
  ensureMcpDownloadSchema(db);
  const info = db.prepare("DELETE FROM mcp_result_downloads WHERE expires_at <= ?").run(nowMs);
  return info.changes || 0;
}

/**
 * Store one full tool-result payload for later download.
 * @returns {{ ok: true, id: string, url: string, expiresAt: string,
 *             sha256: string, bytes: number, receipt: object, signed: boolean }
 *           | { ok: false, error: string }}
 */
export function storeMcpResultDownload(db, { ownerId, tool, payload, now, ttlMs: ttlOverride } = {}) {
  if (!db) return { ok: false, error: "no_database" };
  const owner = ownerId != null ? String(ownerId).trim() : "";
  if (!owner) return { ok: false, error: "owner_required" };
  const secret = downloadSecret();
  if (!secret) return { ok: false, error: "download_not_configured" };

  let payloadJson;
  try {
      payloadJson = typeof payload === "string" ? payload : JSON.stringify(payload);
  } catch {
    return { ok: false, error: "payload_not_serializable" };
  }
  if (!payloadJson) return { ok: false, error: "payload_not_serializable" };
  const bytes = Buffer.byteLength(payloadJson, "utf8");
  if (bytes > MCP_DOWNLOAD_MAX_BYTES) return { ok: false, error: "payload_too_large" };

  const nowMs = Number.isFinite(now) ? now : Date.now();
  try {
    ensureMcpDownloadSchema(db);
    sweepExpiredMcpDownloads(db, nowMs);
    const active = db.prepare(
      "SELECT COUNT(*) AS n FROM mcp_result_downloads WHERE owner_id = ? AND revoked = 0 AND expires_at > ?",
    ).get(owner, nowMs);
    if ((active?.n || 0) >= maxPerOwner()) return { ok: false, error: "owner_cap_reached" };

    const id = `mdl_${crypto.randomBytes(16).toString("hex")}`;
    const expiresAtMs = nowMs + ttlMs({ ttlMs: ttlOverride });
    const expiresAt = new Date(expiresAtMs).toISOString();
    const sha256 = crypto.createHash("sha256").update(payloadJson, "utf8").digest("hex");
    const toolName = String(tool || "unknown").slice(0, 200);
    const receipt = signStoredFileReceipt({
      // receiptSchema is the field the attestation verifier reads to
      // label the receipt; `schema` is kept for existing consumers.
      receiptSchema: MCP_DOWNLOAD_SCHEMA,
      schema: MCP_DOWNLOAD_SCHEMA,
      tool: toolName,
      payloadSha256: sha256,
      bytes,
      downloadId: id,
      expiresAt,
    });

    db.prepare(
      `INSERT INTO mcp_result_downloads
         (id, owner_id, tool, payload_json, payload_sha256, bytes, receipt_json,
          created_at, expires_at, download_count, revoked)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`,
    ).run(id, owner, toolName, payloadJson, sha256, bytes, JSON.stringify(receipt), nowMs, expiresAtMs);

    const sig = signDownload(secret, id, expiresAtMs, owner);
    const url = `${receiptBaseUrl()}/api/mcp/downloads/${id}?exp=${expiresAtMs}&sig=${sig}`;
    return {
      ok: true,
      id,
      url,
      expiresAt,
      sha256,
      bytes,
      receipt,
      signed: receipt?.signature?.signature != null,
    };
  } catch {
    // Dropped table, closed database, disk failure: the caller keeps
    // its truncated preview and a clean code — never the raw sqlite
    // message, and never a thrown error that loses the tool result.
    return { ok: false, error: "download_store_failed" };
  }
}

const NOT_FOUND = Object.freeze({ ok: false, error: "not_found" });

/**
 * Verify a signed download link against the stored row. Every failure
 * — unknown id, tampered signature, expiry mismatch, expired, revoked,
 * owner mismatch, stored-payload digest mismatch, unconfigured secret —
 * returns the same not_found.
 */
export function verifyMcpDownload(db, { id, exp, sig, expectedOwnerId, now } = {}) {
  if (!db) return NOT_FOUND;
  const downloadId = String(id || "");
  if (!MCP_DOWNLOAD_ID_RE.test(downloadId)) return NOT_FOUND;
  const secret = downloadSecret();
  if (!secret) return NOT_FOUND;
  const expMs = Number(exp);
  if (!Number.isFinite(expMs) || expMs <= 0) return NOT_FOUND;
  if (typeof sig !== "string" || !sig) return NOT_FOUND;
  const nowMs = Number.isFinite(now) ? now : Date.now();
  if (expMs <= nowMs) return NOT_FOUND;

  let row;
  try {
    ensureMcpDownloadSchema(db);
    row = db.prepare("SELECT * FROM mcp_result_downloads WHERE id = ?").get(downloadId);
  } catch {
    return NOT_FOUND;
  }
  if (!row || row.revoked) return NOT_FOUND;
  if (Number(row.expires_at) !== expMs) return NOT_FOUND;
  if (expectedOwnerId != null && String(expectedOwnerId) !== String(row.owner_id)) return NOT_FOUND;

  const expected = Buffer.from(signDownload(secret, downloadId, expMs, String(row.owner_id)), "utf8");
  const presented = Buffer.from(sig, "utf8");
  if (presented.length !== expected.length || !crypto.timingSafeEqual(presented, expected)) {
    return NOT_FOUND;
  }
  // Stored-payload integrity: a tampered row must not serve bytes that
  // no longer match the digest the receipt binds.
  const digest = crypto.createHash("sha256").update(String(row.payload_json), "utf8").digest("hex");
  if (digest !== row.payload_sha256) return NOT_FOUND;

  return { ok: true, row };
}

/**
 * Verify, count the download, and return the payload.
 * `countDownload: false` (HEAD) verifies without counting — a header
 * probe is not a download.
 */
export function fetchMcpDownload(db, params = {}) {
  const verdict = verifyMcpDownload(db, params);
  if (!verdict.ok) return verdict;
  if (params.countDownload !== false) {
    const nowMs = Number.isFinite(params.now) ? params.now : Date.now();
    let info;
    try {
      info = db.prepare(
        "UPDATE mcp_result_downloads SET download_count = download_count + 1 WHERE id = ? AND revoked = 0 AND expires_at > ?",
      ).run(verdict.row.id, nowMs);
    } catch {
      return NOT_FOUND;
    }
    if (!info.changes) return NOT_FOUND;
  }
  let receipt = null;
  try { receipt = verdict.row.receipt_json ? JSON.parse(verdict.row.receipt_json) : null; } catch { receipt = null; }
  return {
    ok: true,
    id: verdict.row.id,
    tool: verdict.row.tool,
    payloadJson: String(verdict.row.payload_json),
    sha256: verdict.row.payload_sha256,
    bytes: verdict.row.bytes,
    receipt,
  };
}

/** Revoke one download; only its owner can. */
export function revokeMcpDownload(db, { id, ownerId } = {}) {
  if (!db) return { ok: false, error: "no_database" };
  const owner = ownerId != null ? String(ownerId).trim() : "";
  if (!owner || !MCP_DOWNLOAD_ID_RE.test(String(id || ""))) {
    return { ok: false, error: "not_found" };
  }
  let info;
  try {
    ensureMcpDownloadSchema(db);
    info = db.prepare(
      "UPDATE mcp_result_downloads SET revoked = 1 WHERE id = ? AND owner_id = ? AND revoked = 0",
    ).run(String(id), owner);
  } catch {
    return { ok: false, error: "download_store_failed" };
  }
  return info.changes ? { ok: true } : { ok: false, error: "not_found" };
}
