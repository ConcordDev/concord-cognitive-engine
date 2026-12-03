// POST /api/reproduction/initiate goes through emergent.reproduce, so a
// signed-in member gets the same citizen-creation gate as the macro instead
// of reaching attemptReproduction directly. Boots server.js in-process and
// calls the route over HTTP with a real registered account.
//
// Run:
//   NODE_ENV=test node --test --import=./tests/preload/no-egress.mjs --test-timeout=300000 tests/reproduction-route-gate.test.js
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { load } from "./depth/_harness.js";
import { enableReproduction, disableReproduction } from "../emergent/reproduction.js";
import { syncState as syncMacroPool } from "../workers/macro-pool.js";

const UA = "Mozilla/5.0 (reproduction-route-gate test)";

describe("POST /api/reproduction/initiate", () => {
  let server; let port;
  before(async () => {
    const t = await load();
    server = http.createServer(t.app);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    port = server.address().port;
    enableReproduction();
    // emergent.* over HTTP is first offered to the macro worker pool, which
    // hands unsupported macros back to the main thread only once it has a
    // state snapshot. Give it one now rather than waiting for the periodic sync.
    syncMacroPool({ dtus: [], emergents: [], sessions: [] });
    await new Promise((r) => setTimeout(r, 200));
  });
  after(async () => {
    disableReproduction();
    if (server) await new Promise((r) => server.close(r));
  });

  async function register(username) {
    const res = await fetch(`http://127.0.0.1:${port}/api/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": UA },
      body: JSON.stringify({ username, email: `${username}@repro-route.test`, password: "ReproRoute_Test_12345!", dateOfBirth: "1990-01-01" }),
    });
    const data = await res.json();
    assert.equal(res.status, 201, JSON.stringify(data));
    const auth = res.headers.getSetCookie().find((c) => c.startsWith("concord_auth="));
    return { cookie: auth.split(";")[0], role: data.user.role };
  }

  it("a member is refused by the citizen-creation gate", async () => {
    const stamp = `${Date.now()}_${process.pid}`;
    let member = null;
    for (let i = 0; i < 4 && !member; i++) {
      const u = await register(`repro_${stamp}_${i}`);
      if (u.role === "member") member = u;
    }
    assert.ok(member, "registered an ordinary member");
    const res = await fetch(`http://127.0.0.1:${port}/api/reproduction/initiate`, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": UA, accept: "application/json", cookie: member.cookie },
      body: JSON.stringify({ parentA: "a", parentB: "b" }),
    });
    const body = await res.json().catch(() => ({}));
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.deepEqual(body, { ok: false, error: "citizen_creation_admin_only" });
  });
});
