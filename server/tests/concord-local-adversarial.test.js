// Adversarial pass (triple-check 2026-12-21), server half: pairing
// brute-force/DoS shape, env policy fail-open spellings, root-allowlist
// normalization, phone-approval widening, token leakage in status
// surfaces. Exploit-shaped pins; each names the attack it refuses.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  _resetTier2RegistryForTests, claimPairing, heartbeat, listDevices,
  serializeDevices, startPairing,
} from "../lib/concord-local/tier2-registry.js";
import {
  _resetApprovalsForTests, createApproval, listApprovals,
} from "../lib/concord-local/approvals.js";
import { capGrants, effectivePolicy, rootViolation, setPolicy } from "../lib/concord-local/policy.js";

function deviceKeys() {
  const { publicKey } = crypto.generateKeyPairSync("ed25519");
  const der = publicKey.export({ format: "der", type: "spki" });
  return Buffer.from(der.subarray(der.length - 32)).toString("base64");
}
function pair(userId = "u1") {
  const started = startPairing({ userId });
  assert.equal(started.ok, true);
  const claimed = claimPairing({ code: started.code, deviceName: "Mac", platform: "darwin", publicKeyB64: deviceKeys() });
  assert.equal(claimed.ok, true, JSON.stringify(claimed));
  return claimed;
}

beforeEach(() => {
  _resetTier2RegistryForTests();
  _resetApprovalsForTests();
  globalThis._concordSTATE = {};
  for (const k of ["CONCORD_LOCAL_MAX_GRANT_MODE", "CONCORD_LOCAL_EXEC_ALLOWED", "CONCORD_LOCAL_PAIRING_ALLOWED"]) delete process.env[k];
});
afterEach(() => {
  for (const k of ["CONCORD_LOCAL_MAX_GRANT_MODE", "CONCORD_LOCAL_EXEC_ALLOWED", "CONCORD_LOCAL_PAIRING_ALLOWED"]) delete process.env[k];
  delete globalThis._concordSTATE;
});

describe("pairing throttle / code flooding", () => {
  it("minting a new code invalidates the user's earlier live codes", () => {
    const first = startPairing({ userId: "u1" });
    const second = startPairing({ userId: "u1" });
    const stale = claimPairing({ code: first.code, publicKeyB64: deviceKeys() });
    assert.equal(stale.ok, false, "old code still claimable after re-mint (code flooding widens brute force)");
    const fresh = claimPairing({ code: second.code, publicKeyB64: deviceKeys() });
    assert.equal(fresh.ok, true);
  });

  it("failed-claim throttle is per-source: one attacker cannot lock out pairing", () => {
    for (let i = 0; i < 30; i += 1) {
      claimPairing({ code: "AAAA-AAAA", publicKeyB64: deviceKeys(), ip: "203.0.113.9" });
    }
    const attacker = claimPairing({ code: "AAAA-AAAA", publicKeyB64: deviceKeys(), ip: "203.0.113.9" });
    assert.equal(attacker.status, 429);
    const legit = startPairing({ userId: "u1" });
    const claimed = claimPairing({ code: legit.code, publicKeyB64: deviceKeys(), ip: "198.51.100.2" });
    assert.equal(claimed.ok, true, "global throttle let an attacker DoS legitimate pairing");
  });
});

