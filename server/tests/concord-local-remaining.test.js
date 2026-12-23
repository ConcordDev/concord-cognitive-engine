// Concord Local remaining (Lane A) pins: chat local_file Tier 2
// fallback, STATE persistence round-trip for the device registry,
// phone-approval queue + signed args-bound single-use token, and
// schools/institution policy caps. No express/deps: registry, queue
// and policy cores are framework-agnostic; routes are a thin wrapper.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  _resetTier2RegistryForTests, authenticateDevice, claimPairing,
  heartbeat, hydrateDevices, listDevices, revokeDevice, serializeDevices,
  startPairing,
} from "../lib/concord-local/tier2-registry.js";
import { _resetTier1RelayForTests, registerTier1Socket, tier1GrantsForUser } from "../lib/concord-local/tier1-relay.js";
import {
  _resetApprovalsForTests, consumeApproval, createApproval,
  decideApproval, listApprovals, pollApproval,
} from "../lib/concord-local/approvals.js";
import {
  _resetApprovalKeyCacheForTests, approvalArgsHash, approvalPublicKeys,
  mintApprovalToken, verifyApprovalToken,
} from "../lib/concord-local/approval-token.js";
import { capGrants, effectivePolicy, setPolicy } from "../lib/concord-local/policy.js";
import { resetSigningKeyCache } from "../lib/receipts/attest.js";
import { executeToolCall } from "../lib/chat-agent.js";
// Cross-lane pin: server argsHash must equal the daemon's, byte for byte.
import { approvalArgsHash as daemonArgsHash } from "../../tools/concord-local/lib/approvals.mjs";
import { verifyApprovalToken as daemonVerify } from "../../tools/concord-local/lib/approval-token.mjs";
import { approvalPublicKeyB64 } from "../lib/concord-local/approval-token.js";

function deviceKeys() {
  const { publicKey } = crypto.generateKeyPairSync("ed25519");
  const der = publicKey.export({ format: "der", type: "spki" });
  return Buffer.from(der.subarray(der.length - 32)).toString("base64");
}
function pairDevice(userId = "u1", now) {
  const started = startPairing({ userId, now });
  assert.equal(started.ok, true, JSON.stringify(started));
  const claimed = claimPairing({ code: started.code, deviceName: "Mac", platform: "darwin", publicKeyB64: deviceKeys(), now });
  assert.equal(claimed.ok, true, JSON.stringify(claimed));
  return claimed;
}
function useSigningKey() {
  const { privateKey } = crypto.generateKeyPairSync("ed25519");
  process.env.CONCORD_LOCAL_APPROVAL_SIGNING_KEY =
    privateKey.export({ format: "pem", type: "pkcs8" }).toString();
  _resetApprovalKeyCacheForTests();
}
function clearSigningKey() {
  delete process.env.CONCORD_LOCAL_APPROVAL_SIGNING_KEY;
  delete process.env.CONCORD_RECEIPT_SIGNING_KEY;
  _resetApprovalKeyCacheForTests();
  resetSigningKeyCache();
}

beforeEach(() => {
  _resetTier2RegistryForTests();
  _resetTier1RelayForTests();
  _resetApprovalsForTests();
  globalThis._concordSTATE = {};
  delete process.env.CONCORD_LOCAL_MAX_GRANT_MODE;
  delete process.env.CONCORD_LOCAL_EXEC_ALLOWED;
  delete process.env.CONCORD_LOCAL_PAIRING_ALLOWED;
  useSigningKey();
});
afterEach(() => {
  clearSigningKey();
  delete globalThis._concordSTATE;
});

