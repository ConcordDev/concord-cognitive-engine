/**
 * Concord Coin fee rates — owner-ruled parameters 2027-01-01
 * (policy-registry.js), superseding the 6% / 1% / $5 / 48h parameters
 * this file previously pinned:
 *
 *   - Marketplace sale: 4% flat total. $100 -> $96.00 seller proceeds.
 *   - Cash-out: 1% capped $25, 15-coin minimum (config may raise, never lower),
 *     14-day hold, earned-only. $96.00 -> $94.08 creator cash.
 *   - Royalty payout / emergent / typed transfer: 0% Concord skim.
 *
 * Run: node --test server/tests/economy/coin-fee-rates-spec.test.js
 */

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
// Settlement-math subject: paid purchases must settle here, so money is
// explicitly ON for this file only (economy/money-gate.js; default OFF).
process.env.CONCORD_MONEY_LIVE = "1";
process.env.CONCORD_DEPOSITS_LIVE = "1";
process.env.CONCORD_MARKETPLACE_LIVE = "1";


import * as mig002 from "../../migrations/002_economy_tables.js";
import * as mig005 from "../../migrations/005_purchases_table.js";
import * as mig008 from "../../migrations/008_economic_system.js";
import * as mig032 from "../../migrations/032_consent_layer.js";

import {
  calculateFee, FEES, MARKETPLACE_FEE_RATE, minWithdrawCoins, PLATFORM_ACCOUNT_ID,
} from "../../economy/fees.js";
import { executePurchase, executeTransfer, executeMarketplacePurchase } from "../../economy/transfer.js";
import { requestWithdrawal } from "../../economy/withdrawals.js";
import { registerCitation } from "../../economy/royalty-cascade.js";
import { createListing, purchaseListing } from "../../economy/marketplace-service.js";
import { getBalance } from "../../economy/balances.js";

const r2 = (n) => Math.round(n * 100) / 100;

let db;
beforeEach(() => {
  db = new Database(":memory:");
  mig002.up(db);
  mig005.up(db);
  mig008.up(db);
  mig032.up(db);
});
afterEach(() => { try { db?.close(); } catch { /* intentional */ } });

/** An earned, settled (15-day-old) royalty credit, stamped as the cascade stamps it. */
function seedEarned(userId, net) {
  const ts = new Date(Date.now() - 15 * 24 * 3600 * 1000).toISOString().replace("T", " ").replace("Z", "");
  db.prepare(`
    INSERT INTO economy_ledger (id, type, from_user_id, to_user_id, amount, fee, net, status, metadata_json, created_at)
    VALUES (?, 'ROYALTY_PAYOUT', ?, ?, ?, 0, ?, 'complete', ?, ?)
  `).run(`txn_seed_${userId}`, PLATFORM_ACCOUNT_ID, userId, net, net, JSON.stringify({ role: "royalty" }), ts);
}

describe("spec rates", () => {
  it("marketplace is 4% flat; royalties carry the coin fee; emergent/transfer carry none", () => {
    assert.equal(MARKETPLACE_FEE_RATE, 0.04);
    assert.equal(FEES.WITHDRAWAL, 0.01);
    for (const type of ["TRANSFER", "EMERGENT_TRANSFER"]) {
      assert.equal(FEES[type], 0, `${type} carries no Concord skim`);
    }
    assert.equal(FEES.ROYALTY_PAYOUT, 0.02);
    assert.equal(calculateFee("MARKETPLACE_PURCHASE", 100).rate, 0.04);
  });

  it("worked example: $100 sale -> $96.00 -> cash-out $95.04", () => {
    assert.deepEqual(calculateFee("WITHDRAWAL", 96), { fee: 0.96, net: 95.04, rate: 0.01 });
    assert.deepEqual(calculateFee("WITHDRAWAL", 10000), { fee: 25, net: 9975, rate: 0.01 });
  });

  it("worked example: a 100-coin sale → 4.00 fee, seller nets 96.00", () => {
    const { fee, net } = calculateFee("MARKETPLACE_PURCHASE", 100);
    assert.equal(fee, 4);
    assert.equal(net, 96);
  });

  it("fees round to the cent and fee + net always equals the amount", () => {
    for (const [type, amount] of [["TRANSFER", 0.37], ["MARKETPLACE_PURCHASE", 9.99], ["ROYALTY_PAYOUT", 21], ["WITHDRAWAL", 5]]) {
      const { fee, net } = calculateFee(type, amount);
      assert.equal(fee, r2(fee), `${type} ${amount}: fee is whole cents`);
      assert.equal(r2(fee + net), amount, `${type} ${amount}`);
    }
    assert.deepEqual(calculateFee("ROYALTY_PAYOUT", 21), { fee: 0.42, net: 20.58, rate: 0.02 });
    assert.deepEqual(calculateFee("MARKETPLACE_PURCHASE", 9.99), { fee: 0.4, net: 9.59, rate: 0.04 });
  });
});

