/**
 * P0: reconciliation counts a
 * payout at the NET Connect transfer. A cash-out of 100 earned coin with a
 * 2.00 fee sends $98 and burns 98 coin; the 2.00 fee coin stays circulating
 * and backed in __PLATFORM__. Counting the gross 100 reported a false treasury
 * drift equal to the fee on every cash-out.
 *
 * The payout writes below are exactly what processStripeWithdrawal records
 * (WITHDRAWAL debit + FEE row, then burnCoins(wd.net)).
 *
 * Run: node --test server/tests/economy/coin-p0-recon-net.test.js
 */

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import { runMigrations } from "../../migrate.js";
import { runTreasuryReconciliation } from "../../economy/treasury-reconciliation.js";
import { executePurchase, executeTransfer } from "../../economy/transfer.js";
import { mintCoins, burnCoins, getTreasuryState } from "../../economy/coin-service.js";
import { recordTransactionBatch, generateTxId } from "../../economy/ledger.js";
import { PLATFORM_ACCOUNT_ID } from "../../economy/fees.js";

process.env.CONCORD_MONEY_LIVE = "1"; // money-on reconciliation math
process.env.CONCORD_DEPOSITS_LIVE = "1";
process.env.CONCORD_CASHOUT_LIVE = "1";

let db;
beforeEach(async () => {
  db = new Database(":memory:");
  await runMigrations(db);
});
afterEach(() => { try { db.close(); } catch { /* noop */ } });

function payOut(db, { userId, amount, fee, net, withdrawalId }) {
  recordTransactionBatch(db, [
    {
      id: generateTxId(), type: "WITHDRAWAL", from: userId, to: null,
      amount, fee, net, status: "complete",
      metadata: { withdrawalId, role: "debit" },
    },
    {
      id: generateTxId(), type: "FEE", from: null, to: PLATFORM_ACCOUNT_ID,
      amount: fee, fee: 0, net: fee, status: "complete",
      metadata: { withdrawalId, role: "fee", sourceType: "WITHDRAWAL" },
    },
  ]);
  const burn = burnCoins(db, { amount: net, userId, refId: `withdrawal_burn:${withdrawalId}`, internalCarveout: "earned_withdrawal" });
  assert.equal(burn.ok, true);
}

describe("P0: reconciliation subtracts the net payout", () => {
  it("cash-out of 100 earned at a 2.00 fee: treasury −98, drift 0 (spec §4.3)", () => {
    // 300 coin bought at $1 each, backed by $300 of cash.
    assert.equal(executePurchase(db, { userId: "buyer", amount: 300, refId: "p1" }).ok, true);
    assert.equal(mintCoins(db, { amount: 300, usdAmount: 300, userId: "buyer", refId: "m1" }).ok, true);
    assert.equal(executeTransfer(db, { from: "buyer", to: "creator", amount: 150, refId: "t1", internalKind: "tip", metadata: { subtype: "TIP" } }).ok, true);

    const before = runTreasuryReconciliation(db);
    assert.equal(before.reconciliation.drifts.treasury, 0);
    assert.equal(before.reconciliation.drifts.coins, 0);
    const t0 = getTreasuryState(db);

    payOut(db, { userId: "creator", amount: 100, fee: 2, net: 98, withdrawalId: "wd_1" });

    const t1 = getTreasuryState(db);
    assert.equal(Math.round((t0.total_usd - t1.total_usd) * 100) / 100, 98, "−$98.00");
    assert.equal(Math.round((t0.total_coins - t1.total_coins) * 100) / 100, 98, "−98.00 coin");

    const after = runTreasuryReconciliation(db);
    assert.equal(after.reconciliation.ledger.totalWithdrawn, 98, "counted at net");
    assert.equal(after.reconciliation.drifts.treasury, 0, "no false drift equal to the fee");
    assert.equal(after.reconciliation.drifts.coins, 0);
    assert.equal(after.reconciliation.alerts.treasury, false);
  });

  it("several payouts at different fees stay at zero drift", () => {
    assert.equal(executePurchase(db, { userId: "buyer", amount: 1000, refId: "p2" }).ok, true);
    assert.equal(mintCoins(db, { amount: 1000, usdAmount: 1000, userId: "buyer", refId: "m2" }).ok, true);
    assert.equal(executeTransfer(db, { from: "buyer", to: "creator", amount: 600, refId: "t2", internalKind: "tip", metadata: { subtype: "TIP" } }).ok, true);

    payOut(db, { userId: "creator", amount: 15, fee: 0.3, net: 14.7, withdrawalId: "wd_a" });
    payOut(db, { userId: "creator", amount: 250, fee: 5, net: 245, withdrawalId: "wd_b" });

    const r = runTreasuryReconciliation(db);
    assert.equal(r.reconciliation.ledger.totalWithdrawn, 259.7);
    assert.equal(r.reconciliation.drifts.treasury, 0);
    assert.equal(r.reconciliation.drifts.coins, 0);
  });
});
