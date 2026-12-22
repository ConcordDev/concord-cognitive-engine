// The Concord Local program on someone's computer talks to the real server.
// It has a pairing code and then a device token, never a session, and the
// sign-in, write, CSRF and signed-out rate limit checks all run in front of it.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { armOrphanGuard } from "../lib/e2e-orphan-guard.js";
import { deviceApi, pairDevice } from "../../../tools/concord-local/lib/client.mjs";
const SERVER_CWD = join(dirname(fileURLToPath(import.meta.url)), "../..");

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}

async function startServer(dataDir) {
  const port = await freePort();
  const env = {
    ...process.env, PORT: String(port), NODE_ENV: "e2e-test", CONCORD_NO_LISTEN: "false", AUTH_MODE: "hybrid",
    CONCORD_LOAD_SHED_ENABLED: "0", CONCORD_ENFORCE_CSRF: "true", DATA_DIR: dataDir,
    LOG_LEVEL: "info", LOG_FORMAT: "json", OPENAI_API_KEY: "", ANTHROPIC_API_KEY: "",
  };
  // The child derives its own database from DATA_DIR; the preload's absolute paths would win over it.
  delete env.DB_PATH;
  delete env.STATE_PATH;
  delete env.CONCORD_DISABLE_CSRF;
  delete env.CONCORD_RATE_LIMIT_BYPASS;
  const child = spawn(process.execPath, ["server.js"], { env, cwd: SERVER_CWD, stdio: "ignore" });
  armOrphanGuard(child, dataDir);
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited early (${child.exitCode})`);
    try { if ((await fetch(`${base}/health`)).status < 500) return { child, base }; } catch { /* not listening yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  child.kill("SIGKILL");
  throw new Error("server did not become ready");
}

async function stopServer(child) {
  if (!child || child.exitCode !== null) return;
  const gone = new Promise((r) => child.once("exit", r));
  child.kill("SIGTERM");
  const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
  await gone;
  clearTimeout(timer);
}

async function call(base, method, path, body, headers = {}) {
  const res = await fetch(base + path, {
    method, signal: AbortSignal.timeout(15000),
    headers: { "Content-Type": "application/json", ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function register(base, label) {
  const username = `${label}${Date.now()}`;
  const r = await call(base, "POST", "/api/auth/register", {
    username, email: `${username}@example.com`, password: "CorrectHorseBattery9!", dateOfBirth: "1990-01-01", _t: Date.now() - 5000,
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { Authorization: `Bearer ${r.body.token}` };
}

describe("E2E - Concord Local device channel through the real server", { timeout: 150000 }, () => {
  let base, child, dataDir, configDir, owner, api, device;
  const keyOpts = { storage: "file" };

  before(async () => {
    dataDir = mkdtempSync(join(tmpdir(), "concord-e2e-local-"));
    configDir = mkdtempSync(join(tmpdir(), "concord-e2e-local-cfg-"));
    ({ child, base } = await startServer(dataDir));
    owner = await register(base, "local");
  });
  after(async () => {
    await stopServer(child);
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(configDir, { recursive: true, force: true });
  });

  it("pairs with a code and shows up for the person who made it", async () => {
    const start = await call(base, "POST", "/api/local/pair/start", {}, owner);
    assert.equal(start.status, 200, JSON.stringify(start.body));
    device = await pairDevice({ configDir, server: base, code: start.body.code, deviceName: "Test Mac", keyOpts });
    api = deviceApi({ configDir, keyOpts });
    await api.heartbeat({ grants: [], paused: false, version: "1.0.0" });
    const list = await call(base, "GET", "/api/local/devices", undefined, owner);
    assert.deepEqual(list.body.devices.map((d) => d.deviceName ?? d.name), ["Test Mac"]);
  });

  it("a paired computer is not held to the signed-out request limit", async () => {
    for (let i = 0; i < 40; i++) assert.equal((await api.poll(0)).ok, true, `poll ${i + 1}`);
  });

  it("a bad token is refused by the device check", async () => {
    const bad = { Authorization: "Bearer nope", "x-device-id": device.deviceId };
    const r = await call(base, "GET", "/api/local/device/poll?wait=0", undefined, bad);
    assert.equal(r.status, 401);
    assert.equal(r.body.code, "device_auth_failed");
  });

  it("the signed-in routes stay behind sign-in, with or without a device token", async () => {
    const dev = { Authorization: "Bearer nope", "x-device-id": device.deviceId };
    for (const [m, p] of [["POST", "/api/local/pair/start"], ["GET", "/api/local/devices"], ["DELETE", `/api/local/devices/${device.deviceId}`], ["GET", "/api/local/approvals"], ["PUT", "/api/local/policy"], ["POST", "/api/local/device/other"]]) {
      const r = await call(base, m, p, m === "GET" ? undefined : {}, dev);
      assert.equal(r.status, 401, `${m} ${p}`);
      assert.equal(r.body.code, "AUTH_REQUIRED", `${m} ${p}`);
    }
  });

  it("removing the computer cuts it off", async () => {
    assert.equal((await call(base, "DELETE", `/api/local/devices/${device.deviceId}`, undefined, owner)).status, 200);
    await assert.rejects(api.poll(0), (e) => e.status === 401);
  });
});
