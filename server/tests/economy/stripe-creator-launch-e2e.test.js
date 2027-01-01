/**
 * Creator-launch Stripe harness (PR2): end-to-end over the real economy
 * modules with a mocked Stripe client and REAL webhook signature
 * verification (the stripe SDK's own constructEvent / test-header signer,
 * test secret only — no live keys, no network).
 *
 * Covers: checkout creation, signed webhook fulfillment, forged/tampered
 * signatures, replay (same event id AND same session under a new event id),
 * amount/currency/account/session mismatch, unpaid-then-async settlement,
 * payment failure, full refund clawback, Connect onboarding state, payout
 * race (two processors, one debit), entitlement grant idempotency and
 * cross-account isolation, and the money-off gate staying off.
 *
 * Run: node --test server/tests/economy/stripe-creator-launch-e2e.test.js
 */

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import Stripe from "stripe";

process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_fixture_creator_launch";
delete process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
// Settlement subject: opt in explicitly. Money-off refusal pins toggle it off.
process.env.CONCORD_MONEY_LIVE = "1";

const { runMigrations } = await import("../../migrate.js");
const {
  createCheckoutSession, handleWebhook, createConnectOnboarding,
  processStripeWithdrawal, _setStripeClientForTest,
} = await import("../../economy/stripe.js");
const { getBalance } = await import("../../economy/balances.js");
const { getTreasuryState, mintCoins } = await import("../../economy/coin-service.js");
const { assertPaidPurchaseAllowed, moneyLive } = await import("../../economy/money-gate.js");
const { grantMediaEntitlement } = await import("../../lib/media-dtu.js");
const { processWithdrawal } = await import("../../economy/withdrawals.js");

// Local crypto only: constructEvent verifies the HMAC, generateTestHeaderString
// signs exactly as Stripe would. The key is a fixture, never sent anywhere.
const sdk = new Stripe("sk_test_fixture_local_only");
const SECRET = process.env.STRIPE_WEBHOOK_SECRET;

function signed(event, secret = SECRET) {
  const rawBody = JSON.stringify(event);
  const signature = sdk.webhooks.generateTestHeaderString({ payload: rawBody, secret });
  return { rawBody, signature };
}

let db;
let calls;
beforeEach(async () => {
  db = new Database(":memory:");
  db.pragma("foreign_keys = OFF");
  await runMigrations(db);
  calls = { sessions: [], transfers: [], accounts: [], links: [] };
  _setStripeClientForTest({
    webhooks: { constructEvent: (raw, sig, secret) => sdk.webhooks.constructEvent(raw, sig, secret) },
    checkout: {
      sessions: {
        create: async (params, opts) => {
          calls.sessions.push({ params, opts });
          return { id: `cs_e2e_${calls.sessions.length}`, url: "https://checkout.stripe.test/pay" };
        },
      },
    },
    paymentIntents: {
      retrieve: async () => ({ latest_charge: { balance_transaction: { net: 1912, fee: 88 } } }),
    },
    accounts: {
      create: async (params) => { calls.accounts.push(params); return { id: "acct_e2e_1" }; },
      retrieve: async () => ({ id: "acct_e2e_1", details_submitted: true, payouts_enabled: true }),
    },
    accountLinks: {
      create: async (params) => { calls.links.push(params); return { url: "https://connect.stripe.test/onboard" }; },
    },
    transfers: {
      create: async (params, opts) => {
        calls.transfers.push({ params, opts });
        return { id: `tr_e2e_${calls.transfers.length}` };
      },
    },
  });
});
afterEach(() => {
  _setStripeClientForTest(null);
  try { db.close(); } catch { /* noop */ }
});

