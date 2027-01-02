// tests/money-gate.test.js
// Money-off hard gate (economy/money-gate.js): paid purchases refuse
// while money is off (default), price-0 always works, paid settles only
// with CONCORD_MONEY_LIVE=1. Fee figures are the owner-ruled
// 2026-12-26 parameters (policy-registry).

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import { moneyLive, assertPaidPurchaseAllowed, FEE_RAIL_BRIEF } from "../economy/money-gate.js";
import { executeMarketplacePurchase } from "../economy/transfer.js";
import { createListing, purchaseListing } from "../economy/marketplace-service.js";
import { recordTransaction } from "../economy/ledger.js";
import {
  MARKETPLACE_FEE_RATE, FEES, MIN_WITHDRAW_COINS, calculateFee,
} from "../economy/fees.js";
import { ALLOCATION_STAGES, POLICY_VERSION } from "../economy/policy-registry.js";

let db;
let savedEnv;
let savedMarketplace;

function setupDb() {
  db = new Database(":memory:");
  db.exec(`
    CREATE TABLE economy_ledger (
      id TEXT PRIMARY KEY, type TEXT NOT NULL,
      from_user_id TEXT, to_user_id TEXT,
      amount REAL NOT NULL CHECK(amount > 0),
      fee REAL NOT NULL DEFAULT 0 CHECK(fee >= 0),
      net REAL NOT NULL CHECK(net > 0),
      status TEXT NOT NULL DEFAULT 'complete',
      metadata_json TEXT DEFAULT '{}', request_id TEXT, ip TEXT,
      ref_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      CHECK(from_user_id IS NOT NULL OR to_user_id IS NOT NULL)
    );
    CREATE TABLE purchases (
      id TEXT PRIMARY KEY, purchase_id TEXT NOT NULL UNIQUE, buyer_id TEXT NOT NULL,
      seller_id TEXT NOT NULL, listing_id TEXT NOT NULL, listing_type TEXT,
      license_type TEXT, amount REAL NOT NULL, source TEXT NOT NULL DEFAULT 'artistry',
      status TEXT NOT NULL DEFAULT 'CREATED', settlement_batch_id TEXT,
      ref_id TEXT, license_id TEXT, stripe_session_id TEXT, stripe_event_id TEXT,
      marketplace_fee REAL DEFAULT 0, seller_net REAL DEFAULT 0,
      total_royalties REAL DEFAULT 0, royalty_details_json TEXT DEFAULT '[]',
      error_message TEXT, retry_count INTEGER NOT NULL DEFAULT 0,
      last_retry_at TEXT, resolved_by TEXT, resolved_at TEXT, resolution_notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE purchase_status_history (
      id TEXT PRIMARY KEY, purchase_id TEXT NOT NULL, from_status TEXT,
      to_status TEXT NOT NULL, reason TEXT, actor TEXT,
      metadata_json TEXT DEFAULT '{}', created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE marketplace_economy_listings (
      id TEXT PRIMARY KEY, seller_id TEXT NOT NULL, content_id TEXT NOT NULL,
      content_type TEXT NOT NULL, title TEXT NOT NULL, description TEXT,
      price REAL NOT NULL, content_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active', preview_type TEXT,
      preview_data TEXT, license_type TEXT NOT NULL DEFAULT 'standard',
      royalty_chain_json TEXT DEFAULT '[]', purchase_count INTEGER NOT NULL DEFAULT 0,
      total_revenue REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE audit_log (
      id TEXT, timestamp TEXT, category TEXT, action TEXT, user_id TEXT,
      ip_address TEXT, user_agent TEXT, request_id TEXT, path TEXT,
      method TEXT, status_code TEXT, details TEXT
    );
  `);
  // Seed buyer balance directly on the ledger (test fixture, not a purchase).
  recordTransaction(db, {
    type: "TOKEN_PURCHASE", from: null, to: "buyer-1",
    amount: 1000, fee: 0, net: 1000, status: "complete",
    metadata: { source: "test_seed" },
  });
}

const ledgerCount = () => db.prepare("SELECT COUNT(*) AS c FROM economy_ledger").get().c;
const purchaseCount = () => db.prepare("SELECT COUNT(*) AS c FROM purchases").get().c;

