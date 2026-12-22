// server/lib/conkay/nextgen/turn-ledger.js
//
// Signed turn ledger (NEXT-GEN-AUDIT item 3): every Kay turn leaves a
// verifiable record -- prompt hash + brain/model + tool calls + plug
// trace + evidence SHA + receipt IDs -- attested with the receipts
// Ed25519 machinery (server/lib/receipts/attest.js) and persisted to
// conkay_turn_ledger (migration 541). "AI said PASS" becomes a chain
// a third party can re-check: verifyTurn() rebuilds the attested body
// from the stored columns, recomputes the canonical digest, and runs
// verifyAttestation over it.
//
// Honesty rules kept here:
//   - The prompt itself is NEVER stored. Only its SHA-256 lands in
//     prompt_hash / the attested body, and any exact copy of the
//     prompt text embedded in toolCalls/plugTrace strings is scrubbed
//     to a hash reference before storage, so the ledger cannot leak
//     the prompt through a side field.
//   - Unsigned is honest, not fatal. When no signing key is
//     configured signing step returns signature: null with a reason
//     (e.g. "no_signing_key"); that block is stored verbatim, the
//     digest is still stored and still recomputable, and verifyTurn
//     reports signed: false with the reason preserved instead of
//     pretending a signature exists. This module never generates a
//     throwaway key (attest.js's rule, inherited).
//   - Tamper is detected by digest, not by trust: editing any stored
//     column that feeds the body (tool calls, plug trace, prompt
//     hash, receipt ids, ...) makes the recomputed digest disagree
//     with the stored digest and verifyTurn says digest_mismatch.

import { randomUUID } from "node:crypto";
import { registerAttestationDeclaration, signAttestation } from "../../receipts/declarations.js";
import { canonicalJson, sha256Hex, verifyAttestation } from "../../receipts/attest.js";

export const TURN_LEDGER_VERSION = "1.0.0";
export const TURN_KIND = "conkay_turn";
export const TURN_RECEIPT_SCHEMA = "conkay-turn/1";

const nonEmpty = (v) => typeof v === "string" && v.trim().length > 0;
const SHA256_HEX = /^[0-9a-f]{64}$/i;

/** SHA-256 hex of a prompt. The only form in which a prompt may be recorded. */
export function promptHashOf(prompt) {
  if (typeof prompt !== "string") throw new TypeError("promptHashOf: prompt must be a string");
  return sha256Hex(prompt);
}

/** Deep-scrub exact prompt text out of strings inside a JSON-shaped value. */
function scrubPrompt(value, prompt, promptHash) {
  if (!prompt) return value;
  if (typeof value === "string") {
    return value.includes(prompt) ? value.split(prompt).join(`[prompt sha256:${promptHash}]`) : value;
  }
  if (Array.isArray(value)) return value.map((v) => scrubPrompt(v, prompt, promptHash));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrubPrompt(v, prompt, promptHash)]));
  }
  return value;
}

/**
 * The attested body for a turn. verifyTurn rebuilds exactly this
 * shape from a stored row, so every field here must round-trip
 * through the conkay_turn_ledger columns (JSON columns parsed back,
 * created_at as issuedAt).
 */
function turnBody({ id, userId, designId, promptHash, brain, model, toolCalls, plugTrace, evidenceSha, receiptIds, createdAt }) {
  return {
    receiptSchema: TURN_RECEIPT_SCHEMA,
    kind: TURN_KIND,
    version: 1,
    id,
    userId,
    designId: designId ?? null,
    promptHash,
    brain: brain ?? null,
    model: model ?? null,
    toolCalls: toolCalls ?? [],
    plugTrace: plugTrace ?? [],
    evidenceSha: evidenceSha ?? null,
    receiptIds: receiptIds ?? [],
    issuedAt: createdAt,
  };
}

