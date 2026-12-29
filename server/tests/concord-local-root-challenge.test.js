// Concord Local root spot-check pins (local.challenge): first-seen
// pinning, consistent pass, nonce mismatch, forged signature, unbound
// receipt, root change flagged + blocked + owner re-confirm, signed
// rootPath policy deny, unverified-path honesty, auto-challenge on
// heartbeat behind real calls, model cannot issue a challenge.
// Mock daemon signs with a real Ed25519 keypair; no deps.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  _resetTier2RegistryForTests, challengeDevice, claimPairing,
  executorForUserTier2, heartbeat, hydrateDevices, listDevices, poll,
  reconfirmRoot, serializeDevices, startPairing, submitResult,
  tier2StatusForUser, ROOT_CHALLENGE_TOOL, TIER2_RECEIPT_SCHEMA,
} from "../lib/concord-local/tier2-registry.js";
import { setPolicy } from "../lib/concord-local/policy.js";
import { canonicalJson, keyIdForRawPublic, sha256Hex } from "../lib/receipts/attest.js";

function mockKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const der = publicKey.export({ format: "der", type: "spki" });
  const raw = Buffer.from(der.subarray(der.length - 32));
  return { privateKey, raw, publicKeyB64: raw.toString("base64") };
}

function paired(userId = "u1", grants = [{ id: "ws_1", name: "demo", mode: "read+write", exec: true }]) {
  const keys = mockKeys();
  const start = startPairing({ userId });
  const claim = claimPairing({ code: start.code, deviceName: "Mac", platform: "darwin", publicKeyB64: keys.publicKeyB64 });
  assert.equal(claim.ok, true);
  const auth = { deviceId: claim.deviceId, deviceToken: claim.deviceToken };
  const hb = heartbeat({ ...auth, grants, paused: false, version: "0.1.0" });
  assert.equal(hb.ok, true);
  return { keys, auth, claim, hb };
}

/** Signed receipt binding the challenge answer (flat fields). */
function signAnswer(keys, { callId, workspaceId, nonce, rootHash, rootPath = null, keyIdRaw = null }) {
  const body = {
    receiptSchema: TIER2_RECEIPT_SCHEMA, tier: 2, tool: ROOT_CHALLENGE_TOOL,
    callId, workspaceId, nonce, rootHash,
    ...(rootPath ? { rootPath } : {}),
    argsHash: sha256Hex(canonicalJson({ tool: ROOT_CHALLENGE_TOOL, input: { nonce, workspaceId } })),
    execution: "DEVICE_EXECUTED", attestedBy: "device",
    issuedAt: new Date().toISOString(),
  };
  const canonical = canonicalJson(body);
  return {
    ...body,
    signature: {
      alg: "Ed25519", canon: "sorted-json-v1", digest: sha256Hex(canonical),
      keyId: keyIdForRawPublic(keyIdRaw || keys.raw),
      signature: crypto.sign(null, Buffer.from(canonical, "utf8"), keys.privateKey).toString("base64"),
      reason: null,
    },
  };
}

/**
 * Owner-demand a spot-check and answer it as the daemon. `answer`
 * overrides result fields; `signWith` swaps the signing keys (forgery).
 */
async function runChallenge({ keys, auth, claim }, { rootPath = "/Users/example/demo", rootHash = null, answer = {}, signWith = null, signedRootPath = undefined, signedRootHash = undefined } = {}) {
  const hash = rootHash || sha256Hex(rootPath);
  const pending = challengeDevice({ userId: "u1", deviceId: claim.deviceId, workspaceId: "ws_1" });
  const polled = await poll({ ...auth, waitMs: 1000 });
  assert.equal(polled.call.tool, ROOT_CHALLENGE_TOOL);
  const { nonce, workspaceId } = polled.call.input;
  const pathForReceipt = signedRootPath === undefined ? rootPath : signedRootPath;
  const receipt = signAnswer(signWith || keys, {
    callId: polled.call.callId, workspaceId, nonce,
    rootHash: signedRootHash || hash, rootPath: pathForReceipt,
    keyIdRaw: signWith ? keys.raw : null, // forged sig under the real keyId
  });
  const result = {
    ok: true, workspaceId, nonce, rootHash: hash,
    ...(rootPath ? { rootPath } : {}), receipt, ...answer,
  };
  const submitted = submitResult({ ...auth, callId: polled.call.callId, result });
  const out = await pending;
  assert.equal(out.ok, true, JSON.stringify(out));
  return { verdict: out.results[0], submitted, nonce };
}

const listed = () => listDevices({ userId: "u1" }).devices[0];

