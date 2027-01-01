// A key made on the owner's account must not be able to do what only the owner can.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { keyUser, keyRole, accountRole, withoutOwnerPowers } from "../lib/key-power.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "key-power-"));
const PORT = 16500 + (process.pid % 500);
Object.assign(process.env, {
  NODE_ENV: "test", CONCORD_FORCE_LISTEN: "true", PORT: String(PORT), AUTH_MODE: "hybrid", CONCORD_DISABLE_HEARTBEAT: "true",
  JWT_SECRET: "key-power-test-secret-0123456789abcdef", SOVEREIGN_USERNAME: "theowner", CONCORD_RATE_LIMIT_BYPASS: "1", CONCORD_LOAD_SHED_ENABLED: "0",
  DATA_DIR: dir, DB_PATH: path.join(dir, "t.db"), STATE_PATH: path.join(dir, "s.json"),
});
delete process.env.CONCORD_NO_LISTEN;

let T, db;
const keys = {};
async function call(key, method, url, body) {
  const res = await fetch(`http://127.0.0.1:${PORT}${url}`, {
    method, headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(20_000),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

before(async () => {
  T = (await import("../server.js")).__TEST__;
  for (const until = Date.now() + 40_000; ;) {
    if (await fetch(`http://127.0.0.1:${PORT}/health`).then((r) => r.ok, () => false)) break;
    if (Date.now() > until) throw new Error("server did not start");
    await new Promise((r) => { setTimeout(r, 300); });
  }
  db = T.STATE.db;
  const add = db.prepare("INSERT INTO users (id, username, email, password_hash, role, scopes, created_at, is_active) VALUES (?, ?, ?, 'x', ?, ?, ?, 1)");
  add.run("u_owner", "theowner", "o@test.invalid", "sovereign", '["*"]', new Date().toISOString());
  add.run("u_admin", "anadmin", "a@test.invalid", "owner", '["*"]', new Date().toISOString());
  add.run("u_member", "amember", "m@test.invalid", "member", '["read","write"]', new Date().toISOString());
  keys.plain = T.mintApiKeyForTest("u_owner", ["concord:read", "concord:write"]);
  keys.old = T.mintApiKeyForTest("u_owner", []);
  keys.narrow = T.mintApiKeyForTest("u_owner", ["read", "observe", "mcp:lens:read"]);
  keys.adminPlain = T.mintApiKeyForTest("u_admin", ["read", "write"]);
  keys.admin = T.mintApiKeyForTest("u_owner", ["concord:read", "concord:write", "concord:admin"]);
  keys.member = T.mintApiKeyForTest("u_member", ["concord:read", "concord:write"]);
});
after(async () => {
  try { await T?.terminateAllWorkersForTest?.(); T?.clearActiveTimersForTest?.(); } catch { /* going away */ }
  for (const h of process._getActiveHandles?.() || []) h.unref?.();
  setTimeout(() => { fs.rmSync(dir, { recursive: true, force: true }); process.exit(process.exitCode ?? 0); }, 300).unref();
});

test("owner pages refuse an ordinary key on the owner's account, whichever way they check", async () => {
  for (const name of ["plain", "old", "narrow", "adminPlain"]) {
    for (const url of ["/api/sovereign/pulse", "/api/admin/heartbeat"]) {
      const r = await call(keys[name], "GET", url);
      assert.equal(r.status, 403, `${name} ${url}: ${JSON.stringify(r.body)?.slice(0, 200)}`);
    }
  }
});

test("a key made with the admin scope still works there", async () => {
  for (const url of ["/api/sovereign/pulse", "/api/admin/heartbeat"]) assert.equal((await call(keys.admin, "GET", url)).status, 200, url);
});

test("an ordinary key still does ordinary things as its account", async () => {
  for (const name of ["plain", "old", "member"]) {
    const r = await call(keys[name], "POST", "/api/lens/run", { domain: "calendar", name: "list", input: {} });
    assert.notEqual(r.status, 401, name);
    assert.notEqual(r.status, 403, `${name}: ${JSON.stringify(r.body)?.slice(0, 200)}`);
  }
  const me = await call(keys.plain, "GET", "/api/auth/me");
  assert.equal(me.status, 200);
  assert.match(JSON.stringify(me.body), /u_owner|theowner/);
});

test("owner-only actions refuse it too, and the stored account is left alone", async () => {
  const run = (key) => call(key, "POST", "/api/lens/run", { domain: "hermes_memory", name: "read", input: {} });
  const no = await run(keys.plain);
  assert.match(JSON.stringify(no.body), /sovereign role required|forbidden|admin/i);
  assert.doesNotMatch(JSON.stringify((await run(keys.admin)).body), /sovereign role required|forbidden/i);
  assert.equal(db.prepare("SELECT role FROM users WHERE id = 'u_owner'").get().role, "sovereign");
});

test("over a game connection, only an admin key may take over as a world's host", async () => {
  const run = (key, url) => new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}${url}`);
    const timer = setTimeout(() => { ws.terminate(); reject(new Error(`no answer on ${url}`)); }, 15_000);
    const send = (evt, data) => ws.send(JSON.stringify({ evt, data }));
    ws.on("open", () => send("auth", { apiKey: key }));
    ws.on("error", reject);
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.evt.endsWith("hello") && msg.data?.authenticated) send("host:register", { worldId: "test-world" });
      if (!/(?:host:register:ack|auth:error)$/.test(msg.evt)) return;
      clearTimeout(timer);
      ws.close();
      resolve(msg.data);
    });
  });
  for (const url of ["/godot-ws", "/unity-ws"]) {
    const no = await run(keys.plain, url), yes = await run(keys.admin, url);
    assert.equal(no.ok, false, `${url} ${JSON.stringify(no)}`);
    assert.equal(yes.ok, true, `${url} ${JSON.stringify(yes)}`);
  }
});

test("a key can't change the password, two-step sign-in or sessions, or make more keys", async () => {
  for (const url of ["/api/auth/change-password", "/api/auth/2fa/setup", "/api/auth/2fa/disable", "/api/auth/revoke-all-sessions", "/api/auth/api-keys", "/API/auth/2fa/setup"]) {
    const r = await call(keys.member, "POST", url, {});
    assert.equal(r.status, 403, `${url} ${JSON.stringify(r.body)?.slice(0, 160)}`);
  }
});

test("a role looked up again later is held to the same limit, even after a wait", async () => {
  assert.equal(accountRole(db, "u_owner"), "sovereign");
  await withoutOwnerPowers(async () => {
    await new Promise((r) => { setTimeout(r, 5); });
    assert.equal(accountRole(db, "u_owner"), "member");
    assert.equal(accountRole(db, "u_member"), "member");
  });
  assert.equal(accountRole(db, "u_owner"), "sovereign");
  assert.equal(accountRole(db, "nobody", "user"), "user");
});

test("roles without owner powers pass through; unknown roles and damaged limits do not", () => {
  assert.equal(keyRole("agent", ["read"]), "agent");
  for (const role of ["owner", "admin", "founder", "sovereign", "council", "something-new"]) assert.equal(keyRole(role, ["read", "write"]), "member");
  for (const bad of [null, "not json", ["*", 7]]) assert.equal(keyRole("owner", bad), "member");
  const account = { id: "x", role: "owner", scopes: ["*"] };
  assert.deepEqual(keyUser(account, ["concord:read"]), { id: "x", role: "member", scopes: ["read"], limitedKey: true });
  assert.deepEqual(account, { id: "x", role: "owner", scopes: ["*"] });
});
