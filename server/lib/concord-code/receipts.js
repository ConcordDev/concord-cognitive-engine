// Concord Code change receipt (CC-RV-04) with the device-execution rule (CC-SBX-10).
//
// Dutch's overlay (Q1/Q2): Concord never runs a member's tests. They run in the
// member's own browser (the isolated runner), so any execution claim is the
// CLIENT's claim. This module:
//   - checks the client's run result against what the server knows (the patch
//     hash, the pin's two legs), and refuses anything that is not exactly
//     DEVICE_EXECUTED (a client saying "EXECUTED" is refused, not upgraded);
//   - composes one receipt from the patch hash, the gate verdict, the device
//     result and the cockpit step receipts, and signs it with attest.js.
//
// What the server signature means: "Concord received exactly these claims and
// checked them for consistency at issuedAt." It does NOT mean Concord ran the
// code; the receipt says so in `serverStatement`, and `device.attestedBy` is
// always "client". No new crypto here; attest.js does the signing.
import { verifyAttestation, canonicalJson, sha256Hex } from "../receipts/attest.js";
import { registerAttestationDeclaration, signAttestation } from "../receipts/declarations.js";
import { patchHashOf } from "./edits-hash.js";

export const CHANGE_RECEIPT_SCHEMA = "concord-code-change-receipt/1";
export const EXECUTION = Object.freeze({ NOT_EXECUTED: "NOT_EXECUTED", DEVICE_EXECUTED: "DEVICE_EXECUTED" });
export const DEVICE_LABEL = "ran on your device";
export const SERVER_STATEMENT = "Concord did not run this code. Any execution result here was reported by the member's browser (client-attested); Concord checked it for consistency and signed what it received.";

const MAX_TOTAL = 100_000;

/** SHA-256 of the patch text with line endings normalised, so CRLF checkouts hash the same. */
export function patchHash(patch) {
  if (typeof patch !== "string") throw new TypeError("patchHash: patch must be a string");
  return sha256Hex(patch.replace(/\r\n?/g, "\n"));
}

function leg(x) {
  if (!x || typeof x !== "object") return null;
  const n = (v) => (Number.isInteger(v) && v >= 0 && v <= MAX_TOTAL ? v : null);
  const total = n(x.total), passed = n(x.passed), failed = n(x.failed);
  if (x.ran !== true || total === null || passed === null || failed === null || passed + failed !== total) return null;
  return { ran: true, total, passed, failed };
}

/**
 * Check a client-reported run against the server's patch hash.
 * @returns {{ ok: true, device: object } | { ok: false, reason: string }}
 */
export function checkDeviceResult(input, expected) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, reason: "no_device_result" };
  if (input.execution !== EXECUTION.DEVICE_EXECUTED) return { ok: false, reason: "not_device_executed" };
  if (input.runner !== "browser") return { ok: false, reason: "unknown_runner" };
  if (!expected || typeof expected.patchHash !== "string") return { ok: false, reason: "no_server_patch_hash" };
  if (input.patchHash !== expected.patchHash) return { ok: false, reason: "patch_mismatch" };
  if (expected.pinPath && input.pinPath !== expected.pinPath) return { ok: false, reason: "pin_path_mismatch" };
  const pristine = leg(input.pristine);
  const fixed = leg(input.fixed);
  if (!pristine || !fixed) return { ok: false, reason: "malformed_legs" };
  const elapsedMs = Number.isFinite(input.elapsedMs) && input.elapsedMs >= 0 ? Math.round(input.elapsedMs) : null;
  const language = typeof input.language === "string" ? input.language.slice(0, 32) : null;
  return {
    ok: true,
    device: {
      execution: EXECUTION.DEVICE_EXECUTED,
      label: DEVICE_LABEL,
      attestedBy: "client",
      runner: "browser",
      language,
      pinPath: input.pinPath ?? null,
      pristine,
      fixed,
      // The pin holds only if it fails on the pristine code and passes on the fix.
      pinHeld: pristine.failed >= 1 && fixed.total >= 1 && fixed.failed === 0,
      elapsedMs,
    },
  };
}

function gateSummary(gate) {
  if (!gate || typeof gate !== "object") return { present: false, ok: false, label: "NOT CHECKED, NOT EXECUTED" };
  const label = String(gate.label || "");
  // A gate verdict can never itself claim execution: strip any such label.
  const safe = /EXECUTED/.test(label) && !/NOT EXECUTED/.test(label) ? "NOT CHECKED, NOT EXECUTED" : label;
  return { present: true, ok: gate.ok === true, label: safe };
}