function checkoutEvent(id, session = {}, eventPatch = {}) {
  return {
    id,
    type: "checkout.session.completed",
    livemode: false,
    ...eventPatch,
    data: {
      object: {
        id: "cs_e2e_1",
        payment_intent: "pi_e2e_1",
        status: "complete",
        mode: "payment",
        livemode: false,
        payment_status: "paid",
        currency: "usd",
        amount_total: 2101, // $20 of coins: ceil((2000 + 10 + 30) / 0.971)
        metadata: { purpose: "TOKEN_PURCHASE", userId: "buyer1", tokens: "20", source: "web" },
        ...session,
      },
    },
  };
}

function refusalAudits() {
  return db.prepare(
    "SELECT details FROM audit_log WHERE action = 'token_purchase_refused'",
  ).all().map((r) => JSON.parse(r.details));
}

async function buyTwenty() {
  const created = await createCheckoutSession(db, { userId: "buyer1", tokens: 20 });
  assert.equal(created.ok, true, JSON.stringify(created));
  const r = await handleWebhook(db, signed(checkoutEvent("evt_e2e_buy")));
  assert.equal(r.ok, true, JSON.stringify(r));
  return created;
}

describe("checkout creation (mocked Stripe)", () => {
  it("prices 1 CC = $1 in USD, records the session, returns to a real page", async () => {
    const r = await createCheckoutSession(db, { userId: "buyer1", tokens: 20 });
    assert.equal(r.ok, true);
    const { params, opts } = calls.sessions[0];
    assert.equal(params.line_items[0].price_data.unit_amount, 2000);
    assert.equal(params.line_items[0].price_data.currency, "usd");
    assert.equal(params.line_items[1].price_data.unit_amount, 101);
    assert.equal(params.line_items[1].price_data.currency, "usd");
    assert.equal(params.metadata.userId, "buyer1");
    assert.ok(opts.idempotencyKey, "idempotency key rides the request options");
    assert.match(params.success_url, /\/lenses\/billing\?success=true/);
    assert.match(params.cancel_url, /\/lenses\/billing\?canceled=true/);
    const row = db.prepare("SELECT * FROM coin_checkout_sessions WHERE session_id = ?").get(r.sessionId);
    assert.deepEqual([row.user_id, row.coins, row.status], ["buyer1", 20, "open"]);
  });

  it("a Stripe failure creates no session row and credits nothing", async () => {
    _setStripeClientForTest({
      checkout: { sessions: { create: async () => { throw new Error("stripe_down"); } } },
    });
    const r = await createCheckoutSession(db, { userId: "buyer1", tokens: 20 });
    assert.equal(r.ok, false);
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM coin_checkout_sessions").get().c, 0);
    assert.equal(getBalance(db, "buyer1").balance, 0);
  });
});

describe("webhook fulfillment + signature verification", () => {
  it("a correctly signed paid session credits once and mints backing", async () => {
    await buyTwenty();
    const bal = getBalance(db, "buyer1").balance;
    assert.ok(bal > 0 && bal <= 20, `credited net of purchase fee, got ${bal}`);
    assert.equal(getTreasuryState(db).total_coins, 20);
  });

  it("a forged signature (wrong secret) credits nothing", async () => {
    await createCheckoutSession(db, { userId: "buyer1", tokens: 20 });
    const r = await handleWebhook(db, signed(checkoutEvent("evt_forged"), "whsec_attacker_controlled"));
    assert.equal(r.ok, false);
    assert.equal(r.error, "webhook_signature_invalid");
    assert.equal(getBalance(db, "buyer1").balance, 0);
  });

  it("a tampered body under a valid signature credits nothing", async () => {
    await createCheckoutSession(db, { userId: "buyer1", tokens: 20 });
    const { signature } = signed(checkoutEvent("evt_tamper"));
    const evil = checkoutEvent("evt_tamper", {
      metadata: { purpose: "TOKEN_PURCHASE", userId: "attacker", tokens: "2000" },
      amount_total: 200000,
    });
    const r = await handleWebhook(db, { rawBody: JSON.stringify(evil), signature });
    assert.equal(r.ok, false);
    assert.equal(r.error, "webhook_signature_invalid");
    assert.equal(getBalance(db, "attacker").balance, 0);
    assert.equal(getBalance(db, "buyer1").balance, 0);
  });

  it("replay of the same event is skipped; the same session under a NEW event id does not double-credit", async () => {
    await buyTwenty();
    const bal = getBalance(db, "buyer1").balance;
    const same = await handleWebhook(db, signed(checkoutEvent("evt_e2e_buy")));
    assert.equal(same.skipped, true);
    const newId = await handleWebhook(db, signed(checkoutEvent("evt_e2e_buy_again")));
    assert.equal(newId.ok, true, JSON.stringify(newId));
    assert.equal(getBalance(db, "buyer1").balance, bal, "one session, one credit");
    assert.equal(getTreasuryState(db).total_coins, 20, "one session, one mint");
  });
});