describe("the ledger charges the spec rates", () => {
  it("a 100-coin typed tip transfer: sender −100, recipient +100, platform +0 (plain P2P disabled)", () => {
    executePurchase(db, { userId: "alice", amount: 1000 });
    const before = { a: getBalance(db, "alice").balance, b: getBalance(db, "bob").balance, p: getBalance(db, PLATFORM_ACCOUNT_ID).balance };
    assert.ok(executeTransfer(db, { from: "alice", to: "bob", amount: 100, internalKind: "tip", metadata: { subtype: "TIP" } }).ok);
    assert.equal(r2(getBalance(db, "alice").balance - before.a), -100);
    assert.equal(r2(getBalance(db, "bob").balance - before.b), 100);
    assert.equal(r2(getBalance(db, PLATFORM_ACCOUNT_ID).balance - before.p), 0);
  });

  it("a 100-coin marketplace sale: buyer −100, seller +96, platform +4", () => {
    executePurchase(db, { userId: "buyer", amount: 1000 });
    const before = { b: getBalance(db, "buyer").balance, s: getBalance(db, "seller").balance, p: getBalance(db, PLATFORM_ACCOUNT_ID).balance };
    assert.ok(executeMarketplacePurchase(db, { buyerId: "buyer", sellerId: "seller", amount: 100, listingId: "l1" }).ok);
    assert.equal(r2(getBalance(db, "buyer").balance - before.b), -100);
    assert.equal(r2(getBalance(db, "seller").balance - before.s), 96);
    assert.equal(r2(getBalance(db, PLATFORM_ACCOUNT_ID).balance - before.p), 4);
  });

  it("a royalty carries the coin fee and the ledger conserves", () => {
    assert.ok(registerCitation(db, {
      childId: "child", parentId: "parent", creatorId: "vex", parentCreatorId: "aria", parentDtu: { visibility: "public" },
    }).ok);
    const listing = createListing(db, {
      sellerId: "vex", contentId: "child", contentType: "dtu", title: "Child work",
      description: "A derivative that cites aria's work", price: 200,
      contentData: "child::payload", royaltyChain: ["parent"],
    });
    assert.ok(listing.ok, JSON.stringify(listing));
    executePurchase(db, { userId: "buyer", amount: 1000 });
    const bal = () => ({
      buyer: getBalance(db, "buyer").balance, vex: getBalance(db, "vex").balance,
      aria: getBalance(db, "aria").balance, p: getBalance(db, PLATFORM_ACCOUNT_ID).balance,
    });
    const before = bal();
    const purchase = purchaseListing(db, { buyerId: "buyer", listingId: listing.listing.id });
    assert.ok(purchase.ok, JSON.stringify(purchase));
    const after = bal();

    // Ruled cascade (2a-3): gen0 = 21% of NET (192.00) = 40.32, less 0.81.
    assert.equal(r2(after.aria - before.aria), 39.51);
    // Platform: 4% of 200 = 8.00, plus 0.81 on the royalty.
    assert.equal(r2(after.p - before.p), 8.81);
    // Seller: 192.00 − 40.32 = 151.68.
    assert.equal(r2(after.vex - before.vex), 151.68);
    assert.equal(r2(before.buyer - after.buyer), r2((after.vex - before.vex) + (after.aria - before.aria) + (after.p - before.p)));

    const feeRow = db.prepare(
      `SELECT * FROM economy_ledger WHERE type = 'FEE' AND json_extract(metadata_json, '$.sourceType') = 'ROYALTY_PAYOUT'`,
    ).get();
    assert.equal(feeRow.net, 0.81);
    assert.equal(feeRow.to_user_id, PLATFORM_ACCOUNT_ID);
  });
});

describe("minimum cash-out is 15 coins (ruled 2027-01-01)", () => {
  const saved = process.env.MIN_WITHDRAW_TOKENS;
  afterEach(() => {
    if (saved === undefined) delete process.env.MIN_WITHDRAW_TOKENS;
    else process.env.MIN_WITHDRAW_TOKENS = saved;
  });

  it("requestWithdrawal refuses 14.99 and accepts 15", () => {
    delete process.env.MIN_WITHDRAW_TOKENS;
    seedEarned("creator", 100);
    const small = requestWithdrawal(db, { userId: "creator", amount: 14.99 });
    assert.equal(small.ok, false);
    assert.equal(small.error, "below_minimum_withdrawal");
    assert.equal(small.min, 15);
    const ok = requestWithdrawal(db, { userId: "creator", amount: 15 });
    assert.ok(ok.ok, JSON.stringify(ok));
  });

  it("MIN_WITHDRAW_TOKENS=1 cannot lower the floor; 25 raises it", () => {
    process.env.MIN_WITHDRAW_TOKENS = "1";
    assert.equal(minWithdrawCoins(), 15);
    seedEarned("creator", 100);
    assert.equal(requestWithdrawal(db, { userId: "creator", amount: 14 }).error, "below_minimum_withdrawal");
    process.env.MIN_WITHDRAW_TOKENS = "25";
    assert.equal(minWithdrawCoins(), 25);
  });
});
