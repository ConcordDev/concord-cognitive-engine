// Concord Local Tier 1 relay — server half pins.
// Fake socket pair: grant announcement → executorForUser → tool-call
// emit → ack result + client receipt → digest check + server
// countersignature. Also: no grant = no executor (not_connected
// upstream), per-user isolation, forged client signature relabelled
// unsigned/client, timeout, disconnect cleanup, chat local_file tool.
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  _resetTier1RelayForTests,
  executorForUser,
  normalizeClientReceipt,
  registerTier1Socket,
  sanitizeGrants,
  tier1ConnectedForUser,
  tier1GrantsForUser,
} from "../lib/concord-local/tier1-relay.js";
import { canonicalJson, sha256Hex } from "../lib/receipts/attest.js";
import { executeToolCall, AGENT_TOOL_NAMES } from "../lib/chat-agent.js";
import { chatAgentRoute } from "../lib/chat/agent-route.js";

let socketSeq = 0;
function fakeSocket(userId, onToolCall) {
  const handlers = new Map();
  const socket = {
    id: `sock_${++socketSeq}`,
    connected: true,
    data: { userId },
    handshake: { auth: {} },
    on(event, fn) { handlers.set(event, [...(handlers.get(event) || []), fn]); },
    emit(event, payload, ack) {
      if (event === "concord-local:tool-call" && onToolCall) onToolCall(payload, ack);
    },
    fire(event, payload) { for (const fn of handlers.get(event) || []) fn(payload); },
  };
  registerTier1Socket(socket);
  return socket;
}

function clientReceipt(overrides = {}) {
  const body = {
    receiptSchema: "concord-local-tier1-receipt/1",
    tier: 1,
    tool: "file_read",
    op: "read",
    workspaceId: "ws_1",
    workspaceName: "demo",
    mode: "read+propose",
    path: "README.md",
    ok: true,
    code: null,
    bytes: 42,
    beforeFingerprint: null,
    afterFingerprint: "fnv:42:abcd",
    proposalId: null,
    argsHash: "deadbeef",
    execution: "DEVICE_EXECUTED",
    device: { attestedBy: "client", runner: "browser", label: "ran on your device" },
    issuedAt: new Date().toISOString(),
    ...overrides,
  };
  return {
    ...body,
    signature: {
      alg: "Ed25519", canon: "sorted-json-v1",
      digest: sha256Hex(canonicalJson(body)),
      keyId: null, signature: null, reason: "client_unsigned_no_device_key",
    },
  };
}

describe("tier1 relay registry", () => {
  beforeEach(() => _resetTier1RelayForTests());

  it("no announcement → no executor, not connected", () => {
    assert.equal(executorForUser("u1"), undefined);
    assert.equal(tier1ConnectedForUser("u1"), false);
    assert.deepEqual(tier1GrantsForUser("u1"), []);
  });

  it("announce → executor round-trips a tool call on the ack with receipt annotation", async () => {
    const socket = fakeSocket("u1", (payload, ack) => {
      assert.equal(payload.tool, "file_read");
      assert.deepEqual(payload.input, { op: "read", path: "README.md" });
      ack({ ok: true, tool: "file_read", op: "read", path: "README.md", text: "# Demo", receipt: clientReceipt() });
    });
    socket.fire("concord-local:grants", { grants: [{ id: "ws_1", name: "demo", mode: "read+propose" }] });
    assert.equal(tier1ConnectedForUser("u1"), true);
    assert.deepEqual(tier1GrantsForUser("u1"), [{ id: "ws_1", name: "demo", mode: "read+propose" }]);

    const r = await executorForUser("u1").execute("file_read", { op: "read", path: "README.md" });
    assert.equal(r.ok, true);
    assert.equal(r.text, "# Demo");
    assert.equal(r.receipt.signature.signature, null);
    assert.equal(r.receipt.signature.reason, "client_unsigned_no_device_key");
    assert.equal(r.receipt.digestValid, true);
    assert.equal(r.receipt.device.attestedBy, "client");
    // Server countersignature: statement of receipt, no file content.
    assert.equal(r.serverReceipt.receiptSchema, "concord-local-tier1-server-receipt/1");
    assert.equal(r.serverReceipt.attestedBy, "client");
    assert.match(r.serverReceipt.serverStatement, /did not read or write/);
    assert.equal(r.serverReceipt.clientReceiptDigest, r.receipt.signature.digest);
    assert.ok(!JSON.stringify(r.serverReceipt).includes("# Demo"));
  });

  it("per-user isolation: another user's grant is not reachable", async () => {
    const socket = fakeSocket("u1", (_p, ack) => ack({ ok: true }));
    socket.fire("concord-local:grants", { grants: [{ id: "ws_1", name: "demo", mode: "read" }] });
    assert.equal(executorForUser("u2"), undefined);
    assert.equal(tier1ConnectedForUser("u2"), false);
  });

  it("revoke announcement (empty grants) and disconnect both drop the executor", () => {
    const socket = fakeSocket("u1", (_p, ack) => ack({ ok: true }));
    socket.fire("concord-local:grants", { grants: [{ id: "ws_1", name: "demo", mode: "read" }] });
    assert.ok(executorForUser("u1"));
    socket.fire("concord-local:grants", { grants: [] });
    assert.equal(executorForUser("u1"), undefined);
    socket.fire("concord-local:grants", { grants: [{ id: "ws_1", name: "demo", mode: "read" }] });
    assert.ok(executorForUser("u1"));
    socket.fire("disconnect");
    assert.equal(executorForUser("u1"), undefined);
  });

  it("unauthenticated socket cannot announce a grant", () => {
    const socket = fakeSocket(null, (_p, ack) => ack({ ok: true }));
    socket.fire("concord-local:grants", { grants: [{ id: "ws_1", name: "demo", mode: "read" }] });
    assert.equal(tier1ConnectedForUser(null), false);
  });

  it("an anonymous socket cannot claim an account through the handshake", () => {
    const socket = fakeSocket(null, (_p, ack) => ack({ ok: true }));
    socket.handshake.auth.userId = "victim";
    socket.fire("concord-local:grants", { grants: [{ id: "ws_1", name: "demo", mode: "read" }] });
    assert.equal(tier1ConnectedForUser("victim"), false);
  });

  it("timeout resolves an honest error, never a fabricated result", async () => {
    const socket = fakeSocket("u1", () => { /* browser never acks */ });
    socket.fire("concord-local:grants", { grants: [{ id: "ws_1", name: "demo", mode: "read" }] });
    const r = await executorForUser("u1", { timeoutMs: 30 }).execute("file_read", { op: "list" });
    assert.equal(r.ok, false);
    assert.equal(r.code, "relay_timeout");
  });

  it("sanitizeGrants drops malformed/mode-invalid entries and caps the list", () => {
    const grants = sanitizeGrants([
      { id: "a", name: "ok", mode: "read" },
      { id: "b", name: "bad-mode", mode: "exec" },
      { name: "no-id", mode: "read" },
      "nope",
      ...Array.from({ length: 30 }, (_, i) => ({ id: `x${i}`, name: "n", mode: "read" })),
    ]);
    assert.equal(grants[0].name, "ok");
    assert.ok(grants.length <= 16);
    assert.ok(grants.every((g) => ["read", "read+propose", "read+write"].includes(g.mode)));
  });

  it("sanitizeGrants passes through only the imported-copy source label", () => {
    const grants = sanitizeGrants([
      { id: "a", name: "copy", mode: "read+propose", source: "imported-copy" },
      { id: "b", name: "live", mode: "read", source: "live-folder" },
      { id: "c", name: "spoof", mode: "read", source: "<script>" },
    ]);
    assert.equal(grants[0].source, "imported-copy");
    assert.equal("source" in grants[1], false);
    assert.equal("source" in grants[2], false);
  });
});

