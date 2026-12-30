// Guardian B1 — inbound MCP hardening pins.
// Fail-before: scope escalation, open redirect, redirect-omission exchange,
// dev-secret token forgery, session-id actor inheritance, JSON-RPC batch
// gate bypass, unauthenticated external-server management/SSE, ext: tool
// proxying by non-admins, and one account taking every /mcp/call slot.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import jwt from "jsonwebtoken";
import {
  issueAuthCode, exchangeCode, validateMcpToken, pkceChallengeFromVerifier, _clearCodes,
} from "../lib/mcp-oauth.js";
import { mcpCallGuard, mountMcpServer } from "../lib/mcp-server-host.js";
import { makeActorActionCap } from "../lib/agent-guardrails.js";
import { runGuardedMcpCall, _resetMcpCallGuardForTest } from "../lib/mcp-call-guard.js";
import createMCPRouter from "../routes/mcp.js";

const VERIFIER = "guardian-verifier-0123456789-abcdefghijklmnopqrstuv";
let savedSecret;
before(() => { savedSecret = process.env.MCP_TOKEN_SECRET; process.env.MCP_TOKEN_SECRET = "guardian-test-secret-0123456789"; });
after(() => { if (savedSecret == null) delete process.env.MCP_TOKEN_SECRET; else process.env.MCP_TOKEN_SECRET = savedSecret; _clearCodes(); });

describe("mcp-oauth hardening", () => {
  it("rejects unknown/escalated scopes at issuance", () => {
    _clearCodes();
    const code = issueAuthCode({ userId: "u1", codeChallenge: pkceChallengeFromVerifier(VERIFIER), scope: "concord:admin" });
    assert.equal(code, null);
  });

  it("rejects non-https non-loopback and fragment redirect URIs", () => {
    for (const redirectUri of ["http://evil.example/cb", "javascript:alert(1)", "https://app.example/cb#frag", "https://user:pass@app.example/cb"]) {
      const code = issueAuthCode({ userId: "u1", redirectUri, codeChallenge: pkceChallengeFromVerifier(VERIFIER) });
      assert.equal(code, null, redirectUri);
    }
    const ok = issueAuthCode({ userId: "u1", redirectUri: "http://127.0.0.1:8765/cb", codeChallenge: pkceChallengeFromVerifier(VERIFIER) });
    assert.ok(ok, "loopback http redirect stays allowed for local MCP clients");
  });

  it("exchange requires the exact redirect_uri and client_id bound at issuance", () => {
    _clearCodes();
    const mk = () => issueAuthCode({ userId: "u1", clientId: "client-a", redirectUri: "https://app.example/cb", codeChallenge: pkceChallengeFromVerifier(VERIFIER), scope: "concord:read" });
    assert.equal(exchangeCode({ code: mk(), codeVerifier: VERIFIER }).ok, false, "omitted redirect_uri must fail");
    assert.equal(exchangeCode({ code: mk(), codeVerifier: VERIFIER, redirectUri: "https://app.example/cb", clientId: "client-b" }).ok, false, "wrong client must fail");
    const good = exchangeCode({ code: mk(), codeVerifier: VERIFIER, redirectUri: "https://app.example/cb", clientId: "client-a" });
    assert.equal(good.ok, true);
    assert.equal(good.scope, "concord:read");
  });

  it("fails closed without a configured secret in production (no known dev secret)", () => {
    const prevSecret = process.env.MCP_TOKEN_SECRET;
    const prevJwt = process.env.JWT_SECRET;
    const prevEnv = process.env.NODE_ENV;
    delete process.env.MCP_TOKEN_SECRET; delete process.env.JWT_SECRET;
    process.env.NODE_ENV = "production";
    try {
      const forged = jwt.sign({ sub: "victim", scope: "concord:write" }, "dev-mcp-oauth-secret-change-me", { audience: "concord:mcp" });
      assert.equal(validateMcpToken(`Bearer ${forged}`), null);
      assert.equal(issueAuthCode({ userId: "u1", codeChallenge: pkceChallengeFromVerifier(VERIFIER) }), null);
    } finally {
      if (prevSecret != null) process.env.MCP_TOKEN_SECRET = prevSecret;
      if (prevJwt != null) process.env.JWT_SECRET = prevJwt;
      if (prevEnv == null) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevEnv;
    }
  });
});