// ── (1) chat local_file Tier 2 fallback ───────────────────────────────
describe("chat local_file fallback", () => {
  it("falls back to the paired device when no Tier 1 grant is live", async () => {
    const seen = [];
    const ctx = {
      actor: { userId: "u1" },
      concordLocalTier2: {
        execute: async (tool, input) => {
          seen.push({ tool, input });
          return { ok: true, op: "read", path: "README.md", content: "hello from device",
            receipt: { receiptSchema: "concord-local-tier2-receipt/1", signature: { digest: "abc" }, signatureValid: true } };
        },
      },
    };
    const r = await executeToolCall(ctx, null, new Map(),
      { tool: "local_file", params: { op: "read", path: "README.md", approval: true, approvalToken: "x" } });
    assert.equal(r.ok, true);
    assert.equal(r.tier, 2);
    assert.equal(r.result, "hello from device");
    assert.equal(r.receipt.attestedBy, "device");
    assert.equal(r.receipt.signed, true);
    assert.equal(seen[0].tool, "file_read");
    assert.equal(seen[0].input.approval, undefined);
    assert.equal(seen[0].input.approvalToken, undefined);
  });

  it("Tier 1 grant wins over Tier 2; propose maps to file_write both tiers", async () => {
    const calls = [];
    const ctx = {
      actor: { userId: "u1" },
      concordLocalTier1: { execute: async (tool, input) => { calls.push(["t1", tool]); return { ok: true, op: "propose", text: "diff", proposalId: "p1" }; } },
      concordLocalTier2: { execute: async () => { calls.push(["t2"]); return { ok: true }; } },
    };
    const r = await executeToolCall(ctx, null, new Map(),
      { tool: "local_file", params: { op: "propose", path: "a.txt", content: "new" } });
    assert.equal(r.tier, 1);
    assert.deepEqual(calls, [["t1", "file_write"]]);
    assert.equal(r.proposalId, "p1");
  });

  it("neither connected → honest not_connected naming both paths", async () => {
    const r = await executeToolCall({ actor: { userId: "nobody" } }, null, new Map(),
      { tool: "local_file", params: { op: "list" } });
    assert.equal(r.ok, false);
    assert.equal(r.code, "not_connected");
    assert.match(r.error, /grant a folder/);
    assert.match(r.error, /Concord Local/);
  });

  it("real registry fallback: paired+online device answers chat read via poll/result", async () => {
    const dev = pairDevice("u-real");
    heartbeat({ deviceId: dev.deviceId, deviceToken: dev.deviceToken,
      grants: [{ id: "ws1", name: "proj", mode: "read+propose", exec: false }] });
    const { poll, submitResult } = await import("../lib/concord-local/tier2-registry.js");
    const pending = executeToolCall({ actor: { userId: "u-real" } }, null, new Map(),
      { tool: "local_file", params: { op: "list", path: "." } });
    const got = await poll({ deviceId: dev.deviceId, deviceToken: dev.deviceToken, waitMs: 1000 });
    assert.equal(got.call.tool, "file_read");
    submitResult({ deviceId: dev.deviceId, deviceToken: dev.deviceToken, callId: got.call.id,
      result: { ok: true, op: "list", path: ".", entries: [{ name: "README.md" }] } });
    const r = await pending;
    assert.equal(r.ok, true);
    assert.equal(r.tier, 2);
    assert.match(r.result, /README\.md/);
  });
});

// ── (2) STATE persistence round-trip ──────────────────────────────────
describe("device registry STATE round-trip", () => {
  it("save → JSON snapshot → restart hydrate: auth works, token plaintext nowhere", () => {
    const dev = pairDevice("u1");
    heartbeat({ deviceId: dev.deviceId, deviceToken: dev.deviceToken,
      grants: [{ id: "ws1", name: "proj", mode: "read+write", exec: true }] });
    // What server.js _serializeState now writes:
    const snapshot = JSON.parse(JSON.stringify({ concordLocalDevices: globalThis._concordSTATE.concordLocalDevices }));
    assert.ok(!JSON.stringify(snapshot).includes(dev.deviceToken), "plaintext token in snapshot");
    assert.match(snapshot.concordLocalDevices[0].tokenHash, /^[0-9a-f]{64}$/);

    _resetTier2RegistryForTests(); // simulated restart
    globalThis._concordSTATE = snapshot; // _hydrateState puts the array back
    const auth = authenticateDevice({ deviceId: dev.deviceId, deviceToken: dev.deviceToken });
    assert.ok(auth, "device token must authenticate after round-trip");
    assert.equal(auth.grants[0].mode, "read+write");
    assert.equal(listDevices({ userId: "u1" }).devices.length, 1);
    // lastSeen survived but is old → honestly offline, not resurrected
    assert.equal(listDevices({ userId: "u1", now: Date.now() + 10 * 60_000 }).devices[0].online, false);
  });

  it("revoked stays revoked and token dead across round-trip", () => {
    const dev = pairDevice("u1");
    revokeDevice({ userId: "u1", deviceId: dev.deviceId });
    const snapshot = JSON.parse(JSON.stringify(serializeDevices()));
    _resetTier2RegistryForTests();
    hydrateDevices(snapshot);
    assert.equal(authenticateDevice({ deviceId: dev.deviceId, deviceToken: dev.deviceToken }), null);
    assert.equal(listDevices({ userId: "u1" }).devices[0].revoked, true);
  });

  it("malformed / plaintext-token snapshot records are dropped, not honoured", () => {
    const good = pairDevice("u1");
    const records = JSON.parse(JSON.stringify(serializeDevices()));
    records.push({ id: "dev_evil", userId: "u1", publicKeyB64: deviceKeys(), tokenHash: "cld_plaintext", grants: [] });
    records.push({ id: "dev_junk", userId: "u1" });
    records.push(null);
    _resetTier2RegistryForTests();
    assert.equal(hydrateDevices(records), 1);
    assert.ok(authenticateDevice({ deviceId: good.deviceId, deviceToken: good.deviceToken }));
    assert.equal(listDevices({ userId: "u1" }).devices.length, 1);
  });

  it("pairing codes are single-use and expire; never persisted", () => {
    const t0 = Date.now();
    const started = startPairing({ userId: "u1", now: t0 });
    assert.ok(!JSON.stringify(globalThis._concordSTATE).includes(started.code));
    const late = claimPairing({ code: started.code, publicKeyB64: deviceKeys(), now: t0 + 11 * 60_000 });
    assert.equal(late.ok, false);
    assert.equal(late.code, "pairing_expired");
    const again = claimPairing({ code: started.code, publicKeyB64: deviceKeys(), now: t0 });
    assert.equal(again.ok, false); // died on first claim attempt
    assert.equal(again.code, "invalid_pairing_code");
  });
});

