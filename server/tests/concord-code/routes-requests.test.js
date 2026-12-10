// Concord Code routes, per-user flags and the request → plan → tickets path.
// Real routes, real ledger (migration 523 on an in-memory DB), real planner; the
// planner's model is a stub that returns a fixed JSON plan (no brain is called).
// Fails on main: there are no /requests routes and the owner preview is not read.
import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import Database from "better-sqlite3";
import { mountConcordCodeRoutes } from "../../routes/concord-code.js";
import { up as up523 } from "../../migrations/523_concord_code_ledger.js";

const OWNER = "u_owner";
const PLAN = JSON.stringify({ tickets: [
  { key: "t1", title: "Cart total ignores quantity", severity: "high", suspected_area: ["src/cart.js"], repro: "total([{price:2,qty:3}]) is 2", root_cause_group: "cart", pin: { path: "src/cart.pin.test.js", assertion: "total is 6" } },
  { key: "t2", title: "Invented file", suspected_area: ["src/nope.js"] },
] });
const FILES = [{ path: "src/cart.js" }, { path: "src/cart.pin.test.js" }, { path: "README.md" }];

let server, base, db, env, modelImpl;
async function call(method, path, body, user = OWNER) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(user ? { "x-test-user": user } : {}) }, body: body && method !== "GET" ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
}