describe("mismatch refusals — metadata is never trusted alone", () => {
  const cases = [
    ["underpaid amount_total", { amount_total: 500 }],
    ["paid for the coins but not the card fee", { amount_total: 2000 }],
    ["missing amount_total", { amount_total: undefined }],
    ["wrong currency", { currency: "eur" }],
    ["missing currency", { currency: undefined }],
    ["missing payment_status", { payment_status: undefined }],
    ["overpaid amount_total by one cent", { amount_total: 2102 }],
    ["overpaid amount_total 100x", { amount_total: 210100 }],
    ["tokens not a strict integer", { metadata: { purpose: "TOKEN_PURCHASE", userId: "buyer1", tokens: "20abc" } }],
    ["tokens below the $5 minimum", { metadata: { purpose: "TOKEN_PURCHASE", userId: "buyer1", tokens: "3" }, amount_total: 351 }],
    ["cross-account: recorded session belongs to someone else",
      { metadata: { purpose: "TOKEN_PURCHASE", userId: "attacker", tokens: "20" } }],
    ["recorded session coins disagree with metadata",
      { metadata: { purpose: "TOKEN_PURCHASE", userId: "buyer1", tokens: "25" }, amount_total: 2616 }],
    ["session not complete", { status: "open" }],
    ["missing session status", { status: undefined }],
    ["session mode not payment", { mode: "subscription" }],
    ["missing session mode", { mode: undefined }],
    ["session livemode true against a test event", { livemode: true }],
    ["missing session livemode", { livemode: undefined }],
  ];
  for (const [name, patch] of cases) {
    it(name, async () => {
      await createCheckoutSession(db, { userId: "buyer1", tokens: 20 });
      const r = await handleWebhook(db, signed(checkoutEvent(`evt_mismatch_${name}`, patch)));
      // The webhook is acknowledged (a refusal is not retried into a
      // credit), but nothing settles: zero credit, zero mint, one audit.
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal(getBalance(db, "buyer1").balance, 0);
      assert.equal(getBalance(db, "attacker").balance, 0);
      assert.equal(getTreasuryState(db).total_coins, 0);
      const audits = refusalAudits();
      assert.equal(audits.length, 1, "mismatch is audited for the operator");
      assert.ok(audits[0].error, "audit names the refusal reason");
    });
  }

  it("event livemode disagreeing with the session credits nothing and audits", async () => {
    await createCheckoutSession(db, { userId: "buyer1", tokens: 20 });
    const r = await handleWebhook(db, signed(checkoutEvent("evt_livemode_split", {}, { livemode: true })));
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(getBalance(db, "buyer1").balance, 0);
    assert.equal(getTreasuryState(db).total_coins, 0);
    const audits = refusalAudits();
    assert.equal(audits.length, 1);
    assert.equal(audits[0].error, "livemode_mismatch");
  });

  it("an expired recorded session cannot fulfill", async () => {
    await createCheckoutSession(db, { userId: "buyer1", tokens: 20 });
    db.prepare("UPDATE coin_checkout_sessions SET status = 'expired' WHERE session_id = 'cs_e2e_1'").run();
    const r = await handleWebhook(db, signed(checkoutEvent("evt_expired_session")));
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(getBalance(db, "buyer1").balance, 0);
    assert.equal(getTreasuryState(db).total_coins, 0);
    assert.equal(refusalAudits().length, 1);
  });

  it("the total checkout asked for is the total that fulfills", async () => {
    await createCheckoutSession(db, { userId: "buyer1", tokens: 20 });
    const asked = calls.sessions[0].params.line_items.reduce((sum, l) => sum + l.price_data.unit_amount * l.quantity, 0);
    assert.equal(asked, 2101);
    const r = await handleWebhook(db, signed(checkoutEvent("evt_exact_amount", { amount_total: asked })));
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(getTreasuryState(db).total_coins, 20);
  });

  it("an unrecorded session never fulfills, even paid exact in USD", async () => {
    const r = await handleWebhook(db, signed(checkoutEvent("evt_unrecorded", { id: "cs_never_recorded" })));
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(getBalance(db, "buyer1").balance, 0);
    assert.equal(getTreasuryState(db).total_coins, 0);
    const audits = refusalAudits();
    assert.equal(audits.length, 1);
    assert.equal(audits[0].error, "session_record_missing");
  });
});

