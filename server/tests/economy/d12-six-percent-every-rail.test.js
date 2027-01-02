/**
 * Phase 2a-2 pin (D12) — ruled 4% marketplace fee on EVERY rail, same act
 * same charge (the owner 2027-01-01): the DTU macro rail's 5%/95% split, the
 * auction 5%, buy-order 0%, resident-earnings 95/5 and creative
 * marketplace's 2+4 presentation all unify at the policy-registry 4%.
 * Quote amounts must equal settlement amounts.
 */
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

import { calculateFee } from "../../economy/fees.js";
import { CREATIVE_MARKETPLACE } from "../../lib/creative-marketplace-constants.js";
import { royaltyCascadePreview } from "../../lib/storefront-record.js";
import { settleAuction, placeBuyOrder, fillBuyOrder } from "../../lib/auctions.js";
import { recordResidentEarnings } from "../../lib/ai-residents.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = fs.readFileSync(path.join(here, "..", "..", "server.js"), "utf8");

let db;
beforeEach(() => {
  // Phase 2b-1: DTU auction/buy-order/resident rails settle canonical
  // CC through the engine (money-on in test env, ledger-seeded buyer).
  process.env.CONCORD_MONEY_LIVE = "1";
  process.env.CONCORD_MARKETPLACE_LIVE = "1";
  db = new Database(":memory:");
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, concordia_credits REAL DEFAULT 0);
    CREATE TABLE dtus (id TEXT PRIMARY KEY, creator_id TEXT);
    CREATE TABLE auctions (
      id TEXT PRIMARY KEY, seller_user_id TEXT, world_id TEXT, item_kind TEXT,
      item_id TEXT, title TEXT, start_cc REAL, current_bid_cc REAL,
      buyout_cc REAL, starts_at INTEGER, ends_at INTEGER,
      leading_bidder_user_id TEXT, bid_count INTEGER DEFAULT 0,
      status TEXT DEFAULT 'active', settled_at INTEGER);
    CREATE TABLE auction_bids (
      id TEXT PRIMARY KEY, auction_id TEXT, bidder_user_id TEXT,
      amount_cc REAL, placed_at INTEGER DEFAULT (unixepoch()), refunded_at INTEGER);
    CREATE TABLE reward_ledger (
      id TEXT PRIMARY KEY, user_id TEXT, kind TEXT, amount_cc REAL,
      ts INTEGER, ref_id TEXT);
    CREATE TABLE auction_buy_orders (
      id TEXT PRIMARY KEY, buyer_user_id TEXT, world_id TEXT, item_kind TEXT,
      item_descriptor TEXT, item_filter_json TEXT, unit_price_cc REAL,
      quantity_wanted INTEGER, quantity_filled INTEGER DEFAULT 0,
      total_escrow_cc REAL, expires_at INTEGER, status TEXT DEFAULT 'open');
    CREATE TABLE auction_buy_fills (
      id TEXT PRIMARY KEY, buy_order_id TEXT, seller_user_id TEXT,
      quantity INTEGER, unit_price_cc REAL);
    CREATE TABLE player_inventory (
      id TEXT PRIMARY KEY, user_id TEXT, item_type TEXT, item_id TEXT,
      item_name TEXT, quantity INTEGER, quality INTEGER, acquired_at INTEGER);
    CREATE TABLE ai_residents (npc_id TEXT PRIMARY KEY, earnings_cc REAL DEFAULT 0);
    INSERT INTO users VALUES ('seller', 0), ('buyer', 1000), ('bidder', 0);
    INSERT INTO dtus VALUES ('item1', 'seller'), ('item2', 'seller');
    INSERT INTO ai_residents VALUES ('npc1', 0);
    CREATE TABLE economy_ledger (id TEXT PRIMARY KEY, type TEXT,
      from_user_id TEXT, to_user_id TEXT, amount REAL, fee REAL, net REAL,
      status TEXT, metadata_json TEXT, request_id TEXT, ip TEXT,
      created_at TEXT, ref_id TEXT);
    INSERT INTO economy_ledger VALUES ('seed_buyer','TOKEN_PURCHASE',NULL,'buyer',
      1000,0,1000,'complete','{}',NULL,NULL,datetime('now'),'seed:buyer');
    INSERT INTO economy_ledger VALUES ('seed_bidder','TOKEN_PURCHASE',NULL,'bidder',
      1000,0,1000,'complete','{}',NULL,NULL,datetime('now'),'seed:bidder');
  `);
});
afterEach(() => {
  try { db?.close(); } catch { /* intentional */ }
  delete process.env.CONCORD_MONEY_LIVE;
  delete process.env.CONCORD_MARKETPLACE_LIVE;
});

describe("D12 — 4% on every marketplace rail", () => {
  it("quote = settlement on the ledger rail", () => {
    assert.deepEqual(calculateFee("MARKETPLACE_PURCHASE", 100), { fee: 4, net: 96, rate: 0.04 });
  });

  it("creative marketplace presents one 4% total, no 2+4 split", () => {
    assert.equal(CREATIVE_MARKETPLACE.MARKETPLACE_FEE_RATE, 0.04);
    assert.equal(CREATIVE_MARKETPLACE.TOTAL_FEE_RATE, 0.04);
    assert.equal(CREATIVE_MARKETPLACE.PLATFORM_FEE_RATE, undefined);
    const preview = royaltyCascadePreview(100);
    assert.equal(preview.totalFees, 4);
    assert.equal(preview.creatorShareBeforeCascade, 96);
    assert.equal(preview.platformFee, undefined);
  });

  it("DTU macro rail no longer splits 5%/95%", () => {
    assert.ok(!serverJs.includes("const platformFee = price * 0.05"), "5% macro fee gone");
    assert.ok(!serverJs.includes("const creatorPool = price * 0.95"), "95% creator pool gone");
    assert.ok(!serverJs.includes("D12 (Phase 2"), "D12 deferral comment retired");
  });

  it("auction settlement charges 4%: $100 bid -> $96 seller, $4 platform", async () => {
    const { placeBid } = await import("../../lib/auctions.js");
    const { getBalance } = await import("../../economy/balances.js");
    db.prepare(`INSERT INTO auctions
      (id, seller_user_id, item_kind, item_id, title, start_cc, current_bid_cc,
       starts_at, ends_at, leading_bidder_user_id, bid_count, status)
      VALUES ('auc1','seller','dtu','item1','t',10,0,0,9999999999,NULL,0,'active')`).run();
    assert.ok(placeBid(db, "auc1", "bidder", 100).ok);
    const r = settleAuction(db, "auc1", { reason: "ended" });
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(r.platformFee, 4);
    assert.equal(r.sellerPayout, 96);
    assert.equal(getBalance(db, "seller").balance, 96);
    assert.equal(getBalance(db, "__PLATFORM__").balance, 4);
    assert.equal(db.prepare("SELECT concordia_credits c FROM users WHERE id='seller'").get().c, 0);
  });

  it("buy-order fill charges 4%: $100 fill -> $96 seller, $4 platform", async () => {
    const order = placeBuyOrder(db, "buyer", {
      itemKind: "dtu", itemDescriptor: "item2", unitPriceCc: 100, quantity: 1,
    });
    assert.ok(order.ok, JSON.stringify(order));
    const fill = fillBuyOrder(db, order.buyOrderId, "seller", 1);
    assert.ok(fill.ok, JSON.stringify(fill));
    assert.equal(fill.platformFee, 4);
    assert.equal(fill.sellerPayout, 96);
    const { getBalance } = await import("../../economy/balances.js");
    assert.equal(getBalance(db, "seller").balance, 96);
    assert.equal(db.prepare("SELECT concordia_credits c FROM users WHERE id='seller'").get().c, 0);
  });

  it("resident earnings route 96% to owner (4% platform)", () => {
    const r = recordResidentEarnings(db, "npc1", 100,
      { payerId: "buyer", ownerId: "seller", refId: "d12:resident" });
    assert.ok(r.ok);
    assert.equal(r.ownerShare, 96);
    assert.equal(r.platformFee, 4);
  });
});