describe("mcpCallGuard scope + caller keying", () => {
  it("a read-scope token cannot call write tools", () => {
    const cap = makeActorActionCap({ perActorPerMin: 100 });
    const writeTool = { name: "concord.dtu.create", requiresAuth: true, write: true };
    const readOnly = mcpCallGuard(writeTool, { authInfo: { actor: { userId: "u1", scopes: ["concord:read"] } } }, cap);
    assert.equal(readOnly.allow, false);
    assert.match(readOnly.error, /insufficient_scope/);
    const writer = mcpCallGuard(writeTool, { authInfo: { actor: { userId: "u1", scopes: ["concord:read", "concord:write"] } } }, cap);
    assert.equal(writer.allow, true);
    // Auth-required read/compute tools stay reachable with a read grant.
    const recipeTool = { name: "concord.recipes.run", requiresAuth: true };
    assert.equal(mcpCallGuard(recipeTool, { authInfo: { actor: { userId: "u1", scopes: ["concord:read"] } } }, cap).allow, true);
  });

  it("anonymous callers are keyed by IP, so rotating sessions does not reset the cap", () => {
    const cap = makeActorActionCap({ perActorPerMin: 2, now: () => 0 });
    const readTool = { name: "concord.verify" };
    assert.equal(mcpCallGuard(readTool, { sessionId: "s1", ip: "203.0.113.9" }, cap).allow, true);
    assert.equal(mcpCallGuard(readTool, { sessionId: "s2", ip: "203.0.113.9" }, cap).allow, true);
    assert.equal(mcpCallGuard(readTool, { sessionId: "s3", ip: "203.0.113.9" }, cap).allow, false);
    assert.equal(mcpCallGuard(readTool, { sessionId: "s4", ip: "203.0.113.10" }, cap).allow, true);
  });
});

describe("routes/mcp authorization", () => {
  async function boot(t, user) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { if (user) req.user = user; next(); });
    const actions = new Map([
      ["example.read", () => ({ ok: true })],
      ["admin.shutdown", () => ({ ok: true, shut: true })],
      ["wallet.withdraw", () => ({ ok: true, paid: true })],
    ]);
    createMCPRouter({ LENS_ACTIONS: actions, makeCtx: () => ({}) }).register(app);
    const server = app.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    return `http://127.0.0.1:${server.address().port}`;
  }
  const post = (url, body) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  it("JSON-RPC batch cannot bypass the tool gate", async (t) => {
    const base = await boot(t, { id: "member1", role: "member" });
    const res = await post(`${base}/api/mcp`, [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "admin.shutdown", arguments: {} } },
    ]);
    const body = await res.json();
    const call = (Array.isArray(body) ? body : [body]).find((r) => r.id === 2);
    assert.ok(call?.error, `batch admin call must error, got ${JSON.stringify(body)}`);
  });

  it("money/destructive verbs require admin via REST wrapper", async (t) => {
    const base = await boot(t, { id: "member1", role: "member" });
    const res = await post(`${base}/api/mcp/tools/call`, { name: "wallet.withdraw" });
    assert.equal(res.status, 403);
  });

  it("external-server list/delete, tools/list and SSE require auth/admin", async (t) => {
    const base = await boot(t, null);
    assert.equal((await fetch(`${base}/api/mcp/servers`)).status, 403);
    assert.equal((await fetch(`${base}/api/mcp/servers/whatever`, { method: "DELETE" })).status, 403);
    assert.equal((await post(`${base}/api/mcp/tools/list`, {})).status, 401);
    assert.equal((await fetch(`${base}/api/mcp/sse`)).status, 401);
    assert.equal((await fetch(`${base}/api/mcp/status`)).status, 401);
  });

  it("ext: external tools are admin-only", async (t) => {
    const base = await boot(t, { id: "member1", role: "member" });
    const res = await post(`${base}/api/mcp/tools/call`, { name: "ext:some-server:anything" });
    assert.equal(res.status, 403);
  });
});

