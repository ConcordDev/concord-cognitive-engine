/**
 * With only CONCORD_SERVICES_MONEY_LIVE on, operators can sell services and
 * every other payment stays shut, including the apps that charge a card into
 * their user's own Stripe account as soon as the server has a real key.
 * The sales themselves are tested in operator-sales.test.js.
 *
 * Run: node --test server/tests/economy/services-only-blocks-the-rest.test.js
 */
import { describe, it, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { runMigrations } from "../../migrate.js";
import { moneyLive, assertPaidPurchaseAllowed, assertMoneyMovementAllowed } from "../../economy/money-gate.js";
import { servicesMoneyLive, onlyServicesLive } from "../../economy/services-money.js";
import { createCheckoutSession, processStripeWithdrawal, _setStripeClientForTest } from "../../economy/stripe.js";
import { processWithdrawal } from "../../economy/withdrawals.js";
import { executeTransfer } from "../../economy/transfer.js";
import { mintCoins } from "../../economy/coin-service.js";
import { requestDisbursement, approveDisbursement, executeDisbursement } from "../../economy/treasury-ops.js";
import { chargeMacroCall } from "../../lib/macro-billing.js";
import registerRetail from "../../domains/retail.js";
import registerAccounting from "../../domains/accounting.js";
import registerGovernment from "../../domains/government.js";
import registerServices from "../../domains/services.js";
import { connectedPayeeDb } from "../lib/connected-payee.js";

const ENV = [
  "CONCORD_MONEY_LIVE", "CONCORD_DEPOSITS_LIVE", "CONCORD_MARKETPLACE_LIVE",
  "CONCORD_CASHOUT_LIVE", "CONCORD_SERVICES_MONEY_LIVE",
  "CONCORD_SERVICES_PAYMENTS", "STRIPE_SECRET_KEY",
];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
const savedFetch = globalThis.fetch;
const savedState = globalThis._concordSTATE;
const savedSave = globalThis._concordSaveStateDebounced;

const actions = new Map();
const act = (key, params = {}) => actions.get(key)({ actor: { userId: "u" }, userId: "u" }, { id: null, data: params, meta: {} }, params);
let reached = [];

before(() => {
  for (const register of [registerRetail, registerAccounting, registerGovernment, registerServices]) {
    register((domain, name, fn) => actions.set(`${domain}.${name}`, fn));
  }
});
beforeEach(() => {
  delete process.env.CONCORD_MONEY_LIVE;
  delete process.env.CONCORD_DEPOSITS_LIVE;
  delete process.env.CONCORD_MARKETPLACE_LIVE;
  delete process.env.CONCORD_CASHOUT_LIVE;
  process.env.CONCORD_SERVICES_MONEY_LIVE = "1";
  process.env.CONCORD_SERVICES_PAYMENTS = "on";
  process.env.STRIPE_SECRET_KEY = "sk_test_notarealkey";
  globalThis._concordSTATE = { dtus: new Map(), db: connectedPayeeDb({ u: "acct_test_u" }) };
  globalThis._concordSaveStateDebounced = () => {};
  reached = [];
  globalThis.fetch = async (url) => {
    reached.push(String(url));
    return { ok: true, status: 200, json: async () => ({ id: "x_1", client_secret: "x_1_secret", status: "open", hosted_invoice_url: "https://pay.test", invoice_pdf: "https://pay.test/pdf" }) };
  };
});
after(() => {
  for (const k of ENV) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  globalThis.fetch = savedFetch;
  globalThis._concordSTATE = savedState;
  globalThis._concordSaveStateDebounced = savedSave;
  _setStripeClientForTest(null);
});

/** Each app, ready to charge a card. */
const charges = {
  retail: () => {
    act("retail.product-upsert", { sku: "P1", name: "x", price: 10, stock: 5 });
    const cartId = act("retail.cart-open").result.cart.id;
    act("retail.cart-add-line", { cartId, sku: "P1", qty: 1 });
    return act("retail.cart-create-payment-intent", { cartId });
  },
  accounting: () => {
    act("accounting.coa-list");
    const { id } = act("accounting.invoice-create", { customerName: "X", total: 100 }).result.invoice;
    return act("accounting.invoice-create-payment-link", { id, customerEmail: "x@example.com" });
  },
  government: () => {
    const refId = act("government.permits-apply", { applicantName: "Dee", applicantEmail: "d@example.com", kind: "plumbing", feeUsd: 40 }).result.permit.id;
    const paymentId = act("government.payments-checkout", { kind: "permit", refId }).result.payment.id;
    return act("government.payments-create-intent", { paymentId });
  },
  services: () => act("services.bookingCreatePaymentIntent", { client: "Ada", subtotal: 100 }),
};

describe("the switch itself", () => {
  it("is off unless it is exactly 1, and never turns the global one on", () => {
    for (const v of [undefined, "", "0", "true", "yes", "on", "01", " 1"]) {
      assert.equal(servicesMoneyLive({ CONCORD_SERVICES_MONEY_LIVE: v }), false, String(v));
    }
    const env = { CONCORD_SERVICES_MONEY_LIVE: "1" };
    assert.equal(servicesMoneyLive(env), true);
    assert.equal(onlyServicesLive(env), true);
    assert.equal(moneyLive(env), false);
    assert.equal(onlyServicesLive({ ...env, CONCORD_MONEY_LIVE: "1" }), false);
    assert.equal(servicesMoneyLive({ CONCORD_MONEY_LIVE: "1" }), false);
  });
});

describe("services only: no app can charge a card", () => {
  for (const [app, charge] of Object.entries(charges)) {
    it(`${app} refuses before reaching Stripe until the marketplace stage is live`, async () => {
      const refused = await charge();
      assert.equal(refused.ok, false);
      assert.deepEqual(reached, []);
      delete process.env.CONCORD_SERVICES_MONEY_LIVE;
      process.env.CONCORD_MONEY_LIVE = "1";
      const globalOnly = await charge();
      assert.equal(globalOnly.ok, false);
      assert.deepEqual(reached, []);
      process.env.CONCORD_MARKETPLACE_LIVE = "1";
      const allowed = await charge();
      assert.equal(allowed.ok, true, JSON.stringify(allowed));
      assert.ok(reached.length > 0);
    });
  }
});

describe("services only: coins, transfers, withdrawals, treasury and compute stay off", () => {
  let db;
  before(async () => {
    db = new Database(":memory:"); db.pragma("foreign_keys = OFF");
    await runMigrations(db);
  });
  const rows = () => db.prepare("SELECT COUNT(*) AS n FROM economy_ledger").get().n;

  it("each one answers money_off and writes nothing", async () => {
    const used = [];
    _setStripeClientForTest(new Proxy({}, { get: (_t, k) => { if (k !== "then") used.push(k); return undefined; } }));
    db.prepare("INSERT INTO economy_withdrawals (id, user_id, amount, fee, net, status, created_at, updated_at) VALUES ('wd1', 'u', 10, 0, 10, 'approved', '', '')").run();
    const asked = requestDisbursement(db, { actor: { id: "admin1", role: "admin" }, fromAccount: "__OPERATING__", amountCents: 100, purpose: "x", refId: "r1" });
    assert.equal(asked.ok, true, JSON.stringify(asked));
    const disbursementId = asked.disbursement.id;
    const approved = approveDisbursement(db, { actor: { id: "admin2", role: "admin" }, disbursementId });
    assert.equal(approved.ok, true, JSON.stringify(approved));
    const n = rows();
    const refused = {
      coins: await createCheckoutSession(db, { userId: "u", tokens: 10 }),
      mint: mintCoins(db, { amount: 10, userId: "u", refId: "admin_mint:x" }),
      tip: executeTransfer(db, { from: "u", to: "v", amount: 1, type: "TRANSFER", internalKind: "tip", metadata: { subtype: "TIP" } }),
      marketplace: assertPaidPurchaseAllowed(10),
      movement: assertMoneyMovementAllowed("coin_purchase"),
      withdrawal: await processStripeWithdrawal(db, { withdrawalId: "wd1" }),
      byHand: processWithdrawal(db, { withdrawalId: "wd1" }),
      treasury: executeDisbursement(db, { actor: { id: "admin2", role: "admin" }, disbursementId }),
      compute: chargeMacroCall(db, { apiKeyId: "k", userId: "u", domain: "x", name: "y", costUnits: 5, refId: "m1" }),
    };
    for (const [path, r] of Object.entries(refused)) {
      assert.equal(r.ok, false, path);
      assert.equal(r.error || r.reason, "money_off", `${path}: ${JSON.stringify(r)}`);
    }
    assert.equal(rows(), n);
    assert.deepEqual(used, [], "Stripe is never asked");
  });
});
