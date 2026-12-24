import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { memDb, fakeExec } from "./_helpers.js";
import { mountCockpitRoutes } from "../../routes/cockpit.js";
import { createMockModel } from "../../lib/cockpit/mock-model.js";
import { publishRun } from "../../lib/cockpit/events.js";

const planWith = (tool) => ({ brainChat: async () => ({ ok: true, text: JSON.stringify({ steps: [{ goal: "do the thing", tool }] }) }) });
const GOAL = "decide what to name my cat";
const WRITE_GOAL = "write a new DTU note about cats";

async function makeApp({ tool = "web_search", reply, table } = {}) {
  const db = memDb();
  const exec = fakeExec(table || { web_search: [{ tool: "web_search", ok: true, result: { results: [1] } }], create_dtu: [{ tool: "create_dtu", ok: true, result: { dtuId: "d1" } }] });
  const mock = createMockModel({ steps: { "*": [reply || (tool === "create_dtu" ? { tool: "create_dtu", args: { title: "A" } } : { tool: "web_search", args: { query: "q" } })] } });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { id: req.get("x-user") || "u1", role: req.get("x-user") === "operator" ? "admin" : "member" }; next(); });
  mountCockpitRoutes({
    app, db, lensActions: new Map([["recipes.run", () => {}]]), planDeps: planWith(tool),
    catalogSources: () => ({ builtins: [{ name: "run_recipe", auth: "real" }],
      sdk: [{ name: "concord.recipes.run", domain: "recipes", macro: "run", requiresAuth: true }] }),
    makeDeps: () => ({ exec, sleep: async () => {}, stepCall: (a) => mock.next(a), emit: (e) => publishRun(e.runId, e) }),
  });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, user) => {
    const res = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(user ? { "x-user": user } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, json, text };
  };
  const waitFor = async (id, pred) => {
    for (let i = 0; i < 40; i++) {
      const r = await call("GET", `/api/cockpit/runs/${id}`);
      if (pred(r.json)) return r.json;
      await new Promise((x) => setTimeout(x, 50));
    }
    throw new Error("timeout waiting for run state");
  };
  return { db, call, waitFor, close: () => server.close() };
}

test("flag off: 404 cockpit_disabled", async () => {
  delete process.env.CONCORD_COCKPIT_RUNS;
  const t = await makeApp();
  try {
    const r = await t.call("POST", "/api/cockpit/runs", { goal: GOAL });
    assert.equal(r.status, 404);
    assert.equal(r.json.error, "cockpit_disabled");
  } finally { t.close(); }
});

test("catalog search has a per-person ceiling that other people's searches do not use up", async () => {
  const t = await makeApp();
  try {
    const url = "/api/cockpit/capabilities?q=recipe";
    const seen = [];
    for (let i = 0; i < 31; i++) seen.push((await t.call("GET", url, null, "operator")).status);
    assert.deepEqual([...new Set(seen.slice(0, 30))], [200]);
    assert.equal(seen[30], 429);
    assert.equal((await t.call("GET", url)).status, 403);
  } finally { t.close(); }
});

test("failure counts have a per-person ceiling too", async () => {
  const t = await makeApp();
  try {
    const seen = [];
    for (let i = 0; i < 61; i++) seen.push((await t.call("GET", "/api/cockpit/failures")).status);
    assert.deepEqual([...new Set(seen.slice(0, 60))], [200]);
    assert.equal(seen[60], 429);
    assert.equal((await t.call("GET", "/api/cockpit/failures", null, "u2")).status, 200);
  } finally { t.close(); }
});

test("catalog retains transport identity and never grants execution; dashboard respects caller scope", async () => {
  const t = await makeApp();
  try {
    const url = "/api/cockpit/capabilities?q=recipe%20recipes%20run_recipe";
    assert.equal((await t.call("GET", url)).status, 403);
    const { tools } = (await t.call("GET", url, null, "operator")).json;
    assert.deepEqual(new Set(tools.map((r) => r.surface)), new Set(["chat", "agent", "cockpit", "builtin", "sdk", "lens"]));
    assert.equal(tools.find((r) => r.surface === "sdk").target, "recipes.run");
    assert.equal(tools.find((r) => r.surface === "builtin").auth, "real");
    t.db.prepare("INSERT INTO cockpit_runs(id,user_id,surface,goal,status,usage_json) VALUES(?,?,?,?,?,?)")
      .run("one", "u1", "chat", "private", "done", JSON.stringify({ modelCalls: 2, pricedCalls: 1, estimatedUsd: 0.01 }));
    const get = async (user) => (await t.call("GET", "/api/cockpit/failures?scope=all", null, user)).json;
    const other = await get("u2");
    assert.equal(other.scope, "self");
    assert.equal(other.runs.runs, 0);
    assert.equal(other.runs.estimatedUsd, null);
    const admin = await get("operator");
    assert.equal(admin.runs.estimatedUsd, 0.01);
    assert.equal(admin.runs.completionRate, 1);
    assert.ok(!JSON.stringify(admin).includes("private"));
  } finally { t.close(); }
});

