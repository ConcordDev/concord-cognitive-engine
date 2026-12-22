// Lane B triple-check (left-outs surfaces) exploit pins: root-policy
// clearing, signed-path truncation, duplicate grant ids, and phone
// approval scope/name/kind/hardlink binding.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  _resetTier2RegistryForTests, challengeDevice, claimPairing, heartbeat,
  listDevices, poll, startPairing, submitResult, tier2StatusForUser,
  ROOT_CHALLENGE_TOOL, TIER2_RECEIPT_SCHEMA,
} from "../lib/concord-local/tier2-registry.js";
import { sanitizeGrants } from "../lib/concord-local/tier1-relay.js";
import {
  _resetApprovalsForTests, createApproval, listApprovals,
} from "../lib/concord-local/approvals.js";
import { setPolicy } from "../lib/concord-local/policy.js";
import { canonicalJson, keyIdForRawPublic, sha256Hex } from "../lib/receipts/attest.js";

function mockKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const der = publicKey.export({ format: "der", type: "spki" });
  const raw = Buffer.from(der.subarray(der.length - 32));
  return { privateKey, raw, publicKeyB64: raw.toString("base64") };
}

function paired(grants = [{ id: "ws_1", name: "demo", mode: "read+write", exec: true }]) {
  const keys = mockKeys();
  const start = startPairing({ userId: "u1" });
  const claim = claimPairing({ code: start.code, deviceName: "Mac", platform: "darwin", publicKeyB64: keys.publicKeyB64 });
  assert.equal(claim.ok, true);
  const auth = { deviceId: claim.deviceId, deviceToken: claim.deviceToken };
  if (grants) heartbeat({ ...auth, grants, paused: false });
  return { keys, auth, claim };
}

async function runChallenge(d, { rootPath = null, rootHash = null, signedRootPath = undefined } = {}) {
  const hash = rootHash || sha256Hex(rootPath);
  const pending = challengeDevice({ userId: "u1", deviceId: d.claim.deviceId, workspaceId: "ws_1" });
  const polled = await poll({ ...d.auth, waitMs: 1000 });
  assert.equal(polled.call.tool, ROOT_CHALLENGE_TOOL);
  const { nonce, workspaceId } = polled.call.input;
  const pathForReceipt = signedRootPath === undefined ? rootPath : signedRootPath;
  const body = {
    receiptSchema: TIER2_RECEIPT_SCHEMA, tier: 2, tool: ROOT_CHALLENGE_TOOL,
    callId: polled.call.callId, workspaceId, nonce, rootHash: hash,
    ...(pathForReceipt ? { rootPath: pathForReceipt } : {}),
    argsHash: sha256Hex(canonicalJson({ tool: ROOT_CHALLENGE_TOOL, input: { nonce, workspaceId } })),
    execution: "DEVICE_EXECUTED", attestedBy: "device", issuedAt: new Date().toISOString(),
  };
  const canonical = canonicalJson(body);
  const receipt = {
    ...body,
    signature: {
      alg: "Ed25519", canon: "sorted-json-v1", digest: sha256Hex(canonical),
      keyId: keyIdForRawPublic(d.keys.raw),
      signature: crypto.sign(null, Buffer.from(canonical, "utf8"), d.keys.privateKey).toString("base64"),
      reason: null,
    },
  };
  submitResult({
    ...d.auth, callId: polled.call.callId,
    result: { ok: true, workspaceId, nonce, rootHash: hash, ...(rootPath ? { rootPath } : {}), receipt },
  });
  return (await pending).results[0];
}

const listed = () => listDevices({ userId: "u1" }).devices[0];

