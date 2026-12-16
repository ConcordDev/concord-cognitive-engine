// server/tests/conkay-workbench-routes.test.js
//
// Workbench routes: signed in, owner-only, the same calls end to end over HTTP. Split out of
// conkay-workbench.test.js so each file stays inside the runner's per-file timeout.

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import createConkayWorkbenchRouter from "../routes/conkay-workbench.js";
import { evaluate } from "./lib/conkay-workbench-fixture.js";

describe("the routes (signed in, owner only)", () => {
  let server, port;
  before(async () => {
    const app = express();
    app.use(express.json());
    // the user comes from a header in this test (requireAuth sets req.user in the server)
    app.use((req, _res, next) => { req.user = { id: req.get("x-test-user") || null }; next(); });
    app.use("/api/conkay", createConkayWorkbenchRouter({ requireAuth: (req, res, next) => (req.user?.id ? next() : res.status(401).json({ ok: false })), evaluatorFor: () => evaluate }));
    server = http.createServer(app);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    port = server.address().port;
  });
  after(() => new Promise((r) => server.close(r)));
  const call = (method, p, user, body) => new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request({ host: "127.0.0.1", port, path: p, method, headers: { "content-type": "application/json", ...(user ? { "x-test-user": user } : {}), ...(data ? { "content-length": Buffer.byteLength(data) } : {}) } }, (res) => {
      let s = ""; res.on("data", (c) => (s += c)); res.on("end", () => resolve({ status: res.statusCode, body: s ? JSON.parse(s) : null }));
    });
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });

  it("start, lock, knob refused while locked, ask, undo; another user cannot see it; unsigned is 401", async () => {
    assert.equal((await call("POST", "/api/conkay/workbench", null, { prompt: "x" })).status, 401);
    const q = await call("POST", "/api/conkay/workbench", "u1", { prompt: "Design a car" });
    assert.equal(q.body.stage, "questions");
    const s = await call("POST", "/api/conkay/workbench", "u1", { prompt: "Design a four-seat electric car that holds 140 mph" });
    assert.equal(s.body.stage, "designed");
    const id = s.body.id;
    assert.equal((await call("GET", `/api/conkay/workbench/${id}`, "u2")).status, 404);
    const l = await call("POST", `/api/conkay/workbench/${id}/lock`, "u1", { variable: "motorId" });
    assert.deepEqual(l.body.view.locked, ["motorId"]);
    const k = await call("POST", `/api/conkay/workbench/${id}/knob`, "u1", { variable: "motorId", value: "motor.cascadia.im-375-dz" });
    assert.equal(k.body.reply.kind, "locked");
    await call("POST", `/api/conkay/workbench/${id}/lock`, "u1", { variable: "motorId", locked: false });
    const a = await call("POST", `/api/conkay/workbench/${id}/ask`, "u1", { text: "use titanium for the tub" });
    assert.equal(a.body.reply.kind, "parameter");
    assert.equal(a.body.view.revision, 1);
    const u = await call("POST", `/api/conkay/workbench/${id}/undo`, "u1");
    assert.equal(u.body.reply.matches, true);
    assert.equal(u.body.view.revision, 0);
  });

  it("undo with nothing to undo is HTTP 400, never a 200 around ok:false (INC-154)", async () => {
    const s = await call("POST", "/api/conkay/workbench", "u1", { prompt: "Design a four-seat electric car that holds 140 mph" });
    const u = await call("POST", `/api/conkay/workbench/${s.body.id}/undo`, "u1");
    assert.equal(u.status, 400);
    assert.equal(u.body.ok, false);
    assert.match(u.body.error, /nothing to undo/);
  });

  it("the knob endpoint (A1): a bad value is 400 invalid_input; a good one returns the fit-check diff, the re-run solvers and the compact assembly", async () => {
    const s = await call("POST", "/api/conkay/workbench", "u1", { prompt: "Design a four-seat electric car that holds 140 mph" });
    assert.equal(s.body.stage, "designed");
    const id = s.body.id;
    const bad = await call("POST", `/api/conkay/workbench/${id}/knob`, "u1", { variable: "wheelbaseM", value: 9 });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.ok, false);
    assert.equal(bad.body.error, "invalid_input");
    assert.equal(bad.body.field, "wheelbaseM");
    assert.equal(bad.body.reason, "out_of_range");
    assert.ok(bad.body.message);
    const unk = await call("POST", `/api/conkay/workbench/${id}/knob`, "u1", { variable: "spoilerM", value: 1 });
    assert.equal(unk.status, 400);
    assert.equal(unk.body.error, "invalid_input");
    assert.equal(unk.body.reason, "unknown_variable");
    const ok = await call("POST", `/api/conkay/workbench/${id}/knob`, "u1", { variable: "wheelbaseM", value: 2.8 });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.reply.kind, "parameter");
    assert.ok(Array.isArray(ok.body.fitCheckDiff));
    assert.ok(ok.body.rerun.includes("assembly.vehicle@VEH"), JSON.stringify(ok.body.rerun));
    const wb = ok.body.assembly.components.find((c) => c.id === "BODY_SHELL").parameters.find((p) => p.id === "wheelbase");
    assert.equal(wb.value, 2.8);
    // the returned assembly is viewer-ready (HANDOFF-3 A2): meshes hydrated from the surface spec
    assert.ok(ok.body.assembly.surface.mesh.positions.length > 0, "the knob response carries a drawable body mesh");
  });
});
