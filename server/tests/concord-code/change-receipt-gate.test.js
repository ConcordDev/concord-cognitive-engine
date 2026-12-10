// REC-INT-01: the Concord Code change receipt is signed only through the
// declaration gate (lib/receipts/declarations.js signAttestation), which signs
// a registered schema only when the body keeps that schema's rules. A body
// that breaks them is refused and never carries a signature.
import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { resetSigningKeyCache, verifyAttestation } from "../../lib/receipts/attest.js";
import { signAttestation } from "../../lib/receipts/declarations.js";
import {
  composeChangeReceipt, verifyChangeReceipt, changeReceiptRuleViolation, patchHash,
  EXECUTION, CHANGE_RECEIPT_SCHEMA, SERVER_STATEMENT,
} from "../../lib/concord-code/receipts.js";

const ENV_KEYS = ["CONCORD_RECEIPT_SIGNING_KEY", "CONCORD_RECEIPT_SIGNING_KEY_PATH", "CONCORD_RECEIPT_EXTRA_PUBLIC_KEYS"];
const saved = {};
beforeEach(() => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  delete process.env.CONCORD_RECEIPT_SIGNING_KEY_PATH;
  process.env.CONCORD_RECEIPT_SIGNING_KEY = crypto.generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" });
  resetSigningKeyCache();
});
afterEach(() => { for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } resetSigningKeyCache(); });

const body = (over = {}) => ({
  receiptSchema: CHANGE_RECEIPT_SCHEMA, ticketId: "FIX-1", patchHash: patchHash("x"), editsHash: null, pinPath: null,
  gate: { present: true, ok: true, label: "TYPECHECKED, NOT EXECUTED" }, execution: EXECUTION.NOT_EXECUTED,
  device: null, deviceRefused: null, steps: [], serverStatement: SERVER_STATEMENT, ...over,
});

describe("change receipts go through the declaration gate", () => {
  test("a body that keeps the rules is signed and verifies", () => {
    const out = signAttestation(body());
    assert.equal(out.signed, true);
    assert.equal(verifyAttestation(out.receipt).valid, true);
    assert.deepEqual(verifyChangeReceipt(out.receipt), { valid: true, reason: null });
  });

  for (const [why, over, reason] of [
    ["claims execution with no device block", { execution: EXECUTION.DEVICE_EXECUTED }, "device_claim_not_client_attested"],
    ["claims execution through a failed gate", { execution: EXECUTION.DEVICE_EXECUTED, gate: { present: true, ok: false, label: "x" }, device: { attestedBy: "client", execution: EXECUTION.DEVICE_EXECUTED } }, "executed_without_gate"],
    ["carries a device block without execution", { device: { attestedBy: "client" } }, "device_block_without_execution"],
    ["changes the server statement", { serverStatement: "Concord ran this code." }, "statement_changed"],
    ["uses an unknown execution value", { execution: "EXECUTED" }, "bad_execution"],
  ]) {
    test(`refused, never signed: ${why}`, () => {
      const b = body(over);
      assert.equal(changeReceiptRuleViolation(b), reason);
      const out = signAttestation(b);
      assert.deepEqual(out, { signed: false, reason: `rule_violation:${reason}` });
      assert.equal(b.signature, undefined);
    });
  }

  test("an unregistered schema is never signed", () => {
    assert.deepEqual(signAttestation(body({ receiptSchema: "something-else/1" })), { signed: false, reason: "missing_declaration" });
    assert.deepEqual(signAttestation(null), { signed: false, reason: "malformed" });
  });

  test("composeChangeReceipt still returns a signed receipt that verifies", () => {
    const r = composeChangeReceipt({ ticketId: "FIX-2", patch: "p", gate: { ok: true, label: "TYPECHECKED, NOT EXECUTED" } });
    assert.equal(r.execution, EXECUTION.NOT_EXECUTED);
    assert.deepEqual(verifyChangeReceipt(r), { valid: true, reason: null });
  });
});
