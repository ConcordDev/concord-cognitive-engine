// Concord Local Tier 2 server pins — pairing lifecycle, daemon
// heartbeat/poll/result roundtrip, device-signed receipt verification
// (valid / tampered / forged key), revoke mid-queue, per-user
// isolation, catalog honesty, executor timeout. Mock daemon signs
// with a real Ed25519 keypair via node:crypto; no express/deps needed
// (registry core is framework-agnostic, routes are a thin wrapper).
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  _resetTier2RegistryForTests,
  authenticateDevice,
  claimPairing,
  executorForUserTier2,
  heartbeat,
  listDevices,
  poll,
  revokeDevice,
  startPairing,
  submitResult,
  tier2ExecConnectedForUser,
  tier2StatusForUser,
  TIER2_RECEIPT_SCHEMA,
} from "../lib/concord-local/tier2-registry.js";
import { _resetTier1RelayForTests } from "../lib/concord-local/tier1-relay.js";
import { canonicalJson, keyIdForRawPublic, sha256Hex } from "../lib/receipts/attest.js";
import registerAgentsActions from "../domains/agents.js";

function mockDeviceKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const der = publicKey.export({ format: "der", type: "spki" });
  const raw = Buffer.from(der.subarray(der.length - 32));
  return { privateKey, raw, publicKeyB64: raw.toString("base64") };
}

function signReceipt(keys, overrides = {}) {
  const body = {
    receiptSchema: TIER2_RECEIPT_SCHEMA,
    tier: 2,
    tool: "code_execute",
    op: "exec",
    workspaceId: "ws_1",
    workspaceName: "demo",
    mode: "read+write",
    path: null,
    ok: true,
    code: null,
    exitCode: 0,
    beforeFingerprint: null,
    afterFingerprint: null,
    argsHash: "deadbeef",
    execution: "DEVICE_EXECUTED",
    issuedAt: new Date().toISOString(),
    ...overrides,
  };
  const canonical = canonicalJson(body);
  return {
    ...body,
    signature: {
      alg: "Ed25519",
      canon: "sorted-json-v1",
      digest: sha256Hex(canonical),
      keyId: keyIdForRawPublic(keys.raw),
      signature: crypto.sign(null, Buffer.from(canonical, "utf8"), keys.privateKey).toString("base64"),
      reason: null,
    },
  };
}

/** Pair + heartbeat a mock daemon; returns its auth + keys. */
function pairedDaemon(userId = "u1", { grants, paused = false } = {}) {
  const keys = mockDeviceKeys();
  const start = startPairing({ userId });
  assert.equal(start.ok, true);
  const claim = claimPairing({
    code: start.code, deviceName: "Ramaj Mac", platform: "darwin", publicKeyB64: keys.publicKeyB64,
  });
  assert.equal(claim.ok, true);
  const auth = { deviceId: claim.deviceId, deviceToken: claim.deviceToken };
  const hb = heartbeat({
    ...auth,
    grants: grants ?? [{ id: "ws_1", name: "demo", mode: "read+write", exec: true }],
    paused, version: "0.1.0",
  });
  assert.equal(hb.ok, true);
  return { keys, auth, claim };
}

function agentsHandlers() {
  const handlers = new Map();
  registerAgentsActions((domain, name, fn) => handlers.set(`${domain}.${name}`, fn));
  return handlers;
}