describe("root spot-checks", () => {
  beforeEach(() => { _resetTier2RegistryForTests(); globalThis._concordSTATE = {}; });
  afterEach(() => { delete globalThis._concordSTATE; });

  it("heartbeat auto-queues a first-seen challenge behind real calls; first answer pins, consistent answer passes", async () => {
    const d = paired();
    assert.equal(d.hb.rootChallengesQueued, 1);
    // Grace + priority: an immediate empty poll sees nothing, and a real
    // call queued now is dispatched before the spot-check.
    assert.equal((await poll({ ...d.auth, waitMs: 10 })).call, null);
    const read = executorForUserTier2("u1").execute("file_read", { op: "read", path: "a.txt" });
    const first = await poll({ ...d.auth, waitMs: 1000 });
    assert.equal(first.call.tool, "file_read");
    submitResult({ ...d.auth, callId: first.call.callId, result: { ok: true, content: "x" } });
    assert.equal((await read).ok, true);

    const pin = await runChallenge(d); // expedites the pending auto challenge
    assert.equal(pin.verdict.status, "pinned");
    assert.equal(pin.verdict.pathVerified, true);
    assert.equal(listed().rootChanged, false);
    assert.equal(listed().rootChecks[0].pinnedRootHash, sha256Hex("/Users/example/demo"));

    const again = await runChallenge(d);
    assert.equal(again.verdict.status, "consistent");
    assert.equal(again.verdict.ok, true);
    assert.equal(listed().rootChecks[0].checkCount, 2);
  });

  it("hash-only answer is labelled unverified-path (pinning detects change, does not prove path)", async () => {
    const d = paired();
    const { verdict } = await runChallenge(d, { rootPath: null, rootHash: sha256Hex("/somewhere/else") });
    assert.equal(verdict.status, "pinned");
    assert.equal(verdict.pathVerified, false);
    assert.equal(verdict.pathLabel, "unverified-path");
    assert.match(verdict.label, /does not prove the path/);
    assert.equal(listed().rootChecks[0].rootPath, null);
  });

  it("nonce mismatch fails and does not move the pin", async () => {
    const d = paired();
    await runChallenge(d);
    const bad = await runChallenge(d, {
      rootPath: "/etc", answer: { nonce: "0".repeat(64) },
    });
    assert.equal(bad.verdict.ok, false);
    assert.equal(bad.verdict.status, "nonce_mismatch");
    assert.equal(listed().rootChanged, false);
    assert.equal(listed().rootChecks[0].pinnedRootHash, sha256Hex("/Users/example/demo"));
    // A later honest answer still passes — failed checks don't wedge it.
    assert.equal((await runChallenge(d)).verdict.status, "consistent");
  });

  it("forged signature (wrong key under the registered keyId) fails, pin unchanged", async () => {
    const d = paired();
    await runChallenge(d);
    const forger = mockKeys();
    const bad = await runChallenge(d, { rootPath: "/etc", signWith: forger });
    assert.equal(bad.verdict.ok, false);
    assert.equal(bad.verdict.status, "receipt_bad_signature");
    assert.equal(bad.submitted.receiptStatus, "dropped");
    assert.equal(listed().rootChanged, false);
    assert.equal(listed().rootChecks[0].pinnedRootHash, sha256Hex("/Users/example/demo"));
  });

  it("receipt that does not bind rootHash, and unsigned rootPath, are refused", async () => {
    const d = paired();
    // Signed statement claims a different rootHash than the result.
    const unbound = await runChallenge(d, { signedRootHash: sha256Hex("/etc"), signedRootPath: null, rootPath: null, rootHash: sha256Hex("/Users/example/demo") });
    assert.equal(unbound.verdict.status, "receipt_unbound");
    assert.equal(listed().rootChecks[0].pinnedRootHash, null);
    // rootPath present in result but absent from the signed statement.
    const unsignedPath = await runChallenge(d, { signedRootPath: null });
    assert.equal(unsignedPath.verdict.status, "root_path_unbound");
    assert.equal(listed().rootChecks[0].pinnedRootHash, null);
    // Signed path that does not hash to the signed rootHash.
    const mismatch = await runChallenge(d, { rootPath: "/Users/example/other", rootHash: sha256Hex("/Users/example/demo") });
    assert.equal(mismatch.verdict.status, "root_hash_path_mismatch");
    assert.equal(listed().rootChecks[0].pinnedRootHash, null);
  });

  it("root change flags device, blocks tool calls, owner re-confirm clears and re-pins", async () => {
    const d = paired();
    await runChallenge(d);
    const changed = await runChallenge(d, { rootPath: "/Users/example/moved-demo" });
    assert.equal(changed.verdict.status, "root_changed");
    assert.equal(changed.verdict.rootChanged, true);
    const dev = listed();
    assert.equal(dev.rootChanged, true);
    assert.equal(dev.rootChecks[0].pinnedRootHash, sha256Hex("/Users/example/demo"), "old pin kept");
    assert.equal(dev.rootChecks[0].pendingRootHash, sha256Hex("/Users/example/moved-demo"));
    assert.equal(tier2StatusForUser("u1").connected, false);
    assert.equal(tier2StatusForUser("u1").rootChanged, true);
    const refused = await executorForUserTier2("u1").execute("file_read", { op: "read", path: "a.txt" });
    assert.equal(refused.ok, false);
    assert.equal(refused.code, "root_changed");
    // Re-confirm needs explicit confirm + the owner.
    assert.equal(reconfirmRoot({ userId: "u1", deviceId: d.claim.deviceId }).code, "confirm_required");
    assert.equal(reconfirmRoot({ userId: "u2", deviceId: d.claim.deviceId, confirm: true }).code, "device_not_found");
    const cleared = reconfirmRoot({ userId: "u1", deviceId: d.claim.deviceId, workspaceId: "ws_1", confirm: true });
    assert.equal(cleared.ok, true);
    assert.equal(listed().rootChanged, false);
    assert.equal(listed().rootChecks[0].pinnedRootHash, sha256Hex("/Users/example/moved-demo"));
    assert.equal(tier2StatusForUser("u1").connected, true);
    assert.equal((await runChallenge(d, { rootPath: "/Users/example/moved-demo" })).verdict.status, "consistent");
  });

  it("policy deny on the signed rootPath drops the grant and blocks; re-confirm cannot clear policy", async () => {
    setPolicy({ patch: { workspaceRoots: { mode: "denylist", roots: ["/Users/student/private"] } }, updatedBy: "admin1" });
    const d = paired("u1", [{ id: "ws_1", name: "demo", mode: "read", exec: false }]);
    const denied = await runChallenge(d, { rootPath: "/Users/student/private/demo" });
    assert.equal(denied.verdict.status, "policy_denied");
    assert.equal(denied.verdict.policyViolation, "root_denied");
    assert.equal(denied.verdict.pathVerified, true);
    const dev = listed();
    assert.equal(dev.rootPolicyDenied, true);
    assert.equal(dev.grants.length, 0, "denied grant dropped from the effective set");
    // Even if the daemon re-announces the grant, calls stay blocked.
    heartbeat({ ...d.auth, grants: [{ id: "ws_1", name: "demo", mode: "read", exec: false }] });
    const refused = await executorForUserTier2("u1").execute("file_read", { op: "read", path: "a.txt" });
    assert.equal(refused.code, "root_policy_denied");
    assert.equal(reconfirmRoot({ userId: "u1", deviceId: d.claim.deviceId, confirm: true }).code, "no_root_change");
    // A later spot-check from an allowed root clears the policy flag.
    const healed = await runChallenge(d, { rootPath: "/Users/student/course/demo" });
    assert.equal(healed.verdict.status, "pinned");
    assert.equal(listed().rootPolicyDenied, false);
  });

  it("under an active root policy, a hash-only answer pins as unverified-path (policy not evaluated, never claimed compliant)", async () => {
    setPolicy({ patch: { workspaceRoots: { mode: "allowlist", roots: ["/Users/student/course"] } }, updatedBy: "admin1" });
    // Grant announces an allowed root so capGrants keeps it; the
    // spot-check withholds the signed path (agreed daemon shape, path
    // privacy) — the hash pins for change detection but cannot prove
    // allowlist compliance, and the verdict must say so.
    const d = paired("u1", [{ id: "ws_1", name: "demo", mode: "read", exec: false, root: "/Users/student/course/demo" }]);
    const { verdict } = await runChallenge(d, { rootPath: null, rootHash: sha256Hex("/etc") });
    assert.equal(verdict.status, "pinned");
    assert.equal(verdict.pathLabel, "unverified-path");
    assert.match(verdict.label, /does not prove the path or evaluate root policy/);
    assert.equal(listed().rootPolicyDenied, false);
    assert.equal(listed().rootChecks[0].pathVerified, false);
  });

  it("model/agent cannot issue a challenge; owner demand validates device/workspace", async () => {
    const d = paired();
    const refused = await executorForUserTier2("u1").execute(ROOT_CHALLENGE_TOOL, { nonce: "x", workspaceId: "ws_1" });
    assert.equal(refused.code, "server_only_challenge");
    assert.equal((await challengeDevice({ userId: "u2", deviceId: d.claim.deviceId })).code, "device_not_found");
    assert.equal((await challengeDevice({ userId: "u1", deviceId: d.claim.deviceId, workspaceId: "nope" })).code, "workspace_not_found");
    assert.equal((await challengeDevice({ deviceId: d.claim.deviceId })).code, "auth_required");
  });

  it("pins survive a STATE round-trip; junk pins are sanitized away", async () => {
    const d = paired();
    await runChallenge(d);
    await runChallenge(d, { rootPath: "/Users/example/moved" });
    const snapshot = JSON.parse(JSON.stringify(serializeDevices()));
    snapshot[0].rootChecks.ws_1.pinnedRootHash = "not-a-hash";
    snapshot[0].rootChecks.evil = { workspaceId: "evil", rootChanged: "yes", pendingRootHash: "junk" };
    _resetTier2RegistryForTests();
    assert.equal(hydrateDevices(snapshot), 1);
    const dev = listed();
    assert.equal(dev.rootChanged, true, "pending change survives restart");
    assert.equal(dev.rootChecks.find((e) => e.workspaceId === "ws_1").pinnedRootHash, null);
    assert.equal(dev.rootChecks.find((e) => e.workspaceId === "evil").rootChanged, false);
  });
});
