/**
 * Operator service sales: own-price checkout with a server-side minimum, and
 * the operator's share moved exactly once, driven through the real webhook
 * handler with a stand-in Stripe. The figures here are test values.
 *
 * Run: node --test server/tests/economy/operator-sales.test.js
 */
import { describe, it, before as beforeAll, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { runMigrations } from "../../migrate.js";
import { handleWebhook, refreshConnectStatus, _setStripeClientForTest } from "../../economy/stripe.js";
import {
  linkOperatorAccount, listOperatorSales, settleSale, settleWaitingSales, buildServiceOrder, salesConfig,
} from "../../economy/operator-sales.js";
import { createOperatorKey, validateOperatorKey, dispatchOpsTool, _resetOpsRateLimits } from "../../lib/ops-provisioning.js";

const CONFIG = {
  services: { assistant: { name: "Test setup", min_cents: 7000 }, site: { name: "Test site", min_cents: 9000 } },
  hosting: { name: "Test hosting", cents: 1100 }, operator_share_bps: 3000,
};
const ENV = ["OPS_SALES_JSON", "CONCORD_MONEY_LIVE", "STRIPE_WEBHOOK_SECRET", "STRIPE_SECRET_KEY"];
const before = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
after(() => {
  _setStripeClientForTest(null);
  for (const k of ENV) if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k];
});

/** Stands in for Stripe: keeps state, honours idempotency keys, can fail on cue. */
function fakeStripe() {
  const s = {
    n: 0, sessions: {}, charges: {}, invoices: {}, subscriptions: {}, disputes: {}, accounts: {},
    sent: [], reversals: [], keys: new Map(), calls: [], fail: null,
  };
  const once = (key, params, make) => {
    assert.ok(key, "every movement needs an idempotency key");
    const seen = s.keys.get(key);
    if (seen) { assert.deepEqual(params, seen.params, "a retry must repeat the same request"); return seen.result; }
    const result = make(); s.keys.set(key, { params, result }); return result;
  };
  const move = (kind, key, params, make) => {
    s.calls.push(kind);
    const mode = s.fail; s.fail = null;
    if (mode === "before") throw Object.assign(new Error("down"), { code: "api_down" });
    const result = once(key, params, make);
    if (mode === "after") throw new Error("connection lost after Stripe accepted it");
    return result;
  };
  s.net = () => s.sent.reduce((a, t) => a + t.amount, 0) - s.reversals.reduce((a, r) => a + r.amount, 0);
  s.client = {
    webhooks: { constructEvent: (raw, sig) => { if (sig !== "good") throw new Error("bad signature"); return JSON.parse(raw); } },
    checkout: { sessions: {
      create: async (p) => {
        const id = `cs_${++s.n}`;
        return (s.sessions[id] = { ...p, id, url: `https://checkout.test/${id}`, status: "open", payment_status: "unpaid" });
      },
      retrieve: async (id) => s.sessions[id],
      expire: async (id) => Object.assign(s.sessions[id], { status: "expired" }),
    } },
    charges: { retrieve: async (id) => s.charges[id] },
    invoices: { retrieve: async (id) => s.invoices[id] },
    subscriptions: { retrieve: async (id) => s.subscriptions[id] },
    disputes: { retrieve: async (id) => s.disputes[id] },
    accounts: { retrieve: async (id) => s.accounts[id] },
    transfers: {
      create: async (p, o) => move("transfer", o?.idempotencyKey, p, () => {
        const t = { ...p, id: `tr_${++s.n}` }; s.sent.push(t); return t;
      }),
      createReversal: async (transfer, p, o) => move("reversal", o?.idempotencyKey, { transfer, ...p }, () => {
        const left = s.sent.find((t) => t.id === transfer).amount
          - s.reversals.filter((r) => r.transfer === transfer).reduce((a, r) => a + r.amount, 0);
        assert.ok(p.amount <= left, "never reverse more than was sent");
        const r = { ...p, transfer, id: `trr_${++s.n}` }; s.reversals.push(r); return r;
      }),
      list: async (p) => ({ data: s.sent.filter((t) => t.destination === p.destination), has_more: false }),
      listReversals: async (t) => ({ data: s.reversals.filter((r) => r.transfer === t), has_more: false }),
    },
  };
  return s;
}

// Migrating takes seconds: do it once, then hand every test its own copy.
let migrated;
beforeAll(async () => {
  const seed = new Database(":memory:"); seed.pragma("foreign_keys = OFF");
  await runMigrations(seed);
  migrated = seed.serialize(); seed.close();
});