describe("streamable /mcp session binding", () => {
  it("a stolen session id does not inherit the actor; a different actor is refused", async (t) => {
    const app = express();
    app.use(express.json());
    mountMcpServer({ app, runMacro: async () => ({ ok: true }), ctxFor: () => ({}) });
    const server = app.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const tokenFor = (sub) => jwt.sign({ sub, scope: "concord:read concord:write" }, process.env.MCP_TOKEN_SECRET, { audience: "concord:mcp" });
    const rpc = (headers, body) => fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
      body: JSON.stringify(body),
    });
    const init = await rpc({ authorization: `Bearer ${tokenFor("user-a")}` }, {
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "guardian-test", version: "1" } },
    });
    assert.equal(init.status, 200, await init.clone().text().catch(() => ""));
    const sid = init.headers.get("mcp-session-id");
    assert.ok(sid, "session id issued");
    const ping = { jsonrpc: "2.0", id: 2, method: "ping" };
    const noAuth = await rpc({ "mcp-session-id": sid }, ping);
    assert.equal(noAuth.status, 401, "session without its actor's token must not proceed");
    const other = await rpc({ "mcp-session-id": sid, authorization: `Bearer ${tokenFor("user-b")}` }, ping);
    assert.equal(other.status, 403, "session bound to user-a refuses user-b");
    const same = await rpc({ "mcp-session-id": sid, authorization: `Bearer ${tokenFor("user-a")}` }, ping);
    assert.equal(same.status, 200);
  });

  it("MCP session hardening", async (t) => {
    const app = express();
    app.use(express.json());
    const authMW = (req, _res, next) => {
      const key = req.headers["x-api-key"];
      if (key === "key-a" || key === "key-b") {
        req.authMethod = "apiKey";
        req.user = { id: key === "key-a" ? "user-a" : "user-b" };
      }
      next();
    };
    mountMcpServer({ app, runMacro: async () => ({ ok: true }), ctxFor: () => ({}), authMW });
    const server = app.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const rpc = (headers, body) => fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
      body: JSON.stringify(body),
    });
    const init = await rpc({ "x-api-key": "key-a" }, {
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "guardian-test", version: "1" } },
    });
    assert.equal(init.status, 200, await init.clone().text().catch(() => ""));
    const sid = init.headers.get("mcp-session-id");
    assert.ok(sid);
    const ping = { jsonrpc: "2.0", id: 2, method: "ping" };
    assert.equal((await rpc({ "mcp-session-id": sid }, ping)).status, 401);
    assert.equal((await rpc({ "mcp-session-id": sid, "x-api-key": "key-b" }, ping)).status, 403);
    assert.equal((await rpc({ "mcp-session-id": sid, "x-api-key": "key-a" }, ping)).status, 200);
  });
});

describe("mcp-call-guard per-actor concurrency", () => {
  it("one account cannot occupy every slot", async () => {
    process.env.CONCORD_MCP_CALL_MAX_CONCURRENT = "8";
    process.env.CONCORD_MCP_CALL_MAX_PER_ACTOR = "2";
    _resetMcpCallGuardForTest();
    process.env.CONCORD_MCP_CALL_MAX_CONCURRENT = "8";
    process.env.CONCORD_MCP_CALL_MAX_PER_ACTOR = "2";
    let release;
    const gate = new Promise((r) => { release = r; });
    const p1 = runGuardedMcpCall("t", () => gate.then(() => ({ ok: true })), { actorId: "a" });
    const p2 = runGuardedMcpCall("t", () => gate.then(() => ({ ok: true })), { actorId: "a" });
    const third = await runGuardedMcpCall("t", async () => ({ ok: true }), { actorId: "a" });
    assert.equal(third.admitted, false);
    const other = runGuardedMcpCall("t", () => gate.then(() => ({ ok: true })), { actorId: "b" });
    release();
    await Promise.all([p1, p2, other]);
    _resetMcpCallGuardForTest();
  });
});
