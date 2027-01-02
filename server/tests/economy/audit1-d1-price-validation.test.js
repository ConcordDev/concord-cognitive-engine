// Audit 1 D1: string/negative/non-finite prices must fail closed at the
// money gate and at listing creation; price-0 is the only free case.
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path"; import os from "node:os";
import Database from "better-sqlite3";
import express from "express";
import { assertPaidPurchaseAllowed } from "../../economy/money-gate.js";
import { executeMarketplacePurchase } from "../../economy/transfer.js";
import { recordTransaction } from "../../economy/ledger.js";
import { getBalance } from "../../economy/balances.js";

describe("D1 gate fail-closed on non-number price", () => {
  it("only exact numeric 0 is free; paid numeric gated money-off", () => {
    assert.deepEqual(assertPaidPurchaseAllowed(0, {}).ok, true);
    assert.equal(assertPaidPurchaseAllowed(0, {}).free, true);
    assert.equal(assertPaidPurchaseAllowed(100, {}).error, "money_off");
    assert.equal(assertPaidPurchaseAllowed(100, {
      CONCORD_MONEY_LIVE: "1", CONCORD_MARKETPLACE_LIVE: "1",
    }).ok, true);
  });
  it("string/negative/NaN/Infinity/object/null/undefined refuse invalid_price, money on or off", () => {
    for (const bad of ["100", "0", -5, NaN, Infinity, -Infinity, {}, [], null, undefined, true]) {
      for (const env of [{}, { CONCORD_MONEY_LIVE: "1" }]) {
        const r = assertPaidPurchaseAllowed(bad, env);
        assert.equal(r.ok, false, `${String(bad)} env=${JSON.stringify(env)}`);
        assert.equal(r.error, "invalid_price");
      }
    }
  });
  it("executeMarketplacePurchase with string amount settles nothing money-off", () => {
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE economy_ledger (id TEXT PRIMARY KEY, type TEXT NOT NULL, from_user_id TEXT, to_user_id TEXT,
      amount REAL NOT NULL, fee REAL NOT NULL DEFAULT 0, net REAL NOT NULL, status TEXT NOT NULL DEFAULT 'complete',
      metadata_json TEXT DEFAULT '{}', request_id TEXT, ip TEXT, ref_id TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));`);
    recordTransaction(db, { type: "TOKEN_PURCHASE", from: null, to: "buyer", amount: 500, fee: 0, net: 500 });
    const r = executeMarketplacePurchase(db, { buyerId: "buyer", sellerId: "seller", amount: "100", listingId: "l1" });
    assert.equal(r.ok, false);
    assert.equal(getBalance(db, "buyer").balance, 500);
    assert.equal(getBalance(db, "seller").balance, 0);
    db.close();
  });
});

describe("D1 durable listing price_cents validation", () => {
  let tmpDir, db, server, baseUrl;
  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "d1-durable-"));
    process.env.DATA_DIR = tmpDir;
    db = new Database(path.join(tmpDir, "test.db"));
    db.exec(`
      CREATE TABLE marketplace_listings (id TEXT PRIMARY KEY, owner_user_id TEXT, seller_id TEXT,
        title TEXT, description TEXT, price_cents INTEGER NOT NULL DEFAULT 0, currency TEXT, license_id TEXT,
        visibility TEXT NOT NULL DEFAULT 'draft', created_at TEXT, updated_at TEXT);
      CREATE TABLE entitlements (id TEXT PRIMARY KEY, user_id TEXT, listing_id TEXT, created_at TEXT);
      CREATE TABLE events (id TEXT PRIMARY KEY, type TEXT, actor_user_id TEXT, payload_json TEXT, created_at TEXT, request_id TEXT);
      CREATE TABLE economy_ledger (id TEXT PRIMARY KEY, type TEXT NOT NULL, from_user_id TEXT, to_user_id TEXT,
        amount REAL NOT NULL CHECK(amount>0), fee REAL NOT NULL DEFAULT 0, net REAL NOT NULL CHECK(net>0),
        status TEXT NOT NULL DEFAULT 'complete', metadata_json TEXT DEFAULT '{}', request_id TEXT, ip TEXT,
        ref_id TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
      INSERT INTO marketplace_listings (id, owner_user_id, title, price_cents, visibility) VALUES ('neg-1','seller-1','Neg',-500,'published');
      INSERT INTO marketplace_listings (id, owner_user_id, title, price_cents, visibility) VALUES ('free-1','seller-1','Free',0,'published');
    `);
    const { registerDurableEndpoints } = await import("../../durable.js");
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { const id = req.headers["x-test-user"]; req.user = id ? { id, role: "member" } : null; next(); });
    registerDurableEndpoints(app, db);
    await new Promise((r) => { server = app.listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; r(); }); });
  });
  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (db) db.close();
    delete process.env.DATA_DIR;
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });
  afterEach(() => { delete process.env.CONCORD_MONEY_LIVE; });
  const post = async (p, body, user = "buyer-1") => {
    const res = await fetch(`${baseUrl}${p}`, { method: "POST", headers: { "content-type": "application/json", "x-test-user": user }, body: JSON.stringify(body) });
    return { status: res.status, json: await res.json().catch(() => null) };
  };

  it("create with negative or string price_cents is refused, no row", async () => {
    for (const price_cents of [-100, "100", 1.5, null]) {
      const r = await post("/api/marketplace/listings", { title: "X", price_cents }, "seller-1");
      assert.equal(r.status, 400, JSON.stringify(r));
      assert.equal(r.json.error, "invalid_price");
    }
    assert.equal(db.prepare("SELECT COUNT(*) c FROM marketplace_listings WHERE title='X'").get().c, 0);
  });
  it("legacy negative price_cents listing grants nothing", async () => {
    const r = await post("/api/marketplace/listings/neg-1/purchase", {});
    assert.equal(r.json.ok, false, JSON.stringify(r.json));
    assert.equal(db.prepare("SELECT COUNT(*) c FROM entitlements WHERE listing_id='neg-1'").get().c, 0);
  });
  it("price-0 still grants money-off", async () => {
    const r = await post("/api/marketplace/listings/free-1/purchase", {});
    assert.equal(r.json.ok, true, JSON.stringify(r.json));
  });
});