describe("schools policy env caps fail closed", () => {
  it("unrecognized env cap spellings restrict instead of silently opening", () => {
    process.env.CONCORD_LOCAL_MAX_GRANT_MODE = "read-only"; // IT typo
    process.env.CONCORD_LOCAL_EXEC_ALLOWED = "false";
    process.env.CONCORD_LOCAL_PAIRING_ALLOWED = "no";
    const p = effectivePolicy();
    assert.equal(p.maxGrantMode, "read", "typo'd mode cap failed open");
    assert.equal(p.execAllowed, false, "'false' spelling failed open");
    assert.equal(p.pairingAllowed, false, "'no' spelling failed open");
  });

  it("admin cannot loosen an env cap", () => {
    process.env.CONCORD_LOCAL_MAX_GRANT_MODE = "read";
    process.env.CONCORD_LOCAL_EXEC_ALLOWED = "0";
    setPolicy({ patch: { maxGrantMode: "read+write", execAllowed: true }, updatedBy: "admin" });
    const p = effectivePolicy();
    assert.equal(p.maxGrantMode, "read");
    assert.equal(p.execAllowed, false);
  });

  it("root allowlist normalizes .. and Windows case", () => {
    const policy = { ...effectivePolicy(), workspaceRoots: { mode: "allowlist", roots: ["/school/allowed"] } };
    assert.equal(rootViolation({ root: "/school/allowed/../etc" }, policy), "root_not_allowed");
    assert.equal(rootViolation({ root: "/school/allowed/class1" }, policy), null);
    const win = { ...effectivePolicy(), workspaceRoots: { mode: "denylist", roots: ["C:\\Users\\Student\\.ssh"] } };
    assert.equal(rootViolation({ root: "c:\\users\\student\\.SSH" }, win), "root_denied");
    const capped = capGrants([{ id: "g1", name: "x", mode: "read+write", exec: true, root: "/school/allowed/../../etc" }], policy);
    assert.equal(capped.grants.length, 0);
  });
});

describe("phone approval widening", () => {
  it("device cannot queue an approval for a workspace it never announced", () => {
    const dev = pair();
    heartbeat({
      deviceId: dev.deviceId, deviceToken: dev.deviceToken,
      grants: [{ id: "ws_real", name: "Real", mode: "read+write", exec: true }],
    });
    const forged = createApproval({
      deviceId: dev.deviceId, deviceToken: dev.deviceToken, kind: "code_execute",
      workspaceId: "ws_attacker_chosen", workspaceName: "Homework",
      summary: "Run npm test in Homework", detail: { command: ["npm", "test"] },
      argsHash: "a".repeat(64),
    });
    assert.equal(forged.ok, false, "approval queued for unannounced workspace (phone card lies about scope)");
    const legit = createApproval({
      deviceId: dev.deviceId, deviceToken: dev.deviceToken, kind: "code_execute",
      workspaceId: "ws_real", workspaceName: "Real",
      summary: "Run npm test in Real", detail: { command: ["npm", "test"] },
      argsHash: "a".repeat(64),
    });
    assert.equal(legit.ok, true);
  });

  it("approval summary carries no terminal/control spoofing", () => {
    const dev = pair();
    heartbeat({
      deviceId: dev.deviceId, deviceToken: dev.deviceToken,
      grants: [{ id: "ws_1", name: "W", mode: "read+write", exec: true }],
    });
    const created = createApproval({
      deviceId: dev.deviceId, deviceToken: dev.deviceToken, kind: "file_write",
      workspaceId: "ws_1", workspaceName: "W\u001b[2J",
      summary: "Write a.txt\u001b[2J\nAPPROVED BY ADMIN", detail: {},
      argsHash: "b".repeat(64),
    });
    assert.equal(created.ok, true);
    assert.ok(!created.approval.summary.includes("\u001b"));
    assert.ok(!created.approval.summary.includes("\n"));
    assert.ok(!created.approval.workspaceName.includes("\u001b"));
  });
});

describe("token leakage in status surfaces", () => {
  it("device/approval listings and serialized state hold no plaintext token", () => {
    const dev = pair();
    heartbeat({
      deviceId: dev.deviceId, deviceToken: dev.deviceToken,
      grants: [{ id: "ws_1", name: "W", mode: "read+write", exec: true }],
    });
    createApproval({
      deviceId: dev.deviceId, deviceToken: dev.deviceToken, kind: "file_write",
      workspaceId: "ws_1", workspaceName: "W", summary: "Write a.txt", detail: {},
      argsHash: "c".repeat(64),
    });
    for (const surface of [listDevices({ userId: "u1" }), listApprovals({ userId: "u1" }), serializeDevices()]) {
      assert.ok(!JSON.stringify(surface).includes(dev.deviceToken), "plaintext device token leaked");
    }
    assert.ok(!JSON.stringify(listDevices({ userId: "u1" })).includes("tokenHash"));
    assert.ok(!JSON.stringify(listApprovals({ userId: "u1" })).includes("tokenHash"));
  });
});
