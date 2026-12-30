import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildMcpServer, mountMcpServer } from "../lib/mcp-server-host.js";
import { probeOAuth } from "../scripts/harness-ops.mjs";
import { randomBytes } from "node:crypto";
import { callMCPTool, MCP_TOOLS, validateMcpToolArgs } from "../lib/mcp-tools.js";
import { MCP_READ_ONLY } from "../../scripts/chat-harness/cases.mjs";
import { load, depthCtx } from "./depth/_harness.js";
import createMCPRouter from "../routes/mcp.js";
import express from "express";
import { once } from "node:events";

test("lens REST calls preserve handler failures and empty responses as MCP errors", async (t) => {
  const app = express();
  app.use(express.json(), (req, _res, next) => { req.user = { id: "test" }; next(); });
  const actions = new Map([
    ["example.fail", () => ({ ok: false, error: "missing value" })],
    ["example.empty", () => null],
    ["example.success", () => ({ ok: true, value: 0 })],
  ]);
  createMCPRouter({ LENS_ACTIONS: actions, makeCtx: () => ({}) }).register(app);
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}/api/mcp/tools/call`;
  for (const name of actions.keys()) {
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) });
    const body = await response.json();
    const success = name === "example.success";
    assert.equal(body.ok, success);
    assert.equal(body.result.isError, !success);
    assert.equal(JSON.parse(body.result.content[0].text).ok, success);
  }
});

test("every read-only probe matches the builtin catalog and its required fields", () => {
  for (const [name, args] of Object.entries(MCP_READ_ONLY)) {
    assert.ok(MCP_TOOLS.some((tool) => tool.name === name), name);
    assert.equal(validateMcpToolArgs(name, args), null, name);
  }
});

test("SDK discovery and registered recipe execution agree with the builtin dispatcher", async (t) => {
  await load();
  const ctx = await depthCtx("mcp-recipes");
  await t.test("HTTP PKCE, session initialization, bounded concurrent recipe calls and teardown", async (t) => {
    const original = process.env.MCP_TOKEN_SECRET;
    const originalClients = process.env.CONCORD_MCP_OAUTH_CLIENTS;
    process.env.CONCORD_MCP_OAUTH_CLIENTS = JSON.stringify({
      "concord-harness": { redirect_uris: ["http://127.0.0.1:8765/cb"], scopes: ["concord:read"] },
    });
    process.env.MCP_TOKEN_SECRET = randomBytes(32).toString("hex");
    t.after(() => {
      if (original == null) delete process.env.MCP_TOKEN_SECRET; else process.env.MCP_TOKEN_SECRET = original;
      if (originalClients == null) delete process.env.CONCORD_MCP_OAUTH_CLIENTS; else process.env.CONCORD_MCP_OAUTH_CLIENTS = originalClients;
    });
    const app = express();
    app.use(express.json());
    mountMcpServer({ app, runMacro: globalThis.__concordRunMcpTool, ctxFor: () => ctx,
      authMW: (req, _res, next) => { if (req.path === "/mcp/authorize") req.user = { id: "recipe-test" }; next(); } });
    const http = app.listen(0, "127.0.0.1");
    t.after(() => http.close());
    await once(http, "listening");
    const result = await probeOAuth(`http://127.0.0.1:${http.address().port}`, { "content-type": "application/json" }, 4);
    assert.equal(result.calls, 12);
    assert.ok(result.p95Ms >= result.p50Ms);
    t.diagnostic(JSON.stringify(result));
  });
  const server = buildMcpServer({ runMacro: globalThis.__concordRunMcpTool, ctxFor: () => ctx });
  const client = new Client({ name: "recipe-test", version: "1" });
  const [left, right] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(right);
  await client.connect(left);
  const { tools } = await client.listTools();
  assert.ok(tools.some((tool) => tool.name === "concord.recipes.run"));
  const list = { name: "concord.recipes.list", arguments: MCP_READ_ONLY.list_recipes };
  // Recipes are free deterministic demos: anonymous list succeeds, rate-limited per caller.
  assert.equal((await client.callTool(list)).isError, false);
  const send = left.send.bind(left);
  left.send = (message, options) => send(message, { ...options, authInfo: { actor: { userId: "recipe-test" } } });
  const read = async (request) => {
    const out = await client.callTool(request);
    assert.equal(out.isError, false, out.content[0].text);
    return JSON.parse(out.content[0].text);
  };
  assert.equal((await read(list)).recipes[0].id, "unit_conversion");
  const result = await read({ name: "concord.recipes.run", arguments: MCP_READ_ONLY.run_recipe });
  const builtin = await callMCPTool(null, "run_recipe", MCP_READ_ONLY.run_recipe);
  assert.equal(result.result.value, 2000);
  assert.equal(result.receipt.digest, builtin.receipt.digest);
  assert.equal((await client.callTool({ name: "concord.recipes.run", arguments: { recipe: "unit_conversion", inputs: {} } })).isError, true);
});
