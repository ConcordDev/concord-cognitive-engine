/**
 * Two-account checks for the route-level guards (lib/route-authz.js):
 * account B never reads or changes account A's billing keys, agreements,
 * strikes or disputes, and moderation routes need an admin.
 * Guards answer before any DB access, so a stub db is enough.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import createBilling from "../routes/api-billing.js";
import createLegal from "../routes/legal-liability.js";

let server, base;
const asUser = (id, role) => (req, _res, next) => {
  const raw = req.headers["x-test-user"];
  if (raw) req.user = { id: raw, role: req.headers["x-test-role"] || role };
  next();
};
const call = (path, { user, role, method = "GET", body } = {}) =>
  fetch(base + path, {
    method,
    headers: { "content-type": "application/json", ...(user ? { "x-test-user": user } : {}), ...(role ? { "x-test-role": role } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });

before(async () => {
  const app = express();
  app.use(express.json());
  app.use(asUser());
  const requireAuth = () => (_q, _s, n) => n();
  app.use("/api/billing", createBilling({ db: {}, requireAuth }));
  app.use("/api/legal", createLegal({ db: {}, requireAuth }));
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

describe("billing: B cannot read A's keys, usage, alerts", () => {
  for (const p of ["/keys/alice", "/usage/alice", "/monthly/alice", "/alerts/alice", "/fees/alice"]) {
    it(`GET ${p} → 403 for bob, 401 with no session`, async () => {
      assert.equal((await call("/api/billing" + p, { user: "bob" })).status, 403);
      assert.equal((await call("/api/billing" + p)).status, 401);
    });
  }
});

describe("legal: B cannot read A's agreements or strikes; moderation is admin-only", () => {
  for (const p of ["/agreements/alice", "/strikes/alice", "/disclaimers/check/alice/music"]) {
    it(`GET ${p} → 403 for bob`, async () => {
      assert.equal((await call("/api/legal" + p, { user: "bob" })).status, 403);
    });
  }
  for (const p of ["/dmca", "/dmca/1", "/disputes"]) {
    it(`GET ${p} → 403 for a normal member, 401 anonymous`, async () => {
      assert.equal((await call("/api/legal" + p, { user: "bob" })).status, 403);
      assert.equal((await call("/api/legal" + p)).status, 401);
    });
  }
  for (const [m, p] of [["POST", "/strikes"], ["POST", "/strikes/1/resolve-appeal"], ["POST", "/dmca/1/review"], ["PATCH", "/disputes/1"]]) {
    it(`${m} ${p} → 403 for a normal member`, async () => {
      assert.equal((await call("/api/legal" + p, { user: "bob", method: m, body: {} })).status, 403);
    });
  }
  it("opening a dispute or appeal needs a session", async () => {
    assert.equal((await call("/api/legal/disputes", { method: "POST", body: { reporterId: "alice" } })).status, 401);
    assert.equal((await call("/api/legal/strikes/1/appeal", { method: "POST", body: {} })).status, 401);
  });
});
