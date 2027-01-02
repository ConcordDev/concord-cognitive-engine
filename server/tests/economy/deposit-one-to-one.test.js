/**
 * Coin deposits are 1:1. The buyer gets every coin they asked for, the card
 * pays processing and a small service fee on top, and the cash that lands is
 * never less than the coins it backs.
 *
 * Run: node --test server/tests/economy/deposit-one-to-one.test.js
 */

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

process.env.CONCORD_MONEY_LIVE = "1";
process.env.CONCORD_DEPOSITS_LIVE = "1";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_deposit_one_to_one";

const { runMigrations } = await import("../../migrate.js");
const { createCheckoutSession, handleWebhook, _setStripeClientForTest } = await import("../../economy/stripe.js");
const { depositChargeCents } = await import("../../economy/policy-registry.js");
const { estimateStripeFeeCents } = await import("../../lib/stripe.js");
const { getBalance } = await import("../../economy/balances.js");
const { getTreasuryState } = await import("../../economy/coin-service.js");
const { PLATFORM_ACCOUNT_ID } = await import("../../economy/fees.js");
const { runTreasuryReconciliation } = await import("../../economy/treasury-reconciliation.js");

let db;
let sent;
let n = 0;

/** A Stripe stand-in: opens the session it is asked for, then settles it. */
function stripeWith(event, feeCents) {
  return {
    checkout: { sessions: { create: async (body) => { sent = body; return { id: `cs_${++n}`, url: "https://checkout.test" }; } } },
    webhooks: { constructEvent: () => event },
    paymentIntents: {
      retrieve: async () => {
        const amount = event.data.object.amount_total;
        const fee = feeCents ?? estimateStripeFeeCents(amount);
        return { latest_charge: { balance_transaction: { net: amount - fee, fee } } };
      },
    },
  };
}

const lineTotal = () => sent.line_items.reduce((sum, l) => sum + l.price_data.unit_amount * l.quantity, 0);

async function deposit(userId, coins, { amountTotal, feeCents } = {}) {
  _setStripeClientForTest(stripeWith(null));
  const opened = await createCheckoutSession(db, { userId, tokens: coins });
  assert.equal(opened.ok, true, opened.error);
  const event = {
    id: `evt_${opened.sessionId}`, type: "checkout.session.completed", livemode: false,
    data: { object: {
      id: opened.sessionId, payment_intent: `pi_${opened.sessionId}`, status: "complete", mode: "payment",
      livemode: false, payment_status: "paid", currency: "usd",
      amount_total: amountTotal ?? lineTotal(), metadata: sent.metadata,
    } },
  };
  _setStripeClientForTest(stripeWith(event, feeCents));
  return handleWebhook(db, { rawBody: "{}", signature: "sig" });
}

beforeEach(async () => { db = new Database(":memory:"); await runMigrations(db); });
afterEach(() => { _setStripeClientForTest(null); db.close(); });

describe("the card price", () => {
  it("is ceil((coins + 10¢ + 30¢) / 0.971)", () => {
    assert.equal(depositChargeCents(500), 557);
    assert.equal(depositChargeCents(1000), 1072);
    assert.equal(depositChargeCents(10000), 10340);
    assert.equal(depositChargeCents(200000), 206015);
  });

  it("leaves at least the coins' value after standard card costs, at every amount sold", () => {
    for (let coins = 5; coins <= 2000; coins++) {
      const charge = depositChargeCents(coins * 100);
      assert.ok(charge - estimateStripeFeeCents(charge) >= coins * 100, `${coins} coins`);
    }
  });

  it("refuses an amount that is not whole cents", () => {
    for (const bad of [0, -5, 1.5, NaN, null, "x"]) assert.throws(() => depositChargeCents(bad), /invalid_amount/);
  });
});

describe("checkout", () => {
  it("shows the coins at $1 each and one fee line", async () => {
    await deposit("buyer", 100);
    assert.equal(sent.line_items.length, 2);
    assert.equal(sent.line_items[0].price_data.unit_amount, 10000);
    assert.equal(sent.line_items[1].price_data.product_data.name, "Card processing & service fee");
    assert.equal(sent.line_items[1].price_data.unit_amount, 340);
  });
});

describe("settlement", () => {
  it("credits every coin, takes nothing from them, and keeps the reserve at or above 100%", async () => {
    let held = 0;
    for (const coins of [5, 7, 10, 33, 100, 499, 1000]) {
      const r = await deposit(`buyer${coins}`, coins);
      assert.equal(r.ok, true, r.error);
      assert.equal(getBalance(db, `buyer${coins}`).balance, coins);
      held += coins;
      const t = getTreasuryState(db);
      assert.equal(t.total_coins, held, "coins minted match the coins held");
      assert.ok(t.total_usd >= t.total_coins, `coverage ${t.total_usd / t.total_coins} after ${coins}`);
    }
    assert.equal(getBalance(db, PLATFORM_ACCOUNT_ID).balance, 0);
    assert.equal(runTreasuryReconciliation(db).reconciliation.drifts.coins, 0);
  });

  it("mints nothing when the card paid less, or more, than the stated price", async () => {
    for (const amountTotal of [10000, 10339, 10341]) {
      await deposit(`short${amountTotal}`, 100, { amountTotal });
      assert.equal(getBalance(db, `short${amountTotal}`).balance, 0);
    }
    assert.equal(getTreasuryState(db).total_coins, 0);
  });

  it("flags a card that cost more than the standard rate, and the buyer still gets every coin", async () => {
    db.prepare("INSERT INTO users (id, username, email, password_hash, role, scopes, created_at) VALUES ('abroad', 'abroad', 'abroad@example.com', 'x', 'member', '[]', datetime('now'))").run();
    await deposit("abroad", 100, { feeCents: 485 });
    assert.equal(getBalance(db, "abroad").balance, 100);
    const row = db.prepare("SELECT json_extract(details, '$.amount') AS amount FROM audit_log WHERE action = 'deposit_reserve_shortfall'").get();
    assert.equal(row.amount, 1.45);
  });
});
