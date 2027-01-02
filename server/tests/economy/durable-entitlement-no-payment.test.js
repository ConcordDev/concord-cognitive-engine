// tests/economy/durable-entitlement-no-payment.test.js
// Phase 1 slice 3: POST /api/marketplace/listings/:id/purchase (durable.js)
// must never grant a paid entitlement without verified settlement.
// Buyer is the session actor, never body user_id. Price-0 still grants.
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path"; import os from "node:os";
import Database from "better-sqlite3";
import express from "express";
import { getBalance } from "../../economy/balances.js";
import { recordTransaction } from "../../economy/ledger.js";

let tmpDir, db, server, baseUrl;
const BUYER = "buyer-1", SELLER = "seller-1";

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "durable-ent-"));
  process.env.DATA_DIR = tmpDir;
  db = new Database(path.join(tmpDir, "test.db"));
  db.exec(`
    CREATE TABLE marketplace_listings (id TEXT PRIMARY KEY, owner_user_id TEXT, seller_id TEXT,
      title TEXT, price_cents INTEGER NOT NULL DEFAULT 0, visibility TEXT NOT NULL DEFAULT 'draft',
      created_at TEXT, updated_at TEXT);
    CREATE TABLE entitlements (id TEXT PRIMARY KEY, user_id TEXT, listing_id TEXT, created_at TEXT);
    CREATE TABLE events (id TEXT PRIMARY KEY, type TEXT, actor_user_id TEXT, payload_json TEXT, created_at TEXT, request_id TEXT);
    CREATE TABLE economy_ledger (id TEXT PRIMARY KEY, type TEXT NOT NULL, from_user_id TEXT, to_user_id TEXT,
      amount REAL NOT NULL CHECK(amount>0), fee REAL NOT NULL DEFAULT 0, net REAL NOT NULL CHECK(net>0),
      status TEXT NOT NULL DEFAULT 'complete', metadata_json TEXT DEFAULT '{}', request_id TEXT, ip TEXT,
      ref_id TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    INSERT INTO marketplace_listings VALUES ('paid-1', '${SELLER}', NULL, 'Paid', 10000, 'published', '', '');
    INSERT INTO marketplace_listings VALUES ('free-1', '${SELLER}', NULL, 'Free', 0, 'published', '', '');
  `);
  recordTransaction(db, { type: "TOKEN_PURCHASE", from: null, to: BUYER, amount: 500, fee: 0, net: 500, metadata: { source: "test_seed" } });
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
afterEach(() => {
  delete process.env.CONCORD_MONEY_LIVE;
  delete process.env.CONCORD_MARKETPLACE_LIVE;
});

async function buy(id, { user = BUYER, body = {} } = {}) {
  const headers = { "content-type": "application/json" };
  if (user) headers["x-test-user"] = user;
  const res = await fetch(`${baseUrl}/api/marketplace/listings/${id}/purchase`, {
    method: "POST", headers, body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const ents = (id) => db.prepare("SELECT * FROM entitlements WHERE listing_id=?").all(id);

describe("durable entitlement no-payment path (slice 3)", () => {
  it("paid, money OFF: refused money_off, no entitlement, no debit", async () => {
    const beforeBal = getBalance(db, BUYER).balance;
    const r = await buy("paid-1", { body: { user_id: BUYER } });
    assert.equal(r.json.ok, false, JSON.stringify(r.json));
    assert.equal(r.json.error, "money_off");
    assert.equal(ents("paid-1").length, 0);
    assert.equal(getBalance(db, BUYER).balance, beforeBal);
  });

  it("signed-out and spoofed user_id are refused", async () => {
    assert.equal((await buy("free-1", { user: null, body: { user_id: BUYER } })).status, 401);
    const spoof = await buy("free-1", { body: { user_id: "someone-else" } });
    assert.equal(spoof.status, 403);
    assert.equal(ents("free-1").length, 0);
  });

  it("price-0, money OFF: entitlement grants", async () => {
    const r = await buy("free-1", { body: { user_id: BUYER } });
    assert.equal(r.json.ok, true, JSON.stringify(r.json));
    assert.equal(ents("free-1").length, 1);
  });

  it("paid, money ON, funded: settles at 4% then grants; retry does not double-charge", async () => {
    process.env.CONCORD_MONEY_LIVE = "1";
    process.env.CONCORD_MARKETPLACE_LIVE = "1";
    const buyerBefore = getBalance(db, BUYER).balance;
    const sellerBefore = getBalance(db, SELLER).balance;
    const r = await buy("paid-1", { body: { user_id: BUYER } });
    assert.equal(r.json.ok, true, JSON.stringify(r.json));
    assert.equal(ents("paid-1").length, 1);
    assert.equal(Math.round((buyerBefore - getBalance(db, BUYER).balance) * 100) / 100, 100);
    assert.equal(Math.round((getBalance(db, SELLER).balance - sellerBefore) * 100) / 100, 96);
    const again = await buy("paid-1", { body: { user_id: BUYER } });
    assert.equal(again.json.ok, true);
    assert.equal(Math.round((buyerBefore - getBalance(db, BUYER).balance) * 100) / 100, 100);
  });
});