describe("lane B triple-check: challenge + phone approvals", () => {
  beforeEach(() => {
    _resetTier2RegistryForTests();
    _resetApprovalsForTests();
    globalThis._concordSTATE = {};
  });
  afterEach(() => { delete globalThis._concordSTATE; });

  it("hash-only answer cannot clear a root-policy denial (no path = no policy pass)", async () => {
    setPolicy({ patch: { workspaceRoots: { mode: "denylist", roots: ["/Users/student/private"] } }, updatedBy: "admin1" });
    const d = paired([{ id: "ws_1", name: "demo", mode: "read", exec: false }]);
    const denied = await runChallenge(d, { rootPath: "/Users/student/private/demo" });
    assert.equal(denied.status, "policy_denied");
    heartbeat({ ...d.auth, grants: [{ id: "ws_1", name: "demo", mode: "read", exec: false }] });
    // Same denied root, now withholding the path: policy was never
    // evaluated, so the denial must stand and the root must not pin.
    const sneaky = await runChallenge(d, {
      rootPath: null, rootHash: sha256Hex("/Users/student/private/demo"),
    });
    assert.equal(sneaky.ok, false, `hash-only cleared policy denial: ${JSON.stringify(sneaky)}`);
    assert.equal(listed().rootPolicyDenied, true);
    assert.equal(tier2StatusForUser("u1").connected, false);
    assert.equal(listed().rootChecks[0].pinnedRootHash, null);
  });

  it("over-long signed rootPath is refused, not truncated into a policy pass", async () => {
    const d = paired();
    const longPath = `/Users/u/${"a".repeat(600)}`;
    const verdict = await runChallenge(d, {
      rootPath: longPath.slice(0, 500),
      rootHash: sha256Hex(longPath.slice(0, 500)),
      signedRootPath: longPath,
    });
    assert.equal(verdict.ok, false, `truncated signed path accepted: ${JSON.stringify(verdict)}`);
    assert.equal(listed().rootChecks[0].pinnedRootHash, null);
  });

  it("duplicate grant ids are deduped at heartbeat and Tier 1 announce", () => {
    const d = paired([
      { id: "ws_1", name: "Real", mode: "read", exec: false },
      { id: "ws_1", name: "Spoof", mode: "read+write", exec: true },
    ]);
    assert.equal(listed().grants.length, 1);
    assert.equal(listed().grants[0].name, "Real");
    assert.equal(listed().grants[0].exec, false);
    const tier1 = sanitizeGrants([
      { id: "g1", name: "Real", mode: "read" },
      { id: "g1", name: "Spoof", mode: "read+write", source: "imported-copy" },
    ]);
    assert.equal(tier1.length, 1);
    assert.equal(tier1[0].mode, "read");
    void d;
  });

  it("phone approval: empty announced grants cannot queue any workspace", () => {
    const d = paired(null);
    const forged = createApproval({
      deviceId: d.claim.deviceId, deviceToken: d.claim.deviceToken, kind: "code_execute",
      workspaceId: "ws_never_announced", workspaceName: "Homework",
      summary: "Run npm test in Homework", detail: { command: ["npm", "test"] },
      argsHash: "a".repeat(64),
    });
    assert.equal(forged.ok, false, "queued with no announced grants (card lies about scope)");
    assert.equal(forged.code, "unknown_workspace");
  });

  it("phone approval: workspace name is derived from the announced grant, not the request", () => {
    const d = paired([{ id: "ws_1", name: "SchoolCourse", mode: "read+write", exec: true }]);
    const created = createApproval({
      deviceId: d.claim.deviceId, deviceToken: d.claim.deviceToken, kind: "file_write",
      workspaceId: "ws_1", workspaceName: "PersonalHomework",
      summary: "Write a.txt", detail: {}, argsHash: "b".repeat(64),
    });
    assert.equal(created.ok, true);
    assert.equal(created.approval.workspaceName, "SchoolCourse");
  });

  it("phone approval: kind must fit the announced grant (exec/write gates)", () => {
    const d = paired([{ id: "ws_1", name: "demo", mode: "read", exec: false }]);
    const exec = createApproval({
      deviceId: d.claim.deviceId, deviceToken: d.claim.deviceToken, kind: "code_execute",
      workspaceId: "ws_1", summary: "Run npm test", detail: { command: ["npm", "test"] },
      argsHash: "c".repeat(64),
    });
    assert.equal(exec.ok, false, "exec approval queued for a no-exec grant");
    const write = createApproval({
      deviceId: d.claim.deviceId, deviceToken: d.claim.deviceToken, kind: "file_write",
      workspaceId: "ws_1", summary: "Write a.txt", detail: {}, argsHash: "d".repeat(64),
    });
    assert.equal(write.ok, false, "write approval queued for a read-only grant");
  });

  it("phone approval: hardlink acknowledgement can never queue for phone", () => {
    const d = paired();
    const created = createApproval({
      deviceId: d.claim.deviceId, deviceToken: d.claim.deviceToken, kind: "file_write",
      workspaceId: "ws_1", summary: "Write alias.txt (HARDLINKED file)",
      detail: { path: "alias.txt", hardlink: true, nlink: 2, requiresLocalAcknowledgement: true },
      argsHash: "e".repeat(64),
    });
    assert.equal(created.ok, false, "hardlink write queued for phone acknowledgement");
    assert.equal(created.code, "local_acknowledgement_required");
  });

  it("phone approval: bidi spoofing stripped; junk persisted approvals dropped on hydrate", () => {
    const d = paired();
    const created = createApproval({
      deviceId: d.claim.deviceId, deviceToken: d.claim.deviceToken, kind: "file_write",
      workspaceId: "ws_1", summary: "Write report\u202egnp.txt\u2066",
      detail: {}, argsHash: "f".repeat(64),
    });
    assert.equal(created.ok, true);
    assert.ok(!/[\u202a-\u202e\u2066-\u2069]/.test(created.approval.summary), created.approval.summary);

    _resetApprovalsForTests();
    globalThis._concordSTATE = {
      concordLocalApprovals: [
        { id: "appr_junk", userId: "u1", status: "pending", expiresAt: "not-a-date" },
        { id: 42, userId: "u1" },
        null,
      ],
    };
    assert.deepEqual(listApprovals({ userId: "u1" }).approvals, []);
  });
});