describe("tier2 pairing", () => {
  beforeEach(() => { _resetTier2RegistryForTests(); delete globalThis._concordSTATE; });
  afterEach(() => { delete globalThis._concordSTATE; });

  it("lifecycle: start → claim → device listed, token hashed only", () => {
    globalThis._concordSTATE = {};
    const keys = mockDeviceKeys();
    const start = startPairing({ userId: "u1" });
    assert.match(start.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.ok(Date.parse(start.expiresAt) > Date.now());
    assert.ok(Date.parse(start.expiresAt) <= Date.now() + 10 * 60 * 1000 + 1000);

    const claim = claimPairing({
      code: start.code.toLowerCase(), deviceName: "Mac", platform: "darwin", publicKeyB64: keys.publicKeyB64,
    });
    assert.equal(claim.ok, true);
    assert.equal(claim.userId, "u1");
    assert.ok(claim.deviceId.startsWith("dev_"));
    assert.ok(claim.deviceToken.startsWith("cld_"));

    const list = listDevices({ userId: "u1" });
    assert.equal(list.devices.length, 1);
    assert.deepEqual(
      Object.keys(list.devices[0]).sort(),
      ["createdAt", "grants", "id", "lastSeen", "name", "online", "paused", "platform", "revoked", "rootChanged", "rootChecks", "rootPolicyDenied", "version"],
    );
    // Persisted mirror holds the hash, never the token itself.
    const persisted = JSON.stringify(globalThis._concordSTATE.concordLocalDevices);
    assert.ok(!persisted.includes(claim.deviceToken));
    assert.ok(persisted.includes(sha256Hex(claim.deviceToken)));
    assert.ok(authenticateDevice({ deviceId: claim.deviceId, deviceToken: claim.deviceToken }));
    assert.equal(authenticateDevice({ deviceId: claim.deviceId, deviceToken: "cld_wrong" }), null);
  });

  it("code is single-use; reuse and wrong code are refused", () => {
    const keys = mockDeviceKeys();
    const start = startPairing({ userId: "u1" });
    assert.equal(claimPairing({ code: "ZZZZ-ZZZZ", publicKeyB64: keys.publicKeyB64 }).code, "invalid_pairing_code");
    assert.equal(claimPairing({ code: start.code, publicKeyB64: keys.publicKeyB64 }).ok, true);
    const reuse = claimPairing({ code: start.code, publicKeyB64: keys.publicKeyB64 });
    assert.equal(reuse.ok, false);
    assert.equal(reuse.code, "invalid_pairing_code");
  });

  it("expired code is refused as expired", () => {
    const keys = mockDeviceKeys();
    const t0 = Date.now();
    const start = startPairing({ userId: "u1", now: t0 });
    const claim = claimPairing({
      code: start.code, publicKeyB64: keys.publicKeyB64, now: t0 + 10 * 60 * 1000 + 1,
    });
    assert.equal(claim.ok, false);
    assert.equal(claim.code, "pairing_expired");
  });

  it("bad public key and unauthenticated start are refused", () => {
    assert.equal(startPairing({}).code, "auth_required");
    const start = startPairing({ userId: "u1" });
    const claim = claimPairing({ code: start.code, publicKeyB64: Buffer.from("short").toString("base64") });
    assert.equal(claim.code, "invalid_public_key");
  });
});

describe("tier2 daemon channel", () => {
  beforeEach(() => { _resetTier2RegistryForTests(); _resetTier1RelayForTests(); delete globalThis._concordSTATE; });
  afterEach(() => { delete globalThis._concordSTATE; });

  it("heartbeat → poll → result roundtrip with verified device receipt", async () => {
    const { keys, auth } = pairedDaemon("u1");
    const executor = executorForUserTier2("u1", { tool: "code_execute" });
    assert.ok(executor);
    const pending = executor.execute("code_execute", { command: "echo hi", approval: true }, "ctx");

    const polled = await poll({ ...auth, waitMs: 1000 });
    assert.equal(polled.ok, true);
    assert.equal(polled.call.tool, "code_execute");
    assert.equal(polled.call.input.command, "echo hi");
    assert.equal(polled.call.input.approval, undefined, "approval-shaped input stripped before queueing");

    const receipt = signReceipt(keys, { callId: polled.call.callId });
    const submitted = submitResult({
      ...auth, callId: polled.call.callId,
      result: { ok: true, tool: "code_execute", stdout: "hi\n", exitCode: 0, receipt },
    });
    assert.equal(submitted.receiptStatus, "verified");

    const result = await pending;
    assert.equal(result.ok, true);
    assert.equal(result.stdout, "hi\n");
    assert.equal(result.receipt.signatureValid, true);
    assert.equal(result.receipt.device.attestedBy, "device");
    assert.equal(result.serverReceipt.receiptSchema, "concord-local-tier2-server-receipt/1");
    assert.equal(result.serverReceipt.deviceSignatureValid, true);
    assert.equal(result.serverReceipt.deviceReceiptDigest, receipt.signature.digest);
    assert.ok(!JSON.stringify(result.serverReceipt).includes("hi\\n"), "no output content in server receipt");
  });

  it("long-poll wakes when a call is queued; empty poll returns null call", async () => {
    const { auth } = pairedDaemon("u1");
    assert.deepEqual((await poll({ ...auth, waitMs: 10 })).call, null);
    const waiting = poll({ ...auth, waitMs: 5000 });
    const pending = executorForUserTier2("u1").execute("file_read", { op: "read", path: "README.md" });
    const polled = await waiting;
    assert.equal(polled.call.tool, "file_read");
    submitResult({ ...auth, callId: polled.call.callId, result: { ok: true, content: "readme" } });
    assert.equal((await pending).content, "readme");
  });

  it("tampered receipt is dropped+labelled, result still stands", async () => {
    const { keys, auth } = pairedDaemon("u1");
    const pending = executorForUserTier2("u1").execute("code_execute", { command: "true" });
    const polled = await poll({ ...auth, waitMs: 1000 });
    const receipt = signReceipt(keys, { callId: polled.call.callId });
    receipt.exitCode = 99; // tamper after signing → digest mismatch
    const submitted = submitResult({
      ...auth, callId: polled.call.callId,
      result: { ok: true, stdout: "done", receipt },
    });
    assert.equal(submitted.receiptStatus, "dropped");
    const result = await pending;
    assert.equal(result.ok, true);
    assert.equal(result.stdout, "done");
    assert.equal(result.receipt, null);
    assert.equal(result.receiptDropped.reason, "digest_mismatch");
    assert.match(result.receiptDropped.label, /dropped/);
    assert.equal(result.serverReceipt.deviceSignatureValid, false);
  });

  it("receipt signed by a forged (unregistered) key is dropped", async () => {
    const { auth } = pairedDaemon("u1");
    const forger = mockDeviceKeys();
    const pending = executorForUserTier2("u1").execute("code_execute", { command: "true" });
    const polled = await poll({ ...auth, waitMs: 1000 });
    const receipt = signReceipt(forger, { callId: polled.call.callId });
    submitResult({ ...auth, callId: polled.call.callId, result: { ok: true, stdout: "x", receipt } });
    const result = await pending;
    assert.equal(result.receipt, null);
    assert.equal(result.receiptDropped.reason, "unknown_key");
  });

  it("revoke mid-queue fails the queued call honestly and kills the token", async () => {
    const { auth } = pairedDaemon("u1");
    const pending = executorForUserTier2("u1").execute("file_read", { op: "read", path: "a.txt" });
    const revoked = revokeDevice({ userId: "u1", deviceId: auth.deviceId });
    assert.equal(revoked.ok, true);
    assert.equal(revoked.device.revoked, true);
    const result = await pending;
    assert.equal(result.ok, false);
    assert.equal(result.code, "device_revoked");
    assert.equal(authenticateDevice(auth), null);
    assert.equal((await poll({ ...auth, waitMs: 0 })).code, "device_auth_failed");
    assert.equal(heartbeat({ ...auth, grants: [] }).code, "device_auth_failed");
    assert.equal(executorForUserTier2("u1"), undefined);
  });

  it("executor timeout is honest; late result is refused as unknown call", async () => {
    const { auth } = pairedDaemon("u1");
    const pending = executorForUserTier2("u1", { timeoutMs: 30 }).execute("file_read", { op: "read", path: "a.txt" });
    const polled = await poll({ ...auth, waitMs: 1000 });
    const result = await pending;
    assert.equal(result.ok, false);
    assert.equal(result.code, "device_timeout");
    const late = submitResult({ ...auth, callId: polled.call.callId, result: { ok: true } });
    assert.equal(late.code, "unknown_call");
  });

  it("paused device is not connected and gets no executor", () => {
    pairedDaemon("u1", { paused: true });
    const status = tier2StatusForUser("u1");
    assert.equal(status.online, true);
    assert.equal(status.paused, true);
    assert.equal(status.connected, false);
    assert.equal(executorForUserTier2("u1"), undefined);
  });

  it("user isolation: devices, revoke, and executor never cross users", async () => {
    const a = pairedDaemon("u1");
    pairedDaemon("u2");
    assert.equal(listDevices({ userId: "u1" }).devices.length, 1);
    assert.equal(listDevices({ userId: "u2" }).devices[0].id === a.auth.deviceId, false);
    assert.equal(revokeDevice({ userId: "u2", deviceId: a.auth.deviceId }).code, "device_not_found");
    assert.ok(authenticateDevice(a.auth), "cross-user revoke attempt did not kill the token");
    // u2's executor queues to u2's device only — u1's poll stays empty.
    const pending = executorForUserTier2("u2").execute("file_read", { op: "list" });
    assert.equal((await poll({ ...a.auth, waitMs: 10 })).call, null);
    revokeDevice({ userId: "u2", deviceId: listDevices({ userId: "u2" }).devices[0].id });
    assert.equal((await pending).code, "device_revoked");
  });
});

describe("tier2 agents catalog + runTool", () => {
  beforeEach(() => { _resetTier2RegistryForTests(); _resetTier1RelayForTests(); delete globalThis._concordSTATE; });
  afterEach(() => { delete globalThis._concordSTATE; });

  const catalogFor = (userId) => {
    const handlers = agentsHandlers();
    const out = handlers.get("agents.toolCatalog")({ actor: { userId } }, {}, {});
    return Object.fromEntries(out.result.tools.map((t) => [t.name, t]));
  };

  it("catalog honesty: code_execute live tier2, connected only with exec grant", () => {
    let cat = catalogFor("u1");
    assert.equal(cat.code_execute.live, true);
    assert.equal(cat.code_execute.tier, 2);
    assert.equal(cat.code_execute.requires, "paired-device-exec");
    assert.equal(cat.code_execute.connected, false);
    assert.equal(cat.file_read.connected, false);

    // Paired + online but no exec grant → file tools connect, exec does not.
    pairedDaemon("u1", { grants: [{ id: "ws_1", name: "demo", mode: "read+propose", exec: false }] });
    cat = catalogFor("u1");
    assert.equal(cat.file_read.connected, true);
    assert.equal(cat.file_write.connected, true);
    assert.equal(cat.code_execute.connected, false);
    assert.equal(tier2ExecConnectedForUser("u1"), false);

    // Exec grant heartbeat flips it.
    const dev = listDevices({ userId: "u1" }).devices[0];
    assert.equal(dev.grants[0].exec, false);
    _resetTier2RegistryForTests();
    pairedDaemon("u1");
    cat = catalogFor("u1");
    assert.equal(cat.code_execute.connected, true);
  });

  it("executeRun code_execute without a device is not_connected with pairing instruction", async () => {
    globalThis._concordSTATE = {};
    const handlers = agentsHandlers();
    const out = await handlers.get("agents.executeRun")(
      { actor: { userId: "u1" } }, {},
      { agentId: "a1", goal: "run tests", tools: ["code_execute"], maxSteps: 1, toolInput: { command: "npm test" } },
    );
    const step = out.result.run.steps[0];
    assert.equal(step.status, "not_connected");
    assert.match(step.error, /pair/i);
  });

  it("executeRun code_execute routes to the paired device and returns its result", async () => {
    globalThis._concordSTATE = {};
    const { keys, auth } = pairedDaemon("u1");
    const handlers = agentsHandlers();
    const runPromise = handlers.get("agents.executeRun")(
      { actor: { userId: "u1" } }, {},
      { agentId: "a1", goal: "run tests", tools: ["code_execute"], maxSteps: 1, toolInput: { command: "npm test" } },
    );
    const polled = await poll({ ...auth, waitMs: 5000 });
    assert.equal(polled.call.tool, "code_execute");
    assert.equal(polled.call.input.command, "npm test");
    submitResult({
      ...auth, callId: polled.call.callId,
      result: {
        ok: true, stdout: "pass", exitCode: 0,
        receipt: signReceipt(keys, { callId: polled.call.callId }),
      },
    });
    const out = await runPromise;
    const step = out.result.run.steps[0];
    assert.equal(step.status, "ok");
    assert.equal(step.output.stdout, "pass");
    assert.equal(step.output.receipt.signatureValid, true);
  });

  it("executeRun file_read falls back to Tier 2 when no Tier 1 grant", async () => {
    globalThis._concordSTATE = {};
    const { auth } = pairedDaemon("u1", {
      grants: [{ id: "ws_1", name: "demo", mode: "read", exec: false }],
    });
    const handlers = agentsHandlers();
    const runPromise = handlers.get("agents.executeRun")(
      { actor: { userId: "u1" } }, {},
      { agentId: "a1", goal: "read it", tools: ["file_read"], maxSteps: 1, toolInput: { op: "read", path: "README.md" } },
    );
    const polled = await poll({ ...auth, waitMs: 5000 });
    assert.equal(polled.call.tool, "file_read");
    submitResult({ ...auth, callId: polled.call.callId, result: { ok: true, content: "# demo" } });
    const out = await runPromise;
    assert.equal(out.result.run.steps[0].status, "ok");
    assert.equal(out.result.run.steps[0].output.content, "# demo");
  });
});
