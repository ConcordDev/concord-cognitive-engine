// CC-SBX-10 + CC-RV-04 pins: the change receipt verifies; tampering with any
// field fails; a client cannot turn its claim into EXECUTED; the server never
// claims it ran the code.
import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { resetSigningKeyCache, attestReceipt } from "../../lib/receipts/attest.js";
import {
  composeChangeReceipt, verifyChangeReceipt, checkDeviceResult, patchHash,
  EXECUTION, CHANGE_RECEIPT_SCHEMA, SERVER_STATEMENT, DEVICE_LABEL,
} from "../../lib/concord-code/receipts.js";

const ENV_KEYS = ["CONCORD_RECEIPT_SIGNING_KEY", "CONCORD_RECEIPT_SIGNING_KEY_PATH", "CONCORD_RECEIPT_EXTRA_PUBLIC_KEYS"];
const saved = {};
function useFreshKey() {
  const { privateKey } = crypto.generateKeyPairSync("ed25519");
  delete process.env.CONCORD_RECEIPT_SIGNING_KEY_PATH;
  process.env.CONCORD_RECEIPT_SIGNING_KEY = privateKey.export({ type: "pkcs8", format: "pem" });
  resetSigningKeyCache();
}
beforeEach(() => { for (const k of ENV_KEYS) saved[k] = process.env[k]; useFreshKey(); });
afterEach(() => { for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } resetSigningKeyCache(); });

const PATCH = "--- a/src/total.js\n+++ b/src/total.js\n@@ -1 +1 @@\n-export const t = (xs) => xs.reduce((s, x) => s + x.price, 0);\n+export const t = (xs) => xs.reduce((s, x) => s + x.price * x.qty, 0);\n";
const PIN = "src/total.pin.test.js";
const gateOk = { ok: true, label: "TYPECHECKED, NOT EXECUTED", execution: "NOT_EXECUTED" };
const device = (over = {}) => ({
  execution: "DEVICE_EXECUTED", runner: "browser", language: "javascript", pinPath: PIN, patchHash: patchHash(PATCH),
  pristine: { ran: true, total: 2, passed: 1, failed: 1 }, fixed: { ran: true, total: 2, passed: 2, failed: 0 }, elapsedMs: 41.6, ...over,
});
const step = (seq, tool) => attestReceipt({ kind: "cockpit.step.v1", runId: "r1", stepId: `s${seq}`, seq, tool, argsHash: "a", resultHash: "b", ok: true, checks: [] });
const good = () => composeChangeReceipt({ ticketId: "FIX-1", patch: PATCH, pinPath: PIN, gate: gateOk, device: device(), stepReceipts: [step(1, "read_file"), step(2, "propose_patch")] });

