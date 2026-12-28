/**
 * P0 (treasury audit item 2; docs/COIN_MONEY_SPEC.md "Old: Connect webhook"
 * row): Stripe no longer sends transfer.paid / transfer.failed for Connect
 * transfers. A payout transfer that comes back arrives as transfer.reversed;
 * a creator's bank payout failing is payout.failed on the Connect endpoint.
 *
 * A full reversal puts back exactly what the payout took: the creator gets
 * the gross back, the platform returns the fee (it is never debited the
 * gross), the burned coin is re-minted against the returned cash, and the
 * withdrawal ends 'cancelled'. The old handler parseInt'd the transfer's
 * gross ccAmount (99.50 → 99) and credited it from __PLATFORM__.
 *
 * Run: node --test server/tests/economy/coin-p0-transfer-reversed.test.js
 */

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

// Settlement subject: purchases/payouts must move here, so money is
// explicitly ON for this file only (economy/money-gate.js; default OFF).
process.env.CONCORD_MONEY_LIVE = "1";

import { _reverseConnectTransfer, handleWebhook, _setStripeClientForTest } from "../../economy/stripe.js";
import { getBalance } from "../../economy/balances.js";
import { getTreasuryState } from "../../economy/coin-service.js";
import { runTreasuryReconciliation } from "../../economy/treasury-reconciliation.js";
import { PLATFORM_ACCOUNT_ID } from "../../economy/fees.js";
import { migratedDb, seedPaidOut } from "./_paid-out-withdrawal.js";

process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_transfer_reversed";

let db;
beforeEach(async () => { db = await migratedDb(); });
afterEach(() => { _setStripeClientForTest(null); try { db.close(); } catch { /* noop */ } });

function deliver(event) {
  _setStripeClientForTest({ webhooks: { constructEvent: () => event } });
  return handleWebhook(db, { rawBody: "{}", signature: "sig" });
}

function reversedEvent(id, { amount = 9751, amountReversed = 9751, withdrawalId = "wd_1", userId = "creator" } = {}) {
  return {
    id, type: "transfer.reversed",
    data: { object: {
      id: "tr_1", amount, amount_reversed: amountReversed, reversed: amountReversed >= amount,
      metadata: { concordUserId: userId, withdrawalId, ccAmount: "99.5" },
    } },
  };
}

const auditCount = (action) => db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = ?").get(action).c;

