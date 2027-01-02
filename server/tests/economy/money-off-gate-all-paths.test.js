// tests/economy/money-off-gate-all-paths.test.js
// Phase 1 slice 5: money-off gate on ALL money paths (purchases,
// transfers, tips, bounties, commissions, coin buying, admin mint,
// macro billing, royalty distribution, emergent reserve, market-board
// escrow hold). Carve-outs survive the kill-switch: refunds, clawbacks/
// reversals, withdrawal of already-earned funds, settlement of an
// already-paid Stripe checkout. Gate = CONCORD_MONEY_LIVE=1 exact string.
// Fiat business lenses (owner's own Stripe destination charges, Concord
// 0% — Business OS mode 2, Amendment v1.2 §I) are NOT gated here.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import Database from "better-sqlite3";
import { executeTransfer, executePurchase, executeReversal } from "../../economy/transfer.js";
import { mintCoins, burnCoins } from "../../economy/coin-service.js";
import { createCheckoutSession } from "../../economy/stripe.js";
import { chargeMacroCall } from "../../lib/macro-billing.js";
import { distributeRoyalties } from "../../economy/royalty-cascade.js";
import { tipContent, postBounty } from "../../economy/lens-economy-wiring.js";
import { escrowMove } from "../../domains/market-board.js";
import { transferToReserve } from "../../economy/emergent-accounts.js";
import { requestWithdrawal } from "../../economy/withdrawals.js";
import { recordTransaction } from "../../economy/ledger.js";
import { getBalance } from "../../economy/balances.js";

let db;
beforeEach(() => {
  delete process.env.CONCORD_MONEY_LIVE;
  delete process.env.CONCORD_DEPOSITS_LIVE;
  delete process.env.CONCORD_MARKETPLACE_LIVE;
  delete process.env.CONCORD_CASHOUT_LIVE;
  db = new Database(":memory:");
  db.exec(`
    CREATE TABLE economy_ledger (id TEXT PRIMARY KEY, type TEXT NOT NULL, from_user_id TEXT, to_user_id TEXT,
      amount REAL NOT NULL CHECK(amount>0), fee REAL NOT NULL DEFAULT 0, net REAL NOT NULL CHECK(net>0),
      status TEXT NOT NULL DEFAULT 'complete', metadata_json TEXT DEFAULT '{}', request_id TEXT, ip TEXT,
      ref_id TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE treasury (id TEXT PRIMARY KEY, total_usd REAL DEFAULT 0, total_coins REAL DEFAULT 0, updated_at TEXT);
    INSERT INTO treasury VALUES ('treasury_main', 10000, 10000, '');
    CREATE TABLE treasury_events (id TEXT PRIMARY KEY, event_type TEXT, amount REAL, usd_before REAL, usd_after REAL,
      coins_before REAL, coins_after REAL, ref_id TEXT, metadata_json TEXT, created_at TEXT);
    CREATE TABLE tips (id TEXT PRIMARY KEY, tipper_id TEXT, creator_id TEXT, content_id TEXT, content_type TEXT,
      lens_id TEXT, amount REAL, ledger_ref_id TEXT, created_at TEXT);
    CREATE TABLE bounties (id TEXT PRIMARY KEY, poster_id TEXT, title TEXT, description TEXT, lens_id TEXT,
      amount REAL, tags_json TEXT, status TEXT, escrow_ref_id TEXT, expires_at TEXT, created_at TEXT, updated_at TEXT);
    CREATE TABLE merit_credit (id TEXT PRIMARY KEY, user_id TEXT, activity_type TEXT, points INTEGER,
      lens_id TEXT, metadata_json TEXT, created_at TEXT);
    CREATE TABLE economy_withdrawals (id TEXT PRIMARY KEY, user_id TEXT, amount REAL, fee REAL, net REAL,
      status TEXT, created_at TEXT, updated_at TEXT);
    CREATE TABLE emergent_accounts (id TEXT PRIMARY KEY, emergent_id TEXT UNIQUE, display_name TEXT,
      operating_balance REAL DEFAULT 0, reserve_balance REAL DEFAULT 0, seed_amount REAL DEFAULT 0,
      status TEXT DEFAULT 'active', created_at TEXT, updated_at TEXT);
    INSERT INTO emergent_accounts (id, emergent_id, operating_balance) VALUES ('ema1','em-1',1000);
  `);
  recordTransaction(db, { type: "TOKEN_PURCHASE", from: null, to: "alice", amount: 500, fee: 0, net: 500, metadata: { source: "test_seed" } });
  recordTransaction(db, { type: "TOKEN_PURCHASE", from: null, to: "__ESCROW__", amount: 500, fee: 0, net: 500, metadata: { source: "test_seed" } });
});
afterEach(() => {
  delete process.env.CONCORD_MONEY_LIVE;
  delete process.env.CONCORD_DEPOSITS_LIVE;
  delete process.env.CONCORD_MARKETPLACE_LIVE;
  delete process.env.CONCORD_CASHOUT_LIVE;
  db.close();
});
const rows = () => db.prepare("SELECT COUNT(*) c FROM economy_ledger").get().c;