test("create, finish, receipt, SSE, privacy", async () => {
  process.env.CONCORD_COCKPIT_RUNS = "1";
  const t = await makeApp();
  try {
    assert.equal((await t.call("POST", "/api/cockpit/runs", { goal: "" })).status, 400);
    const c = await t.call("POST", "/api/cockpit/runs", { goal: GOAL });
    assert.equal(c.status, 201);
    const id = c.json.run.id;
    const done = await t.waitFor(id, (j) => j.run.status === "done");
    assert.equal(done.steps[0].hasReceipt, true);
    assert.ok(!JSON.stringify(done).includes('"args"'));
    assert.equal((await t.call("GET", `/api/cockpit/runs/${id}`, null, "u2")).status, 404);
    const rc = await t.call("GET", `/api/cockpit/runs/${id}/steps/${done.steps[0].id}/receipt`);
    assert.equal(rc.status, 200);
    assert.equal(rc.json.receipt.stepId, done.steps[0].id);
    const sse = await t.call("GET", `/api/cockpit/runs/${id}/events`);
    assert.ok(sse.text.includes("cockpit:step"));
    assert.ok(!sse.text.includes("web_search"));
  } finally { delete process.env.CONCORD_COCKPIT_RUNS; t.close(); }
});

test("a write waits for approval, then finishes; a non-waiting decision is 409", async () => {
  process.env.CONCORD_COCKPIT_RUNS = "1";
  const t = await makeApp({ tool: "create_dtu" });
  try {
    const c = await t.call("POST", "/api/cockpit/runs", { goal: WRITE_GOAL });
    assert.equal(c.json.source, "model");
    const id = c.json.run.id;
    const waiting = await t.waitFor(id, (j) => j.run.status === "awaiting_confirm");
    const stepId = waiting.steps[0].id;
    const bad = await t.call("POST", `/api/cockpit/runs/${id}/decision`, { stepId: "stp_nope", decision: "approve" });
    assert.equal(bad.status, 409);
    const ok = await t.call("POST", `/api/cockpit/runs/${id}/decision`, { stepId, decision: "approve" });
    assert.equal(ok.status, 200);
    await t.waitFor(id, (j) => j.run.status === "done");
    const again = await t.call("POST", `/api/cockpit/runs/${id}/decision`, { stepId, decision: "approve" });
    assert.equal(again.status, 409);
  } finally { delete process.env.CONCORD_COCKPIT_RUNS; t.close(); }
});

test("a third concurrent run is refused", async () => {
  process.env.CONCORD_COCKPIT_RUNS = "1";
  const t = await makeApp({ tool: "create_dtu" });
  try {
    assert.equal((await t.call("POST", "/api/cockpit/runs", { goal: WRITE_GOAL })).status, 201);
    assert.equal((await t.call("POST", "/api/cockpit/runs", { goal: WRITE_GOAL })).status, 201);
    const third = await t.call("POST", "/api/cockpit/runs", { goal: WRITE_GOAL });
    assert.equal(third.status, 429);
    assert.equal(third.json.error, "too_many_runs");
  } finally { delete process.env.CONCORD_COCKPIT_RUNS; t.close(); }
});

test("pause, resume and cancel", async () => {
  process.env.CONCORD_COCKPIT_RUNS = "1";
  const t = await makeApp({ tool: "create_dtu" });
  try {
    const c = await t.call("POST", "/api/cockpit/runs", { goal: WRITE_GOAL });
    const id = c.json.run.id;
    await t.waitFor(id, (j) => j.run.status === "awaiting_confirm");
    assert.equal((await t.call("POST", `/api/cockpit/runs/${id}/resume`)).status, 409);
    assert.equal((await t.call("POST", `/api/cockpit/runs/${id}/pause`)).json.run.status, "paused");
    assert.equal((await t.call("POST", `/api/cockpit/runs/${id}/cancel`)).json.run.status, "cancelled");
    assert.equal((await t.call("POST", `/api/cockpit/runs/${id}/cancel`)).status, 409);
  } finally { delete process.env.CONCORD_COCKPIT_RUNS; t.close(); }
});
