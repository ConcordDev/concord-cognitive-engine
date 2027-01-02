/**
 * Payment hardening pins: webhook replay, unpaid sessions, wrong
 * amount/currency, refund after payout, double payout, money-off.
 * Money stays OFF in this file (no CONCORD_MONEY_LIVE): new checkout
 * must refuse, while settlement of an already-paid session and
 * withdrawal of already-earned funds are the standing carve-outs.
 */
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_hardening";
delete process.env.CONCORD_MONEY_LIVE;

const { runMigrations } = await import("../../migrate.js");
const {
  handleWebhook, processStripeWithdrawal, createCheckoutSession, _setStripeClientForTest,
} = await import("../../economy/stripe.js");
const { getBalance } = await import("../../economy/balances.js");
const { mintCoins, getTreasuryState } = await import("../../economy/coin-service.js");
const { recordTransactionBatch, generateTxId } = await import("../../economy/ledger.js");

let db;
let eventQueue;
let transferCalls;
let reversalCalls;

function fakeStripe() {
  return {
    webhooks: { constructEvent: () => eventQueue.shift() },
    paymentIntents: {
      retrieve: async () => ({ latest_charge: { balance_transaction: { net: 1910, fee: 90 } } }),
    },
    transfers: {
      create: async () => {
        transferCalls += 1;
        await new Promise((r) => setTimeout(r, 25));
        return { id: "tr_1" };
      },
      retrieve: async () => ({ id: "tr_shop", amount: 10000, amount_reversed: reversalCalls ? 10000 : 0, destination: "acct_shop" }),
      createReversal: async (_id, params) => { reversalCalls += 1; return { id: "trr_1", amount: params.amount }; },
    },
    charges: { retrieve: async () => null },
  };
}

function checkoutEvent(id, sessionId, overrides = {}) {
  return {
    id,
    type: overrides.type || "checkout.session.completed",
    livemode: false,
    data: {
      object: {
        id: sessionId,
        payment_intent: `pi_${sessionId}`,
        status: "complete",
        mode: "payment",
        livemode: false,
        payment_status: "paid",
        currency: "usd",
        amount_total: 2101, // $20 of coins: ceil((2000 + 10 + 30) / 0.971)
        metadata: { purpose: "TOKEN_PURCHASE", userId: "buyer", tokens: "20" },
        ...overrides.session,
      },
    },
  };
}

const deliver = (event) => { eventQueue.push(event); return handleWebhook(db, { rawBody: "{}", signature: "sig" }); };

// Settlement requires the session row we opened at checkout time.
const openSession = (sessionId, userId = "buyer", coins = 20) => {
  db.prepare("INSERT INTO coin_checkout_sessions (session_id, user_id, coins) VALUES (?, ?, ?)")
    .run(sessionId, userId, coins);
};

beforeEach(async () => {
  db = new Database(":memory:");
  db.pragma("foreign_keys = OFF");
  await runMigrations(db);
  eventQueue = [];
  transferCalls = 0;
  reversalCalls = 0;
  _setStripeClientForTest(fakeStripe());
});
afterEach(() => {
  _setStripeClientForTest(null);
  try { db.close(); } catch { /* noop */ }
});

describe("checkout settlement refuses non-payment", () => {
  it("unpaid completed session credits nothing; async success later credits once", async () => {
    openSession("cs_u");
    await deliver(checkoutEvent("evt_u1", "cs_u", { session: { payment_status: "unpaid" } }));
    assert.equal(getBalance(db, "buyer").balance, 0);
    await deliver(checkoutEvent("evt_u2", "cs_u", { type: "checkout.session.async_payment_succeeded" }));
    assert.ok(getBalance(db, "buyer").balance > 0);
    const booked = getBalance(db, "buyer").balance;
    await deliver(checkoutEvent("evt_u3", "cs_u"));
    assert.equal(getBalance(db, "buyer").balance, booked, "replay under a new event id credits once");
  });

  it("wrong currency, underpayment, and malformed token counts credit nothing", async () => {
    await deliver(checkoutEvent("evt_c1", "cs_eur", { session: { currency: "eur" } }));
    await deliver(checkoutEvent("evt_c2", "cs_low", { session: { amount_total: 2100 } }));
    await deliver(checkoutEvent("evt_c3", "cs_bad", {
      session: { metadata: { purpose: "TOKEN_PURCHASE", userId: "buyer", tokens: "20abc" } },
    }));
    assert.equal(getBalance(db, "buyer").balance, 0);
    assert.equal(getTreasuryState(db).total_coins, 0);
  });

  it("metadata disagreeing with the session record we opened credits nothing", async () => {
    db.prepare("INSERT INTO coin_checkout_sessions (session_id, user_id, coins) VALUES ('cs_row', 'someone_else', 20)").run();
    await deliver(checkoutEvent("evt_r1", "cs_row"));
    assert.equal(getBalance(db, "buyer").balance, 0);
  });

  it("missing payment fields credit nothing (absent is not paid/usd/full)", async () => {
    const cases = [
      ["cs_nopi", { payment_intent: undefined }],
      ["cs_emptypi", { payment_intent: "" }],
      ["cs_nostatus", { status: undefined }],
      ["cs_openstatus", { status: "open" }],
      ["cs_nomode", { mode: undefined }],
      ["cs_submode", { mode: "subscription" }],
      ["cs_nolive", { livemode: undefined }],
      ["cs_strlive", { livemode: "false" }],
      ["cs_nops", { payment_status: undefined }],
      ["cs_nocur", { currency: undefined }],
      ["cs_noamt", { amount_total: undefined }],
      ["cs_stramt", { amount_total: "2101" }],
      ["cs_fracamt", { amount_total: 2101.5 }],
    ];
    for (const [sessionId, session] of cases) {
      openSession(sessionId);
      await deliver(checkoutEvent(`evt_${sessionId}`, sessionId, { session }));
    }
    assert.equal(getBalance(db, "buyer").balance, 0);
    assert.equal(getTreasuryState(db).total_coins, 0);
  });

  it("a session we never opened credits nothing, however complete it looks", async () => {
    await deliver(checkoutEvent("evt_norow", "cs_never_opened"));
    assert.equal(getBalance(db, "buyer").balance, 0);
    assert.equal(getTreasuryState(db).total_coins, 0);
  });

  it("a connected-account event does not settle a platform token purchase", async () => {
    openSession("cs_acct");
    const event = checkoutEvent("evt_acct", "cs_acct");
    event.account = "acct_someone";
    await deliver(event);
    assert.equal(getBalance(db, "buyer").balance, 0);
    assert.equal(getTreasuryState(db).total_coins, 0);
  });

  it("event livemode absent or disagreeing with the session credits nothing", async () => {
    openSession("cs_evt_nolive");
    const absent = checkoutEvent("evt_nolive", "cs_evt_nolive");
    delete absent.livemode;
    await deliver(absent);
    openSession("cs_evt_mixlive");
    const mixed = checkoutEvent("evt_mixlive", "cs_evt_mixlive");
    mixed.livemode = true;
    await deliver(mixed);
    assert.equal(getBalance(db, "buyer").balance, 0);
    assert.equal(getTreasuryState(db).total_coins, 0);
  });

  it("replay of a settled session under a new event id mints and credits once", async () => {
    openSession("cs_p");
    await deliver(checkoutEvent("evt_p1", "cs_p"));
    const booked = getBalance(db, "buyer").balance;
    const coins = getTreasuryState(db).total_coins;
    await deliver(checkoutEvent("evt_p2", "cs_p"));
    assert.equal(getBalance(db, "buyer").balance, booked);
    assert.equal(getTreasuryState(db).total_coins, coins);
  });
});

