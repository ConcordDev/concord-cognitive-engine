// The server's own daily notes, reminders, digest, day views, simple
// databases and mood readings, used by two different people. Each of these
// was kept, or answered, for the whole site at once.
//
// Run: cd server && NODE_ENV=test node --test --import=./tests/preload/no-egress.mjs tests/private-daily-and-affect.test.js

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { registerServerCleanExit } from "./lib/server-clean-exit.js";

process.env.EMBEDDINGS_ENABLED = "false";
process.env.CONCORD_NO_LISTEN = "true";

const { __TEST__ } = await import("../server.js");
const { app, STATE, runMacro } = __TEST__;
registerServerCleanExit(() => __TEST__);

const guest = null;
const A = { id: "pm_user_a", role: "member" };
const B = { id: "pm_user_b", role: "member" };

// The route's own handlers after sign-in, with the request sign-in leaves.
async function http(method, path, user, { query = {}, body = {}, params = {} } = {}) {
  const layer = (app._router || app.router).stack.find((x) => x.route?.path === path && x.route.methods[method]);
  assert.ok(layer, `${method} ${path}`);
  const req = {
    method: method.toUpperCase(), path, url: path, originalUrl: path, headers: {}, ip: "127.0.0.1", query, body, params,
    user, _atsSessionId: user ? `user_${user.id}` : "anon_1", get: () => undefined,
  };
  const res = { statusCode: 200, headersSent: false, setHeader() {}, getHeader() {} };
  const done = new Promise((resolve, reject) => {
    res.status = (n) => { res.statusCode = n; return res; };
    res.json = (b) => { resolve({ status: res.statusCode, body: b }); return res; };
    const stack = layer.route.stack.map((l) => l.handle);
    const run = (i) => { try { Promise.resolve(stack[i](req, res, (e) => (e ? reject(e) : run(i + 1)))).catch(reject); } catch (e) { reject(e); } };
    run(0);
  });
  return done;
}
const today = new Date().toISOString().slice(0, 10);

describe("daily notes, reminders and the digest are each person's own", () => {
  it("two people opening the same day get two notes, neither can list the other's, and a guest gets none", async () => {
    const a = (await http("get", "/api/daily", A, { query: { date: today } })).body;
    const b = (await http("get", "/api/daily", B, { query: { date: today } })).body;
    assert.notEqual(a.dtu.id, b.dtu.id);
    assert.equal(STATE.dtus.get(a.dtu.id).visibility, "private");
    assert.equal((await http("get", "/api/daily", A, { query: { date: today } })).body.dtu.id, a.dtu.id);
    assert.deepEqual((await http("get", "/api/daily/list", B)).body.notes.map((n) => n.dtu.id), [b.dtu.id]);
    assert.equal((await http("get", "/api/daily", guest)).status, 401);
    assert.deepEqual((await http("get", "/api/daily/list", guest)).body.notes, []);
  });

  it("the digest and the day and column views leave out what the caller may not read", async () => {
    const id = "pm_secret_dtu";
    STATE.dtus.set(id, { id, title: "Quitting my job", tags: ["pmsecret"], tier: "regular", ownerId: A.id, visibility: "private", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    const now = new Date();
    const month = { query: { year: now.getFullYear(), month: now.getMonth() + 1 } };
    for (const [path, q] of [["/api/digest", {}], ["/api/views/calendar", month], ["/api/views/kanban", {}]]) {
      const seen = async (who) => JSON.stringify((await http("get", path, who, q)).body).includes("Quitting my job");
      assert.deepEqual([await seen(A), await seen(B), await seen(guest)], [true, false, false], path);
    }
  });

  it("a reminder is seen and finished only by the person who set it", async () => {
    const dtuId = (await http("get", "/api/daily", A)).body.dtu.id;
    const set = (await http("post", "/api/reminders", A, { body: { dtuId, reminderAt: "2020-01-01T00:00:00Z", message: "Call the clinic" } })).body;
    assert.equal(set.ok, true);
    assert.equal((await http("post", "/api/reminders", B, { body: { dtuId, reminderAt: "2020-01-01" } })).body.ok, false);
    assert.deepEqual((await http("get", "/api/reminders/due", B)).body.reminders, []);
    assert.equal((await http("post", "/api/reminders/:id/complete", B, { params: { id: set.reminderId } })).body.ok, false);
    assert.equal((await http("get", "/api/reminders/due", A)).body.reminders[0].message, "Call the clinic");
    assert.equal((await http("post", "/api/reminders/:id/complete", A, { params: { id: set.reminderId } })).body.ok, true);
  });

  it("journal patterns are worked out from the caller's own entries", async () => {
    if (!STATE.lensDomainIndex.has("daily")) STATE.lensDomainIndex.set("daily", new Set());
    const entry = (n, ownerId, tag) => {
      STATE.lensArtifacts.set(`pm_${n}`, {
        id: `pm_${n}`, domain: "daily", type: "entry", ownerId, data: { tags: [tag] }, createdAt: new Date().toISOString(),
      });
      STATE.lensDomainIndex.get("daily").add(`pm_${n}`);
    };
    entry(1, A.id, "pmdivorce"); entry(2, A.id, "pmdivorce"); entry(3, A.id, "pmdivorce"); entry(4, B.id, "pmgarden");
    const run = (user, action) => runMacro("lens", "run", { id: user === A ? "pm_1" : "pm_4", action }, { actor: { userId: user.id, id: user.id, role: "member", scopes: ["read", "write"] }, state: STATE });
    const theirs = await run(B, "detect_patterns");
    assert.equal(theirs.ok, true, JSON.stringify(theirs));
    assert.match(JSON.stringify(theirs), /pmgarden/);
    assert.doesNotMatch(JSON.stringify(theirs), /pmdivorce/);
    STATE.lensArtifacts.get("pm_4").data.tags.push("pmdivorce");
    assert.doesNotMatch(JSON.stringify(await run(B, "generate_insights")), /recurring_theme/);
    assert.match(JSON.stringify(await run(A, "generate_insights")), /recurring_theme/);
  });
});

describe("mood readings and simple databases", () => {
  it("a mood session is read by its own person or an operator", async () => {
    const query = { sessionId: `user_${A.id}` };
    for (const path of ["/api/affect/state", "/api/affect/policy", "/api/affect/events"]) {
      assert.equal((await http("get", path, B, { query })).status, 403, path);
      assert.equal((await http("get", path, guest, { query })).status, 403, path);
      assert.notEqual((await http("get", path, A, { query })).status, 403, path);
      assert.notEqual((await http("get", path, A)).status, 403, path);
      assert.notEqual((await http("get", path, { id: "op", role: "admin" }, { query })).status, 403, path);
    }
  });

  it("knowing a database's id opens it only for the person who made it", async () => {
    const { id } = (await http("post", "/api/databases", A, { body: { name: "Clients", schema: [{ name: "Name" }] } })).body.database;
    const params = { id };
    assert.equal((await http("get", "/api/databases/:id", A, { params })).body.database.name, "Clients");
    assert.equal((await http("get", "/api/databases/:id", B, { params })).status, 404);
    assert.equal((await http("get", "/api/databases/:id/query", B, { params })).status, 404);
    assert.equal((await http("post", "/api/databases/:id/rows", B, { params, body: { Name: "x" } })).status, 404);
    assert.equal((await http("post", "/api/databases/:id/views", B, { params })).status, 404);
  });
});