describe("money-off gate all paths (slice 5)", () => {
  it("transfers/tips/bounties/commissions/purchases refuse money-off, no rows", () => {
    const before = rows();
    const cases = [
      executeTransfer(db, { from: "alice", to: "bob", amount: 10, type: "TRANSFER" }),
      executeTransfer(db, { from: "alice", to: "bob", amount: 10, type: "TRANSFER", internalKind: "tip", metadata: { subtype: "TIP" } }),
      executeTransfer(db, { from: "alice", to: "__ESCROW__", amount: 10, type: "BOUNTY_ESCROW" }),
      executeTransfer(db, { from: "__ESCROW__", to: "bob", amount: 10, type: "BOUNTY_CLAIM" }),
      executeTransfer(db, { from: "alice", to: "__ESCROW__", amount: 10, type: "TRANSFER", internalKind: "commission", metadata: { role: "escrow_hold" } }),
      executeTransfer(db, { from: "__ESCROW__", to: "bob", amount: 10, type: "MARKETPLACE_PURCHASE" }),
      tipContent(db, { tipperId: "alice", creatorId: "bob", contentId: "c1", amount: 5 }),
      postBounty(db, { posterId: "alice", title: "t", amount: 5 }),
      escrowMove(db, { from: "alice", to: "__ESCROW__", amount: 5, refId: "hold1", internalKind: "commission", metadata: { role: "escrow_hold" } }),
      transferToReserve(db, { emergentId: "em-1", amount: 5 }),
    ];
    // Plain TRANSFER now refuses p2p_disabled first (slice 9); typed paths money_off.
    assert.equal(cases[0].error, "p2p_disabled");
    for (const r of cases.slice(1)) { assert.equal(r.ok, false, JSON.stringify(r)); assert.equal(r.error, "money_off", JSON.stringify(r)); }
    assert.equal(rows(), before);
    assert.equal(getBalance(db, "alice").balance, 500);
  });

  it("coin buying + admin/reward mint refuse; checkout refuses before Stripe", async () => {
    assert.equal(executePurchase(db, { userId: "alice", amount: 10, metadata: { source: "admin_api" } }).error, "money_off");
    assert.equal(mintCoins(db, { amount: 10, userId: "alice", refId: "admin_mint:x" }).error, "money_off");
    assert.equal(mintCoins(db, { amount: 10, userId: "alice", refId: "event_reward:e:alice" }).error, "money_off");
    assert.equal(burnCoins(db, { amount: 10, userId: "alice", refId: "whatever" }).error, "money_off");
    const co = await createCheckoutSession(db, { userId: "alice", tokens: 10 });
    assert.equal(co.ok, false); assert.equal(co.error, "money_off");
    const mc = chargeMacroCall(db, { apiKeyId: "k1", userId: "alice", domain: "x", name: "y", costUnits: 5, refId: "macro1" });
    assert.equal(mc.ok, false); assert.equal(mc.reason, "money_off");
    assert.equal(distributeRoyalties(db, { contentId: "c", transactionAmount: 100, buyerId: "alice", sellerId: "bob" }).error, "money_off");
  });

  it("carve-outs survive: escrow refund, reversal, earned withdrawal request, paid-Stripe settlement", () => {
    const refund = executeTransfer(db, { from: "__ESCROW__", to: "alice", amount: 10, type: "TRANSFER", internalKind: "refund", metadata: { role: "escrow_refund" } });
    assert.equal(refund.ok, true, JSON.stringify(refund));
    const ret = escrowMove(db, { from: "__ESCROW__", to: "alice", amount: 5, refId: "ret1", internalKind: "refund", metadata: { role: "escrow_return" } });
    assert.equal(ret.ok, true, JSON.stringify(ret));
    // reversal of a seeded row
    const seed = db.prepare("SELECT id FROM economy_ledger WHERE to_user_id='alice' LIMIT 1").get();
    const rev = executeReversal(db, { originalTxId: seed.id, reason: "test" });
    assert.equal(rev.ok, true, JSON.stringify(rev));
    // earned withdrawal: settled marketplace credit >14 days ago
    db.prepare(`INSERT INTO economy_ledger (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at)
      VALUES ('earn1','MARKETPLACE_PURCHASE',NULL,'carol',100,0,100,'complete','{"role":"credit"}',datetime('now','-15 days'))`).run();
    const wd = requestWithdrawal(db, { userId: "carol", amount: 50 });
    assert.equal(wd.ok, true, JSON.stringify(wd));
    // already-paid Stripe checkout settles (internal carve-out from verified webhook; D11)
    const paid = executePurchase(db, { userId: "dave", amount: 10, internalCarveout: "paid_checkout_settlement", metadata: { source: "web", stripeSessionId: "cs_1", stripePaymentIntentId: "pi_1" }, refId: "stripe_checkout:evt1" });
    assert.equal(paid.ok, true, JSON.stringify(paid));
    assert.equal(mintCoins(db, { amount: 10, userId: "dave", refId: "stripe_mint:evt1", internalCarveout: "paid_checkout_settlement" }).ok, true);
    assert.equal(mintCoins(db, { amount: 5, userId: "dave", refId: "dispute_won_mint:d1", internalCarveout: "clawback" }).ok, true);
    assert.equal(burnCoins(db, { amount: 5, userId: "dave", refId: "clawback_burn:x", internalCarveout: "clawback" }).ok, true);
  });

  it("exact-string semantics: 'true'/'yes'/'0' stay off, only '1' opens", () => {
    for (const v of ["true", "yes", "0", "01", " 1"]) {
      process.env.CONCORD_MONEY_LIVE = v;
      assert.equal(executeTransfer(db, { from: "alice", to: "bob", amount: 1, type: "TRANSFER", internalKind: "tip", metadata: { subtype: "TIP" } }).error, "money_off", v);
    }
    process.env.CONCORD_MONEY_LIVE = "1";
    process.env.CONCORD_MARKETPLACE_LIVE = "1";
    assert.equal(executeTransfer(db, { from: "alice", to: "bob", amount: 1, type: "TRANSFER", internalKind: "tip", metadata: { subtype: "TIP" } }).ok, true);
  });

  it("artistry purchase route is money-gated before purchase record (source pin)", () => {
    const src = fs.readFileSync(new URL("../../server.js", import.meta.url), "utf8");
    const route = src.indexOf("app.post('/api/artistry/marketplace/purchase'");
    const gate = src.indexOf("assertPaidPurchaseAllowed(price)", route);
    const record = src.indexOf("createPurchase(db", route);
    assert.ok(route > 0 && gate > route && gate < record, "gate precedes purchase record");
  });
});
