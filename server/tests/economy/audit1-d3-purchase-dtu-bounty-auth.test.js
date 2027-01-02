// Audit 1 D3: purchaseDTU must resolve seller+price from a real active
// listing (no arbitrary-seller P2P / earned laundering, idempotent retry);
// bounty claim requires the poster as actor, not a copied posterId.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { purchaseDTU, claimBounty } from "../../economy/lens-economy-wiring.js";
import { recordTransaction } from "../../economy/ledger.js";
import { getBalance } from "../../economy/balances.js";

let db;
beforeEach(() => {
  db = new Database(":memory:");
  db.exec(`
    CREATE TABLE economy_ledger (id TEXT PRIMARY KEY, type TEXT NOT NULL, from_user_id TEXT, to_user_id TEXT,
      amount REAL NOT NULL CHECK(amount>0), fee REAL NOT NULL DEFAULT 0, net REAL NOT NULL CHECK(net>0),
      status TEXT NOT NULL DEFAULT 'complete', metadata_json TEXT DEFAULT '{}', request_id TEXT, ip TEXT,
      ref_id TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE marketplace_economy_listings (id TEXT PRIMARY KEY, seller_id TEXT, content_id TEXT,
      content_type TEXT, title TEXT, price REAL, status TEXT DEFAULT 'active', created_at TEXT, updated_at TEXT);
    CREATE TABLE dtu_ownership (id TEXT PRIMARY KEY, dtu_id TEXT, owner_id TEXT, acquired_via TEXT,
      purchase_amount REAL, ledger_ref_id TEXT, created_at TEXT);
    CREATE TABLE merit_credit (id TEXT PRIMARY KEY, user_id TEXT, activity_type TEXT, points INTEGER,
      lens_id TEXT, metadata_json TEXT, created_at TEXT);
    CREATE TABLE bounties (id TEXT PRIMARY KEY, poster_id TEXT, title TEXT, description TEXT, lens_id TEXT,
      amount REAL, tags_json TEXT, status TEXT, escrow_ref_id TEXT, expires_at TEXT, created_at TEXT, updated_at TEXT,
      claimed_by TEXT, solution_dtu_id TEXT, claimed_at TEXT);
    INSERT INTO marketplace_economy_listings VALUES ('lst1','seller','d1','dtu','T',100,'active','','');
    INSERT INTO marketplace_economy_listings VALUES ('lst0','seller','d0','dtu','Free',0,'active','','');
    INSERT INTO bounties (id,poster_id,title,amount,status) VALUES ('b1','poster','B',50,'OPEN');
  `);
  recordTransaction(db, { type: "TOKEN_PURCHASE", from: null, to: "buyer", amount: 500, fee: 0, net: 500 });
  recordTransaction(db, { type: "TOKEN_PURCHASE", from: null, to: "__ESCROW__", amount: 50, fee: 0, net: 50 });
});
afterEach(() => {
  delete process.env.CONCORD_MONEY_LIVE;
  delete process.env.CONCORD_MARKETPLACE_LIVE;
  db.close();
});
const bal = (u) => getBalance(db, u).balance;

describe("D3 purchaseDTU listing verification", () => {
  it("nonexistent DTU / arbitrary seller refuses money-on, no movement", () => {
    process.env.CONCORD_MONEY_LIVE = "1";
    process.env.CONCORD_MARKETPLACE_LIVE = "1";
    const r = purchaseDTU(db, { buyerId: "buyer", dtuId: "nope", sellerId: "mallory", amount: 200 });
    assert.equal(r.ok, false);
    assert.equal(bal("buyer"), 500);
    assert.equal(bal("mallory"), 0);
  });
  it("seller or amount mismatch vs listing refuses", () => {
    process.env.CONCORD_MONEY_LIVE = "1";
    process.env.CONCORD_MARKETPLACE_LIVE = "1";
    assert.equal(purchaseDTU(db, { buyerId: "buyer", dtuId: "d1", sellerId: "mallory", amount: 100 }).ok, false);
    assert.equal(purchaseDTU(db, { buyerId: "buyer", dtuId: "d1", sellerId: "seller", amount: 200 }).ok, false);
    assert.equal(bal("buyer"), 500);
    assert.equal(bal("seller"), 0);
  });
  it("real listing settles 4% once; retry idempotent, no second charge", () => {
    process.env.CONCORD_MONEY_LIVE = "1";
    process.env.CONCORD_MARKETPLACE_LIVE = "1";
    const r = purchaseDTU(db, { buyerId: "buyer", dtuId: "d1", sellerId: "seller", amount: 100 });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.purchase.fee, 4);
    assert.equal(r.purchase.sellerNet, 96);
    const r2 = purchaseDTU(db, { buyerId: "buyer", dtuId: "d1", sellerId: "seller", amount: 100 });
    assert.equal(r2.ok, true, JSON.stringify(r2));
    assert.equal(bal("buyer"), 400);
    assert.equal(bal("seller"), 96);
  });
  it("money-off paid listing refuses; price-0 listing grants ownership free", () => {
    assert.equal(purchaseDTU(db, { buyerId: "buyer", dtuId: "d1", sellerId: "seller", amount: 100 }).error, "money_off");
    const r = purchaseDTU(db, { buyerId: "buyer", dtuId: "d0", sellerId: "seller", amount: 0 });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(bal("buyer"), 500);
    assert.equal(db.prepare("SELECT COUNT(*) c FROM dtu_ownership WHERE dtu_id='d0'").get().c, 1);
  });
});

describe("D3 bounty claim poster-as-actor", () => {
  it("copied posterId without poster actor cannot claim escrow", () => {
    process.env.CONCORD_MONEY_LIVE = "1";
    process.env.CONCORD_MARKETPLACE_LIVE = "1";
    const r = claimBounty(db, { bountyId: "b1", claimerId: "mallory", posterId: "poster", actorId: "mallory", solutionDtuId: "s1" });
    assert.equal(r.ok, false);
    assert.equal(bal("mallory"), 0);
    assert.equal(db.prepare("SELECT status FROM bounties WHERE id='b1'").get().status, "OPEN");
  });
  it("poster as actor awards claimer in full", () => {
    process.env.CONCORD_MONEY_LIVE = "1";
    process.env.CONCORD_MARKETPLACE_LIVE = "1";
    const r = claimBounty(db, { bountyId: "b1", claimerId: "worker", posterId: "poster", actorId: "poster", solutionDtuId: "s1" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(bal("worker"), 50);
  });
});