// ── (3) phone approvals ───────────────────────────────────────────────
describe("phone approval token format", () => {
  it("argsHash matches the daemon implementation byte-for-byte", () => {
    const args = { op: "write", path: "a.txt", beforeHash: "aa", afterHash: "bb" };
    assert.equal(approvalArgsHash("file_write", "ws1", args), daemonArgsHash("file_write", "ws1", args));
    const exec = { command: ["npm", "test"], cwd: ".", timeoutMs: 30000 };
    assert.equal(approvalArgsHash("code_execute", "ws1", exec), daemonArgsHash("code_execute", "ws1", exec));
  });

  it("mint → verify; tamper, wrong args, expiry, unknown key all refuse", () => {
    const argsHash = approvalArgsHash("code_execute", "ws1", { command: ["ls"], cwd: ".", timeoutMs: 1000 });
    const { token } = mintApprovalToken({ approvalId: "appr_1", userId: "u1", deviceId: "dev_1", kind: "code_execute", workspaceId: "ws1", argsHash });
    const keys = approvalPublicKeys();
    const expect = { deviceId: "dev_1", kind: "code_execute", workspaceId: "ws1", argsHash };
    assert.equal(verifyApprovalToken(token, { publicKeys: keys, expect }).valid, true);
    assert.equal(verifyApprovalToken(token, { publicKeys: keys, expect: { ...expect, argsHash: approvalArgsHash("code_execute", "ws1", { command: ["rm"], cwd: ".", timeoutMs: 1000 }) } }).reason, "argsHash_mismatch");
    assert.equal(verifyApprovalToken(token, { publicKeys: keys, expect: { ...expect, deviceId: "dev_2" } }).reason, "deviceId_mismatch");
    const [p, payload, sig] = token.split(".");
    const forged = `${p}.${Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, "base64url")), kind: "file_write" })).toString("base64url")}.${sig}`;
    assert.equal(verifyApprovalToken(forged, { publicKeys: keys }).valid, false);
    assert.equal(verifyApprovalToken(token, { publicKeys: {}, expect }).reason, "unknown_key");
    assert.equal(verifyApprovalToken(token, { publicKeys: keys, expect, now: Date.now() + 6 * 60_000 }).reason, "expired");
    // Lane B's daemon verifier accepts the server-minted token as-is.
    const daemonVerdict = daemonVerify(token, {
      expect: { kind: "code_execute", workspaceId: "ws1", argsHash, approvalId: "appr_1" },
      trust: { publicKeyB64: approvalPublicKeyB64(), deviceId: "dev_1" },
    });
    assert.equal(daemonVerdict.valid, true, daemonVerdict.reason);
  });
});