function stepSummary(r, keys) {
  if (!r || typeof r !== "object" || Array.isArray(r)) return null;
  const v = verifyAttestation(r, keys);
  return {
    stepId: r.stepId ?? null,
    tool: typeof r.tool === "string" ? r.tool : null,
    ok: r.ok === true,
    digest: r.signature?.digest || sha256Hex(canonicalJson(r)),
    signatureValid: v.valid === true,
  };
}

/**
 * Compose and sign the change receipt.
 * `edits` (optional, [{path, content}]) adds `editsHash`, the canonical hash of
 * the files the patch produces (edits-hash.js), so a receipt's diff hash
 * (`patchHash`) is tied to the edits a batch is applied with. Null without edits.
 * @param {{ ticketId: string, patch: string, pinPath?: string, gate?: object, device?: object, edits?: object[],
 *           stepReceipts?: object[], keys?: Record<string,string>|null, now?: () => string }} a
 */
export function composeChangeReceipt(a) {
  if (!a || typeof a.ticketId !== "string" || !a.ticketId) throw new TypeError("composeChangeReceipt: ticketId required");
  const ph = patchHash(a.patch);
  const gate = gateSummary(a.gate);
  const checked = a.device === undefined || a.device === null
    ? { ok: false, reason: "no_device_result" }
    : checkDeviceResult(a.device, { patchHash: ph, pinPath: a.pinPath });
  // DEVICE_EXECUTED only with a passing gate and an accepted device result; otherwise NOT_EXECUTED.
  const executed = gate.ok && checked.ok;
  const body = {
    receiptSchema: CHANGE_RECEIPT_SCHEMA,
    ticketId: a.ticketId,
    patchHash: ph,
    editsHash: Array.isArray(a.edits) && a.edits.length ? patchHashOf(a.edits) : null,
    pinPath: a.pinPath ?? null,
    gate,
    execution: executed ? EXECUTION.DEVICE_EXECUTED : EXECUTION.NOT_EXECUTED,
    device: executed ? checked.device : null,
    deviceRefused: checked.ok ? (gate.ok ? null : "gate_failed") : (a.device == null ? null : checked.reason),
    steps: (a.stepReceipts || []).map((r) => stepSummary(r, a.keys ?? null)).filter(Boolean),
    serverStatement: SERVER_STATEMENT,
  };
  // Signed only through the declaration gate (CHANGE_RECEIPT_SCHEMA below): a body that breaks the rules is refused.
  const out = signAttestation(body, a.now ? { now: a.now } : {});
  if (!out.signed) throw new Error(`composeChangeReceipt: refused to sign (${out.reason})`);
  return out.receipt;
}

/**
 * Verify a change receipt: the signature, and the rules a valid one must keep.
 * @returns {{ valid: boolean, reason: string | null }}
 */
export function verifyChangeReceipt(receipt, keys = null) {
  const v = verifyAttestation(receipt, keys);
  if (!v.valid) return { valid: false, reason: v.reason || "bad_signature" };
  const bad = changeReceiptRuleViolation(receipt);
  return bad ? { valid: false, reason: bad } : { valid: true, reason: null };
}

/** The rules every change receipt keeps, signed or verified: null, or the first one it breaks. */
export function changeReceiptRuleViolation(receipt) {
  if (receipt.receiptSchema !== CHANGE_RECEIPT_SCHEMA) return "wrong_schema";
  if (!Object.values(EXECUTION).includes(receipt.execution)) return "bad_execution";
  if (receipt.execution === EXECUTION.DEVICE_EXECUTED) {
    if (!receipt.device || receipt.device.attestedBy !== "client" || receipt.device.execution !== EXECUTION.DEVICE_EXECUTED) {
      return "device_claim_not_client_attested";
    }
    if (!receipt.gate?.ok) return "executed_without_gate";
  } else if (receipt.device) {
    return "device_block_without_execution";
  }
  if (receipt.serverStatement !== SERVER_STATEMENT) return "statement_changed";
  return null;
}

registerAttestationDeclaration(CHANGE_RECEIPT_SCHEMA, { statement: SERVER_STATEMENT, check: changeReceiptRuleViolation });
