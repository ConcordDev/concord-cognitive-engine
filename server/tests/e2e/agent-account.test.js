// A person's agent account against the real server: its key works as a Bearer
// token on the site and on /mcp, its limits hold in front of every route, and
// pausing or renewing cuts it off at once.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { armOrphanGuard } from "../lib/e2e-orphan-guard.js";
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

describe("agent account on the live server", () => {
  let child; let base; let dataDir; let owner; let made; let key;

  before(async () => {
    dataDir = mkdtempSync(join(tmpdir(), "agent-acct-"));
    ({ child, base } = await startServer(dataDir));
    owner = await register(base, "person");
    made = await call(base, "POST", "/api/agent-accounts", { name: "scout" }, owner);
    assert.equal(made.status, 201, JSON.stringify(made.body));
    key = { Authorization: `Bearer ${made.body.accessKey}` };
  });
  after(async () => { await stopServer(child); rmSync(dataDir, { recursive: true, force: true }); });

  it("its key signs it in as itself, labelled", async () => {
    const me = await call(base, "GET", "/api/auth/me", undefined, key);
    assert.equal(me.status, 200);
    assert.equal(me.body.user.username, "scout_agent");
    assert.equal(me.body.user.role, "member");
  });

  it("can save work over /mcp", async () => {
    const mcp = async (id, method, params, sid) => {
      const res = await fetch(`${base}/mcp`, {
        method: "POST", signal: AbortSignal.timeout(15000), body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...key, ...(sid ? { "mcp-session-id": sid } : {}) },
      });
      return { sid: res.headers.get("mcp-session-id"), body: await res.json() };
    };
    const init = await mcp(1, "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    const saved = await mcp(2, "tools/call", { name: "concord.dtu.create", arguments: { title: "From an agent", body: "A note." } }, init.sid);
    const out = JSON.parse(saved.body.result.content[0].text);
    assert.equal(out.ok, true, JSON.stringify(out).slice(0, 300));
  });

  it("cannot contact people, spend, or change its own limits", async () => {
    const id = made.body.agent.id;
    for (const [method, path, body, error] of [
      ["POST", "/api/social/dm", { toUserId: "x", content: "hi" }, "agent_contact_not_allowed"],
      ["POST", "/api/lens/run", { domain: "mail", action: "send", input: {} }, "agent_contact_not_allowed"],
      ["POST", "/api/economy/transfer", { to: "x", amount: 1 }, "agent_accounts_cannot_spend"],
      ["PATCH", `/api/agent-accounts/${id}`, { canContact: true }, "agent_account_settings"],
    ]) {
      const r = await call(base, method, path, body, key);
      assert.equal(r.status, 403, path);
      assert.equal(r.body.error, error, path);
    }
    assert.equal((await call(base, "PATCH", `/api/agent-accounts/${id}`, { canContact: true }, owner)).body.agent.canContact, true);
    assert.notEqual((await call(base, "POST", "/api/social/dm", { toUserId: "x", content: "hi" }, key)).status, 403);
  });

  it("belongs to one person only, and stops when renewed or paused", async () => {
    const id = made.body.agent.id;
    const stranger = await register(base, "stranger");
    assert.equal((await call(base, "PATCH", `/api/agent-accounts/${id}`, { active: false }, stranger)).status, 404);
    const renewed = await call(base, "POST", `/api/agent-accounts/${id}/access`, {}, owner);
    assert.equal((await call(base, "GET", "/api/auth/me", undefined, key)).status, 401);
    const fresh = { Authorization: `Bearer ${renewed.body.accessKey}` };
    assert.equal((await call(base, "GET", "/api/auth/me", undefined, fresh)).status, 200);
    await call(base, "PATCH", `/api/agent-accounts/${id}`, { active: false }, owner);
    assert.equal((await call(base, "GET", "/api/auth/me", undefined, fresh)).status, 401);
  });
});
