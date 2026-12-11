/**
 * P0 (docs/COIN_MONEY_SPEC.md, "Old: Connect webhook" row): a failed Connect
 * payout puts back exactly what the payout took. The old handler parseInt'd
 * the transfer's gross ccAmount (99.50 → 99), credited it from __PLATFORM__
 * while the platform also kept the fee, and never re-minted the coin the
 * payout had burned, so the treasury and the ledger drifted apart.
 *
 * Run: node --test server/tests/economy/coin-p0-transfer-failed.test.js
 */

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

import { _reverseFailedWithdrawal, handleWebhook, _setStripeClientForTest } from "../../economy/stripe.js";
import { getBalance } from "../../economy/balances.js";
import { getTreasuryState } from "../../economy/coin-service.js";
import { runTreasuryReconciliation } from "../../economy/treasury-reconciliation.js";
import { earnedWithdrawableBalance } from "../../economy/withdrawals.js";
import { PLATFORM_ACCOUNT_ID } from "../../economy/fees.js";
import { migratedDb, seedPaidOut } from "./_paid-out-withdrawal.js";

process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_transfer_failed";

let db;
beforeEach(async () => { db = await migratedDb(); });
afterEach(() => { _setStripeClientForTest(null); try { db.close(); } catch { /* noop */ } });

function transferFailedEvent(id, { withdrawalId = "wd_1", userId = "creator", ccAmount = "99.5" } = {}) {
  return {
    id, type: "transfer.failed",
    data: { object: { id: "tr_1", failure_message: "account_closed", metadata: { concordUserId: userId, withdrawalId, ccAmount } } },
  };
}

describe("P0: transfer.failed restores exactly what the payout took", () => {
  it("cents survive: a 99.50 payout gives back 99.50, not 99", async () => {
    seedPaidOut(db, { amount: 99.5, fee: 1.99, net: 97.51 });
    const userBefore = getBalance(db, "creator").balance;
    const platformBefore = getBalance(db, PLATFORM_ACCOUNT_ID).balance;
    _setStripeClientForTest({ webhooks: { constructEvent: () => transferFailedEvent("evt_tf_1") } });

    const r = await handleWebhook(db, { rawBody: "{}", signature: "sig" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(Math.round((getBalance(db, "creator").balance - userBefore) * 100) / 100, 99.5, "the gross comes back to the creator");
    assert.equal(Math.round((platformBefore - getBalance(db, PLATFORM_ACCOUNT_ID).balance) * 100) / 100, 1.99,
      "the platform gives the fee back: it never kept it AND credited the gross");
  });

  it("the burned coin is re-minted with the returned cash; reconciliation stays at zero drift", async () => {
    const t0 = getTreasuryState(db);
    seedPaidOut(db, { amount: 100, fee: 2, net: 98 });
    const t1 = getTreasuryState(db);
    _setStripeClientForTest({ webhooks: { constructEvent: () => transferFailedEvent("evt_tf_2") } });
    assert.equal((await handleWebhook(db, { rawBody: "{}", signature: "sig" })).ok, true);

    const t2 = getTreasuryState(db);
    assert.equal(Math.round((t2.total_coins - t1.total_coins) * 100) / 100, 98);
    assert.equal(Math.round((t2.total_usd - t1.total_usd) * 100) / 100, 98);
    assert.equal(t2.total_coins, t0.total_coins + 300, "back to what the purchase minted");

    const rec = runTreasuryReconciliation(db);
    assert.equal(rec.reconciliation.drifts.coins, 0);
    assert.equal(rec.reconciliation.drifts.treasury, 0);
  });

  it("the withdrawal ends 'cancelled' and releases its earned claim", async () => {
    seedPaidOut(db);
    _setStripeClientForTest({ webhooks: { constructEvent: () => transferFailedEvent("evt_tf_3") } });
    assert.equal((await handleWebhook(db, { rawBody: "{}", signature: "sig" })).ok, true);
    assert.equal(db.prepare("SELECT status FROM economy_withdrawals WHERE id = 'wd_1'").get().status, "cancelled");
    const claimed = db.prepare(`SELECT COUNT(*) AS c FROM economy_withdrawals
      WHERE user_id = 'creator' AND status IN ('pending','approved','processing','complete')`).get().c;
    assert.equal(claimed, 0, "no active withdrawal still holds the earned coin");
    assert.equal(typeof earnedWithdrawableBalance(db, "creator").eligible, "number");
  });

  it("is idempotent: a second reversal changes nothing", async () => {
    seedPaidOut(db);
    assert.equal(_reverseFailedWithdrawal(db, { withdrawalId: "wd_1", concordUserId: "creator", stripeTransferId: "tr_1" }).action, "reversed");
    const bal = getBalance(db, "creator").balance;
    const coins = getTreasuryState(db).total_coins;
    assert.equal(_reverseFailedWithdrawal(db, { withdrawalId: "wd_1", concordUserId: "creator", stripeTransferId: "tr_1" }).action, "already_reversed");
    assert.equal(getBalance(db, "creator").balance, bal);
    assert.equal(getTreasuryState(db).total_coins, coins);
  });

  it("refuses a withdrawal that belongs to someone else or was never paid out", async () => {
    seedPaidOut(db);
    assert.equal(_reverseFailedWithdrawal(db, { withdrawalId: "wd_1", concordUserId: "mallory", stripeTransferId: "tr_x" }).error, "withdrawal_not_found");
    db.prepare("INSERT INTO economy_withdrawals (id, user_id, amount, fee, net, status) VALUES ('wd_2','creator',10,0.2,9.8,'approved')").run();
    assert.equal(_reverseFailedWithdrawal(db, { withdrawalId: "wd_2", concordUserId: "creator", stripeTransferId: "tr_y" }).error, "withdrawal_not_paid_out");
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM economy_ledger WHERE status = 'reversed'").get().c, 0);
  });

  it("does not re-mint a payout that never burned", async () => {
    seedPaidOut(db, { burn: false });
    const coins = getTreasuryState(db).total_coins;
    const r = _reverseFailedWithdrawal(db, { withdrawalId: "wd_1", concordUserId: "creator", stripeTransferId: "tr_1" });
    assert.equal(r.reminted, false);
    assert.equal(getTreasuryState(db).total_coins, coins);
  });
});
