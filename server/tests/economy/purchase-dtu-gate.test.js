// tests/economy/purchase-dtu-gate.test.js
// Phase 1 slice 4: purchaseDTU respects money-off; take reconciled to
// ruled 4% marketplace (2027-01-01; the same rate on every rail,
// so the seller nets 96%).
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { purchaseDTU } from "../../economy/lens-economy-wiring.js";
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
    CREATE TABLE dtu_ownership (id TEXT PRIMARY KEY, dtu_id TEXT, owner_id TEXT, acquired_via TEXT,
      purchase_amount REAL, ledger_ref_id TEXT, created_at TEXT);
    CREATE TABLE merit_credit (id TEXT PRIMARY KEY, user_id TEXT, activity_type TEXT, points INTEGER,
      lens_id TEXT, metadata_json TEXT, created_at TEXT);
    CREATE TABLE marketplace_economy_listings (id TEXT PRIMARY KEY, seller_id TEXT, content_id TEXT,
      content_type TEXT, title TEXT, price REAL, status TEXT DEFAULT 'active', created_at TEXT, updated_at TEXT);
    INSERT INTO marketplace_economy_listings VALUES ('lst1','seller','d1','dtu','T',100,'active','','');
  `);
  recordTransaction(db, { type: "TOKEN_PURCHASE", from: null, to: "buyer", amount: 500, fee: 0, net: 500, metadata: { source: "test_seed" } });
});
afterEach(() => {
  delete process.env.CONCORD_MONEY_LIVE;
  delete process.env.CONCORD_MARKETPLACE_LIVE;
  db.close();
});

describe("purchaseDTU gate + 4% (slice 4)", () => {
  it("money OFF: refused money_off, no ledger/ownership rows", () => {
    const r = purchaseDTU(db, { buyerId: "buyer", dtuId: "d1", sellerId: "seller", amount: 100 });
    assert.equal(r.ok, false);
    assert.equal(r.error, "money_off");
    assert.equal(getBalance(db, "buyer").balance, 500);
    assert.equal(db.prepare("SELECT COUNT(*) c FROM dtu_ownership").get().c, 0);
  });

  it("money ON: settles at ruled 4% — seller nets 96 of 100, fee 4", () => {
    process.env.CONCORD_MONEY_LIVE = "1";
    process.env.CONCORD_MARKETPLACE_LIVE = "1";
    const r = purchaseDTU(db, { buyerId: "buyer", dtuId: "d1", sellerId: "seller", amount: 100 });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.purchase.fee, 4);
    assert.equal(r.purchase.sellerNet, 96);
    assert.equal(getBalance(db, "buyer").balance, 400);
    assert.equal(getBalance(db, "seller").balance, 96);
    assert.equal(getBalance(db, "__PLATFORM__").balance, 4);
  });
});