let db; let stripe; let operator; let business; let ev = 0;
const event = (type, object, extra = {}) => ({ id: `evt_${++ev}`, type, data: { object }, ...extra });
const deliver = (e, signature = "good") => handleWebhook(db, { rawBody: JSON.stringify(e), signature });
const link = (args) => dispatchOpsTool(db, operator, "concord.ops.checkout.link", { business_id: business, ...args }, { stripe: stripe.client });
const status = () => db.prepare("SELECT payment_status FROM ops_businesses WHERE business_id = ?").get(business).payment_status;

function connect(user = "u_op", account = "acct_op", ready = 1) {
  db.prepare("INSERT INTO stripe_connected_accounts (id, user_id, stripe_account_id, onboarding_complete, created_at, updated_at) VALUES (?, ?, ?, ?, '', '')")
    .run(`sa_${user}`, user, account, ready);
}
/** The client pays the open link; returns the event Stripe would send. */
function pay(sessionId) {
  const session = stripe.sessions[sessionId];
  const amount = session.line_items.reduce((a, l) => a + l.price_data.unit_amount, 0);
  const charge = { id: `ch_${sessionId}`, status: "succeeded", captured: true, amount, amount_captured: amount, amount_refunded: 0, currency: "usd" };
  stripe.charges[charge.id] = charge;
  Object.assign(session, { status: "complete", payment_status: "paid", payment_intent: { status: "succeeded", latest_charge: charge.id } });
  return { charge, done: event("checkout.session.completed", { id: sessionId, metadata: session.metadata }) };
}
function invoice(sessionId, id, cents) {
  const charge = { id: `ch_${id}`, status: "succeeded", captured: true, amount: cents, amount_captured: cents, amount_refunded: 0, currency: "usd" };
  stripe.charges[charge.id] = charge;
  stripe.invoices[id] = { id, subscription: "sub_1", charge: charge.id, subscription_details: { metadata: stripe.sessions[sessionId].subscription_data.metadata } };
  return event("invoice.payment_succeeded", { id, subscription: "sub_1" });
}
async function soldFor(usd) {
  const made = await link({ service: "assistant", setup_amount_usd: usd });
  assert.equal(made.ok, true, JSON.stringify(made));
  const paid = pay(made.session_id);
  assert.equal((await deliver(paid.done)).ok, true);
  return paid.charge;
}

beforeEach(async () => {
  process.env.CONCORD_MONEY_LIVE = "1";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_test0123456789";
  process.env.OPS_SALES_JSON = JSON.stringify(CONFIG);
  _resetOpsRateLimits();
  db = new Database(migrated); db.pragma("foreign_keys = OFF");
  stripe = fakeStripe(); _setStripeClientForTest(stripe.client);
  for (const id of ["u_op", "u_other"]) {
    db.prepare("INSERT INTO users (id, username, email, password_hash, created_at) VALUES (?, ?, ?, 'x', '')").run(id, id, `${id}@example.com`);
  }
  operator = validateOperatorKey(db, `Bearer ${createOperatorKey(db, { operatorId: "op_a" }).key}`);
  const biz = await dispatchOpsTool(db, operator, "concord.ops.business.create", {
    name: "Test Shop", type: "shop", owner_contact: { email: "o@example.com" }, escalation_contact: { phone: "1" }, hours: "9-5",
  });
  business = biz.business_id;
  assert.equal(linkOperatorAccount(db, { operatorId: "op_a", userId: "u_op", by: "owner" }).ok, true);
});

describe("checkout at the operator's price", () => {
  it("refuses anything under the minimum, malformed, or unknown, and creates nothing", async () => {
    const cases = [
      [{ service: "assistant", setup_amount_usd: 69.99 }, "below_minimum_price"],
      [{ service: "assistant", setup_amount_usd: 70.001 }, "invalid_amount"],
      [{ service: "assistant", setup_amount_usd: -80 }, "invalid_amount"],
      [{ service: "assistant", setup_amount_usd: 1_000_000 }, "invalid_amount"],
      [{ service: "assistant" }, "invalid_amount"],
      [{ service: "constructor", setup_amount_usd: 80 }, "unknown_service"],
      [{ service: "assistant", setup_amount_usd: 80, plan: "p" }, "choose_service_or_plan"],
      [{ setup_amount_usd: 80 }, "service_required"],
      [{}, "invalid_plan"],
    ];
    for (const [args, error] of cases) assert.equal((await link(args)).error, error, JSON.stringify(args));
    assert.equal(Object.keys(stripe.sessions).length, 0);
  });
  it("has no top price below Stripe's own limit", async () => {
    assert.equal((await link({ service: "assistant", setup_amount_usd: 250_000 })).ok, true);
  });
  it("one-time only is a payment; with hosting it is a subscription with setup on the first bill", async () => {
    const a = stripe.sessions[(await link({ service: "assistant", setup_amount_usd: 80.1 })).session_id];
    assert.equal(a.mode, "payment");
    assert.equal(a.line_items[0].price_data.unit_amount, 8010);
    assert.equal(a.payment_intent_data.metadata.operator_id, "op_a");
    const b = stripe.sessions[(await link({ service: "assistant", setup_amount_usd: 80.1, hosting: true })).session_id];
    assert.equal(b.mode, "subscription");
    assert.equal(b.line_items[0].price_data.recurring, undefined);
    assert.deepEqual(b.line_items[1].price_data.recurring, { interval: "month" });
    assert.equal(b.subscription_data.metadata.business_id, business);
    assert.equal(a.status, "expired", "changing the price closes the old link");
  });
  it("same price returns the same link", async () => {
    const a = await link({ service: "assistant", setup_amount_usd: 80 });
    const b = await link({ service: "assistant", setup_amount_usd: 80 });
    assert.equal(b.session_id, a.session_id);
  });
  it("stays off without settings, with broken settings, or with money off", async () => {
    for (const bad of ["", "{", "{}", JSON.stringify({ ...CONFIG, operator_share_bps: 10_001 }), JSON.stringify({ ...CONFIG, services: { a: { name: "x" } } })]) {
      process.env.OPS_SALES_JSON = bad;
      assert.equal(salesConfig(), null, bad);
      assert.equal(buildServiceOrder({ service: "assistant", setup_amount_usd: 80 }).error, "services_not_configured");
    }
    process.env.OPS_SALES_JSON = JSON.stringify(CONFIG);
    delete process.env.CONCORD_MONEY_LIVE;
    assert.equal((await link({ service: "assistant", setup_amount_usd: 80 })).error, "payments_not_enabled");
  });
});

