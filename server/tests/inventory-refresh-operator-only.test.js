// POST /api/inventory/refresh clears and re-scans the server cache — an
// operator action. A signed-in member must be refused; an operator allowed.
import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import createInventoryRouter from "../routes/inventory.js";

function appAs(role) {
  const app = express();
  app.use((req, _res, next) => { if (role) req.user = { id: "u1", role }; next(); });
  app.use("/api/inventory", createInventoryRouter());
  return app;
}

async function post(app) {
  const srv = app.listen(0);
  try {
    const { port } = srv.address();
    const r = await fetch(`http://127.0.0.1:${port}/api/inventory/refresh`, { method: "POST" });
    return { status: r.status, body: await r.json() };
  } finally { srv.close(); }
}

test("a member cannot rebuild the server inventory cache", async () => {
  const r = await post(appAs("member"));
  assert.equal(r.status, 403);
  assert.equal(r.body.error, "operator_only");
});

test("a signed-out request cannot rebuild it either", async () => {
  const r = await post(appAs(null));
  assert.equal(r.status, 403);
});

test("an operator can rebuild it", async () => {
  const r = await post(appAs("admin"));
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
});
