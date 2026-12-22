/**
 * Concord Coin fee rates — the founder-locked spec (docs/COIN_MONEY_SPEC.md).
 *
 *   - The 2% coin fee on transfers, cash-out and royalties.
 *   - A marketplace sale pays 4% marketplace + 2% coin fee = 6%.
 *   - The minimum cash-out is 15 coin; config can raise it, never lower it.
 *
 * Every expected value below is the spec's own worked example, hand-checked
 * in integer cents. Before this change the code charged 1.46% / 5.46%, took
 * no fee on royalties, and let MIN_WITHDRAW_TOKENS=10 lower the floor.
 *
 * Run: node --test server/tests/economy/coin-fee-rates-spec.test.js
 */

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
// Settlement-math subject: paid purchases must settle here, so money is
// explicitly ON for this file only (economy/money-gate.js; default OFF).
process.env.CONCORD_MONEY_LIVE = "1";


import * as mig002 from "../../migrations/002_economy_tables.js";
import * as mig005 from "../../migrations/005_purchases_table.js";
import * as mig008 from "../../migrations/008_economic_system.js";
import * as mig032 from "../../migrations/032_consent_layer.js";

import {
  calculateFee, FEES, COIN_FEE_RATE, MARKETPLACE_FEE_RATE, minWithdrawCoins, PLATFORM_ACCOUNT_ID,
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

/** An earned, settled (72h-old) royalty credit, stamped as the cascade stamps it. */
function seedEarned(userId, net) {
  const ts = new Date(Date.now() - 72 * 3600 * 1000).toISOString().replace("T", " ").replace("Z", "");
  db.prepare(`
    INSERT INTO economy_ledger (id, type, from_user_id, to_user_id, amount, fee, net, status, metadata_json, created_at)
    VALUES (?, 'ROYALTY_PAYOUT', ?, ?, ?, 0, ?, 'complete', ?, ?)
  `).run(`txn_seed_${userId}`, PLATFORM_ACCOUNT_ID, userId, net, net, JSON.stringify({ role: "royalty" }), ts);
}

describe("spec rates", () => {
  it("the coin fee is 2% and the marketplace fee is 4% (6% on a sale)", () => {
    assert.equal(COIN_FEE_RATE, 0.02);
    assert.equal(MARKETPLACE_FEE_RATE, 0.04);
    for (const type of ["TRANSFER", "WITHDRAWAL", "EMERGENT_TRANSFER", "ROYALTY_PAYOUT"]) {
      assert.equal(FEES[type], 0.02, `${type} carries the 2% coin fee`);
    }
    assert.equal(calculateFee("MARKETPLACE_PURCHASE", 100).rate, 0.06);
  });

  it("worked example: cash out 100 coin → fee 2.00, $98.00 paid", () => {
    assert.deepEqual(calculateFee("WITHDRAWAL", 100), { fee: 2, net: 98, rate: 0.02 });
  });

  it("worked example: a 100-coin sale → 6.00 fee, seller nets 94.00", () => {
    const { fee, net } = calculateFee("MARKETPLACE_PURCHASE", 100);
    assert.equal(fee, 6);
    assert.equal(net, 94);
  });

  it("fees round to the cent and fee + net always equals the amount", () => {
    for (const [type, amount] of [["TRANSFER", 0.37], ["MARKETPLACE_PURCHASE", 9.99], ["ROYALTY_PAYOUT", 21], ["WITHDRAWAL", 15]]) {
      const { fee, net } = calculateFee(type, amount);
      assert.equal(fee, r2(fee), `${type} ${amount}: fee is whole cents`);
      assert.equal(r2(fee + net), amount, `${type} ${amount}`);
    }
    assert.deepEqual(calculateFee("ROYALTY_PAYOUT", 21), { fee: 0.42, net: 20.58, rate: 0.02 });
    assert.deepEqual(calculateFee("MARKETPLACE_PURCHASE", 9.99), { fee: 0.6, net: 9.39, rate: 0.06 });
  });
});

describe("the ledger charges the spec rates", () => {
  it("a 100-coin transfer: sender −100, recipient +98, platform +2", () => {
    executePurchase(db, { userId: "alice", amount: 1000 });
    const before = { a: getBalance(db, "alice").balance, b: getBalance(db, "bob").balance, p: getBalance(db, PLATFORM_ACCOUNT_ID).balance };
    assert.ok(executeTransfer(db, { from: "alice", to: "bob", amount: 100 }).ok);
    assert.equal(r2(getBalance(db, "alice").balance - before.a), -100);
    assert.equal(r2(getBalance(db, "bob").balance - before.b), 98);
    assert.equal(r2(getBalance(db, PLATFORM_ACCOUNT_ID).balance - before.p), 2);
  });

  it("a 100-coin marketplace sale: buyer −100, seller +94, platform +6", () => {
    executePurchase(db, { userId: "buyer", amount: 1000 });
    const before = { b: getBalance(db, "buyer").balance, s: getBalance(db, "seller").balance, p: getBalance(db, PLATFORM_ACCOUNT_ID).balance };
    assert.ok(executeMarketplacePurchase(db, { buyerId: "buyer", sellerId: "seller", amount: 100, listingId: "l1" }).ok);
    assert.equal(r2(getBalance(db, "buyer").balance - before.b), -100);
    assert.equal(r2(getBalance(db, "seller").balance - before.s), 94);
    assert.equal(r2(getBalance(db, PLATFORM_ACCOUNT_ID).balance - before.p), 6);
  });

  it("a royalty carries the 2% coin fee, booked as a FEE row, and the ledger conserves", () => {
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

    // gen-1 royalty on 200 = 21.00; aria nets 21.00 − 2% = 20.58.
    assert.equal(r2(after.aria - before.aria), 20.58);
    // Platform: 6% of 200 (12.00) + the royalty's coin fee (0.42).
    assert.equal(r2(after.p - before.p), 12.42);
    // Seller: 200 − 12 − 21 = 167.
    assert.equal(r2(after.vex - before.vex), 167);
    assert.equal(r2(before.buyer - after.buyer), r2((after.vex - before.vex) + (after.aria - before.aria) + (after.p - before.p)));

    const feeRow = db.prepare(
      `SELECT * FROM economy_ledger WHERE type = 'FEE' AND json_extract(metadata_json, '$.sourceType') = 'ROYALTY_PAYOUT'`,
    ).get();
    assert.ok(feeRow, "the royalty's coin fee is booked as its own FEE row");
    assert.equal(feeRow.to_user_id, PLATFORM_ACCOUNT_ID);
    assert.equal(feeRow.from_user_id, null);
    assert.equal(feeRow.amount, 0.42);
  });
});

describe("minimum cash-out is 15 coin (spec D8)", () => {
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

  it("MIN_WITHDRAW_TOKENS=10 cannot lower the floor; 25 raises it", () => {
    process.env.MIN_WITHDRAW_TOKENS = "10";
    assert.equal(minWithdrawCoins(), 15);
    seedEarned("creator", 100);
    assert.equal(requestWithdrawal(db, { userId: "creator", amount: 12 }).error, "below_minimum_withdrawal");
    process.env.MIN_WITHDRAW_TOKENS = "25";
    assert.equal(minWithdrawCoins(), 25);
  });
});