before(async () => {
  db = new Database(":memory:");
  up523(db);
  env = {};
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { const u = req.get("x-test-user"); if (u) req.user = { id: u }; next(); });
  mountConcordCodeRoutes({ app, db, env, model: () => async (m) => modelImpl(m) });
  await new Promise((r) => { server = app.listen(0, "127.0.0.1", r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());
beforeEach(() => {
  for (const k of Object.keys(env)) delete env[k];
  modelImpl = async () => PLAN;
});
const preview = () => Object.assign(env, { CONCORD_CODE_OWNER_PREVIEW: "1", FOUNDER_USER_ID: OWNER });

describe("owner preview", () => {
  test("on for the owner, off (404) for everyone else", async () => {
    preview();
    const mine = await call("GET", "/api/concord-code/status");
    assert.equal(mine.body.pipeline, true);
    assert.equal(mine.body.runner, true, "RUNNER is on for the owner too");
    const theirs = await call("GET", "/api/concord-code/status", null, "u_other");
    assert.equal(theirs.body.pipeline, false);
    assert.equal((await call("GET", "/api/concord-code/requests", null, "u_other")).status, 404);
    assert.equal((await call("POST", "/api/concord-code/jobs", {}, "u_other")).status, 404);
    assert.equal((await call("GET", "/api/concord-code/requests")).status, 200);
  });

  test("the kill switch still wins for the owner", async () => {
    preview();
    env.CONCORD_CODE_DEVICE_RUNNER_DISABLED = "1";
    const s = await call("GET", "/api/concord-code/status");
    assert.equal(s.body.pipeline, true);
    assert.equal(s.body.runner, false);
    assert.equal((await call("POST", "/api/concord-code/jobs", { ticketId: "x", patch: "p" })).status, 409);
  });

  test("everything is off by default, for the owner too", async () => {
    Object.assign(env, { FOUNDER_USER_ID: OWNER });
    assert.equal((await call("GET", "/api/concord-code/status")).body.pipeline, false);
    assert.equal((await call("POST", "/api/concord-code/requests", {})).status, 404);
  });
});

describe("request → plan → tickets", () => {
  test("creates a request, plans it into OPEN ledger tickets with PENDING pins, and lists them", async () => {
    preview();
    const c = await call("POST", "/api/concord-code/requests", { repoKind: "concord", repoRef: "proj_1", request: "Fix the cart total" });
    assert.equal(c.status, 200);
    const id = c.body.request.id;
    let seen = null;
    modelImpl = async (m) => { seen = m; return PLAN; };
    const p = await call("POST", `/api/concord-code/requests/${id}/plan`, { files: FILES });
    assert.equal(p.body.ok, true);
    assert.match(seen.user, /Fix the cart total/);
    assert.match(seen.user, /src\/cart\.js/);
    assert.equal(p.body.tickets.length, 1);
    assert.equal(p.body.tickets[0].pin.status, "PENDING");
    assert.equal(p.body.tickets[0].pin.rule, "fail_on_pristine_then_pass_on_fix");
    assert.deepEqual(p.body.dropped, [{ key: "t2", reason: "unknown_area", paths: ["src/nope.js"] }]);
    assert.equal((await call("GET", `/api/concord-code/requests/${id}/tickets`)).body.tickets.length, 0, "planning is a preview: nothing is written yet");

    const tid = p.body.tickets[0].id;
    assert.equal((await call("POST", `/api/concord-code/requests/${id}/start`, { tickets: [{ id: "CC-FORGED00", title: "x" }] })).body.error, "unknown_or_untitled_ticket");
    assert.equal((await call("POST", `/api/concord-code/requests/${id}/start`, { tickets: [{ id: tid, title: " " }] })).body.error, "unknown_or_untitled_ticket");
    assert.equal((await call("POST", `/api/concord-code/requests/${id}/start`, { tickets: [{ id: tid, title: "Cart total" }] }, "u_other")).status, 404);
    const st = await call("POST", `/api/concord-code/requests/${id}/start`, { tickets: [{ id: tid, title: "Cart total uses quantity" }] });
    assert.deepEqual(st.body, { ok: true, opened: [tid], failed: [] });
    assert.equal((await call("POST", `/api/concord-code/requests/${id}/start`, { tickets: [{ id: tid, title: "again" }] })).body.error, "plan_expired", "a plan starts once");

    const list = await call("GET", `/api/concord-code/requests/${id}/tickets`);
    assert.equal(list.body.tickets.length, 1);
    assert.equal(list.body.tickets[0].status, "OPEN");
    assert.equal(list.body.tickets[0].request_id, id);
    assert.equal(list.body.tickets[0].title, "Cart total uses quantity", "the member's title is kept");
    assert.equal(list.body.tickets[0].pin.status, "PENDING");
    const ev = await call("GET", `/api/concord-code/tickets/${list.body.tickets[0].id}/events`);
    assert.equal(ev.body.events[0].kind, "opened");
    assert.equal((await call("GET", "/api/concord-code/requests")).body.requests[0].id, id);
  });

  test("another user cannot read or plan the owner's request", async () => {
    Object.assign(env, { CONCORD_CODE_PIPELINE: "1", CONCORD_CODE_PLANNER: "1" });
    const c = await call("POST", "/api/concord-code/requests", { repoKind: "github", repoRef: "o/r", request: "x" });
    const id = c.body.request.id;
    assert.equal((await call("POST", `/api/concord-code/requests/${id}/plan`, { files: FILES }, "u_other")).status, 404);
    assert.equal((await call("GET", `/api/concord-code/requests/${id}/tickets`, null, "u_other")).status, 404);
    assert.equal((await call("GET", "/api/concord-code/requests", null, "u_other")).body.requests.length, 0);
  });

  test("planner flag off: 409 planner_off and the model is never called", async () => {
    env.CONCORD_CODE_PIPELINE = "1";
    let called = false;
    modelImpl = async () => { called = true; return PLAN; };
    const c = await call("POST", "/api/concord-code/requests", { repoKind: "concord", repoRef: "p", request: "x" });
    const r = await call("POST", `/api/concord-code/requests/${c.body.request.id}/plan`, { files: FILES });
    assert.equal(r.status, 409);
    assert.equal(r.body.error, "planner_off");
    assert.equal(called, false);
  });

  test("a model failure is reported as model_error, with no tickets", async () => {
    preview();
    modelImpl = async () => { throw new Error("brain offline"); };
    const c = await call("POST", "/api/concord-code/requests", { repoKind: "concord", repoRef: "p2", request: "x" });
    const r = await call("POST", `/api/concord-code/requests/${c.body.request.id}/plan`, { files: FILES });
    assert.equal(r.body.ok, false);
    assert.equal(r.body.reason, "model_error");
    assert.match(r.body.detail, /brain offline/);
    assert.equal((await call("GET", `/api/concord-code/requests/${c.body.request.id}/tickets`)).body.tickets.length, 0);
  });

  test("an empty file list is refused by the planner (empty_repo)", async () => {
    preview();
    const c = await call("POST", "/api/concord-code/requests", { repoKind: "concord", repoRef: "p3", request: "x" });
    const r = await call("POST", `/api/concord-code/requests/${c.body.request.id}/plan`, {});
    assert.deepEqual([r.body.ok, r.body.reason], [false, "empty_repo"]);
  });

  test("a bad request is refused", async () => {
    preview();
    assert.equal((await call("POST", "/api/concord-code/requests", { repoKind: "svn", repoRef: "x", request: "y" })).body.error, "invalid_input");
    assert.equal((await call("POST", "/api/concord-code/requests", { repoKind: "concord", repoRef: "x", request: "  " })).body.error, "invalid_input");
  });
});