describe("refund after payout", () => {
  it("destination-charge refund reverses the transfer once, replay included", async () => {
    const refund = (id) => ({
      id, type: "charge.refunded",
      data: { object: { id: "ch_1", amount: 10000, amount_refunded: 10000, payment_intent: "pi_shop", transfer: "tr_shop", metadata: {} } },
    });
    await deliver(refund("evt_ref1"));
    assert.equal(reversalCalls, 1);
    await deliver(refund("evt_ref2")); // same cumulative refund, new event id
    assert.equal(reversalCalls, 1, "cumulative target already reversed");
  });
});

describe("double payout", () => {
  it("concurrent processStripeWithdrawal pays once", async () => {
    // Earned, settled seller credit 15 days ago; treasury-backed.
    recordTransactionBatch(db, [{
      id: generateTxId(), type: "MARKETPLACE_PURCHASE", from: null, to: "creator",
      amount: 100, fee: 0, net: 100, status: "complete", metadata: { role: "credit" },
    }]);
    db.prepare("UPDATE economy_ledger SET created_at = datetime('now', '-15 days')").run();
    assert.equal(mintCoins(db, { amount: 100, usdAmount: 100, userId: "creator", refId: "m:wd_hard", internalCarveout: "paid_checkout_settlement" }).ok, true);
    db.prepare("INSERT INTO economy_withdrawals (id, user_id, amount, fee, net, status) VALUES ('wd_hard', 'creator', 50, 0.5, 49.5, 'approved')").run();
    db.prepare(`INSERT INTO stripe_connected_accounts (id, user_id, stripe_account_id, onboarding_complete)
                VALUES ('sa_1', 'creator', 'acct_creator', 1)`).run();

    const prevLive = process.env.CONCORD_MONEY_LIVE;
    const prevCashout = process.env.CONCORD_CASHOUT_LIVE;
    process.env.CONCORD_MONEY_LIVE = "1";
    process.env.CONCORD_CASHOUT_LIVE = "1";
    let a, b;
    try {
      [a, b] = await Promise.all([
        processStripeWithdrawal(db, { withdrawalId: "wd_hard" }),
        processStripeWithdrawal(db, { withdrawalId: "wd_hard" }),
      ]);
    } finally {
      if (prevLive === undefined) delete process.env.CONCORD_MONEY_LIVE;
      else process.env.CONCORD_MONEY_LIVE = prevLive;
      if (prevCashout === undefined) delete process.env.CONCORD_CASHOUT_LIVE;
      else process.env.CONCORD_CASHOUT_LIVE = prevCashout;
    }
    assert.equal([a, b].filter((r) => r.ok).length, 1, JSON.stringify([a, b]));
    assert.equal(transferCalls, 1, "exactly one Stripe transfer");
    assert.equal(db.prepare("SELECT status FROM economy_withdrawals WHERE id = 'wd_hard'").get().status, "complete");
    assert.equal(getBalance(db, "creator").balance, 50, "debited once");
  });
});

describe("money off", () => {
  it("new checkout refuses before Stripe while money is off", async () => {
    const r = await createCheckoutSession(db, { userId: "buyer", tokens: 20 });
    assert.equal(r.ok, false);
    assert.equal(r.error, "money_off");
  });
});
