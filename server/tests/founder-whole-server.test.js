// The founder's door in the real server, set up the way production is: real sign-in cookies,
// the real CSRF check, real access keys, and a second owner account who must not get in.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { registerServerCleanExit } from "./lib/server-clean-exit.js";
import { fingerprint, ORIGIN } from "./lib/founder-harness.js";

Object.assign(process.env, {
  NODE_ENV: "production", AUTH_MODE: "hybrid", CONCORD_ENFORCE_CSRF: "true", CONCORD_NO_LISTEN: "true", CONCORD_LOAD_SHED_ENABLED: "0", EMBEDDINGS_ENABLED: "false",
  FRONTEND_URL: ORIGIN, JWT_SECRET: "founder-door-test-jwt-secret-0123456789abcdef", SESSION_SECRET: "founder-door-test-session-secret-0123456789", ADMIN_PASSWORD: "founder-door-test-admin-password", CONCORD_FOUNDER_USERNAME: "door_founder",
});
delete process.env.CONCORD_DISABLE_CSRF;
const { __TEST__ } = await import("../server.js");
const { app, STATE, resetRateLimitsForIp } = __TEST__;
registerServerCleanExit(() => __TEST__);
const { base32Decode, totp } = await import("../lib/totp.js");

const db = STATE?.db || __TEST__.db, PASSWORD = "Door_Test_98765!";
let server, base;

async function call(method, path, { jar = {}, headers = {}, body, csrf = true } = {}) {
  for (const ip of ["127.0.0.1", "::ffff:127.0.0.1", "::1"]) await resetRateLimitsForIp(ip);
  const r = await fetch(base + path, {
    method, body: body && JSON.stringify(body),
    headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0 (Macintosh)", cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; "), ...(csrf && jar.csrf_token ? { "x-csrf-token": jar.csrf_token } : {}), ...headers },
  });
  for (const c of r.headers.getSetCookie()) { const [, k, v] = /^([^=]+)=([^;]*)/.exec(c); jar[k] = v; }
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, text, json, headers: r.headers };
}
async function person(username, role) {
  const jar = {};
  const r = await call("POST", "/api/auth/register", { jar, body: { username, email: `${username}@door.example.com`, password: PASSWORD, dateOfBirth: "1990-01-01" } });
  assert.equal(r.status, 201, r.text);
  db.prepare("UPDATE users SET role = ? WHERE username = ?").run(role, username);
  return { jar, id: r.json.user.id };
}

