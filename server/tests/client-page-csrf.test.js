// A client opens their private link with no Concord account and no CSRF cookie, then signs,
// writes and asks for a call. Real HTTP, the real CSRF check in production mode, the real
// router and a real link: every one of those must get through, and nothing beside them may.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import Database from "better-sqlite3";
import { createCsrfMiddleware } from "../middleware/csrf.js";
import { createOperatorKey, dispatchOpsTool, identifyOperatorKey, _resetOpsRateLimits } from "../lib/ops-provisioning.js";
import { setPaper } from "../lib/ops-client-page.js";
import { up } from "../migrations/613_ops_client_page.js";
import createClientPageRouter from "../routes/client-page.js";

describe("the client page with the CSRF check on", () => {
  let db, server, base, token, savedDisable;
  const post = async (path, body = {}) => {
    const r = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, ...(await r.json()) };
  };
  const page = (step, body) => post(`/api/client-page/${token}/${step}`, body);

  before(async () => {
    savedDisable = process.env.CONCORD_DISABLE_CSRF;
    delete process.env.CONCORD_DISABLE_CSRF;
    db = new Database(":memory:"); up(db); _resetOpsRateLimits();
    const who = identifyOperatorKey(db, `Bearer ${createOperatorKey(db, { operatorId: "alice", label: "alice" }).key}`);
    const shop = (await dispatchOpsTool(db, who, "concord.ops.business.create", { name: "Maple Bakery", type: "bakery", owner_contact: { email: "a@b.co" }, escalation_contact: { email: "a@b.co" }, hours: "9-5" })).business_id;
    const tool = (args) => dispatchOpsTool(db, who, "concord.ops.client.page", { business_id: shop, ...args });
    setPaper(db, { kind: "agreement", title: "Service agreement", body: "Between us and {{client}}.", by: "owner" });
    token = (await tool({ do: "link" })).url.split("/").pop();
    await tool({ do: "agreement", blanks: { client: "Maple Bakery" } });

    const { csrfMiddleware } = createCsrfMiddleware({ nodeEnv: "production", authMode: "jwt", auditLog() {}, jwtSecret: "test-only-not-a-deploy-key-000000" });
    const app = express();
    app.use(express.json(), csrfMiddleware);
    app.use("/api/client-page", createClientPageRouter({ getDb: () => db, limit: (_q, _s, next) => next() }));
    app.use((_q, res) => res.status(404).json({ ok: false, error: "no_such_route" }));
    await new Promise((done) => { server = app.listen(0, "127.0.0.1", done); });
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => {
    server?.close(); db?.close();
    if (savedDisable !== undefined) process.env.CONCORD_DISABLE_CSRF = savedDisable;
  });

  it("marks the page opened", async () => {
    const r = await page("opened");
    assert.equal(r.status, 200, JSON.stringify(r));
  });

  it("signs the agreement", async () => {
    const paper = (await (await fetch(`${base}/api/client-page/${token}`)).json()).agreements[0];
    const r = await page("sign", { id: paper.id, fingerprint: paper.fingerprint, name: "Ana Reyes", role: "Owner", agree: true });
    assert.equal(r.ok, true, JSON.stringify(r));
  });

  it("sends a message", async () => {
    const r = await page("message", { message: "Hello" });
    assert.equal(r.ok, true, JSON.stringify(r));
  });

  it("asks for a call", async () => {
    const r = await page("call", { topic: "Prices", times: "Monday", reach: "555-0100" });
    assert.equal(r.ok, true, JSON.stringify(r));
  });

  it("a wrong link is refused by the link check itself", async () => {
    const r = await post(`/api/client-page/${"x".repeat(token.length)}/message`, { message: "Hello" });
    assert.equal(r.status, 404, JSON.stringify(r));
    assert.notEqual(r.code, "CSRF_FAILED");
  });

  for (const path of ["/api/client-page", "/api/client-page/tok", "/api/client-page/tok/delete", "/api/client-page/tok/sign/again", "/api/client-pages/tok/sign"]) {
    it(`${path} still needs a CSRF token`, async () => {
      assert.equal((await post(path)).code, "CSRF_FAILED");
    });
  }
});
