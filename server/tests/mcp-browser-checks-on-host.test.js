/**
 * browser_check_coins and browser_check_rate_limits answered 403 to the
 * operator's own checks on the same machine. They now sit in the
 * on-host-or-real tier: usable from the host or by a signed-in user,
 * still closed to the public bypass and to anything that came through
 * a proxy or the tunnel, since coins can return account balances.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mcpLocalGuardAllows } from "../lib/mcp-local-guard.js";

const SERVER = readFileSync(new URL("../server.js", import.meta.url), "utf8");
const start = SERVER.indexOf("const MCP_TOOLS_REQUIRE_REAL_AUTH = new Set([");
const REAL_ONLY = SERVER.slice(start, SERVER.indexOf("]);", start));

const from = (remoteAddress, headers = {}) => ({
  socket: { remoteAddress }, headers, user: { id: "mcp-anonymous" }, authMethod: "mcp-bypass",
});

for (const tool of ["browser_check_coins", "browser_check_rate_limits"]) {
  test(`${tool}: the host and signed-in users, never the public`, () => {
    assert.ok(!REAL_ONLY.includes(`"${tool}"`), "no longer refused before the on-host check");
    assert.equal(mcpLocalGuardAllows(tool, from("127.0.0.1")), true, "on-host caller");
    assert.equal(mcpLocalGuardAllows(tool, { ...from("203.0.113.9"), user: { id: "u1" }, authMethod: "jwt" }), true, "signed in");
    assert.equal(mcpLocalGuardAllows(tool, from("203.0.113.9")), false, "remote, anonymous");
    for (const h of ["cf-connecting-ip", "x-forwarded-for", "x-real-ip"]) {
      assert.equal(mcpLocalGuardAllows(tool, from("127.0.0.1", { [h]: "203.0.113.9" })), false, `through a proxy (${h})`);
    }
  });
}