describe("async payment + failure handling", () => {
  it("completed-but-unpaid credits nothing; async success then fulfills once", async () => {
    await createCheckoutSession(db, { userId: "buyer1", tokens: 20 });
    const unpaid = await handleWebhook(db, signed(checkoutEvent("evt_async_1", { payment_status: "unpaid" })));
    assert.equal(unpaid.ok, true);
    assert.equal(getBalance(db, "buyer1").balance, 0, "no coin before the money lands");
    assert.equal(getTreasuryState(db).total_coins, 0);
    assert.equal(refusalAudits().length, 1, "the unpaid completion is audited, not settled");

    const ev = checkoutEvent("evt_async_2");
    ev.type = "checkout.session.async_payment_succeeded";
    const paid = await handleWebhook(db, signed(ev));
    assert.equal(paid.ok, true, JSON.stringify(paid));
    const bal = getBalance(db, "buyer1").balance;
    assert.ok(bal > 0);

    const again = checkoutEvent("evt_async_3");
    again.type = "checkout.session.async_payment_succeeded";
    await handleWebhook(db, signed(again));
    assert.equal(getBalance(db, "buyer1").balance, bal, "async replay does not double-credit");
  });

  it("async_payment_succeeded that is not paid is a mismatch, not a fulfillment", async () => {
    await createCheckoutSession(db, { userId: "buyer1", tokens: 20 });
    const ev = checkoutEvent("evt_async_unpaid", { payment_status: "unpaid" });
    ev.type = "checkout.session.async_payment_succeeded";
    const r = await handleWebhook(db, signed(ev));
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(getBalance(db, "buyer1").balance, 0);
    assert.equal(getTreasuryState(db).total_coins, 0);
    const audits = refusalAudits();
    assert.equal(audits.length, 1);
    assert.equal(audits[0].error, "session_unpaid");
  });

  it("async failure and payment_intent failure audit without crediting", async () => {
    await createCheckoutSession(db, { userId: "buyer1", tokens: 20 });
    const ev = checkoutEvent("evt_async_fail");
    ev.type = "checkout.session.async_payment_failed";
    assert.equal((await handleWebhook(db, signed(ev))).ok, true);
    const piFail = {
      id: "evt_pi_fail", type: "payment_intent.payment_failed",
      data: { object: { id: "pi_e2e_1", amount: 2000, metadata: { userId: "buyer1" },
        last_payment_error: { message: "card declined", code: "card_declined" } } },
    };
    assert.equal((await handleWebhook(db, signed(piFail))).ok, true);
    assert.equal(getBalance(db, "buyer1").balance, 0);
    const actions = db.prepare(
      "SELECT action FROM audit_log WHERE action IN ('checkout_async_payment_failed','payment_intent_failed') ORDER BY action",
    ).all().map((r) => r.action);
    assert.deepEqual(actions, ["checkout_async_payment_failed", "payment_intent_failed"]);
  });
});