describe("phone approval queue", () => {
  const writeArgs = { op: "write", path: "a.txt", beforeHash: "aa", afterHash: "bb" };
  function queueWrite(dev) {
    // Phone queue binds to announced grants (triple-check pin): the
    // daemon heartbeats its grant before any approval can queue.
    heartbeat({ deviceId: dev.deviceId, deviceToken: dev.deviceToken,
      grants: [{ id: "ws1", name: "proj", mode: "read+write", exec: true }] });
    const created = createApproval({
      deviceId: dev.deviceId, deviceToken: dev.deviceToken, kind: "file_write",
      workspaceId: "ws1", workspaceName: "proj", summary: "Write a.txt in proj",
      detail: { diff: "+hello" }, argsHash: approvalArgsHash("file_write", "ws1", writeArgs),
    });
    assert.equal(created.ok, true, JSON.stringify(created));
    return created.approval;
  }

  it("daemon queues → owner approves on phone → token once → consume → replay refused", async () => {
    const dev = pairDevice("u1");
    const approval = queueWrite(dev);
    // isolation: another user sees/decides nothing
    assert.equal(listApprovals({ userId: "u2" }).approvals.length, 0);
    assert.equal(decideApproval({ userId: "u2", approvalId: approval.id, decision: "approved" }).status, 404);

    const decided = decideApproval({ userId: "u1", approvalId: approval.id, decision: "approved", via: "phone" });
    assert.equal(decided.ok, true);
    assert.equal(decided.approval.decidedVia, "phone");
    // double-decide refused
    assert.equal(decideApproval({ userId: "u1", approvalId: approval.id, decision: "approved" }).code, "already_decided");

    const polled = await pollApproval({ deviceId: dev.deviceId, deviceToken: dev.deviceToken, approvalId: approval.id });
    assert.equal(polled.status, "approved");
    assert.ok(polled.token.startsWith("clat1."));
    const verdict = verifyApprovalToken(polled.token, {
      publicKeys: approvalPublicKeys(),
      expect: { deviceId: dev.deviceId, kind: "file_write", workspaceId: "ws1",
        argsHash: approvalArgsHash("file_write", "ws1", writeArgs) },
    });
    assert.equal(verdict.valid, true, verdict.reason);
    // token delivered exactly once
    const again = await pollApproval({ deviceId: dev.deviceId, deviceToken: dev.deviceToken, approvalId: approval.id });
    assert.equal(again.token, null);
    assert.equal(again.tokenNote, "token_already_delivered");
    // single-use consumption accounting
    assert.equal(consumeApproval({ deviceId: dev.deviceId, deviceToken: dev.deviceToken, approvalId: approval.id }).ok, true);
    assert.equal(consumeApproval({ deviceId: dev.deviceId, deviceToken: dev.deviceToken, approvalId: approval.id }).code, "already_consumed");
    // token plaintext never persisted
    assert.ok(!JSON.stringify(globalThis._concordSTATE).includes(polled.token));
  });

  it("reject and expiry paths; unauthenticated daemon cannot queue", async () => {
    const dev = pairDevice("u1");
    assert.equal(createApproval({ deviceId: dev.deviceId, deviceToken: "cld_wrong", kind: "file_write", argsHash: "a".repeat(64) }).status, 401);
    const a1 = queueWrite(dev);
    decideApproval({ userId: "u1", approvalId: a1.id, decision: "rejected" });
    assert.equal((await pollApproval({ deviceId: dev.deviceId, deviceToken: dev.deviceToken, approvalId: a1.id })).status, "rejected");

    const t0 = Date.now();
    const created = createApproval({ deviceId: dev.deviceId, deviceToken: dev.deviceToken, kind: "file_write",
      workspaceId: "ws1", summary: "x", argsHash: "b".repeat(64), ttlMs: 10_000, now: t0 });
    assert.equal(decideApproval({ userId: "u1", approvalId: created.approval.id, decision: "approved", now: t0 + 11_000 }).code, "already_decided");
    assert.equal(listApprovals({ userId: "u1", now: t0 + 11_000 }).approvals.find((a) => a.id === created.approval.id).status, "expired");
  });

  it("no signing key → approve is honest 503, stays pending, reject still works", async () => {
    clearSigningKey();
    const dev = pairDevice("u1");
    const approval = queueWrite(dev);
    const r = decideApproval({ userId: "u1", approvalId: approval.id, decision: "approved" });
    assert.equal(r.status, 503);
    assert.equal(r.code, "approval_signing_unavailable");
    assert.equal(listApprovals({ userId: "u1" }).approvals[0].status, "pending");
    assert.equal(decideApproval({ userId: "u1", approvalId: approval.id, decision: "rejected" }).ok, true);
  });

  it("revoked device's pending approval cannot be approved", () => {
    const dev = pairDevice("u1");
    const approval = queueWrite(dev);
    revokeDevice({ userId: "u1", deviceId: dev.deviceId });
    assert.equal(decideApproval({ userId: "u1", approvalId: approval.id, decision: "approved" }).code, "device_revoked");
  });
});

