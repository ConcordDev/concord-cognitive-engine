// tests/economy/phase2b-audit1-d2-d7-legacy-hold.test.js
// Phase 2b Audit 1 D2 + D7 pins.
// D2: canonical outbid of a LEGACY auction leader must return the
// legacy hold to its owner from the retired column only — never pay
// it out of the new bidder's canonical escrow — and settlement then
// pays the seller from the intact escrow, conserved.
// D7: legacy hold refund is idempotent on its reason (crash between
// refund and status update + retry credits once) and a missing user
// is an honest failure, never a claimed refund of nothing.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up002 } from "../../migrations/002_economy_tables.js";
import { up as up567 } from "../../migrations/567_ledger_refund_type.js";
import { getBalance } from "../../economy/balances.js";
import {
  placeBid, settleAuction, cancelBuyOrder,
} from "../../lib/auctions.js";

let db;
const bal = (u) => Math.round(getBalance(db, u).balance * 100);
const legacyBal = (u) =>
  db.prepare("SELECT concordia_credits AS c FROM users WHERE id = ?").get(u)?.c;

beforeEach(() => {
  process.env.CONCORD_MONEY_LIVE = "1";
  process.env.CONCORD_MARKETPLACE_LIVE = "1";
  db = new Database(":memory:");
  up002(db); up567(db);
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, sparks INTEGER DEFAULT 0,
      concordia_credits REAL DEFAULT 0);
    CREATE TABLE sparks_ledger (id TEXT PRIMARY KEY, user_id TEXT, delta REAL,
      reason TEXT, world_id TEXT);
    CREATE TABLE dtus (id TEXT PRIMARY KEY, creator_id TEXT);
    CREATE TABLE auctions (id TEXT PRIMARY KEY, seller_user_id TEXT, world_id TEXT,
      item_kind TEXT, item_id TEXT, title TEXT, start_cc REAL, current_bid_cc REAL,
      buyout_cc REAL, starts_at INTEGER, ends_at INTEGER,
      leading_bidder_user_id TEXT, bid_count INTEGER DEFAULT 0,
      status TEXT DEFAULT 'active', settled_at INTEGER);
    CREATE TABLE auction_bids (id TEXT PRIMARY KEY, auction_id TEXT,
      bidder_user_id TEXT, amount_cc REAL, placed_at INTEGER DEFAULT (unixepoch()),
      refunded_at INTEGER);
    CREATE TABLE reward_ledger (id TEXT PRIMARY KEY, user_id TEXT, kind TEXT,
      amount_cc REAL, ts INTEGER, ref_id TEXT);
    CREATE TABLE auction_buy_orders (id TEXT PRIMARY KEY, buyer_user_id TEXT,
      world_id TEXT, item_kind TEXT, item_descriptor TEXT, item_filter_json TEXT,
      unit_price_cc REAL, quantity_wanted INTEGER, quantity_filled INTEGER DEFAULT 0,
      total_escrow_cc REAL, expires_at INTEGER, status TEXT DEFAULT 'open');
    INSERT INTO users VALUES ('seller',0,0),('legacy-leader',0,0),
      ('new-bidder',0,0),('other',0,0);
    INSERT INTO dtus VALUES ('item1','seller');
    INSERT INTO economy_ledger
      (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
      VALUES ('seed1','TOKEN_PURCHASE',NULL,'new-bidder',1000,0,1000,'complete','{}',datetime('now'),'seed:new'),
             ('seed2','TOKEN_PURCHASE',NULL,'other',500,0,500,'complete','{}',datetime('now'),'seed:other');
  `);
});
afterEach(() => {
  db.close();
  delete process.env.CONCORD_MONEY_LIVE;
  delete process.env.CONCORD_MARKETPLACE_LIVE;
});

function legacyAuction({ leader = "legacy-leader", bid = 50 } = {}) {
  db.prepare(`INSERT INTO auctions
    (id,seller_user_id,item_kind,item_id,title,start_cc,current_bid_cc,
     starts_at,ends_at,leading_bidder_user_id,bid_count,status)
    VALUES ('auc1','seller','dtu','item1','t',10,?,unixepoch(),unixepoch()+3600,?,1,'active')`)
    .run(bid, leader);
  db.prepare(`INSERT INTO auction_bids (id,auction_id,bidder_user_id,amount_cc)
    VALUES ('bid_legacy','auc1',?,?)`).run(leader, bid);
}

describe("phase2b audit1 D2: legacy leader outbid canonically", () => {
  it("legacy hold returned via retired column only; escrow intact; settle pays seller conserved", () => {
    legacyAuction();
    const bid = placeBid(db, "auc1", "new-bidder", 100);
    assert.equal(bid.ok, true, JSON.stringify(bid));
    // Legacy leader: retired column +50, canonical balance untouched.
    assert.equal(legacyBal("legacy-leader"), 50);
    assert.equal(bal("legacy-leader"), 0);
    // New bidder escrow holds the full 100 (not raided for the refund).
    assert.equal(bal("__ESCROW__"), 10000);
    assert.equal(bal("new-bidder"), 90000);

    const settle = settleAuction(db, "auc1", { reason: "ended" });
    assert.equal(settle.ok, true, JSON.stringify(settle));
    assert.equal(bal("seller"), 9600);
    assert.equal(bal("__PLATFORM__"), 400);
    assert.equal(bal("__ESCROW__"), 0);
    // Conservation across canonical accounts (seed 1500 total).
    const total = ["seller", "legacy-leader", "new-bidder", "other",
      "__PLATFORM__", "__ESCROW__"].reduce((s, u) => s + bal(u), 0);
    assert.equal(total, 150000);
    assert.equal(
      db.prepare("SELECT status FROM auctions WHERE id='auc1'").get().status, "sold");
  });

  it("canonical leader outbid still refunds canonically (no legacy credit)", () => {
    legacyAuction({ leader: "other", bid: 50 });
    // Give 'other' a real canonical hold at 50.
    const { settleTransaction } = db.__engine || {};
    return import("../../economy/transaction-engine.js").then(({ settleTransaction: st }) => {
      const hold = st(db, {
        type: "marketplace", phase: "hold", payerId: "other", amount: 50,
        refId: "auction_hold:auc1:bid_legacy", metadata: { rail: "auction" },
      });
      assert.equal(hold.ok, true, JSON.stringify(hold));
      const bid = placeBid(db, "auc1", "new-bidder", 100);
      assert.equal(bid.ok, true, JSON.stringify(bid));
      assert.equal(legacyBal("other"), 0);
      assert.equal(bal("other"), 50000); // 500 seed - 50 hold + 50 refund
      assert.equal(bal("__ESCROW__"), 10000);
    });
  });
});

describe("phase2b audit1 D7: legacy hold refund idempotent + honest", () => {
  it("legacy buy-order cancel, status reset (crash), cancel again credits once", () => {
    db.prepare(`INSERT INTO auction_buy_orders
      (id,buyer_user_id,item_kind,item_descriptor,unit_price_cc,
       quantity_wanted,quantity_filled,total_escrow_cc,expires_at,status)
      VALUES ('bo1','other','dtu','item1',50,1,0,50,unixepoch()+86400,'open')`).run();
    const first = cancelBuyOrder(db, "bo1", "other");
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(legacyBal("other"), 50);
    // Crash between refund and status update: status back to open.
    db.prepare("UPDATE auction_buy_orders SET status='open' WHERE id='bo1'").run();
    const second = cancelBuyOrder(db, "bo1", "other");
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.equal(legacyBal("other"), 50, "double legacy credit");
    assert.equal(
      db.prepare("SELECT status FROM auction_buy_orders WHERE id='bo1'").get().status,
      "cancelled");
  });

  it("legacy settle for a missing user refuses honestly, claims no refund, stays active", () => {
    legacyAuction({ leader: "ghost-user", bid: 50 });
    const r = settleAuction(db, "auc1", { reason: "ended" });
    assert.equal(r.ok, false, JSON.stringify(r));
    assert.notEqual(r.refundedLegacyHold, 50);
    assert.equal(
      db.prepare("SELECT status FROM auctions WHERE id='auc1'").get().status, "active");
    assert.equal(
      db.prepare("SELECT COUNT(*) AS n FROM reward_ledger").get().n, 0);
  });

  it("legacy settle with real leader refunds once even if re-run after status reset", () => {
    legacyAuction();
    const r1 = settleAuction(db, "auc1", { reason: "ended" });
    assert.equal(r1.ok, false);
    assert.equal(r1.error, "legacy_hold_not_canonical");
    assert.equal(r1.refundedLegacyHold, 50);
    assert.equal(legacyBal("legacy-leader"), 50);
    db.prepare("UPDATE auctions SET status='active' WHERE id='auc1'").run();
    const r2 = settleAuction(db, "auc1", { reason: "ended" });
    assert.equal(r2.ok, false);
    assert.equal(legacyBal("legacy-leader"), 50, "double legacy credit on settle retry");
  });
});