describe("the operator's share", () => {
  it("is sent once, tied to the client's charge, and marks the business paid", async () => {
    connect();
    const charge = await soldFor(100.01);
    assert.equal(stripe.sent.length, 1);
    assert.equal(stripe.sent[0].amount, 3000); // 30% of 10001, rounded down
    assert.equal(stripe.sent[0].destination, "acct_op");
    assert.equal(stripe.sent[0].source_transaction, charge.id);
    assert.equal(status(), "paid");
    assert.equal(listOperatorSales(db)[0].settled, true);
  });
  it("a repeated event, or a second event for the same payment, sends nothing more", async () => {
    connect();
    const made = await link({ service: "assistant", setup_amount_usd: 100 });
    const { done } = pay(made.session_id);
    await deliver(done);
    assert.equal((await deliver(done)).skipped, true);
    await Promise.all([1, 2, 3].map(() => deliver({ ...done, id: `evt_again_${++ev}`, type: "checkout.session.async_payment_succeeded" })));
    assert.equal(stripe.sent.length, 1);
    assert.equal(listOperatorSales(db).length, 1);
  });
  it("hosting: first bill once, then every month", async () => {
    connect();
    const made = await link({ service: "assistant", setup_amount_usd: 100, hosting: true });
    const { done } = pay(made.session_id);
    stripe.sessions[made.session_id].payment_intent = null;
    await deliver(done);
    assert.equal(stripe.sent.length, 0, "the invoice carries this payment, not the session");
    assert.equal(status(), "paid");
    await deliver(invoice(made.session_id, "in_1", 11100));
    await deliver(invoice(made.session_id, "in_2", 1100));
    assert.deepEqual(stripe.sent.map((t) => t.amount), [3330, 330]);
  });
  it("waits for payout sign-up, then pays by itself", async () => {
    connect("u_op", "acct_op", 0);
    await soldFor(100);
    assert.equal(stripe.sent.length, 0);
    assert.equal(listOperatorSales(db)[0].operator_owed_cents, 3000);
    await deliver(event("account.updated", { id: "acct_op", details_submitted: true, payouts_enabled: true }, { account: "acct_op" }));
    assert.equal(stripe.net(), 3000);
  });
  it("also pays when the operator returns from sign-up and no account event arrives", async () => {
    connect("u_op", "acct_op", 0);
    await soldFor(100);
    stripe.accounts.acct_op = { details_submitted: true, payouts_enabled: true };
    await refreshConnectStatus(db, "u_op");
    assert.equal(stripe.net(), 3000);
  });
  it("money off: the sale is recorded, nothing moves, and it settles later", async () => {
    connect();
    const made = await link({ service: "assistant", setup_amount_usd: 100 });
    const { done } = pay(made.session_id);
    delete process.env.CONCORD_MONEY_LIVE;
    await deliver(done);
    assert.equal(stripe.calls.length, 0);
    process.env.CONCORD_MONEY_LIVE = "1";
    assert.deepEqual(await settleWaitingSales(db, stripe.client), { ok: true, checked: 1, settled: 1, waiting: 0, failed: 0 });
    assert.equal(stripe.net(), 3000);
  });
  it("Stripe down: the event is left for retry, then paid once", async () => {
    connect();
    const { done } = pay((await link({ service: "assistant", setup_amount_usd: 100 })).session_id);
    stripe.fail = "before";
    assert.equal((await deliver(done)).ok, false);
    assert.equal((await deliver(done)).ok, true);
    assert.equal(stripe.sent.length, 1);
  });
  it("answer lost after Stripe accepted it: found, not sent again, even after the key expired", async () => {
    connect();
    const { done } = pay((await link({ service: "assistant", setup_amount_usd: 100 })).session_id);
    stripe.fail = "after";
    assert.equal((await deliver(done)).ok, false);
    stripe.keys.clear();
    assert.equal((await deliver(done)).ok, true);
    assert.equal(stripe.sent.length, 1);
    assert.equal(listOperatorSales(db)[0].settled, true);
  });
});