describe("refund handling", () => {
  it("a full charge refund claws the coin back; re-delivery takes nothing more", async () => {
    // Other buyers' cash backs the treasury so the refund burn can land
    // (Stripe keeps its fee on a refund; one purchase can't cover itself).
    assert.equal(mintCoins(db, { amount: 100, usdAmount: 100, userId: "bystander", refId: "seed:bystander" }).ok, true);
    await buyTwenty();
    assert.ok(getBalance(db, "buyer1").balance > 0);
    const refund = (id) => ({
      id, type: "charge.refunded",
      data: { object: { id: "ch_e2e_1", payment_intent: "pi_e2e_1", amount: 2000, amount_refunded: 2000 } },
    });
    assert.equal((await handleWebhook(db, signed(refund("evt_refund_1")))).ok, true);
    assert.equal(getBalance(db, "buyer1").balance, 0, "refunded coin is gone");
    assert.equal((await handleWebhook(db, signed(refund("evt_refund_2")))).ok, true);
    assert.equal(getBalance(db, "buyer1").balance, 0, "cumulative refund is not taken twice");
  });
});

describe("Connect onboarding + payout race", () => {
  it("onboarding creates the account, returns to a real page, and account.updated flips readiness", async () => {
    const r = await createConnectOnboarding(db, { userId: "creator1" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.match(calls.links[0].return_url, /\/lenses\/billing\?connect_return=true/);
    assert.match(calls.links[0].refresh_url, /\/lenses\/billing\?connect_refresh=true/);
    let row = db.prepare("SELECT onboarding_complete FROM stripe_connected_accounts WHERE user_id = 'creator1'").get();
    assert.equal(row.onboarding_complete, 0);

    const ev = {
      id: "evt_acct_1", type: "account.updated", account: "acct_e2e_1",
      data: { object: { id: "acct_e2e_1", details_submitted: true, payouts_enabled: true } },
    };
    assert.equal((await handleWebhook(db, signed(ev))).ok, true);
    row = db.prepare("SELECT onboarding_complete FROM stripe_connected_accounts WHERE user_id = 'creator1'").get();
    assert.equal(row.onboarding_complete, 1);

    // Unknown account: ignored, nobody else's readiness changes.
    const alien = { ...ev, id: "evt_acct_2", account: "acct_someone_else",
      data: { object: { id: "acct_someone_else", details_submitted: false, payouts_enabled: false } } };
    assert.equal((await handleWebhook(db, signed(alien))).ok, true);
    row = db.prepare("SELECT onboarding_complete FROM stripe_connected_accounts WHERE user_id = 'creator1'").get();
    assert.equal(row.onboarding_complete, 1);
  });

  function seedEarnedWithdrawal(userId, { onboardingComplete = 0 } = {}) {
    const ts = new Date(Date.now() - 30 * 86400_000).toISOString().replace("T", " ").replace("Z", "");
    db.prepare(`INSERT INTO economy_ledger (id, type, from_user_id, to_user_id, amount, fee, net, status, metadata_json, created_at)
                VALUES (?, 'ROYALTY_PAYOUT', '__PLATFORM__', ?, 40, 0, 40, 'complete', '{"role":"royalty"}', ?)`)
      .run(`roy_${userId}`, userId, ts);
    assert.equal(mintCoins(db, { amount: 40, userId, refId: `seed:${userId}`, usdAmount: 40 }).ok, true);
    db.prepare(`INSERT INTO stripe_connected_accounts (id, user_id, stripe_account_id, onboarding_complete)
                VALUES (?, ?, ?, ?)`).run(`sca_${userId}`, userId, "acct_e2e_1", onboardingComplete);
    db.prepare(`INSERT INTO economy_withdrawals (id, user_id, amount, fee, net, status)
                VALUES (?, ?, 40, 0.8, 39.2, 'approved')`).run(`wd_${userId}`, userId);
    return `wd_${userId}`;
  }

  it("two concurrent payout processors debit once and transfer once", async () => {
    // onboarding_complete = 0 forces both processors through the async
    // refreshConnectStatus await between the status check and the debit —
    // the exact interleaving that used to double-debit.
    const id = seedEarnedWithdrawal("creator2", { onboardingComplete: 0 });
    const [a, b] = await Promise.all([
      processStripeWithdrawal(db, { withdrawalId: id }),
      processStripeWithdrawal(db, { withdrawalId: id }),
    ]);
    const oks = [a, b].filter((r) => r.ok);
    assert.equal(oks.length, 1, JSON.stringify([a, b]));
    assert.equal(calls.transfers.length, 1, "one Stripe transfer");
    assert.equal(calls.transfers[0].opts.idempotencyKey, `withdrawal_payout:${id}`);
    // Append-only settlement: the pending debit original is never
    // rewritten; exactly one complete copy carries the balance effect,
    // linked back to the original it supersedes.
    const debitRows = db.prepare(
      "SELECT status, metadata_json FROM economy_ledger WHERE type = 'WITHDRAWAL' AND json_extract(metadata_json, '$.withdrawalId') = ? ORDER BY created_at, id",
    ).all(id);
    const completeDebits = debitRows.filter((r) => r.status === "complete");
    assert.equal(completeDebits.length, 1, "one complete ledger debit");
    assert.ok(debitRows.some((r) => r.status !== "complete" && r.status !== "reversed"),
      "the pending original remains as history");
    assert.ok(JSON.parse(completeDebits[0].metadata_json).supersedesPendingTxId,
      "the complete copy names the pending row it supersedes");
    assert.equal(getBalance(db, "creator2").balance, 0);
    assert.equal(db.prepare("SELECT status FROM economy_withdrawals WHERE id = ?").get(id).status, "complete");
  });

  it("a payout for a creator who never onboarded is refused, coin untouched", async () => {
    const ts = new Date(Date.now() - 30 * 86400_000).toISOString().replace("T", " ").replace("Z", "");
    db.prepare(`INSERT INTO economy_ledger (id, type, from_user_id, to_user_id, amount, fee, net, status, metadata_json, created_at)
                VALUES ('roy_c3', 'ROYALTY_PAYOUT', '__PLATFORM__', 'creator3', 40, 0, 40, 'complete', '{"role":"royalty"}', ?)`)
      .run(ts);
    mintCoins(db, { amount: 40, userId: "creator3", refId: "seed:creator3", usdAmount: 40 });
    db.prepare(`INSERT INTO economy_withdrawals (id, user_id, amount, fee, net, status)
                VALUES ('wd_creator3', 'creator3', 40, 0.8, 39.2, 'approved')`).run();
    const r = await processStripeWithdrawal(db, { withdrawalId: "wd_creator3" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "stripe_connect_not_complete");
    assert.equal(getBalance(db, "creator3").balance, 40);
    assert.equal(calls.transfers.length, 0);
  });
});

describe("entitlement grant + money-off gate", () => {
  it("granting a buyer twice entitles once; another account is not entitled", () => {
    const STATE = { _media: { mediaDTUs: new Map([["media_album_1", { id: "media_album_1", licensedUserIds: [] }]]) } };
    assert.equal(grantMediaEntitlement(STATE, "media_album_1", "buyer1").ok, true);
    assert.equal(grantMediaEntitlement(STATE, "media_album_1", "buyer1").ok, true);
    const licensed = STATE._media.mediaDTUs.get("media_album_1").licensedUserIds;
    assert.deepEqual(licensed, ["buyer1"], "idempotent, and buyer-only");
    assert.equal(grantMediaEntitlement(STATE, "media_missing", "buyer1").ok, false);
    assert.equal(grantMediaEntitlement(STATE, "media_album_1", null).ok, false);
  });

  it("money stays off by default: paid purchases refuse, price-0 works", () => {
    assert.equal(moneyLive({}), false);
    assert.equal(moneyLive({ CONCORD_MONEY_LIVE: "true" }), false);
    const paid = assertPaidPurchaseAllowed(10, {});
    assert.equal(paid.ok, false);
    assert.equal(paid.error, "money_off");
    assert.equal(assertPaidPurchaseAllowed(0, {}).ok, true);
  });

  it("money off refuses coin checkout creation even with Stripe configured", async () => {
    delete process.env.CONCORD_MONEY_LIVE;
    try {
      const r = await createCheckoutSession(db, { userId: "buyer1", tokens: 20 });
      assert.equal(r.ok, false, JSON.stringify(r));
      assert.equal(r.error, "money_off");
      assert.equal(calls.sessions.length, 0, "no Stripe session opened while money is off");
      assert.equal(db.prepare("SELECT COUNT(*) AS c FROM coin_checkout_sessions").get().c, 0);
    } finally { process.env.CONCORD_MONEY_LIVE = "1"; }
  });

  it("money off refuses Connect and manual payouts; coin and approval untouched", async () => {
    const ts = new Date(Date.now() - 30 * 86400_000).toISOString().replace("T", " ").replace("Z", "");
    db.prepare(`INSERT INTO economy_ledger (id, type, from_user_id, to_user_id, amount, fee, net, status, metadata_json, created_at)
                VALUES ('roy_gate', 'ROYALTY_PAYOUT', '__PLATFORM__', 'gatecreator', 40, 0, 40, 'complete', '{"role":"royalty"}', ?)`)
      .run(ts);
    mintCoins(db, { amount: 40, userId: "gatecreator", refId: "seed:gatecreator", usdAmount: 40 });
    db.prepare(`INSERT INTO stripe_connected_accounts (id, user_id, stripe_account_id, onboarding_complete)
                VALUES ('sca_gate', 'gatecreator', 'acct_e2e_1', 1)`).run();
    db.prepare(`INSERT INTO economy_withdrawals (id, user_id, amount, fee, net, status)
                VALUES ('wd_gate', 'gatecreator', 40, 0.8, 39.2, 'approved')`).run();
    const savedKey = process.env.STRIPE_SECRET_KEY;
    process.env.STRIPE_SECRET_KEY = "sk_test_fixture_gate";
    delete process.env.CONCORD_MONEY_LIVE;
    try {
      const connect = await processStripeWithdrawal(db, { withdrawalId: "wd_gate" });
      assert.equal(connect.ok, false, JSON.stringify(connect));
      assert.equal(connect.error, "money_off");
      const manual = processWithdrawal(db, { withdrawalId: "wd_gate" });
      assert.equal(manual.ok, false, JSON.stringify(manual));
      assert.equal(manual.error, "money_off");
    } finally {
      process.env.CONCORD_MONEY_LIVE = "1";
      if (savedKey === undefined) delete process.env.STRIPE_SECRET_KEY; else process.env.STRIPE_SECRET_KEY = savedKey;
    }
    assert.equal(calls.transfers.length, 0, "no transfer while money is off");
    assert.equal(getBalance(db, "gatecreator").balance, 40);
    assert.equal(db.prepare("SELECT status FROM economy_withdrawals WHERE id = 'wd_gate'").get().status, "approved");
    const debits = db.prepare("SELECT COUNT(*) AS c FROM economy_ledger WHERE type = 'WITHDRAWAL'").get();
    assert.equal(debits.c, 0, "no debit while money is off");
  });
});
