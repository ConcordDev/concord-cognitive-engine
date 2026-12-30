import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import createAuthRouter from "../routes/auth.js";
import {
  apiKeyActorScopes,
  apiKeyCanWriteHttp,
  normalizeLegacyKeyScopes,
  normalizeLegacyPermissionScopes,
  normalizeSelfServeScopes,
  parseStoredApiKeyScopes,
} from "../lib/self-serve-api-keys.js";
import { apiKeyCreateSchema } from "../lib/validators/mutation-schemas.js";

test("scope normalization defaults to read and write implies read", () => {
  assert.deepEqual(normalizeSelfServeScopes(undefined), { ok: true, scopes: ["concord:read"] });
  assert.deepEqual(normalizeSelfServeScopes([]), { ok: true, scopes: ["concord:read"] });
  assert.deepEqual(normalizeSelfServeScopes(["concord:write"]), {
    ok: true,
    scopes: ["concord:read", "concord:write"],
  });
  for (const scopes of [["*"], ["ops:provision"], ["admin"], "concord:read", [null]]) {
    assert.equal(normalizeSelfServeScopes(scopes).ok, false);
  }
  assert.deepEqual(normalizeLegacyKeyScopes([]), {
    ok: true,
    scopes: ["concord:read", "concord:write"],
  });
});

let server;
let base;
let rows;
let sequence;

before(async () => {
  rows = [];
  sequence = 0;
  const AuthDB = {
    createApiKey(row) { rows.push({ ...row }); },
    getApiKeysByUser(userId) { return rows.filter((row) => row.userId === userId); },
    getAllApiKeys() { return rows; },
    deleteApiKey(id, userId) {
      const index = rows.findIndex((row) => row.id === id && row.userId === userId);
      if (index < 0) return false;
      rows.splice(index, 1);
      return true;
    },
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const id = req.headers["x-test-user"];
    if (id) req.user = { id, role: req.headers["x-test-role"] || "member" };
    req.authMethod = req.headers["x-test-auth"] || "cookie";
    next();
  });
  app.use("/api/auth", createAuthRouter({
    AuthDB,
    AuditDB: { query: () => [], count: () => 0 },
    db: null,
    validate: () => (req, _res, next) => { req.validated = req.body; next(); },
    auditLog: () => {},
    generateApiKey: () => `ck_test_${++sequence}`,
    hashApiKey: (key) => `hash:${key}`,
    requireRole: () => (_req, res) => res.status(403).json({ ok: false }),
    uid: (prefix) => `${prefix}_${++sequence}`,
    structuredLog: () => {},
  }));
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

async function call(method, path, { user = "user-a", role, auth, body } = {}) {
  const headers = { "content-type": "application/json" };
  if (user) headers["x-test-user"] = user;
  if (role) headers["x-test-role"] = role;
  if (auth) headers["x-test-auth"] = auth;
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

test("a member can create, list, rotate, and revoke only their own key", async () => {
  const created = await call("POST", "/api/auth/api-keys", {
    body: { name: "Agent", scopes: ["concord:write"] },
  });
  assert.equal(created.status, 201);
  assert.match(created.body.apiKey, /^ck_test_/);
  assert.deepEqual(created.body.key.scopes, ["concord:read", "concord:write"]);
  assert.equal(created.body.key.keyHash, undefined);

  const otherList = await call("GET", "/api/auth/api-keys", { user: "user-b", role: "owner" });
  assert.deepEqual(otherList.body.apiKeys, []);

  const id = created.body.key.id;
  assert.equal((await call("POST", `/api/auth/api-keys/${id}/rotate`, {
    user: "user-b", body: {},
  })).status, 404);

  const rotated = await call("POST", `/api/auth/api-keys/${id}/rotate`, { body: {} });
  assert.equal(rotated.status, 201);
  assert.notEqual(rotated.body.apiKey, created.body.apiKey);
  assert.equal(rows.some((row) => row.id === id), false);

  assert.equal((await call("DELETE", `/api/auth/api-keys/${rotated.body.key.id}`)).status, 200);
  assert.equal(rows.length, 0);
});

test("key-authenticated and anonymous callers cannot manage keys", async () => {
  for (const auth of ["apiKey", "csk_apiKey", "writerKey", "mcp-bypass"]) {
    const result = await call("POST", "/api/auth/api-keys", {
      auth, body: { name: "Nope", scopes: ["concord:read"] },
    });
    assert.equal(result.status, 403, auth);
    assert.equal(result.body.error, "person_session_required");
  }
  assert.equal((await call("GET", "/api/auth/api-keys", { user: null })).status, 401);
});

test("invalid scopes, unsupported expiry, and the account cap fail closed", async () => {
  assert.equal((await call("POST", "/api/auth/api-keys", {
    body: { name: "Bad", scopes: ["ops:provision"] },
  })).status, 400);
  assert.equal((await call("POST", "/api/auth/api-keys", {
    body: { name: "Bad", expiresAt: "2030-01-01T00:00:00.000Z" },
  })).body.error, "expiry_not_supported");

  for (let index = 0; index < 10; index++) {
    const result = await call("POST", "/api/auth/api-keys", {
      user: "capped", body: { name: `Key ${index}` },
    });
    assert.equal(result.status, 201);
    assert.deepEqual(result.body.key.scopes, ["concord:read"]);
  }
  const capped = await call("POST", "/api/auth/api-keys", {
    user: "capped", body: { name: "One too many" },
  });
  assert.equal(capped.status, 409);
  assert.equal(capped.body.error, "max_keys_reached");
});

test("stored scope parsing and HTTP write checks fail closed without bricking legacy rows", () => {
  assert.equal(parseStoredApiKeyScopes(null), null);
  assert.equal(parseStoredApiKeyScopes("not json"), null);
  assert.equal(apiKeyCanWriteHttp(parseStoredApiKeyScopes("not json")), false);
  assert.deepEqual(apiKeyActorScopes(null), []);
  assert.equal(parseStoredApiKeyScopes('["concord:read", 7]'), null);
  assert.equal(parseStoredApiKeyScopes('[7]'), null);
  assert.equal(apiKeyCanWriteHttp('[7]'), false);
  assert.equal(apiKeyCanWriteHttp(["concord:read"]), false);
  assert.equal(apiKeyCanWriteHttp(["concord:read", "concord:write"]), true);
  assert.equal(apiKeyCanWriteHttp(["read"]), false);
  assert.equal(apiKeyCanWriteHttp([]), true);
  assert.deepEqual(apiKeyActorScopes(["ops:provision"]), []);
  assert.deepEqual(normalizeLegacyPermissionScopes(["read", "execute"]), {
    ok: true, scopes: ["concord:read", "concord:write"],
  });
  assert.equal(normalizeLegacyPermissionScopes(["*"]).ok, false);
});

test("operations validator keeps expiry visible and enforces the shared name limit", () => {
  const parsed = apiKeyCreateSchema.parse({ name: "Agent", expiresAt: "2030-01-01" });
  assert.equal(parsed.expiresAt, "2030-01-01");
  assert.equal(apiKeyCreateSchema.safeParse({ name: "x".repeat(101) }).success, false);
  assert.deepEqual(apiKeyCreateSchema.parse({ name: "Agent" }).scopes, undefined);
});
