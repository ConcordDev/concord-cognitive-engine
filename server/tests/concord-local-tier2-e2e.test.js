// Cross-lane e2e: real daemon (tools/concord-local) <-> real server
// registry (tier2-registry) over real HTTP. Pair -> grant -> heartbeat ->
// executor file_read -> approved code_execute -> device receipt verified
// server-side -> revoke kills the channel.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  _resetTier2RegistryForTests, claimPairing, executorForUserTier2,
  heartbeat, listDevices, poll, revokeDevice, startPairing, submitResult,
  tier2ExecConnectedForUser,
} from "../lib/concord-local/tier2-registry.js";
import { pairDevice } from "../../tools/concord-local/lib/client.mjs";
import { createDaemon } from "../../tools/concord-local/lib/daemon.mjs";
import { addGrant } from "../../tools/concord-local/lib/grants.mjs";
import { decideApproval, listApprovals } from "../../tools/concord-local/lib/approvals.mjs";

const KEY_OPTS = { storage: "file" };

function startRegistryServer() {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    let body = {};
    if (req.method === "POST") {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
    }
    const auth = {
      deviceId: req.headers["x-device-id"],
      deviceToken: String(req.headers.authorization || "").replace(/^Bearer /, ""),
    };
    let out;
    if (url.pathname === "/api/local/pair/claim") out = claimPairing(body);
    else if (url.pathname === "/api/local/device/heartbeat") out = heartbeat({ ...auth, ...body });
    else if (url.pathname === "/api/local/device/poll") out = await poll({ ...auth, waitMs: Number(url.searchParams.get("wait") || 0) });
    else if (url.pathname === "/api/local/device/result") out = submitResult({ ...auth, ...body });
    else out = { ok: false, status: 404, error: "not_found" };
    res.writeHead(out.status || 200, { "content-type": "application/json" });
    res.end(JSON.stringify(out));
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () =>
    resolve({ server, url: `http://127.0.0.1:${server.address().port}` })));
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cl2-e2e-"));
async function waitFor(fn, ms = 8000) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error("waitFor timeout");
    await new Promise((r) => setTimeout(r, 50));
  }
}

test("tier2 cross-lane: pair -> grant -> read -> approved exec -> signed receipt -> revoke", async () => {
  _resetTier2RegistryForTests();
  const { server, url } = await startRegistryServer();
  const configDir = tmp();
  const ws = tmp();
  fs.writeFileSync(path.join(ws, "notes.txt"), "real work\n");
  fs.writeFileSync(path.join(ws, "check.mjs"), 'console.log("exec ok");\n');
  fs.writeFileSync(path.join(ws, ".env"), "SECRET=nope\n");
  try {
    const { code } = startPairing({ userId: "user-1" });
    const device = await pairDevice({ configDir, server: url, code, deviceName: "E2E Mac", keyOpts: KEY_OPTS });
    assert.ok(device.deviceId.startsWith("dev_"));
    const grant = addGrant(configDir, { path: ws, name: "e2e", mode: "read+write", exec: true });

    const daemon = createDaemon({ configDir, keyOpts: KEY_OPTS, pollWaitMs: 200, watch: false, approvalTimeoutMs: 10_000 });
    await daemon.heartbeat();
    assert.equal(tier2ExecConnectedForUser("user-1"), true);
    assert.equal(listDevices({ userId: "user-1" }).devices[0].grants[0].exec, true);

    // file_read through the server executor; daemon polls + executes.
    const exec1 = executorForUserTier2("user-1", { tool: "file_read" });
    const readP = exec1.execute("file_read", { op: "read", path: "notes.txt", workspaceId: grant.id });
    await daemon.pollOnce();
    const read = await readP;
    assert.equal(read.ok, true);
    assert.equal(read.content, "real work\n");
    // Device-signed receipt verified server-side, countersigned.
    assert.equal(read.receipt.signature.keyId.length, 16);
    assert.ok(read.receipt.signature.signature, "device signature present");
    assert.ok(read.serverReceipt, "server countersignature present");
    assert.ok(!JSON.stringify(read.receipt).includes("real work"), "no content in receipt");

    // never-list through the whole stack: existence not leaked.
    const secretP = exec1.execute("file_read", { op: "read", path: ".env", workspaceId: grant.id });
    await daemon.pollOnce();
    const secret = await secretP;
    assert.equal(secret.ok, false);
    assert.ok(!JSON.stringify(secret).includes("SECRET"));

    // code_execute waits for LOCAL approval even though server queued it.
    const exec2 = executorForUserTier2("user-1", { tool: "code_execute" });
    const execP = exec2.execute("code_execute", { command: ["node", "check.mjs"], workspaceId: grant.id });
    const pollP = daemon.pollOnce();
    const pending = await waitFor(() => listApprovals(configDir, { status: "pending" })[0]);
    assert.equal(pending.kind, "code_execute");
    decideApproval(configDir, pending.id, "approved");
    await pollP;
    const execRes = await execP;
    assert.equal(execRes.ok, true);
    assert.match(execRes.stdout, /exec ok/);
    assert.ok(execRes.receipt.signature.signature);

    // Revoke: executor gone, daemon channel dead.
    assert.equal(revokeDevice({ userId: "user-1", deviceId: device.deviceId }).ok, true);
    assert.equal(executorForUserTier2("user-1", { tool: "file_read" }), undefined);
    const after = await daemon.heartbeat().catch((e) => ({ ok: false, error: String(e.message || e) }));
    assert.equal(after?.ok === true, false, "revoked device cannot heartbeat");
  } finally {
    server.closeAllConnections?.();
    server.close();
    fs.rmSync(configDir, { recursive: true, force: true });
    fs.rmSync(ws, { recursive: true, force: true });
  }
});
