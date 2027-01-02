/**
 * P0: mint and burn are atomic with the Stripe
 * event. Coin never sits in a wallet without treasury backing, and a failed
 * mint or burn is never marked processed, so Stripe re-delivers it.
 *
 * The failure is forced with a SQLite trigger that aborts any write to
 * treasury_events, so mintCoins / burnCoins return ok:false the same way a
 * real treasury write failure would.
 *
 * Run: node --test server/tests/economy/coin-p0-atomic-mint.test.js
 */

import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

// Payout processing is money-gated; this suite is its subject, opt in explicitly.
process.env.CONCORD_MONEY_LIVE = "1";
process.env.CONCORD_DEPOSITS_LIVE = "1";
process.env.CONCORD_CASHOUT_LIVE = "1";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_atomic_mint";

const { runMigrations } = await import("../../migrate.js");
const { depositChargeCents } = await import("../../economy/policy-registry.js");
const { handleWebhook, processStripeWithdrawal, _setStripeClientForTest } = await import("../../economy/stripe.js");
const { getBalance } = await import("../../economy/balances.js");
const { mintCoins, getTreasuryState } = await import("../../economy/coin-service.js");
const { executePurchase } = await import("../../economy/transfer.js");
const { clawBackTokenPurchase } = await import("../../economy/purchase-clawback.js");
const { processWithdrawal } = await import("../../economy/withdrawals.js");

// Settlement subject: mint/purchase must move here — money ON for this
// file only (economy/money-gate.js; default OFF, Phase 1 slice 5).
process.env.CONCORD_MONEY_LIVE = "1";
process.env.CONCORD_DEPOSITS_LIVE = "1";
process.env.CONCORD_CASHOUT_LIVE = "1";

function breakTreasury(db) {
  db.exec(`CREATE TRIGGER fail_treasury BEFORE INSERT ON treasury_events
           BEGIN SELECT RAISE(ABORT, 'treasury_write_failed'); END;`);
}
function healTreasury(db) {
  db.exec("DROP TRIGGER IF EXISTS fail_treasury");
}

function fakeStripe(event) {
  return {
    webhooks: { constructEvent: () => event },
    paymentIntents: {
      retrieve: async () => ({ latest_charge: { balance_transaction: { net: 2000 - 88, fee: 88 } } }),
    },
  };
}

function checkoutEvent(id, userId, coins = 20) {
  return {
    id,
    type: "checkout.session.completed",
    livemode: false,
    data: {
      object: {
        id: `cs_${id}`,
        payment_intent: `pi_${id}`,
        status: "complete",
        mode: "payment",
        livemode: false,
        payment_status: "paid",
        currency: "usd",
        amount_total: depositChargeCents(coins * 100),
        metadata: { purpose: "TOKEN_PURCHASE", userId, tokens: String(coins) },
      },
    },
  };
}

function processed(db, eventId) {
  return !!db.prepare("SELECT 1 FROM stripe_events_processed WHERE event_id = ?").get(eventId);
}

let db;
beforeEach(async () => {
  db = new Database(":memory:");
  await runMigrations(db);
});
afterEach(() => {
  _setStripeClientForTest(null);
  try { db.close(); } catch { /* noop */ }
});