describe("money-gate", () => {
  beforeEach(() => {
    savedEnv = process.env.CONCORD_MONEY_LIVE;
    savedMarketplace = process.env.CONCORD_MARKETPLACE_LIVE;
    delete process.env.CONCORD_MONEY_LIVE; // default: money OFF
    delete process.env.CONCORD_MARKETPLACE_LIVE;
    setupDb();
  });
  afterEach(() => {
    if (savedEnv === undefined) delete process.env.CONCORD_MONEY_LIVE;
    else process.env.CONCORD_MONEY_LIVE = savedEnv;
    if (savedMarketplace === undefined) delete process.env.CONCORD_MARKETPLACE_LIVE;
    else process.env.CONCORD_MARKETPLACE_LIVE = savedMarketplace;
    db?.close();
  });

  it("moneyLive defaults OFF; only exact '1' turns it on", () => {
    assert.equal(moneyLive({}), false);
    assert.equal(moneyLive({ CONCORD_MONEY_LIVE: "" }), false);
    assert.equal(moneyLive({ CONCORD_MONEY_LIVE: "0" }), false);
    assert.equal(moneyLive({ CONCORD_MONEY_LIVE: "true" }), false);
    assert.equal(moneyLive({ CONCORD_MONEY_LIVE: "yes" }), false);
    assert.equal(moneyLive({ CONCORD_MONEY_LIVE: "1" }), true);
    assert.equal(moneyLive(), false); // process.env, unset in setup
  });

  it("assertPaidPurchaseAllowed: price-0 allowed off, paid refused off, paid allowed on", () => {
    assert.equal(assertPaidPurchaseAllowed(0).ok, true);
    const refused = assertPaidPurchaseAllowed(10);
    assert.equal(refused.ok, false);
    assert.equal(refused.error, "money_off");
    assert.equal(assertPaidPurchaseAllowed(10, {
      CONCORD_MONEY_LIVE: "1", CONCORD_MARKETPLACE_LIVE: "1",
    }).ok, true);
    assert.equal(assertPaidPurchaseAllowed(0, {
      CONCORD_MONEY_LIVE: "1", CONCORD_MARKETPLACE_LIVE: "1",
    }).ok, true);
  });

  it("paid executeMarketplacePurchase refused while off — no ledger rows", () => {
    const before = ledgerCount();
    const r = executeMarketplacePurchase(db, {
      buyerId: "buyer-1", sellerId: "seller-1", amount: 100, listingId: "lst_x",
    });
    assert.equal(r.ok, false);
    assert.equal(r.error, "money_off");
    assert.equal(ledgerCount(), before);
  });

  it("paid purchaseListing refused while off — no ledger or purchase rows", () => {
    const { listing } = createListing(db, {
      sellerId: "seller-1", contentId: "dtu-paid", contentType: "dtu",
      title: "Paid thing", price: 50, contentData: "paid-content-v1",
    });
    const before = ledgerCount();
    const r = purchaseListing(db, { buyerId: "buyer-1", listingId: listing.id });
    assert.equal(r.ok, false);
    assert.equal(r.error, "money_off");
    assert.equal(ledgerCount(), before);
    assert.equal(purchaseCount(), 0);
  });

  it("price-0 purchaseListing allowed while off — fulfilled, no ledger rows", () => {
    const { listing } = createListing(db, {
      sellerId: "seller-1", contentId: "dtu-free", contentType: "dtu",
      title: "Free thing", price: 0, contentData: "free-content-v1",
    });
    const before = ledgerCount();
    const r = purchaseListing(db, { buyerId: "buyer-1", listingId: listing.id });
    assert.equal(r.ok, true);
    assert.equal(r.amount, 0);
    assert.equal(r.free, true);
    assert.equal(ledgerCount(), before);
    const row = db.prepare("SELECT status FROM purchases WHERE purchase_id = ?").get(r.purchaseId);
    assert.equal(row.status, "FULFILLED");
  });

  it("paid purchase settles when CONCORD_MONEY_LIVE=1 (settlement math unchanged)", () => {
    process.env.CONCORD_MONEY_LIVE = "1";
    process.env.CONCORD_MARKETPLACE_LIVE = "1";
    const r = executeMarketplacePurchase(db, {
      buyerId: "buyer-1", sellerId: "seller-1", amount: 100, listingId: "lst_x",
    });
    assert.equal(r.ok, true);
    assert.equal(r.fee, 4); // the whole marketplace fee
    assert.equal(r.net, 96);

    const { listing } = createListing(db, {
      sellerId: "seller-1", contentId: "dtu-paid-on", contentType: "dtu",
      title: "Paid thing on", price: 50, contentData: "paid-content-on-v1",
    });
    const bought = purchaseListing(db, { buyerId: "buyer-1", listingId: listing.id });
    assert.equal(bought.ok, true);
    assert.equal(bought.fee, 2);
    assert.equal(bought.sellerNet, 48);
  });

  it("fee figures match the policy registry", () => {
    assert.equal(MARKETPLACE_FEE_RATE, 0.04);
    assert.equal(FEES.TOKEN_PURCHASE, 0); // 1:1; card costs go on the card charge
    assert.equal(FEES.TRANSFER, 0);
    assert.equal(FEES.WITHDRAWAL, 0.01);
    assert.equal(FEES.MARKETPLACE_PURCHASE, 0.04);
    assert.equal(FEES.EMERGENT_TRANSFER, 0);
    assert.equal(FEES.ROYALTY_PAYOUT, 0.02);
    assert.equal(FEES.musicDistribution, 0.04);
    assert.equal(FEES.artDistribution, 0.04);
    assert.deepEqual(
      ALLOCATION_STAGES.map((s) => [s.treasury, s.operating, s.payroll]),
      [[0.5, 0.25, 0.25], [0.35, 0.325, 0.325], [0.2, 0.4, 0.4]]);
    assert.equal(MIN_WITHDRAW_COINS, 15);
    assert.deepEqual(calculateFee("MARKETPLACE_PURCHASE", 100), { fee: 4, net: 96, rate: 0.04 });
    assert.deepEqual(calculateFee("WITHDRAWAL", 96), { fee: 0.96, net: 95.04, rate: 0.01 });

    // Brief data projects the registry.
    assert.equal(FEE_RAIL_BRIEF.status, "active");
    assert.equal(FEE_RAIL_BRIEF.policyVersion, POLICY_VERSION);
    assert.equal(FEE_RAIL_BRIEF.marketplaceRate, 0.04);
    assert.equal(FEE_RAIL_BRIEF.royalty.initialRate, 0.21);
    assert.equal(FEE_RAIL_BRIEF.royalty.floorRate, 0.0005);
    assert.equal(FEE_RAIL_BRIEF.royalty.maxDepth, 50);
    assert.equal(FEE_RAIL_BRIEF.depositCandidate.status, "not_active");
  });
});
