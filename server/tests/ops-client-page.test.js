// A client's private page, over real HTTP with the real router and operator tool. The rules
// under test: one link reaches one business, they sign exactly the words they were shown, a
// signed agreement can never change, and an operator can't alter the owner's wording.
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import Database from "better-sqlite3";
import { createOperatorKey, dispatchOpsTool, identifyOperatorKey, _resetOpsRateLimits } from "../lib/ops-provisioning.js";
import { setPaper, writeToClient } from "../lib/ops-client-page.js";
import { down, up } from "../migrations/613_ops_client_page.js";
import { createCsrfMiddleware, isClientLinkRequest, isClientPageWrite } from "../middleware/csrf.js";
import createClientPageRouter from "../routes/client-page.js";

describe("a client's private page", () => {
  let db, server, base, alice, bob, shop;
  const csrfDisabled = process.env.CONCORD_DISABLE_CSRF;
  const actor = (id) => identifyOperatorKey(db, `Bearer ${createOperatorKey(db, { operatorId: id, label: id }).key}`);
  const tool = (args, who = alice) => dispatchOpsTool(db, who, "concord.ops.client.page", { business_id: shop, ...args });
  const call = async (path, body) => {
    const r = await fetch(`${base}/api/client-page/${path}`, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
    return { status: r.status, headers: r.headers, ...(await r.json()) };
  };
  const link = async () => (await tool({ do: "link" })).url.split("/").pop();
  const BLANKS = { client: "Maple Bakery", price: "$250" };

  before(async () => {
    delete process.env.CONCORD_DISABLE_CSRF;
    const app = express();
    app.use(express.json());
    const { csrfMiddleware } = createCsrfMiddleware({
      nodeEnv: "production",
      authMode: "jwt",
      auditLog() {},
      jwtSecret: "client-page-integration-test-secret",
    });
    app.use(csrfMiddleware);
    app.use("/api/client-page", createClientPageRouter({ getDb: () => db, limit: (_q, _s, next) => next() }));
    await new Promise((done) => { server = app.listen(0, "127.0.0.1", done); });
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => {
    server.close();
    if (csrfDisabled === undefined) delete process.env.CONCORD_DISABLE_CSRF;
    else process.env.CONCORD_DISABLE_CSRF = csrfDisabled;
  });
  beforeEach(async () => {
    db = new Database(":memory:"); up(db); _resetOpsRateLimits();
    alice = actor("alice"); bob = actor("bob");
    shop = (await dispatchOpsTool(db, alice, "concord.ops.business.create", { name: "Maple Bakery", type: "bakery", owner_contact: { email: "a@b.co" }, escalation_contact: { email: "a@b.co" }, hours: "9-5" })).business_id;
    setPaper(db, { kind: "agreement", title: "Service agreement", body: "Between us and {{client}}.\nSetup is {{price}}.", by: "owner" });
    setPaper(db, { kind: "welcome", title: "Welcome", body: "Hi {{client}}!", by: "owner" });
  });

  it("goes from the link to a signed agreement", async () => {
    const t = await link();
    assert.deepEqual((await call(t)).agreements, []);
    assert.equal((await tool({ do: "agreement", blanks: BLANKS })).status, "waiting");
    await tool({ do: "welcome", blanks: { client: "Maple Bakery" } });
    const page = await call(t), paper = page.agreements[0];
    assert.equal(page.headers.get("cache-control"), "no-store");
    assert.equal(paper.body, "Between us and Maple Bakery.\nSetup is $250."); assert.equal(page.welcome.body, "Hi Maple Bakery!");
    const sign = (more) => call(`${t}/sign`, { id: paper.id, fingerprint: paper.fingerprint, name: "Ana Reyes", role: "Owner", agree: true, ...more });
    assert.equal((await sign({ agree: false })).error, "agree_required"); assert.equal((await sign({ name: " " })).error, "name_required");
    assert.equal((await sign()).ok, true);
    const again = await sign(); assert.equal(again.status, 409); assert.equal(again.error, "already_signed");
    const seen = (await tool({ do: "read" })).papers.find((p) => p.kind === "agreement");
    assert.equal(seen.status, "signed"); assert.equal(seen.signer, "Ana Reyes");
  });

  it("they only sign the words they were shown", async () => {
    const t = await link(); await tool({ do: "agreement", blanks: BLANKS });
    const old = (await call(t)).agreements[0];
    await tool({ do: "agreement", blanks: { ...BLANKS, price: "$900" } });
    const late = await call(`${t}/sign`, { id: old.id, fingerprint: old.fingerprint, name: "Ana", agree: true });
    assert.equal(late.status, 409); assert.equal(late.error, "agreement_replaced");
    const now = (await call(t)).agreements; assert.equal(now.length, 1);
    assert.equal((await call(`${t}/sign`, { id: now[0].id, fingerprint: old.fingerprint, name: "Ana", agree: true })).error, "agreement_replaced");
  });

  it("a signed agreement can't be changed, deleted or replaced", async () => {
    const t = await link(); await tool({ do: "agreement", blanks: BLANKS });
    const p = (await call(t)).agreements[0]; await call(`${t}/sign`, { id: p.id, fingerprint: p.fingerprint, name: "Ana", agree: true });
    assert.throws(() => db.prepare("UPDATE ops_client_papers SET body = 'x' WHERE paper_id = ?").run(p.id), /cannot change/);
    assert.throws(() => db.prepare("DELETE FROM ops_client_papers WHERE paper_id = ?").run(p.id), /cannot be deleted/);
    setPaper(db, { kind: "agreement", title: "New", body: "New words for {{client}}", by: "owner" });
    await tool({ do: "agreement", blanks: { client: "Maple" } });
    const all = (await call(t)).agreements;
    assert.deepEqual(all.map((a) => a.status).sort(), ["signed", "waiting"]); assert.equal(all.find((a) => a.status === "signed").body, p.body);
  });

  it("the operator fills in blanks and nothing else", async () => {
    await link();
    const short = await tool({ do: "agreement", blanks: { client: "Maple" } }); assert.deepEqual(short.missing, ["price"]);
    assert.deepEqual((await tool({ do: "agreement", blanks: { ...BLANKS, extra: "No refunds" } })).unknown, ["extra"]);
    assert.equal((await tool({ do: "agreement", blanks: { ...BLANKS, client: "{{price}}" } })).error, "blanks_wrong");
    assert.deepEqual((await tool({ do: "read" })).blanks.agreement, ["client", "price"]);
    db.exec("DELETE FROM ops_paper_wording"); assert.equal((await tool({ do: "agreement", blanks: BLANKS })).error, "wording_not_set");
  });

  it("messages go both ways, and card numbers are blanked", async () => {
    const t = await link();
    assert.equal((await call(`${t}/message`, { message: "My card is 4242 4242 4242 4242, ok?" })).ok, true);
    await tool({ do: "reply", message: "Never send a card here." }); writeToClient(db, shop, "owner", "I'm the owner. Glad you're here.");
    const said = (await call(t)).messages;
    assert.deepEqual(said.map((m) => m.sender), ["client", "operator", "owner"]); assert.doesNotMatch(said[0].body, /4242/);
    assert.equal((await call(`${t}/message`, { message: "  " })).error, "message_required");
    for (let i = 0; i < 59; i++) await call(`${t}/message`, { message: `m${i}` });
    assert.equal((await call(`${t}/message`, { message: "one more" })).status, 429);
  });

  it("they ask for a call and see when it is", async () => {
    const t = await link(), ask = { topic: "Three locations", times: "Tuesday after 2", reach: "555-0100" };
    assert.equal((await call(`${t}/call`, { topic: "x" })).error, "topic_times_and_reach_required");
    assert.equal((await call(`${t}/call`, ask)).ok, true);
    const id = (await tool({ do: "read" })).calls[0].call_id;
    assert.equal((await tool({ do: "call", call_id: id, when: "Tuesday 3 PM" })).error, "when_and_place_required");
    await tool({ do: "call", call_id: id, when: "Tuesday 3 PM Eastern", place: "We call you" });
    const c = (await call(t)).calls[0]; assert.equal(c.status, "set"); assert.equal(c.set_for, "Tuesday 3 PM Eastern");
    for (let i = 0; i < 3; i++) await call(`${t}/call`, ask);
    assert.equal((await call(`${t}/call`, ask)).status, 429);
  });

  it("one link opens one business, and a new link ends the old one", async () => {
    const t = await link(), mine = shop; await tool({ do: "agreement", blanks: BLANKS }); const paper = (await call(t)).agreements[0];
    assert.equal((await tool({ do: "read" }, bob)).error, "business_not_found");
    shop = (await dispatchOpsTool(db, bob, "concord.ops.business.create", { name: "Other", type: "shop", owner_contact: { email: "a@b.co" }, escalation_contact: { email: "a@b.co" }, hours: "9-5" })).business_id;
    const theirs = (await tool({ do: "link" }, bob)).url.split("/").pop();
    assert.equal((await call(theirs)).business, "Other");
    assert.equal((await call(`${theirs}/sign`, { id: paper.id, fingerprint: paper.fingerprint, name: "Eve", agree: true })).error, "agreement_replaced");
    shop = mine; const fresh = await link();
    for (const dead of [t, "x", "A".repeat(32)]) for (const r of [await call(dead), await call(`${dead}/message`, { message: "hi" }), await call(`${dead}/opened`, {})]) assert.equal(r.status, 404);
    assert.equal((await call(fresh)).ok, true);
    assert.ok(!JSON.stringify(db.prepare("SELECT * FROM ops_client_pages").all()).includes(fresh), "only the hash is kept");
  });

  it("looking writes nothing, so a read-only copy can answer it", async () => {
    const t = await link(); db.pragma("query_only = ON");
    assert.equal((await call(t)).ok, true); db.pragma("query_only = OFF");
    assert.equal((await tool({ do: "read" })).opened_at, null); await call(`${t}/opened`, {}); assert.ok((await tool({ do: "read" })).opened_at);
  });

  it("only the page's own routes are open without signing in", () => {
    const at = "/api/client-page/tok";
    assert.ok(isClientLinkRequest("GET", at));
    for (const w of ["opened", "sign", "message", "call"]) { assert.ok(isClientLinkRequest("POST", `${at}/${w}`)); assert.ok(isClientPageWrite("POST", `${at}/${w}`)); }
    for (const [m, p] of [["POST", at], ["DELETE", `${at}/sign`], ["POST", `${at}/delete`], ["POST", `${at}/sign/x`], ["POST", "/api/client-page/a/b/sign"]]) { assert.ok(!isClientLinkRequest(m, p), p); assert.ok(!isClientPageWrite(m, p), p); }
    assert.ok(!isClientLinkRequest("GET", `${at}/sign`));
  });

  it("the migration goes down and up again", () => { down(db); assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE '%ops_client_p%'").get().n, 0); up(db); up(db); });
});