// The signature on a turn covers the log entry only. It never says a tool's numbers are right.
registerAttestationDeclaration(TURN_RECEIPT_SCHEMA, {
  statement: "Concord recorded this conversation turn; it did not check the results of the tools it lists.",
  check(body) {
    if (body.kind !== TURN_KIND) return "wrong_kind";
    if (!SHA256_HEX.test(String(body.promptHash))) return "prompt_hash_missing";
    if ("prompt" in body) return "prompt_text_present";
    const claim = ["verdict", "results", "outputs", "referenceCheck"].find((k) => k in body);
    return claim ? `result_claim_present:${claim}` : null;
  },
});

/**
 * Record one turn. db is required (this is a ledger, not a value
 * object). Pass `prompt` (hashed here, never stored) or a precomputed
 * `promptHash` (64-hex; when both are given they must agree).
 * Returns the stored turn as listTurns/verifyTurn see it, plus
 * `signed` and `signatureReason` so the caller can surface an
 * unsigned record honestly instead of discovering it later.
 */
export function recordTurn(db, {
  userId, designId = null, prompt = null, promptHash = null,
  brain = null, model = null, toolCalls = [], plugTrace = [],
  evidenceSha = null, receiptIds = [],
  now = () => new Date().toISOString(), id = randomUUID(),
} = {}) {
  if (!db || typeof db.prepare !== "function") throw new TypeError("recordTurn: db with prepare() is required");
  if (!nonEmpty(userId)) throw new TypeError("recordTurn: userId is required");
  if (prompt == null && promptHash == null) throw new TypeError("recordTurn: prompt or promptHash is required");
  if (prompt != null && typeof prompt !== "string") throw new TypeError("recordTurn: prompt must be a string");
  const hash = prompt != null ? promptHashOf(prompt) : String(promptHash).toLowerCase();
  if (!SHA256_HEX.test(hash)) throw new TypeError("recordTurn: promptHash must be 64-hex sha256");
  if (prompt != null && promptHash != null && String(promptHash).toLowerCase() !== hash) {
    throw new TypeError("recordTurn: promptHash does not match prompt");
  }
  if (!Array.isArray(toolCalls)) throw new TypeError("recordTurn: toolCalls must be an array");
  if (!Array.isArray(plugTrace)) throw new TypeError("recordTurn: plugTrace must be an array");
  if (!Array.isArray(receiptIds)) throw new TypeError("recordTurn: receiptIds must be an array");

  const createdAt = now();
  const body = turnBody({
    id, userId, designId, promptHash: hash, brain, model,
    toolCalls: scrubPrompt(toolCalls, prompt, hash),
    plugTrace: scrubPrompt(plugTrace, prompt, hash),
    evidenceSha, receiptIds, createdAt,
  });
  // signing stamps issuedAt itself; pin it to createdAt so the
  // stored row (created_at column) rebuilds the identical body.
  const attested = signAttestation(body, { now: () => createdAt });
  if (!attested.receipt) throw new TypeError(`recordTurn: ${attested.reason}`);
  const signature = attested.receipt.signature;

  db.prepare(`INSERT INTO conkay_turn_ledger
      (id, user_id, design_id, prompt_hash, brain, model, tool_calls_json, plug_trace_json,
       evidence_sha, receipt_ids_json, digest, signature_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(
      id, userId, body.designId, hash, body.brain, body.model,
      JSON.stringify(body.toolCalls), JSON.stringify(body.plugTrace),
      body.evidenceSha, JSON.stringify(body.receiptIds),
      signature.digest, JSON.stringify(signature), createdAt,
    );

  return {
    ...rowToTurn({
      id, user_id: userId, design_id: body.designId, prompt_hash: hash,
      brain: body.brain, model: body.model,
      tool_calls_json: JSON.stringify(body.toolCalls),
      plug_trace_json: JSON.stringify(body.plugTrace),
      evidence_sha: body.evidenceSha, receipt_ids_json: JSON.stringify(body.receiptIds),
      digest: signature.digest, signature_json: JSON.stringify(signature),
      created_at: createdAt,
    }),
    signed: signature.signature != null,
    signatureReason: signature.reason ?? null,
  };
}

function parseJson(text, fallback) {
  try { return JSON.parse(text); } catch { return fallback; }
}

/** A conkay_turn_ledger row (snake_case columns) as a camelCase turn. */
export function rowToTurn(row) {
  if (!row || typeof row !== "object") return null;
  return {
    id: row.id,
    userId: row.user_id,
    designId: row.design_id ?? null,
    promptHash: row.prompt_hash,
    brain: row.brain ?? null,
    model: row.model ?? null,
    toolCalls: parseJson(row.tool_calls_json ?? "[]", []),
    plugTrace: parseJson(row.plug_trace_json ?? "[]", []),
    evidenceSha: row.evidence_sha ?? null,
    receiptIds: parseJson(row.receipt_ids_json ?? "[]", []),
    digest: row.digest,
    signature: row.signature_json ? parseJson(row.signature_json, null) : null,
    createdAt: row.created_at,
  };
}

/**
 * Verify a stored row (raw snake_case row, as SELECT returns it).
 * Recomputes the canonical digest from the columns and runs
 * verifyAttestation over the rebuilt body. `keys` defaults to this
 * process's published keys (attest.js).
 *
 * Returns { valid, digestValid, signed, signatureValid,
 * signatureReason, attestation, reason }:
 *   - digestValid: recomputed digest === stored digest (and the
 *     signature block's digest, when present). This is the tamper
 *     check and it works signed or unsigned.
 *   - signed / signatureValid: signatureValid is true/false when a
 *     signature exists, null when the record is honestly unsigned --
 *     in which case signatureReason preserves why (e.g.
 *     "no_signing_key") and attestation carries verifyAttestation's
 *     own unsigned verdict.
 *   - valid: digestValid AND signatureValid !== false. An unsigned
 *     but untampered turn is valid-as-a-digest-record; callers that
 *     require a signature must also check `signed`.
 */
export function verifyTurn(row, keys = null) {
  const turn = rowToTurn(row);
  if (!turn || !nonEmpty(turn.id) || !nonEmpty(turn.digest)) {
    return { valid: false, digestValid: false, signed: false, signatureValid: null, signatureReason: null, attestation: null, reason: "malformed_row" };
  }
  const body = turnBody({ ...turn, createdAt: turn.createdAt });
  const digest = sha256Hex(canonicalJson(body));
  const block = turn.signature && typeof turn.signature === "object" ? turn.signature : null;
  const digestValid = digest === turn.digest && (!block || block.digest === turn.digest);
  const attestation = verifyAttestation({ ...body, signature: block }, keys);
  const signed = !!(block && block.signature != null);
  const signatureValid = signed ? attestation.valid : null;
  const signatureReason = block && typeof block.reason === "string" ? block.reason : null;
  const valid = digestValid && signatureValid !== false;
  return {
    valid,
    digestValid,
    signed,
    signatureValid,
    signatureReason,
    attestation,
    reason: valid ? null : (!digestValid ? "digest_mismatch" : attestation.reason),
  };
}

/** Turns for a user and/or design, newest first. At least one filter is required. */
export function listTurns(db, { userId = null, designId = null, limit = 50 } = {}) {
  if (!db || typeof db.prepare !== "function") throw new TypeError("listTurns: db with prepare() is required");
  if (!nonEmpty(userId) && !nonEmpty(designId)) throw new TypeError("listTurns: userId or designId is required");
  const cap = Math.min(Math.max(1, Math.floor(limit) || 50), 500);
  const where = [];
  const args = [];
  if (nonEmpty(userId)) { where.push("user_id = ?"); args.push(userId); }
  if (nonEmpty(designId)) { where.push("design_id = ?"); args.push(designId); }
  const rows = db.prepare(
    `SELECT * FROM conkay_turn_ledger WHERE ${where.join(" AND ")} ORDER BY created_at DESC, rowid DESC LIMIT ?`,
  ).all(...args, cap);
  return rows.map(rowToTurn);
}

/** One turn by id, or null. */
export function getTurn(db, id) {
  if (!db || typeof db.prepare !== "function") throw new TypeError("getTurn: db with prepare() is required");
  const row = db.prepare("SELECT * FROM conkay_turn_ledger WHERE id = ?").get(id);
  return row ? rowToTurn(row) : null;
}