describe("P0: transfer.reversed (full) restores exactly what the payout took", () => {
  it("cents survive: a 99.50 payout gives back 99.50; the platform returns only the fee", async () => {
    seedPaidOut(db, { amount: 99.5, fee: 1.99, net: 97.51 });
    const userBefore = getBalance(db, "creator").balance;
    const platformBefore = getBalance(db, PLATFORM_ACCOUNT_ID).balance;
    const r = await deliver(reversedEvent("evt_rev_1"));
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(Math.round((getBalance(db, "creator").balance - userBefore) * 100) / 100, 99.5);
    assert.equal(Math.round((platformBefore - getBalance(db, PLATFORM_ACCOUNT_ID).balance) * 100) / 100, 1.99,
      "__PLATFORM__ gives back the fee, never the gross");
  });

  it("the burned coin is re-minted with the returned cash; reconciliation stays at zero drift", async () => {
    seedPaidOut(db, { amount: 100, fee: 2, net: 98 });
    const t1 = getTreasuryState(db);
    assert.equal((await deliver(reversedEvent("evt_rev_2", { amount: 9800, amountReversed: 9800 }))).ok, true);
    const t2 = getTreasuryState(db);
    assert.equal(Math.round((t2.total_coins - t1.total_coins) * 100) / 100, 98);
    assert.equal(Math.round((t2.total_usd - t1.total_usd) * 100) / 100, 98);
    const rec = runTreasuryReconciliation(db);
    assert.equal(rec.reconciliation.drifts.coins, 0);
    assert.equal(rec.reconciliation.drifts.treasury, 0);
  });

  it("the withdrawal ends 'cancelled' and no longer claims the earned coin", async () => {
    seedPaidOut(db);
    assert.equal((await deliver(reversedEvent("evt_rev_3", { amount: 9800, amountReversed: 9800 }))).ok, true);
    assert.equal(db.prepare("SELECT status FROM economy_withdrawals WHERE id = 'wd_1'").get().status, "cancelled");
    const claimed = db.prepare(`SELECT COUNT(*) AS c FROM economy_withdrawals
      WHERE user_id = 'creator' AND status IN ('pending','approved','processing','complete')`).get().c;
    assert.equal(claimed, 0);
  });

  it("is idempotent, and a payout that never burned is not re-minted", () => {
    seedPaidOut(db);
    assert.equal(_reverseConnectTransfer(db, { withdrawalId: "wd_1", concordUserId: "creator", stripeTransferId: "tr_1" }).action, "reversed");
    const bal = getBalance(db, "creator").balance;
    const coins = getTreasuryState(db).total_coins;
    assert.equal(_reverseConnectTransfer(db, { withdrawalId: "wd_1", concordUserId: "creator", stripeTransferId: "tr_1" }).action, "already_reversed");
    assert.equal(getBalance(db, "creator").balance, bal);
    assert.equal(getTreasuryState(db).total_coins, coins);

    seedPaidOut(db, { withdrawalId: "wd_9", burn: false });
    const c9 = getTreasuryState(db).total_coins;
    assert.equal(_reverseConnectTransfer(db, { withdrawalId: "wd_9", concordUserId: "creator", stripeTransferId: "tr_9" }).reminted, false);
    assert.equal(getTreasuryState(db).total_coins, c9);
  });

  it("refuses another user's withdrawal or one never paid out, and audits the refusal", async () => {
    seedPaidOut(db);
    assert.equal((await deliver(reversedEvent("evt_rev_4", { userId: "mallory" }))).ok, true);
    assert.equal(auditCount("withdrawal_transfer_reversal_refused"), 1);
    db.prepare("INSERT INTO economy_withdrawals (id, user_id, amount, fee, net, status) VALUES ('wd_2','creator',10,0.2,9.8,'approved')").run();
    assert.equal(_reverseConnectTransfer(db, { withdrawalId: "wd_2", concordUserId: "creator", stripeTransferId: "tr_y" }).error, "withdrawal_not_paid_out");
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM economy_ledger WHERE status = 'reversed'").get().c, 0);
  });
});

describe("P0: partial reversals and bank payout failures move no coin", () => {
  it("a partial transfer.reversed is flagged for review and books nothing", async () => {
    seedPaidOut(db);
    const bal = getBalance(db, "creator").balance;
    const coins = getTreasuryState(db).total_coins;
    assert.equal((await deliver(reversedEvent("evt_rev_p", { amount: 9800, amountReversed: 4000 }))).ok, true);
    assert.equal(getBalance(db, "creator").balance, bal);
    assert.equal(getTreasuryState(db).total_coins, coins);
    assert.equal(db.prepare("SELECT status FROM economy_withdrawals WHERE id = 'wd_1'").get().status, "complete");
    assert.equal(auditCount("withdrawal_transfer_partially_reversed"), 1);
  });

  it("payout.failed on the Connect endpoint is recorded against the creator, no coin moves", async () => {
    seedPaidOut(db);
    db.prepare("INSERT INTO stripe_connected_accounts (id, user_id, stripe_account_id, onboarding_complete) VALUES ('sca1','creator','acct_creator',1)").run();
    const bal = getBalance(db, "creator").balance;
    const r = await deliver({
      id: "evt_po_1", type: "payout.failed", account: "acct_creator",
      data: { object: { id: "po_1", amount: 9800, failure_code: "account_closed", failure_message: "closed" } },
    });
    assert.equal(r.ok, true);
    assert.equal(getBalance(db, "creator").balance, bal);
    const row = db.prepare("SELECT user_id, details FROM audit_log WHERE action = 'connect_bank_payout_failed'").get();
    assert.equal(row.user_id, "creator");
    assert.match(row.details, /account_closed/);
  });

  it("the retired transfer.paid / transfer.failed events change nothing", async () => {
    seedPaidOut(db);
    const bal = getBalance(db, "creator").balance;
    for (const type of ["transfer.paid", "transfer.failed"]) {
      await deliver({ id: `evt_${type}`, type, data: { object: { id: "tr_1", metadata: { concordUserId: "creator", withdrawalId: "wd_1", ccAmount: "99.5" } } } });
    }
    assert.equal(getBalance(db, "creator").balance, bal);
    assert.equal(db.prepare("SELECT status FROM economy_withdrawals WHERE id = 'wd_1'").get().status, "complete");
  });
});