describe("composeChangeReceipt", () => {
  test("a good device run gives a signed DEVICE_EXECUTED receipt, client-attested, that verifies", () => {
    const r = good();
    assert.equal(r.receiptSchema, CHANGE_RECEIPT_SCHEMA);
    assert.equal(r.execution, EXECUTION.DEVICE_EXECUTED);
    assert.equal(r.device.attestedBy, "client");
    assert.equal(r.device.label, DEVICE_LABEL);
    assert.equal(r.device.pinHeld, true);
    assert.equal(r.device.elapsedMs, 42);
    assert.equal(r.serverStatement, SERVER_STATEMENT);
    assert.match(r.serverStatement, /did not run this code/);
    assert.equal(r.patchHash, patchHash(PATCH));
    assert.deepEqual(r.steps.map((s) => [s.stepId, s.tool, s.signatureValid]), [["s1", "read_file", true], ["s2", "propose_patch", true]]);
    assert.ok(r.signature.signature, "signed");
    assert.deepEqual(verifyChangeReceipt(r), { valid: true, reason: null });
  });

  test("tampering with any field fails verification", () => {
    const r = good();
    const paths = [
      ["ticketId"], ["patchHash"], ["pinPath"], ["execution"], ["gate", "ok"], ["gate", "label"],
      ["device", "pinHeld"], ["device", "fixed", "failed"], ["device", "pristine", "failed"], ["device", "attestedBy"],
      ["device", "elapsedMs"], ["steps", 0, "digest"], ["steps", 1, "signatureValid"], ["serverStatement"], ["issuedAt"], ["deviceRefused"],
    ];
    for (const p of paths) {
      const t = structuredClone(r);
      let o = t;
      for (const k of p.slice(0, -1)) o = o[k];
      const last = p.at(-1);
      o[last] = typeof o[last] === "number" ? o[last] + 1 : typeof o[last] === "boolean" ? !o[last] : o[last] === null ? "x" : `${o[last]}x`;
      assert.equal(verifyChangeReceipt(t).valid, false, `tampered ${p.join(".")}`);
    }
    const added = structuredClone(r); added.executedBy = "server";
    assert.equal(verifyChangeReceipt(added).valid, false, "an added field fails too");
  });

  test("a client claiming EXECUTED (or anything but DEVICE_EXECUTED) is refused and the receipt says NOT_EXECUTED", () => {
    for (const execution of ["EXECUTED", "SERVER_EXECUTED", "executed", undefined, "DEVICE_EXECUTED "]) {
      const r = composeChangeReceipt({ ticketId: "FIX-1", patch: PATCH, pinPath: PIN, gate: gateOk, device: device({ execution }) });
      assert.equal(r.execution, EXECUTION.NOT_EXECUTED, String(execution));
      assert.equal(r.device, null);
      assert.equal(r.deviceRefused, "not_device_executed");
      assert.equal(verifyChangeReceipt(r).valid, true, "an honest NOT_EXECUTED receipt still verifies");
      assert.doesNotMatch(JSON.stringify(r), /"EXECUTED"|SERVER_EXECUTED/);
    }
  });

  test("a device result for a different patch, pin, or with malformed legs is refused", () => {
    const cases = [
      [device({ patchHash: patchHash(PATCH + "\n// sneaky") }), "patch_mismatch"],
      [device({ pinPath: "src/other.test.js" }), "pin_path_mismatch"],
      [device({ runner: "server" }), "unknown_runner"],
      [device({ fixed: { ran: true, total: 2, passed: 2, failed: 1 } }), "malformed_legs"],
      [device({ pristine: { ran: false, total: 1, passed: 0, failed: 1 } }), "malformed_legs"],
      [device({ fixed: { ran: true, total: -1, passed: 0, failed: -1 } }), "malformed_legs"],
      [device({ fixed: { ran: true, total: 1.5, passed: 1.5, failed: 0 } }), "malformed_legs"],
    ];
    for (const [d, reason] of cases) {
      const r = composeChangeReceipt({ ticketId: "FIX-1", patch: PATCH, pinPath: PIN, gate: gateOk, device: d });
      assert.equal(r.execution, EXECUTION.NOT_EXECUTED, reason);
      assert.equal(r.deviceRefused, reason);
    }
  });

  test("CRLF and LF patches hash the same; a pin that did not hold is recorded honestly", () => {
    assert.equal(patchHash(PATCH), patchHash(PATCH.replace(/\n/g, "\r\n")));
    const r = composeChangeReceipt({ ticketId: "FIX-2", patch: PATCH, pinPath: PIN, gate: gateOk, device: device({ pristine: { ran: true, total: 2, passed: 2, failed: 0 } }) });
    assert.equal(r.execution, EXECUTION.DEVICE_EXECUTED, "it ran on the device");
    assert.equal(r.device.pinHeld, false, "but the pin passed on pristine, so it did not hold");
  });

  test("a failed gate never becomes DEVICE_EXECUTED; a gate label can never claim execution", () => {
    const failed = composeChangeReceipt({ ticketId: "FIX-3", patch: PATCH, pinPath: PIN, gate: { ok: false, label: "GATE FAILED, NOT EXECUTED" }, device: device() });
    assert.equal(failed.execution, EXECUTION.NOT_EXECUTED);
    assert.equal(failed.deviceRefused, "gate_failed");
    const sneaky = composeChangeReceipt({ ticketId: "FIX-3", patch: PATCH, gate: { ok: true, label: "EXECUTED" } });
    assert.equal(sneaky.gate.label, "NOT CHECKED, NOT EXECUTED");
    const none = composeChangeReceipt({ ticketId: "FIX-4", patch: PATCH });
    assert.equal(none.execution, EXECUTION.NOT_EXECUTED);
    assert.equal(none.deviceRefused, null, "no device result is not a refusal");
  });

  test("a step receipt with a broken signature is recorded as such, not hidden", () => {
    const bad = step(3, "run_typecheck"); bad.ok = false;
    const r = composeChangeReceipt({ ticketId: "FIX-5", patch: PATCH, stepReceipts: [bad, null, "x"] });
    assert.deepEqual(r.steps.map((s) => s.signatureValid), [false]);
  });
});

describe("verifyChangeReceipt rules beyond the signature", () => {
  test("a correctly signed body that breaks the rules is refused", () => {
    const sign = (over) => { const { signature: _s, issuedAt: _i, ...b } = good(); return attestReceipt({ ...b, ...over }); };
    assert.equal(verifyChangeReceipt(sign({ execution: "EXECUTED" })).reason, "bad_execution");
    assert.equal(verifyChangeReceipt(sign({ device: { ...good().device, attestedBy: "server" } })).reason, "device_claim_not_client_attested");
    assert.equal(verifyChangeReceipt(sign({ gate: { present: true, ok: false, label: "x" } })).reason, "executed_without_gate");
    assert.equal(verifyChangeReceipt(sign({ execution: "NOT_EXECUTED" })).reason, "device_block_without_execution");
    assert.equal(verifyChangeReceipt(sign({ serverStatement: "Concord ran this code." })).reason, "statement_changed");
    assert.equal(verifyChangeReceipt(sign({ receiptSchema: "concord-calc-receipt/2" })).reason, "wrong_schema");
  });

  test("with no signing key the receipt says why and does not verify", () => {
    for (const k of ENV_KEYS) delete process.env[k];
    resetSigningKeyCache();
    const r = good();
    assert.equal(r.signature.signature, null);
    assert.equal(r.signature.reason, "no_signing_key");
    assert.equal(verifyChangeReceipt(r).valid, false);
  });

  test("checkDeviceResult refuses a missing server hash rather than trusting the client's", () => {
    assert.equal(checkDeviceResult(device(), {}).reason, "no_server_patch_hash");
    assert.equal(checkDeviceResult(null, { patchHash: "x" }).reason, "no_device_result");
  });
});
