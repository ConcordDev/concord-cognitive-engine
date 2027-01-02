import { afterEach, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import { runMigrations } from "../../migrate.js";
import {
  dailyMoneyCheckDue,
  runDailyMoneyCheck,
} from "../../economy/daily-money-check.js";
import { openReconDiffs } from "../../economy/recon-worker.js";

const NOW = Date.UTC(2027, 0, 2, 12);
const DAY = 86_400_000;
let blank;
let db;

function paymentEvent(sessionId = "cs_matched", paymentIntentId = "pi_matched") {
  return {
    id: `evt_${sessionId}`,
    type: "checkout.session.completed",
    created: Math.floor(NOW / 1000) - 60,
    data: {
      object: {
        id: sessionId,
        payment_intent: paymentIntentId,
        amount_total: 10_332,
        currency: "usd",
        metadata: { purpose: "TOKEN_PURCHASE", userId: "buyer", tokens: "100" },
      },
    },
  };
}

function balanceTransaction(paymentIntentId = "pi_matched") {
  return {
    id: `txn_${paymentIntentId}`,
    type: "charge",
    created: Math.floor(NOW / 1000) - 60,
    amount: 10_332,
    net: 10_000,
    currency: "usd",
    source: { id: `ch_${paymentIntentId}`, payment_intent: paymentIntentId, metadata: {} },
  };
}

function paged(list, calls) {
  return async (params) => {
    calls.push({ ...params });
    const page = Number(params.starting_after ? 1 : 0);
    return { data: list[page] || [], has_more: page + 1 < list.length };
  };
}

function stripeClient({ events = [], balanceTransactions = [] } = {}) {
  const calls = [];
  const eventPages = events.length ? [events.slice(0, 1), events.slice(1)] : [[]];
  const transactionPages = balanceTransactions.length
    ? [balanceTransactions.slice(0, 1), balanceTransactions.slice(1)]
    : [[]];
  return {
    calls,
    client: {
      events: { list: paged(eventPages, calls) },
      balanceTransactions: { list: paged(transactionPages, calls) },
    },
  };
}

function seedMint(sessionId = "cs_matched", createdAt = NOW - 60_000) {
  db.prepare(`INSERT INTO economy_ledger
    (id, type, from_user_id, to_user_id, amount, fee, net, status, metadata_json, ref_id, created_at)
    VALUES (?, 'TOKEN_PURCHASE', NULL, 'buyer', 100, 0, 100, 'complete', ?, ?, ?)`)
    .run(
      `tx_${sessionId}`,
      JSON.stringify({ stripeSessionId: sessionId, stripePaymentIntentId: "pi_matched" }),
      `stripe_checkout:${sessionId}`,
      new Date(createdAt).toISOString(),
    );
  db.prepare("UPDATE treasury SET total_usd = 100, total_coins = 100 WHERE id = 'treasury_main'").run();
}

before(async () => {
  const base = new Database(":memory:");
  await runMigrations(base);
  blank = base.serialize();
  base.close();
});
beforeEach(() => {
  db = new Database(blank);
  db.pragma("foreign_keys = OFF");
});
afterEach(() => db.close());

describe("real daily Stripe reconciliation", () => {
  it("reads both 48-hour windows, paginates, and matches Stripe net to the ledger", async () => {
    seedMint();
    const fake = stripeClient({
      events: [{ id: "evt_unrelated", type: "account.updated", created: Math.floor(NOW / 1000), data: { object: {} } }, paymentEvent()],
      balanceTransactions: [{ id: "txn_unrelated", type: "payout", net: 0 }, balanceTransaction()],
    });

    const result = await runDailyMoneyCheck(db, { now: NOW, stripeClient: fake.client });

    assert.deepEqual(openReconDiffs(db), []);
    assert.equal(result.report.stripe.openDiffs, 0);
    assert.equal(result.alert, null);
    assert.ok(fake.calls.some((call) => call.created?.gte === Math.floor((NOW - 2 * DAY) / 1000)));
    assert.equal(fake.calls.filter((call) => call.starting_after).length, 2);
  });

  it("names and alerts a Stripe payment with no ledger row idempotently", async () => {
    const fake = stripeClient({ events: [paymentEvent("cs_ghost", "pi_ghost")], balanceTransactions: [balanceTransaction("pi_ghost")] });
    const alerts = [];
    const first = await dailyMoneyCheckDue(db, {
      now: NOW,
      stripeClient: fake.client,
      alertFounder: async (text) => { alerts.push(text); return true; },
    });
    const second = await runDailyMoneyCheck(db, { now: NOW, stripeClient: fake.client });

    assert.equal(first.ran, true);
    const diffs = openReconDiffs(db);
    assert.equal(diffs.filter((diff) => diff.kind === "missing_ledger_entry").length, 1);
    assert.match(alerts[0], /missing_ledger_entry/);
    assert.match(second.alert, /missing_ledger_entry/);
    assert.equal(second.report.stripe.openDiffs, 1);
  });

  it("alerts a one-cent Stripe-to-ledger difference", async () => {
    seedMint();
    const transaction = balanceTransaction();
    transaction.net = 9_999;
    const fake = stripeClient({
      events: [paymentEvent()],
      balanceTransactions: [transaction],
    });

    const result = await runDailyMoneyCheck(db, { now: NOW, stripeClient: fake.client });

    const diff = openReconDiffs(db).find((candidate) => candidate.kind === "amount_mismatch");
    assert.equal(diff.expected_cents, 10_000);
    assert.equal(diff.actual_cents, 9_999);
    assert.match(result.alert, /amount_mismatch/);
  });

  it("names and alerts a ledger mint with no Stripe payment", async () => {
    seedMint("cs_no_payment");
    const fake = stripeClient();

    const result = await runDailyMoneyCheck(db, { now: NOW, stripeClient: fake.client });

    assert.ok(openReconDiffs(db).some((diff) =>
      diff.kind === "ledger_without_stripe_event" && diff.ledger_ref_id === "stripe_checkout:cs_no_payment"));
    assert.match(result.alert, /ledger_without_stripe_event/);
  });

  it("does not claim ledger rows outside the Stripe read window", async () => {
    seedMint("cs_old", NOW - 3 * DAY);
    const fake = stripeClient();

    const result = await runDailyMoneyCheck(db, { now: NOW, stripeClient: fake.client });

    assert.deepEqual(openReconDiffs(db), []);
    assert.equal(result.alert, null);
  });

  it("alerts check could not run and never reports clean when Stripe reads fail", async () => {
    const failing = {
      events: { list: async () => { throw new Error("stripe unavailable"); } },
      balanceTransactions: { list: async () => [] },
    };
    const alerts = [];

    const result = await dailyMoneyCheckDue(db, {
      now: NOW,
      stripeClient: failing,
      alertFounder: async (text) => { alerts.push(text); return true; },
    });

    assert.equal(result.ran, true);
    assert.match(alerts[0], /Stripe check could not run/);
    assert.doesNotMatch(alerts[0], /reconciliation is clean/i);
  });
});