describe("the founder's door in the whole server", { timeout: 180_000 }, () => {
  let founder, other;
  before(async () => {
    server = createServer(app);
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    base = `http://127.0.0.1:${server.address().port}`;
    founder = await person("door_founder", "owner");
    other = await person("door_other", "sovereign");
    await call("GET", "/api/auth/csrf-token", { jar: founder.jar });
    await call("GET", "/api/auth/csrf-token", { jar: other.jar });
  });
  after(() => { server?.close(); server?.closeAllConnections(); });

  it("opens for the founder's own sign-in and for nobody else, whatever their role", async () => {
    const mine = await call("GET", "/api/founder/me", { jar: founder.jar });
    assert.equal(mine.status, 200, mine.text);
    assert.deepEqual(mine.json, { ok: true, name: "door_founder", devices: [], two_step: false });
    assert.match(mine.headers.get("cache-control"), /no-store/);
    for (const path of ["/me", "/today", "/todos", "/money", "/users", "/clients", "/services", "/operators", "/system"]) {
      const r = await call("GET", `/api/founder${path}`, { jar: other.jar });
      assert.equal(r.status, 403, `${path} ${r.status}`);
      assert.deepEqual(r.json, { ok: false, error: "founder_only" });
      assert.ok([401, 403].includes((await call("GET", `/api/founder${path}`)).status), path);
    }
    for (const path of ["/ask", "/approve", "/device/start", "/todos"]) assert.equal((await call("POST", `/api/founder${path}`, { jar: other.jar, body: {} })).status, 403, path);
  });

  it("the founder's own token or access key, used outside a browser, doesn't open it", async () => {
    const token = await call("GET", "/api/founder/me", { headers: { authorization: `Bearer ${founder.jar.concord_auth}` } });
    assert.ok([401, 403].includes(token.status), token.text);
    const made = await call("POST", "/api/auth/api-keys", { jar: founder.jar, body: { name: "mine" } });
    assert.equal(made.status, 201, made.text);
    // The same key given owner powers, as only a script on the server can.
    const admin = `ck_${"d".repeat(48)}`;
    db.prepare("INSERT INTO api_keys (id, user_id, name, key_hash, key_prefix, scopes, created_at) VALUES ('k_door', ?, 'admin', ?, 'ck_ddddd', ?, ?)")
      .run(founder.id, createHash("sha256").update(admin).digest("hex"), JSON.stringify(["*", "concord:admin"]), new Date().toISOString());
    for (const headers of [made.json.apiKey, admin].flatMap((key) => [{ "x-api-key": key }, { authorization: `Bearer ${key}` }])) {
      const me = await call("GET", "/api/auth/me", { headers });
      assert.match(me.text, new RegExp(founder.id), "the key is good");
      const keyed = await call("GET", "/api/founder/me", { headers });
      assert.equal(keyed.status, 403, keyed.text);
      assert.equal(keyed.json.error, "founder_only");
    }
  });

  it("another website can't make the founder's browser do anything", async () => {
    const forged = await call("POST", "/api/founder/todos", { jar: founder.jar, csrf: false, body: { text: "forged" } });
    assert.equal(forged.status, 403, forged.text);
    assert.equal((await call("GET", "/api/founder/todos", { jar: founder.jar })).json.todos.length, 0);
  });

  it("from turning on two-step sign-in to one approved action, and the new key is never replayed", async () => {
    const { jar } = founder, post = (path, body, headers) => call("POST", `/api${path}`, { jar, body, headers });
    assert.equal((await post("/founder/device/start", { password: PASSWORD, code: "000000" })).json.error, "two_step_off");
    const setup = await post("/auth/2fa/setup", {});
    assert.equal(setup.json?.ok, true, setup.text);
    const code = (at = 0) => totp(base32Decode(setup.json.secret), { atMs: Date.now() + at });
    assert.equal((await post("/auth/2fa/enable", { code: code() })).json?.ok, true);
    assert.equal((await post("/founder/device/start", { password: "wrong", code: code(30_000) })).json.error, "not_allowed");
    const start = await post("/founder/device/start", { password: PASSWORD, code: code(30_000) });
    assert.equal(start.json.ok, true, start.text);
    const mac = fingerprint();
    const finish = await post("/founder/device/finish", { ask_id: start.json.ask_id, credential: mac.create(start.json.challenge), name: "Mac" });
    assert.equal(finish.json.ok, true, finish.text);

    const ask = await post("/founder/ask", { action: "operator_add", input: { operator: "doortest", label: "Door Test" } });
    assert.equal(ask.json.ok, true, ask.text);
    const approval = { ask_id: ask.json.ask_id, credential: mac.get(ask.json.challenge) }, once = { "idempotency-key": "door-test-1" };
    const done = await post("/founder/approve", approval, once);
    assert.equal(done.json.ok, true, done.text);
    const key = done.json.shown.value;
    assert.ok(key.length > 20);
    const again = await post("/founder/approve", approval, once);
    assert.equal(again.json.error, "ask_over");
    assert.equal(again.text.includes(key), false);
    const past = await call("GET", "/api/founder/system", { jar });
    assert.match(past.text, /doortest|Door Test/);
    assert.equal(past.text.includes(key), false);
  });

  it("signing out shuts it", async () => {
    await call("POST", "/api/auth/logout", { jar: founder.jar, body: {} });
    assert.ok([401, 403].includes((await call("GET", "/api/founder/me", { jar: founder.jar })).status));
  });
});
