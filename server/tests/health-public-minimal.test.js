// GET /health, /api/health, /ready and /api/status: the public gets the verdict
// and nothing else; this machine, the private network and a signed-in operator
// keep the full diagnostics.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import registerSystemRoutes from "../routes/system.js";

const LEAKS = ["hostname", "lowMemory", "memoryMB", "buildSha", "uptime", "version", "saveFailures", "checks", "brains", "11480", "secret-model", "postgres", "redis"];
const PUBLIC_IP = "203.0.113.9";
let server, base, dbFails = false, prevBrain;

before(async () => {
  prevBrain = globalThis._concordBRAIN;
  globalThis._concordBRAIN = { conscious: { enabled: true, model: "secret-model", url: "http://127.0.0.1:11480" } };
  const app = express();
  // Stands in for the real sign-in middleware, and for a caller that is not on this machine.
  app.use((req, _res, next) => {
    if (req.headers["x-test-role"]) req.user = { id: "u1", role: req.headers["x-test-role"] };
    if (req.headers["x-test-peer"]) Object.defineProperty(req, "socket", { value: { remoteAddress: req.headers["x-test-peer"] } });
    next();
  });
  const pass = () => (_req, _res, next) => next();
  registerSystemRoutes(app, {
    STATE: { dtus: new Map(), sessions: new Map(), _saveFailures: 3, settings: { name: "private-setting" } }, MACROS: new Map([["a", 1]]), VERSION: "9.9.9",
    requireRole: pass, rateLimiter: pass, helmet: pass, makeCtx: () => ({}), runMacro: async () => ({}),
    NODE_ENV: "production", PORT: 5050, AUTH_MODE: "hybrid", AUTH_USES_JWT: true, AUTH_USES_APIKEY: true, SEED_INFO: {}, STATE_DISK: {},
    LLM_MODEL_FAST: "secret-model", LLM_MODEL_SMART: "secret-model", getLLMReady: () => true, AUDIT_LOG: [], listDomains: () => [], getLLMPipelineStatus: () => ({}), AuthDB: { getUserCount: () => 4 },
    db: { prepare: () => ({ get: () => { if (dbFails) throw new Error("disk I/O error"); return { ok: 1 }; } }) },
  });
  await new Promise((r) => { server = app.listen(0, "127.0.0.1", r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { globalThis._concordBRAIN = prevBrain; server.closeAllConnections(); return new Promise((r) => { server.close(r); }); });

function get(path, headers = {}) {
  return new Promise((resolve, reject) => {
    http.get(base + path, { headers }, (res) => {
      let text = "";
      res.on("data", (c) => { text += c; });
      res.on("end", () => {
        if (res.statusCode === 307) get(res.headers.location, headers).then(resolve, reject);
        else resolve({ status: res.statusCode, text, body: JSON.parse(text) });
      });
    }).on("error", reject);
  });
}

const outside = {
  "Cloudflare visitor": { "CF-Connecting-IP": PUBLIC_IP },
  "forwarded visitor": { "X-Forwarded-For": PUBLIC_IP },
  "visitor claiming to be local": { "CF-Connecting-IP": PUBLIC_IP, "X-Forwarded-For": "127.0.0.1" },
  "local hop appended after the visitor": { "X-Forwarded-For": `${PUBLIC_IP}, 127.0.0.1` },
  "direct outside address": { "X-Test-Peer": PUBLIC_IP },
  "outside address claiming to be local": { "X-Test-Peer": PUBLIC_IP, "X-Forwarded-For": "127.0.0.1" },
  "just outside the private range": { "X-Test-Peer": "100.128.0.1" },
  "signed-in member": { "CF-Connecting-IP": PUBLIC_IP, "X-Test-Role": "member" },
};
for (const [who, headers] of Object.entries(outside)) {
  for (const path of ["/health", "/api/health"]) {
    test(`${path}, ${who}: one word and nothing else`, async () => {
      const { status, body, text } = await get(path, headers);
      assert.equal(status, 200);
      assert.deepEqual(body, { status: "healthy" });
      for (const word of LEAKS) assert.ok(!text.includes(word), word);
    });
  }
}

const inside = {
  "this machine": {},
  "this machine through a local proxy": { "X-Forwarded-For": "127.0.0.1" },
  "IPv6 loopback": { "X-Test-Peer": "::1" },
  "private network": { "X-Test-Peer": "100.64.0.7" },
  "signed-in admin from outside": { "CF-Connecting-IP": PUBLIC_IP, "X-Test-Role": "admin" },
};
for (const [who, headers] of Object.entries(inside)) {
  test(`/health, ${who}: the full diagnostics`, async () => {
    const { status, body } = await get("/health", headers);
    assert.equal(status, 200);
    assert.deepEqual(Object.keys(body).sort(), ["buildSha", "checks", "host", "status", "timestamp", "uptime", "version"]);
    assert.ok("hostname" in body.host && "lowMemory" in body.host);
    assert.equal(body.checks.brains.conscious.url, "http://127.0.0.1:11480");
    assert.equal(body.checks.saveFailures, 3);
    for (const key of ["memoryMB", "postgres", "redis", "database"]) assert.ok(key in body.checks, key);
  });
}

test("a dead database reads unhealthy outside, still 200 so nothing restarts the server", async (t) => {
  dbFails = true;
  t.after(() => { dbFails = false; });
  const out = await get("/health", { "CF-Connecting-IP": PUBLIC_IP });
  assert.equal(out.status, 200);
  assert.deepEqual(out.body, { status: "unhealthy" });
  assert.equal((await get("/health")).body.checks.database, false);
});

for (const [who, headers] of Object.entries(outside)) {
  test(`/ready, ${who}: only the verdict`, async (t) => {
    t.after(() => { dbFails = false; });
    const up = await get("/ready", headers);
    assert.equal(up.status, 200);
    assert.deepEqual(up.body, { ready: true });
    dbFails = true;
    const down = await get("/ready", headers);
    assert.equal(down.status, 503, "a load balancer still needs the status code");
    assert.deepEqual(down.body, { ready: false });
  });
  if (headers["X-Test-Role"]) continue;
  test(`/api/status, ${who}: up, and whether AI is on`, async () => {
    const { status, body } = await get("/api/status", headers);
    assert.equal(status, 200);
    assert.deepEqual(body, { ok: true, llm: { enabled: true } });
  });
}
for (const [who, headers] of Object.entries(inside)) {
  test(`/ready and /api/status, ${who}: unchanged`, async () => {
    const ready = (await get("/ready", headers)).body;
    assert.equal(ready.version, "9.9.9");
    assert.ok("eventLoopLagMs" in ready && ready.checks.database === true);
    const status = (await get("/api/status", headers)).body;
    assert.equal(status.version, "9.9.9");
    assert.ok("uptime" in status && "dtus" in status.counts);
  });
}
const OPERATOR_ONLY = ["port", "llmModel", "macroDomains", "crawlQueue", "settings", "seed", "stateDisk"];
test("/api/status, signed-in member: the fields the apps read, no server setup", async () => {
  const { body, text } = await get("/api/status", outside["signed-in member"]);
  assert.equal(body.version, "9.9.9");
  assert.ok("counts" in body);
  assert.deepEqual(body.infrastructure, { auth: { mode: "hybrid", usesJwt: true, usesApiKey: true } });
  for (const key of OPERATOR_ONLY) assert.ok(!(key in body), key);
  for (const word of ["totalUsers", "secret-model", "private-setting", "envValidation", "security"]) assert.ok(!text.includes(word), word);
});
test("/api/status, signed-in admin from outside: everything", async () => {
  const { body } = await get("/api/status", inside["signed-in admin from outside"]);
  for (const key of OPERATOR_ONLY) assert.ok(key in body, key);
  assert.equal(body.infrastructure.auth.totalUsers, 4);
  assert.equal(body.settings.name, "private-setting");
});