// ── (4) schools policy ────────────────────────────────────────────────
describe("institution policy caps", () => {
  it("heartbeat grants capped: mode downgraded, exec stripped, violations named", () => {
    setPolicy({ patch: { maxGrantMode: "read+propose", execAllowed: false }, updatedBy: "admin1" });
    const dev = pairDevice("u1");
    const hb = heartbeat({ deviceId: dev.deviceId, deviceToken: dev.deviceToken,
      grants: [{ id: "ws1", name: "proj", mode: "read+write", exec: true }] });
    assert.equal(hb.policy.maxGrantMode, "read+propose");
    assert.deepEqual(hb.policyViolations.map((v) => v.code).sort(), ["exec_stripped", "mode_capped"]);
    const listed = listDevices({ userId: "u1" }).devices[0];
    assert.equal(listed.grants[0].mode, "read+propose");
    assert.equal(listed.grants[0].exec, false);
    // claim response carries policy + keys for daemon pinning
    assert.equal(dev.policy.execAllowed, false);
    assert.ok(Object.keys(dev.serverPublicKeys).length >= 1);
  });

  it("pairing disabled blocks start and claim (policy tightened mid-code)", () => {
    const started = startPairing({ userId: "u1" });
    setPolicy({ patch: { pairingAllowed: false }, updatedBy: "admin1" });
    assert.equal(startPairing({ userId: "u1" }).code, "pairing_disabled_by_policy");
    assert.equal(claimPairing({ code: started.code, publicKeyB64: deviceKeys() }).code, "pairing_disabled_by_policy");
  });

  it("root allowlist: unproven grant dropped, compliant root kept, denied dropped", () => {
    setPolicy({ patch: { workspaceRoots: { mode: "allowlist", roots: ["/Users/student/course"] } }, updatedBy: "admin1" });
    const { grants, violations } = capGrants([
      { id: "a", name: "no-root", mode: "read", exec: false },
      { id: "b", name: "course", mode: "read+propose", exec: false, root: "/Users/student/course/proj" },
      { id: "c", name: "elsewhere", mode: "read", exec: false, root: "/Users/student/private" },
    ]);
    assert.deepEqual(grants.map((g) => g.id), ["b"]);
    assert.deepEqual(violations.map((v) => v.code), ["root_unproven", "root_not_allowed"]);

    setPolicy({ patch: { workspaceRoots: { mode: "denylist", roots: ["/Users/student/private"] } }, updatedBy: "admin1" });
    const denied = capGrants([{ id: "c", name: "x", mode: "read", exec: false, root: "/Users/student/private/keys" }]);
    assert.equal(denied.grants.length, 0);
    assert.equal(denied.violations[0].code, "root_denied");
  });

  it("env caps are hard: admin config cannot loosen them", () => {
    process.env.CONCORD_LOCAL_EXEC_ALLOWED = "0";
    process.env.CONCORD_LOCAL_MAX_GRANT_MODE = "read";
    setPolicy({ patch: { maxGrantMode: "read+write", execAllowed: true }, updatedBy: "admin1" });
    const policy = effectivePolicy();
    assert.equal(policy.execAllowed, false);
    assert.equal(policy.maxGrantMode, "read");
    assert.equal(policy.envCapped, true);
  });

  it("policy forbids queueing approvals for capped kinds; Tier 1 announce capped", () => {
    setPolicy({ patch: { maxGrantMode: "read+propose", execAllowed: false }, updatedBy: "admin1" });
    const dev = pairDevice("u1");
    const exec = createApproval({ deviceId: dev.deviceId, deviceToken: dev.deviceToken, kind: "code_execute",
      workspaceId: "ws1", summary: "run tests", argsHash: "c".repeat(64) });
    assert.equal(exec.code, "policy_forbidden");
    const write = createApproval({ deviceId: dev.deviceId, deviceToken: dev.deviceToken, kind: "file_write",
      workspaceId: "ws1", summary: "write", argsHash: "d".repeat(64) });
    assert.equal(write.code, "policy_forbidden");

    const handlers = {};
    const socket = { id: "s1", connected: true, data: { userId: "u1" },
      on: (ev, fn) => { handlers[ev] = fn; }, emit: () => {} };
    registerTier1Socket(socket);
    handlers["concord-local:grants"]({ grants: [{ id: "g1", name: "folder", mode: "read+write" }] });
    assert.equal(tier1GrantsForUser("u1")[0].mode, "read+propose");
  });

  it("policy persists in STATE and invalid patches refuse", () => {
    setPolicy({ patch: { maxGrantMode: "read" }, updatedBy: "admin1" });
    const snapshot = JSON.parse(JSON.stringify(globalThis._concordSTATE));
    globalThis._concordSTATE = snapshot;
    assert.equal(effectivePolicy().maxGrantMode, "read");
    assert.throws(() => setPolicy({ patch: { maxGrantMode: "everything" } }), /maxGrantMode/);
    assert.throws(() => setPolicy({ patch: { execAllowed: "yes" } }), /boolean/);
  });
});