describe("refunds and disputes", () => {
  const refund = (charge, cents) => { charge.amount_refunded = cents; return deliver(event("charge.refunded", { id: charge.id })); };
  it("takes back the matching part, then the rest", async () => {
    connect();
    const charge = await soldFor(100);
    await refund(charge, 2500);
    assert.equal(stripe.net(), 2250);
    await refund(charge, 10000);
    await refund(charge, 10000);
    assert.equal(stripe.net(), 0);
  });
  it("refunded before the operator was ever paid: nothing is sent later", async () => {
    const charge = await soldFor(100);
    await refund(charge, 10000);
    connect();
    await settleWaitingSales(db, stripe.client);
    assert.equal(stripe.calls.length, 0);
  });
  it("a payout that failed before a full refund is dropped, not sent and pulled back", async () => {
    connect();
    const { charge, done } = pay((await link({ service: "assistant", setup_amount_usd: 100 })).session_id);
    stripe.fail = "before";
    await deliver(done);
    assert.equal((await refund(charge, 10000)).ok, false, "too soon to be sure it isn't still in flight");
    const later = { now: () => Date.now() + 3_600_000 };
    assert.deepEqual(await settleSale(db, stripe.client, charge.id, later), { ok: true, state: "settled" });
    assert.equal(stripe.sent.length, 0);
  });
  it("dispute takes the share back; winning it returns the share; an inquiry moves nothing", async () => {
    connect();
    const charge = await soldFor(100);
    const dispute = async (state, type) => {
      stripe.disputes.dp_1 = { id: "dp_1", charge: charge.id, amount: 10000, status: state };
      assert.equal((await deliver(event(type, { id: "dp_1", charge: charge.id, amount: 10000 }))).ok, true);
    };
    await dispute("warning_needs_response", "charge.dispute.created");
    assert.equal(stripe.net(), 3000);
    await dispute("needs_response", "charge.dispute.created");
    assert.equal(stripe.net(), 0);
    await dispute("won", "charge.dispute.closed");
    assert.equal(stripe.net(), 3000);
    assert.equal(stripe.sent[1].source_transaction, undefined);
    await dispute("lost", "charge.dispute.closed");
    assert.equal(stripe.net(), 0);
  });
});

describe("who can trigger a payout", () => {
  it("rejects a bad signature, a connected account's event, and a business that isn't the operator's", async () => {
    connect();
    const { done } = pay((await link({ service: "assistant", setup_amount_usd: 100 })).session_id);
    assert.equal((await deliver(done, "forged")).ok, false);
    await deliver({ ...done, id: `evt_c${++ev}`, account: "acct_op" });
    assert.equal(stripe.sent.length, 0);
    const session = stripe.sessions[done.data.object.id];
    session.metadata = { ...session.metadata, operator_id: "op_b" };
    await deliver({ ...done, id: `evt_d${++ev}` });
    assert.equal(stripe.sent.length, 0);
    assert.equal(listOperatorSales(db).length, 0);
  });
  it("leaves every other Stripe payment alone", async () => {
    connect();
    await deliver(event("checkout.session.completed", { id: "cs_x", metadata: { purpose: "SOMETHING" } }));
    stripe.invoices.in_x = { id: "in_x", subscription: "sub_x", charge: "ch_x", subscription_details: { metadata: {} } };
    stripe.subscriptions.sub_x = { metadata: {} };
    await deliver(event("invoice.payment_succeeded", { id: "in_x", subscription: "sub_x" }));
    await deliver(event("charge.refunded", { id: "ch_x", amount: 100, amount_refunded: 100 }));
    assert.equal(stripe.calls.length, 0);
    assert.equal(listOperatorSales(db).length, 0);
  });
  it("one Concord account can't collect for two operators", () => {
    assert.equal(linkOperatorAccount(db, { operatorId: "op_b", userId: "u_op", by: "owner" }).error, "user_linked_to_another_operator");
    assert.equal(linkOperatorAccount(db, { operatorId: "op_b", userId: "nobody", by: "owner" }).error, "user_not_found");
  });
});