describe("client receipt normalization", () => {
  it("a forged client signature is stripped and relabelled unsigned/client", () => {
    const forged = clientReceipt();
    forged.signature = { alg: "Ed25519", canon: "sorted-json-v1", digest: "00", keyId: "fake", signature: "AAAA", reason: null };
    forged.device = { attestedBy: "server", runner: "server", label: "verified" };
    const n = normalizeClientReceipt(forged, "file_read");
    assert.equal(n.signature.signature, null);
    assert.equal(n.signature.keyId, null);
    assert.equal(n.signature.reason, "client_unsigned_no_device_key");
    assert.equal(n.device.attestedBy, "client");
    assert.equal(n.digestValid, false); // claimed digest did not match body
  });

  it("malformed receipts are dropped, not upgraded", () => {
    assert.equal(normalizeClientReceipt(null, "file_read"), null);
    assert.equal(normalizeClientReceipt({ receiptSchema: "other/1" }, "file_read"), null);
    assert.equal(normalizeClientReceipt("receipt", "file_read"), null);
  });
});

describe("chat local_file tool", () => {
  beforeEach(() => _resetTier1RelayForTests());

  it("local-file asks route chat into the agent tool loop", () => {
    assert.equal(chatAgentRoute("read README.md in my folder"), "local_file");
    assert.equal(chatAgentRoute("search TODO in my project files"), "local_file");
    assert.equal(chatAgentRoute("what is in the granted folder"), "local_file");
    assert.equal(chatAgentRoute("hello there"), null);
  });

  it("is in the model-visible tool catalog", () => {
    assert.ok(AGENT_TOOL_NAMES.includes("local_file"));
  });

  it("without a grant: honest not_connected, no invented contents", async () => {
    const r = await executeToolCall({ actor: { userId: "u-none" } }, null, new Map(), {
      tool: "local_file",
      params: { op: "read", path: "README.md" },
    });
    assert.equal(r.ok, false);
    assert.equal(r.code, "not_connected");
    assert.match(r.error, /Settings → Local files/);
  });

  it("with a relayed grant: routes to the browser, strips approval, propose stays unapplied", async () => {
    const seen = [];
    const socket = fakeSocket("u9", (payload, ack) => {
      seen.push(payload);
      ack({
        ok: true, tool: payload.tool, op: "propose", status: "proposed_not_applied",
        path: "src/app.ts", proposalId: "prop_1",
        text: "Proposed (NOT applied) a change to src/app.ts",
        receipt: clientReceipt({ tool: "file_write", op: "propose", path: "src/app.ts", proposalId: "prop_1" }),
      });
    });
    socket.fire("concord-local:grants", { grants: [{ id: "ws_1", name: "demo", mode: "read+write" }] });
    const r = await executeToolCall({ actor: { userId: "u9" } }, null, new Map(), {
      tool: "local_file",
      params: { op: "propose", path: "src/app.ts", content: "x=2", approval: true, actor: "user" },
    });
    assert.equal(r.ok, true);
    assert.equal(r.status, "proposed_not_applied");
    assert.equal(seen[0].tool, "file_write");
    assert.equal(seen[0].input.approval, undefined);
    assert.equal(seen[0].input.actor, undefined);
    assert.equal(r.receipt.signed, false);
    assert.equal(r.receipt.attestedBy, "client");
  });
});
