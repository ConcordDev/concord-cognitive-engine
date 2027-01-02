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
import { handleWebhook, refreshConnectStatus, settleDueOperatorSales, _setStripeClientForTest } from "../../economy/stripe.js";
import {
  linkOperatorAccount, listOperatorSales, settleSale, settleWaitingSales, buildServiceOrder, salesConfig, DEFAULT_SALES,
} from "../../economy/operator-sales.js";
import { createOperatorKey, validateOperatorKey, dispatchOpsTool, handleCustomerStart, _resetOpsRateLimits } from "../../lib/ops-provisioning.js";

const CONFIG = {
  services: { assistant: { name: "Test setup", min_cents: 7000 }, site: { name: "Test site", min_cents: 9000 } },
  hosting: { name: "Test hosting", cents: 1100 }, operator_share_bps: 3000,
  hold_days: { setup: 0, hosting: 0 }, // the hold has its own tests below
};
const ENV = ["OPS_SALES_JSON", "OPS_PRICE_IDS_JSON", "CONCORD_MONEY_LIVE", "CONCORD_SERVICES_MONEY_LIVE", "STRIPE_WEBHOOK_SECRET", "STRIPE_SECRET_KEY"];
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
  delete process.env.CONCORD_SERVICES_MONEY_LIVE;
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
    // The client has no account: these pages open without signing in (middleware.ts).
    assert.match(a.success_url, /\/payment\/done$/);
    assert.match(a.cancel_url, /\/payment\/stopped$/);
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
  it("missing or broken settings fall back to the default prices, and a broken one is logged once", () => {
    const logged = [];
    const error = console.error, warn = console.warn, out = console.log;
    console.error = console.warn = console.log = (...a) => logged.push(a.join(" "));
    try {
      const broken = ["{", "{}", "[]", "7", JSON.stringify({ ...CONFIG, operator_share_bps: 10_001 }),
        JSON.stringify({ ...CONFIG, services: { a: { name: "x" } } }), JSON.stringify({ ...CONFIG, hosting: { name: "x", cents: 1 } }),
        JSON.stringify({ ...CONFIG, hold_days: { setup: -1 } }), JSON.stringify({ ...CONFIG, services: { a: { name: "x", min_cents: 900, list_cents: 800 } } })];
      for (const bad of ["", ...broken]) {
        process.env.OPS_SALES_JSON = bad;
        assert.equal(salesConfig(), DEFAULT_SALES, bad);
        assert.equal(buildServiceOrder({ service: "agent_setup", setup_amount_usd: 100 }).ok, true);
      }
      const said = () => logged.filter((l) => l.includes("ops_sales_settings_invalid_using_defaults")).length;
      assert.equal(said(), broken.length);
      salesConfig();
      assert.equal(said(), broken.length, "the same bad value isn't logged again");
    } finally { Object.assign(console, { error, warn, log: out }); }
  });
  it("the default prices: floors hold, list prices fill in, hosting has one price", () => {
    process.env.OPS_SALES_JSON = "";
    const cents = (args) => { const o = buildServiceOrder(args); return o.ok ? o.lineItems.map((l) => l.price_data.unit_amount) : o.error; };
    assert.deepEqual(cents({ service: "agent_setup", setup_amount_usd: 100 }), [10000]);
    assert.equal(cents({ service: "agent_setup", setup_amount_usd: 99.99 }), "below_minimum_price");
    assert.equal(cents({ service: "agent_setup" }), "invalid_amount");
    assert.deepEqual(cents({ service: "website_ai_bot", hosting: true }), [50000, 2000]);
    assert.deepEqual(cents({ service: "website_ai_bot", setup_amount_usd: 400 }), [40000]);
    assert.equal(cents({ service: "website_ai_bot", setup_amount_usd: 399 }), "below_minimum_price");
    assert.deepEqual(cents({ service: "website_ai_bot", setup_amount_usd: 400, hosting: true }), [40000, 2000]);
    assert.deepEqual(cents({ service: "security_check" }), [75000]);
    assert.deepEqual(cents({ service: "security_check", setup_amount_usd: 600 }), [60000]);
    assert.equal(cents({ service: "security_check", setup_amount_usd: 599 }), "below_minimum_price");
    assert.equal(cents({ service: "agent_setup", setup_amount_usd: 100, hosting: 10 }), "invalid_hosting");
    assert.equal(salesConfig().operator_share_bps, 5000);
    assert.deepEqual(salesConfig().hold_days, { setup: 7, hosting: 3 });
  });
  it("stays off with money off", async () => {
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
  it("hosting: checkout completes, invoice.paid records the first bill, then every month records once", async () => {
    connect();
    const made = await link({ service: "assistant", setup_amount_usd: 100, hosting: true });
    const { done } = pay(made.session_id);
    stripe.sessions[made.session_id].payment_intent = null;
    await deliver(done);
    assert.equal(stripe.sent.length, 0, "the invoice carries this payment, not the session");
    assert.equal(status(), "paid");
    const paid = invoice(made.session_id, "in_1", 11100);
    paid.type = "invoice.paid";
    await deliver(paid);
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

describe("the hold before a payout", () => {
  const DAY = 86_400;
  const at = (sec) => ({ now: () => sec * 1000 });
  beforeEach(() => { process.env.OPS_SALES_JSON = ""; connect(); });
  /** A website sale with hosting, first bill paid. Returns the checkout session id. */
  async function hosted() {
    const made = await link({ service: "website_ai_bot", hosting: true });
    stripe.subscriptions.sub_1 = { id: "sub_1", status: "active", metadata: stripe.sessions[made.session_id].subscription_data.metadata };
    const { done } = pay(made.session_id);
    stripe.sessions[made.session_id].payment_intent = null;
    await deliver(done);
    const first = invoice(made.session_id, "in_1", 52000);
    stripe.invoices.in_1.billing_reason = "subscription_create";
    assert.equal((await deliver(first)).ok, true);
    return made.session_id;
  }
  const month = async (session, id) => {
    const e = invoice(session, id, 2000);
    stripe.invoices[id].billing_reason = "subscription_cycle";
    assert.equal((await deliver(e)).ok, true);
  };
  const sale = (id) => listOperatorSales(db).find((x) => x.charge_id === id);

  it("half of a setup after 7 days and half of a hosting month after 3, each sent once", async () => {
    const session = await hosted();
    await month(session, "in_2");
    const setup = sale("ch_in_1"), hosting = sale("ch_in_2");
    assert.equal(setup.release_at - setup.created_at, 7 * DAY);
    assert.equal(hosting.release_at - hosting.created_at, 3 * DAY);
    assert.equal(setup.on_hold, true);
    assert.equal(stripe.calls.length, 0);
    await settleWaitingSales(db, stripe.client, {}, at(hosting.release_at - 1));
    assert.equal(stripe.calls.length, 0, "a second early sends nothing");
    await settleWaitingSales(db, stripe.client, {}, at(hosting.release_at));
    assert.deepEqual(stripe.sent.map((t) => t.amount), [1000]);
    await settleWaitingSales(db, stripe.client, {}, at(setup.release_at - 1));
    assert.equal(stripe.sent.length, 1);
    for (let i = 0; i < 2; i += 1) await settleWaitingSales(db, stripe.client, {}, at(setup.release_at));
    assert.deepEqual(stripe.sent.map((t) => t.amount), [1000, 26000]);
  });
  it("counts the hold from when the client paid, however late the event", async () => {
    const made = await link({ service: "agent_setup", setup_amount_usd: 100 });
    const { charge, done } = pay(made.session_id);
    charge.created = Math.floor(Date.now() / 1000) - 8 * DAY;
    await deliver(done);
    assert.equal(stripe.net(), 5000);
  });
  it("a refund or a dispute inside the hold means nothing is ever sent", async () => {
    const made = await link({ service: "agent_setup", setup_amount_usd: 100 });
    const { charge, done } = pay(made.session_id);
    await deliver(done);
    charge.amount_refunded = 4000;
    await deliver(event("charge.refunded", { id: charge.id }));
    stripe.disputes.dp_1 = { id: "dp_1", charge: charge.id, amount: 6000, status: "needs_response" };
    await deliver(event("charge.dispute.created", { id: "dp_1", charge: charge.id }));
    await settleWaitingSales(db, stripe.client, {}, at(sale(charge.id).release_at + DAY));
    assert.equal(stripe.calls.length, 0);
  });
  it("a sale on hold doesn't keep an older one that is due waiting", async () => {
    await hosted();
    db.prepare("UPDATE ops_sales SET release_at = 1").run();
    const other = await dispatchOpsTool(db, operator, "concord.ops.business.create", {
      name: "Second Shop", type: "shop", owner_contact: { email: "p@example.com" }, escalation_contact: { phone: "2" }, hours: "9-5",
    });
    await deliver(pay((await link({ business_id: other.business_id, service: "agent_setup", setup_amount_usd: 100 })).session_id).done);
    assert.deepEqual(stripe.sent.map((t) => t.amount), [26000]);
  });
  it("the hourly run sends nothing while money is off", async () => {
    await hosted();
    db.prepare("UPDATE ops_sales SET release_at = 1").run();
    delete process.env.CONCORD_MONEY_LIVE;
    assert.equal((await settleDueOperatorSales(db)).skipped, "money_off");
    assert.equal(stripe.calls.length, 0);
  });

  const customerGetsIn = () => {
    const { slug } = db.prepare("SELECT slug FROM ops_businesses WHERE business_id = ?").get(business);
    return handleCustomerStart(db, `/start biz_${slug}`, { customerId: "tg:1" }).ok === true;
  };
  const end = async (state, type = "customer.subscription.updated") => {
    stripe.subscriptions.sub_1.status = state;
    return deliver(event(type, { id: "sub_1", metadata: stripe.subscriptions.sub_1.metadata }));
  };
  it("ending the hosting suspends the client's assistant; a late card or a cancel at month end doesn't yet", async () => {
    const session = await hosted();
    await end("past_due");
    await end("active");
    assert.equal(status(), "paid");
    assert.equal(customerGetsIn(), true);
    await end("canceled", "customer.subscription.deleted");
    assert.equal(status(), "suspended");
    assert.equal(customerGetsIn(), false, "customers can no longer reach it");
    const again = await link({ service: "agent_setup", setup_amount_usd: 100, hosting: true });
    assert.equal(again.ok, true, "the client can buy again");
    assert.notEqual(again.session_id, session);
  });
  it("an unpaid month suspends it, and paying turns it back on", async () => {
    const session = await hosted();
    await end("unpaid");
    assert.equal(status(), "suspended");
    stripe.subscriptions.sub_1.status = "active";
    await month(session, "in_2");
    assert.equal(status(), "paid");
  });
  it("a full refund suspends it; part of the money back doesn't", async () => {
    await hosted();
    const charge = stripe.charges.ch_in_1;
    charge.amount_refunded = 51999;
    await deliver(event("charge.refunded", { id: charge.id }));
    assert.equal(status(), "paid");
    charge.amount_refunded = 52000;
    await deliver(event("charge.refunded", { id: charge.id }));
    assert.equal(status(), "suspended");
  });
  it("a refund heard of before the payment still suspends it", async () => {
    const { charge, done } = pay((await link({ service: "agent_setup", setup_amount_usd: 100 })).session_id);
    charge.amount_refunded = charge.amount;
    await deliver(event("charge.refunded", { id: charge.id }));
    await deliver(done);
    assert.equal(status(), "suspended");
  });
  it("an old sale or an old subscription can't switch off the one that replaced it", async () => {
    await hosted();
    await end("canceled", "customer.subscription.deleted");
    const { done } = pay((await link({ service: "agent_setup", setup_amount_usd: 100 })).session_id);
    await deliver(done);
    assert.equal(status(), "paid");
    await end("canceled", "customer.subscription.deleted");
    const old = stripe.charges.ch_in_1;
    old.amount_refunded = old.amount;
    await deliver(event("charge.refunded", { id: old.id }));
    assert.equal(status(), "paid");
  });
  it("someone else's subscription is left alone", async () => {
    await hosted();
    stripe.subscriptions.sub_9 = { id: "sub_9", status: "canceled", metadata: { purpose: "OTHER", business_id: business } };
    await deliver(event("customer.subscription.deleted", { id: "sub_9", metadata: stripe.subscriptions.sub_9.metadata }));
    assert.equal(status(), "paid");
  });
});

describe("the services-only switch", () => {
  const DAY = 86_400;
  const at = (sec) => ({ now: () => sec * 1000 });
  const sale = (id) => listOperatorSales(db).find((x) => x.charge_id === id);
  const order = { service: "agent_setup", setup_amount_usd: 100 };
  beforeEach(() => {
    process.env.OPS_SALES_JSON = "";
    process.env.OPS_PRICE_IDS_JSON = JSON.stringify({ starter: "price_starter", extra: "price_extra" });
    delete process.env.CONCORD_MONEY_LIVE;
    process.env.CONCORD_SERVICES_MONEY_LIVE = "1";
  });
  /** Sell a website with hosting and have the client pay the first bill. */
  async function hosted() {
    const made = await link({ service: "website_ai_bot", hosting: true });
    assert.equal(made.ok, true, JSON.stringify(made));
    stripe.subscriptions.sub_1 = { id: "sub_1", status: "active", metadata: stripe.sessions[made.session_id].subscription_data.metadata };
    const { done } = pay(made.session_id);
    stripe.sessions[made.session_id].payment_intent = null;
    assert.equal((await deliver(done)).ok, true);
    return made.session_id;
  }
  const bill = async (session, id, cents, reason) => {
    const e = invoice(session, id, cents);
    stripe.invoices[id].billing_reason = reason;
    assert.equal((await deliver(e)).ok, true);
    return e;
  };

  it("both switches off, or anything but exactly 1, refuses checkout and never reaches Stripe", async () => {
    for (const v of [undefined, "", "0", "true", "yes", "on", "01", " 1", "1 "]) {
      if (v === undefined) delete process.env.CONCORD_SERVICES_MONEY_LIVE; else process.env.CONCORD_SERVICES_MONEY_LIVE = v;
      assert.equal((await link(order)).error, "payments_not_enabled", String(v));
    }
    assert.equal(Object.keys(stripe.sessions).length, 0);
    process.env.CONCORD_SERVICES_MONEY_LIVE = "1";
    assert.equal((await link(order)).ok, true);
  });
  it("sells named services only: plans and add-ons need the global switch", async () => {
    const refused = [
      [{ plan: "starter" }, "payments_not_enabled"],
      [{ plan: "starter", add_ons: ["extra"] }, "payments_not_enabled"],
      [{}, "payments_not_enabled"],
      [{ setup_amount_usd: 100, hosting: true }, "payments_not_enabled"],
      [{ ...order, plan: "starter" }, "choose_service_or_plan"],
      [{ ...order, add_ons: ["extra"] }, "choose_service_or_plan"],
      [{ ...order, addons: ["extra"] }, "choose_service_or_plan"],
      [{ service: "starter", setup_amount_usd: 100 }, "unknown_service"],
      [{ service: null, setup_amount_usd: 100 }, "unknown_service"],
      [{ service: "agent_setup", setup_amount_usd: 99.99 }, "below_minimum_price"],
    ];
    for (const [args, error] of refused) assert.equal((await link(args)).error, error, JSON.stringify(args));
    assert.equal(Object.keys(stripe.sessions).length, 0);
    process.env.CONCORD_MONEY_LIVE = "1";
    assert.equal((await link({ plan: "starter", add_ons: ["extra"] })).ok, true, "the global switch still opens them");
  });
  it("records a sale and each hosting month once, and sends half of each after its hold", async () => {
    connect();
    const session = await hosted();
    assert.equal(status(), "paid");
    const first = await bill(session, "in_1", 52000, "subscription_create");
    const renewal = await bill(session, "in_2", 2000, "subscription_cycle");
    for (const e of [first, renewal]) {
      assert.equal((await deliver(e)).skipped, true);
      assert.equal((await deliver({ ...e, id: `evt_again_${++ev}` })).ok, true);
    }
    assert.deepEqual(listOperatorSales(db).map((s) => [s.charge_id, s.amount_cents, s.operator_owed_cents]).sort(),
      [["ch_in_1", 52000, 26000], ["ch_in_2", 2000, 1000]]);
    const setup = sale("ch_in_1"), month = sale("ch_in_2");
    assert.equal(setup.release_at - setup.created_at, 7 * DAY);
    assert.equal(month.release_at - month.created_at, 3 * DAY);
    await settleDueOperatorSales(db);
    assert.equal(stripe.calls.length, 0, "nothing leaves during the hold");
    db.prepare("UPDATE ops_sales SET release_at = 1").run();
    for (let i = 0; i < 2; i += 1) assert.equal((await settleDueOperatorSales(db)).ok, true);
    assert.deepEqual(stripe.sent.map((t) => t.amount).sort((a, b) => a - b), [1000, 26000]);
  });
  it("an operator with no payout account still sells; the share shows as owed by hand once the hold ends", async () => {
    db.prepare("DELETE FROM ops_operator_accounts").run();
    const charge = await soldFor100();
    assert.equal(status(), "paid");
    assert.equal(sale(charge.id).operator_owed_cents, 5000);
    assert.equal(sale(charge.id).pay_by_hand_cents, 0, "not yet: the client can still be refunded");
    db.prepare("UPDATE ops_sales SET release_at = 1").run();
    assert.deepEqual(await settleDueOperatorSales(db), { ok: true, checked: 1, settled: 0, waiting: 1, failed: 0 });
    assert.equal(sale(charge.id).pay_by_hand_cents, 5000);
    assert.equal(stripe.calls.length, 0);
    linkOperatorAccount(db, { operatorId: "op_a", userId: "u_op", by: "owner" }); connect();
    assert.equal(sale(charge.id).pay_by_hand_cents, 0, "Stripe will send it now");
  });
  async function soldFor100() {
    const made = await link(order);
    assert.equal(made.ok, true, JSON.stringify(made));
    const { charge, done } = pay(made.session_id);
    assert.equal((await deliver(done)).ok, true);
    return charge;
  }
  it("a client who has paid can't be given a second link, even before the webhook arrives", async () => {
    const made = await link(order);
    pay(made.session_id);
    assert.equal((await link({ ...order, setup_amount_usd: 150 })).error, "already_paid");
    assert.equal(Object.keys(stripe.sessions).length, 1);
    assert.equal(status(), "paid");
  });
  it("two links asked for at once leave one the client can pay", async () => {
    await Promise.all([link(order), link({ ...order, setup_amount_usd: 150 }), link(order)]);
    assert.equal(Object.values(stripe.sessions).filter((s) => s.status === "open").length, 1);
  });
  it("a plan link left from before is closed before a service link is made", async () => {
    process.env.CONCORD_MONEY_LIVE = "1";
    const plan = (await link({ plan: "starter" })).session_id;
    delete process.env.CONCORD_MONEY_LIVE;
    assert.equal((await link(order)).ok, true);
    assert.equal(stripe.sessions[plan].status, "expired");
  });
  it("a paid plan is not a service sale: no operator share, and no service link on top of it", async () => {
    process.env.CONCORD_MONEY_LIVE = "1";
    const plan = (await link({ plan: "starter" })).session_id;
    delete process.env.CONCORD_MONEY_LIVE;
    Object.assign(stripe.sessions[plan], { status: "complete", payment_status: "paid" });
    await deliver(event("checkout.session.completed", { id: plan, metadata: stripe.sessions[plan].metadata }));
    assert.equal(listOperatorSales(db).length, 0);
    assert.equal((await link(order)).error, "already_paid");
  });
  it("status reads the payment from Stripe", async () => {
    pay((await link(order)).session_id);
    const s = await dispatchOpsTool(db, operator, "concord.ops.status", { business_id: business }, { stripe: stripe.client });
    assert.equal(s.payment_status, "paid");
  });
  it("refunds work: inside the hold nothing is sent, after it the share comes back, and the assistant stops", async () => {
    connect();
    const charge = await soldFor100();
    charge.amount_refunded = 4000;
    await deliver(event("charge.refunded", { id: charge.id }));
    await settleWaitingSales(db, stripe.client, {}, at(sale(charge.id).release_at));
    assert.equal(stripe.net(), 3000, "half of the 60 the client didn't get back");
    assert.equal(status(), "paid");
    charge.amount_refunded = 10000;
    await deliver(event("charge.refunded", { id: charge.id }));
    assert.equal(stripe.net(), 0);
    assert.equal(status(), "suspended");
  });
  it("hosting that ends stops the assistant", async () => {
    const session = await hosted();
    await bill(session, "in_1", 52000, "subscription_create");
    stripe.subscriptions.sub_1.status = "canceled";
    await deliver(event("customer.subscription.deleted", { id: "sub_1", metadata: stripe.subscriptions.sub_1.metadata }));
    assert.equal(status(), "suspended");
  });
  it("turned off again: nothing more is sold or sent, and a refund still takes the share back", async () => {
    connect();
    const charge = await soldFor100();
    db.prepare("UPDATE ops_sales SET release_at = 1").run();
    await settleDueOperatorSales(db);
    assert.equal(stripe.net(), 5000);
    delete process.env.CONCORD_SERVICES_MONEY_LIVE;
    assert.equal((await settleDueOperatorSales(db)).skipped, "money_off");
    assert.equal((await link(order)).error, "payments_not_enabled");
    charge.amount_refunded = 10000;
    await deliver(event("charge.refunded", { id: charge.id }));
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
