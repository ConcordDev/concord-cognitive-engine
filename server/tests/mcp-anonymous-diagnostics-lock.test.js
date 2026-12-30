/**
 * Anonymous MCP diagnostics lock.
 *
 * Pins: concord.event_timeline.recent requires an authenticated actor
 * (unauthenticated callers must not read timeline events); the five
 * aggregate diagnostics tools on /mcp/call (pod_status, schema_status,
 * pod_schema_list, federation_peers, brain_status) require real auth
 * via MCP_TOOLS_REQUIRE_REAL_AUTH, so the route's existing 403 for
 * mcp-bypass / no-user callers covers them; and the public read tools
 * (concord.verify / concord.math / concord.lens.discover) stay
 * anonymous-allowed — no over-lock.
 *
 * Run: node --test server/tests/mcp-anonymous-diagnostics-lock.test.js
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mcpCallGuard, listExposedTools } from "../lib/mcp-server-host.js";
import { makeActorActionCap } from "../lib/agent-guardrails.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER_SRC = readFileSync(join(__dirname, "../server.js"), "utf8");

const DIAGNOSTICS_TOOLS = [
  "pod_status",
  "schema_status",
  "pod_schema_list",
  "federation_peers",
  "brain_status",
];

function exposedTool(name) {
  const t = listExposedTools().find((x) => x.name === name);
  assert.ok(t, `${name} is exposed`);
  return t;
}

function freshCap() {
  return makeActorActionCap({ perActorPerMin: 100 });
}

describe("concord.event_timeline.recent requires auth", () => {
  it("listExposedTools marks event_timeline.recent requiresAuth: true", () => {
    assert.equal(exposedTool("concord.event_timeline.recent").requiresAuth, true);
  });

  it("mcpCallGuard refuses anonymous and allows authenticated callers", () => {
    const tool = exposedTool("concord.event_timeline.recent");
    const anon = mcpCallGuard(tool, {}, freshCap());
    assert.equal(anon.allow, false);
    assert.match(anon.error, /authentication_required/);
    const authed = mcpCallGuard(
      tool,
      { authInfo: { actor: { userId: "user-a" } } },
      freshCap(),
    );
    assert.equal(authed.allow, true);
  });

  it("cross-tenant: each authed actor allowed on its own identity; actor-less extras cannot borrow", () => {
    const tool = exposedTool("concord.event_timeline.recent");
    const cap = freshCap();
    // Two distinct authenticated actors, each on its own identity/session.
    assert.equal(
      mcpCallGuard(tool, { sessionId: "session-a", authInfo: { actor: { userId: "user-a" } } }, cap).allow,
      true,
    );
    assert.equal(
      mcpCallGuard(tool, { sessionId: "session-b", authInfo: { actor: { userId: "user-b" } } }, cap).allow,
      true,
    );
    // An anonymous session with no actor is refused even with a sessionId —
    // including a sessionId that an authed actor just used (no borrowing).
    for (const extra of [
      { sessionId: "session-anon" },
      { sessionId: "session-a" },
      { sessionId: "session-b", authInfo: {} },
      { sessionId: "session-a", authInfo: { actor: null } },
    ]) {
      const r = mcpCallGuard(tool, extra, cap);
      assert.equal(r.allow, false, `actor-less extra refused: ${JSON.stringify(extra)}`);
      assert.match(r.error, /authentication_required/);
    }
  });
});

describe("anonymous /mcp/call diagnostics lock (source pin)", () => {
  it("all five diagnostics tools are inside the MCP_TOOLS_REQUIRE_REAL_AUTH set literal", () => {
    const start = SERVER_SRC.indexOf("const MCP_TOOLS_REQUIRE_REAL_AUTH = new Set([");
    assert.ok(start >= 0, "real-auth set found in server.js");
    const end = SERVER_SRC.indexOf("]);", start);
    assert.ok(end > start, "real-auth set literal closes");
    const block = SERVER_SRC.slice(start, end);
    const names = new Set([...block.matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]));
    for (const name of DIAGNOSTICS_TOOLS) {
      assert.ok(names.has(name), `${name} requires real auth`);
    }
  });

  it("the /mcp/call route 403s mcp-bypass / no-user callers for real-auth tools", () => {
    const start = SERVER_SRC.indexOf('app.post("/mcp/call"');
    assert.ok(start >= 0, "/mcp/call route found");
    const route = SERVER_SRC.slice(start, start + 2000);
    assert.match(
      route,
      /if \(MCP_TOOLS_REQUIRE_REAL_AUTH\.has\(tool\) && \(!req\.user \|\| req\.authMethod === "mcp-bypass"\)\) \{/,
    );
    assert.match(route, /res\.status\(403\)/);
  });
});

describe("public read tools stay anonymous-allowed (no over-lock)", () => {
  it("concord.verify / concord.math / concord.lens.discover need no auth and pass the guard anonymously", () => {
    // concord.lens.list is dead (replaced by lens.discover/lens.run
    // in the public catalogue); pin the live replacement instead.
    for (const name of ["concord.verify", "concord.math", "concord.lens.discover"]) {
      const tool = exposedTool(name);
      assert.equal(tool.requiresAuth, false, `${name} does not require auth`);
      assert.equal(
        mcpCallGuard(tool, { sessionId: "session-anon" }, freshCap()).allow,
        true,
        `${name} anonymous-allowed`,
      );
    }
  });
});