describe("P0: checkout mint is atomic with the buyer's credit", () => {
  it("a failed mint leaves the buyer uncredited and the event unprocessed; the retry books it once", async () => {
    const event = checkoutEvent("evt_mint_1", "buyer1");
    // Fulfillment requires the recorded creation row (exact session id).
    db.prepare("INSERT INTO coin_checkout_sessions (session_id, user_id, coins) VALUES ('cs_evt_mint_1', 'buyer1', 20)").run();
    _setStripeClientForTest(fakeStripe(event));
    const coinsBefore = getTreasuryState(db).total_coins;

    breakTreasury(db);
    const first = await handleWebhook(db, { rawBody: "{}", signature: "sig" });
    assert.equal(first.ok, false);
    assert.equal(first.error, "mint_failed");
    assert.equal(getBalance(db, "buyer1").balance, 0, "no coin without treasury backing");
    assert.equal(processed(db, event.id), false, "Stripe must be able to retry");
    assert.equal(getTreasuryState(db).total_coins, coinsBefore);

    healTreasury(db);
    const retry = await handleWebhook(db, { rawBody: "{}", signature: "sig" });
    assert.equal(retry.ok, true);
    const booked = getBalance(db, "buyer1").balance;
    assert.equal(booked, 20, "every coin credited on retry");
    assert.equal(getTreasuryState(db).total_coins, coinsBefore + 20);
    assert.equal(processed(db, event.id), true);

    const again = await handleWebhook(db, { rawBody: "{}", signature: "sig" });
    assert.equal(again.skipped, true);
    assert.equal(getBalance(db, "buyer1").balance, booked, "credited exactly once");
    assert.equal(getTreasuryState(db).total_coins, coinsBefore + 20, "minted exactly once");
  });
});

function seedPurchase(db, userId, coins, pi) {
  const r = executePurchase(db, {
    userId, amount: coins,
    metadata: { stripePaymentIntentId: pi, stripeSessionId: `cs_${pi}` },
    refId: `stripe_checkout:${pi}`,
  });
  assert.equal(r.ok, true);
  assert.equal(mintCoins(db, { amount: coins, userId, refId: `stripe_mint:${pi}`, usdAmount: coins }).ok, true);
}

describe("P0: clawback burn is atomic with the coin reversal", () => {
  it("a failed burn rolls the clawback back and reports ok:false", () => {
    seedPurchase(db, "buyer2", 50, "pi_claw_1");
    const coinsBefore = getTreasuryState(db).total_coins;
    const held = getBalance(db, "buyer2").balance;
    breakTreasury(db);
    const r = clawBackTokenPurchase(db, {
      paymentIntentId: "pi_claw_1", reason: "refund", fraction: 1, cashOutCents: 5000, sourceId: "ch_1",
    });
    assert.equal(r.ok, false);
    assert.equal(r.error, "burn_failed");
    assert.equal(getBalance(db, "buyer2").balance, held, "coin stays until the burn can land");
    assert.equal(getTreasuryState(db).total_coins, coinsBefore);

    healTreasury(db);
    const ok = clawBackTokenPurchase(db, {
      paymentIntentId: "pi_claw_1", reason: "refund", fraction: 1, cashOutCents: 5000, sourceId: "ch_1",
    });
    assert.notEqual(ok.ok, false);
    assert.equal(getBalance(db, "buyer2").balance, 0);
    assert.equal(getTreasuryState(db).total_coins, coinsBefore - 50);
  });
});

describe("P0: manual withdrawal processing burns the paid-out coin", () => {
  // Processing needs a payout rail (#3167); a test-mode key stands for one.
  let savedKey;
  before(() => { savedKey = process.env.STRIPE_SECRET_KEY; process.env.STRIPE_SECRET_KEY = "sk_test_payoutRailConfigured123"; });
  after(() => { if (savedKey === undefined) delete process.env.STRIPE_SECRET_KEY; else process.env.STRIPE_SECRET_KEY = savedKey; });

  function seedEarnedWithdrawal(db, userId, amount, net) {
    const ts = new Date(Date.now() - 30 * 86400_000).toISOString().replace("T", " ").replace("Z", "");
    db.prepare(`INSERT INTO economy_ledger (id, type, from_user_id, to_user_id, amount, fee, net, status, metadata_json, created_at)
                VALUES (?, 'ROYALTY_PAYOUT', '__PLATFORM__', ?, ?, 0, ?, 'complete', '{"role":"royalty"}', ?)`)
      .run(`roy_${userId}`, userId, amount, amount, ts);
    assert.equal(mintCoins(db, { amount, userId, refId: `seed:${userId}`, usdAmount: amount }).ok, true);
    db.prepare(`INSERT INTO economy_withdrawals (id, user_id, amount, fee, net, status)
                VALUES (?, ?, ?, ?, ?, 'approved')`).run(`wd_${userId}`, userId, amount, amount - net, net);
    return `wd_${userId}`;
  }

  it("processing burns wd.net from the treasury in the same transaction", () => {
    const id = seedEarnedWithdrawal(db, "creator1", 40, 39.2);
    const coinsBefore = getTreasuryState(db).total_coins;
    const r = processWithdrawal(db, { withdrawalId: id });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(Math.round((coinsBefore - getTreasuryState(db).total_coins) * 100) / 100, 39.2);
  });

  it("a failed burn leaves the withdrawal approved and the coin in the wallet", () => {
    const id = seedEarnedWithdrawal(db, "creator2", 40, 39.2);
    breakTreasury(db);
    const r = processWithdrawal(db, { withdrawalId: id });
    assert.equal(r.ok, false);
    assert.equal(db.prepare("SELECT status FROM economy_withdrawals WHERE id = ?").get(id).status, "approved");
    assert.equal(getBalance(db, "creator2").balance, 40);
  });
});

describe("P0: a Connect payout and its treasury burn are booked together", () => {
  function setupPayout(db, userId) {
    const ts = new Date(Date.now() - 30 * 86400_000).toISOString().replace("T", " ").replace("Z", "");
    db.prepare(`INSERT INTO economy_ledger (id, type, from_user_id, to_user_id, amount, fee, net, status, metadata_json, created_at)
                VALUES (?, 'ROYALTY_PAYOUT', '__PLATFORM__', ?, 40, 0, 40, 'complete', '{"role":"royalty"}', ?)`)
      .run(`roy_${userId}`, userId, ts);
    assert.equal(mintCoins(db, { amount: 40, userId, refId: `seed:${userId}`, usdAmount: 40 }).ok, true);
    db.prepare(`INSERT INTO stripe_connected_accounts (id, user_id, stripe_account_id, onboarding_complete)
                VALUES (?, ?, ?, 1)`).run(`sca_${userId}`, userId, `acct_${userId}`);
    db.prepare(`INSERT INTO economy_withdrawals (id, user_id, amount, fee, net, status)
                VALUES (?, ?, 40, 0.8, 39.2, 'approved')`).run(`wd_${userId}`, userId);
    const transfers = [];
    _setStripeClientForTest({
      transfers: { create: async (args) => { transfers.push(args); return { id: `tr_${userId}` }; } },
    });
    return { id: `wd_${userId}`, transfers };
  }

  it("a sent payout burns wd.net and completes the withdrawal", async () => {
    const { id, transfers } = setupPayout(db, "payee1");
    const coinsBefore = getTreasuryState(db).total_coins;
    const r = await processStripeWithdrawal(db, { withdrawalId: id });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(transfers.length, 1);
    assert.equal(Math.round((coinsBefore - getTreasuryState(db).total_coins) * 100) / 100, 39.2);
    assert.equal(db.prepare("SELECT status FROM economy_withdrawals WHERE id = ?").get(id).status, "complete");
  });

  it("a burn failure after the money left never re-opens the withdrawal for a second payout", async () => {
    const { id, transfers } = setupPayout(db, "payee2");
    breakTreasury(db);
    const r = await processStripeWithdrawal(db, { withdrawalId: id });
    assert.equal(r.ok, false);
    assert.equal(r.error, "payout_sent_not_booked");
    assert.equal(transfers.length, 1, "the creator was paid once");
    const status = db.prepare("SELECT status FROM economy_withdrawals WHERE id = ?").get(id).status;
    assert.notEqual(status, "approved", "an approved withdrawal could be paid out again");
    const reversed = db.prepare("SELECT COUNT(*) AS c FROM economy_ledger WHERE status = 'reversed'").get().c;
    assert.equal(reversed, 0, "the debit stands: the money really left");
  });
});
