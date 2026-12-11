/**
 * The six money holes found before switching Stripe to real keys, each pinned.
 *
 *   1. A placeholder key read as "Stripe on": the buy button showed as live
 *      and every purchase then failed. Placeholders must leave payments OFF.
 *   2. Buy CC, "buy" from your own second account through
 *      /api/economy/marketplace-purchase (seller and price came from the
 *      body), and the seller credit became earned, withdrawable CC. A sale
 *      must now be a real published listing, and nobody can buy from self.
 *   3. Chargebacks were only logged and dashboard refunds had no handler, so
 *      the buyer kept the CC. The coin is now clawed back, idempotently.
 *   4. account.updated for a creator's connected account only reaches a
 *      Connect endpoint, so onboarding never completed. Status is now applied
 *      from Stripe's account object by one shared function.
 *   5. (lens payments → owner's account: pinned in the retail / services /
 *      healthcare / accounting / government domain tests.)
 *   6. The treasury minted the sticker price as cash; it now records the cash
 *      Stripe actually paid out, and reconciliation accounts for the fee.
 *
 * Run: node --test server/tests/economy/stripe-prelive-money-holes.test.js
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import express from "express";
import Database from "better-sqlite3";

import { runMigrations } from "../../migrate.js";
import { executePurchase, executeMarketplacePurchase } from "../../economy/transfer.js";
import { mintCoins, getTreasuryState } from "../../economy/coin-service.js";
import { getBalance } from "../../economy/balances.js";
import { PLATFORM_ACCOUNT_ID } from "../../economy/fees.js";
import { clawBackTokenPurchase, restoreDisputedPurchase, findTokenPurchase } from "../../economy/purchase-clawback.js";
import { runTreasuryReconciliation } from "../../economy/treasury-reconciliation.js";
import { applyConnectAccountState, handleWebhook, createCheckoutSession, _setStripeClientForTest } from "../../economy/stripe.js";
import { registerEconomyRoutes } from "../../economy/routes.js";
import {
  stripeSecretKey, stripeWebhookSecrets, estimateStripeFeeCents, destinationChargeFields, grossUpForStripeFee,
  payeeConnectedAccount,
} from "../../lib/stripe.js";

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

async function freshDb() {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = OFF");
  await runMigrations(db);
  return db;
}

/** A card purchase of `tokens` CC paid by PaymentIntent `pi`, minted like the webhook does. */
function buyWithCard(db, { userId, tokens, pi, cashCents }) {
  const r = executePurchase(db, {
    userId, amount: tokens,
    metadata: { source: "web", stripePaymentIntentId: pi },
    refId: `stripe_checkout:evt_${pi}`,
  });
  assert.equal(r.ok, true);
  const m = mintCoins(db, { amount: tokens, usdAmount: cashCents / 100, userId, refId: `stripe_mint:evt_${pi}` });
  assert.equal(m.ok, true);
  return r;
}

describe("1 — a placeholder key leaves payments off", () => {
  it("stripeSecretKey refuses placeholders and accepts real-shaped keys", () => {
    const prior = process.env.STRIPE_SECRET_KEY;
    try {
      for (const k of ["", "sk_REPLACE_ME_NOT_A_REAL_KEY", "sk_test_REPLACE_ME", "rk_live_abcdefgh"]) {
        process.env.STRIPE_SECRET_KEY = k;
        assert.equal(stripeSecretKey(), "", `${k || "(empty)"} must not count as configured`);
      }
      process.env.STRIPE_SECRET_KEY = "sk_live_abcd1234EFGH5678";
      assert.equal(stripeSecretKey(), "sk_live_abcd1234EFGH5678");
    } finally {
      if (prior === undefined) delete process.env.STRIPE_SECRET_KEY; else process.env.STRIPE_SECRET_KEY = prior;
    }
  });

  it("every STRIPE_ENABLED flag the UI reads is false under the .env.example placeholder", () => {
    // Module-load constants, so read them in a fresh process with the placeholder set.
    const out = execFileSync(process.execPath, ["--input-type=module", "-e", `
      const lib = await import("./lib/stripe.js");
      const econ = await import("./economy/stripe.js");
      console.log(JSON.stringify({ lib: lib.STRIPE_ENABLED, econ: econ.STRIPE_ENABLED }));
    `], { cwd: SERVER_DIR, env: { ...process.env, STRIPE_SECRET_KEY: "sk_REPLACE_ME_NOT_A_REAL_KEY", NODE_ENV: "test" }, encoding: "utf8" });
    const flags = JSON.parse(out.trim().split("\n").pop());
    assert.deepEqual(flags, { lib: false, econ: false });
  });

  it("webhook secrets: placeholders dropped, the Connect endpoint's secret accepted too", () => {
    const p = process.env.STRIPE_WEBHOOK_SECRET;
    const c = process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
    try {
      process.env.STRIPE_WEBHOOK_SECRET = "whsec_REPLACE_ME";
      process.env.STRIPE_CONNECT_WEBHOOK_SECRET = "whsec_connectabc123";
      assert.deepEqual(stripeWebhookSecrets(), ["whsec_connectabc123"]);
    } finally {
      if (p === undefined) delete process.env.STRIPE_WEBHOOK_SECRET; else process.env.STRIPE_WEBHOOK_SECRET = p;
      if (c === undefined) delete process.env.STRIPE_CONNECT_WEBHOOK_SECRET; else process.env.STRIPE_CONNECT_WEBHOOK_SECRET = c;
    }
  });
});

describe("2 — purchased CC cannot be paid to yourself to become withdrawable", () => {
  let db; let server; let base;
  before(async () => {
    db = await freshDb();
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { const u = req.headers["x-test-user"]; if (u) req.user = { id: String(u), role: "member" }; next(); });
    registerEconomyRoutes(app, db, { structuredLog: () => {} });
    await new Promise((r) => { server = app.listen(0, "127.0.0.1", r); });
    base = `http://127.0.0.1:${server.address().port}`;
    db.prepare(`INSERT INTO marketplace_listings (id, owner_user_id, title, price_cents, visibility) VALUES ('lst_pub', 'alt', 'Thing', 2500, 'published')`).run();
    db.prepare(`INSERT INTO marketplace_listings (id, owner_user_id, title, price_cents, visibility) VALUES ('lst_own', 'mule', 'Mine', 2500, 'published')`).run();
    db.prepare(`INSERT INTO marketplace_listings (id, owner_user_id, title, price_cents, visibility) VALUES ('lst_draft', 'alt', 'Draft', 2500, 'draft')`).run();
    buyWithCard(db, { userId: "mule", tokens: 100, pi: "pi_mule", cashCents: 9680 });
  });
  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    db?.close();
  });

  const post = (user, body) => fetch(`${base}/api/economy/marketplace-purchase`, {
    method: "POST", headers: { "content-type": "application/json", "x-test-user": user }, body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, body: await r.json() }));

  it("the ledger refuses any marketplace sale where buyer and seller are the same account", () => {
    const r = executeMarketplacePurchase(db, { buyerId: "mule", sellerId: "mule", amount: 10, listingId: "x" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "cannot_buy_from_self");
  });

  it("a sale with no real listing — seller and amount from the body — is refused", async () => {
    const r = await post("mule", { seller_id: "alt", amount: 90 });
    assert.equal(r.status, 400);
    assert.equal(r.body.error, "missing_listing_id");
    const fake = await post("mule", { seller_id: "alt", amount: 90, listing_id: "made_up" });
    assert.equal(fake.status, 404);
    const draft = await post("mule", { listing_id: "lst_draft" });
    assert.equal(draft.status, 404, "an unpublished listing is not for sale");
    assert.equal(getBalance(db, "alt").balance, 0, "no CC reached the other account");
  });

  it("buying your own listing is refused", async () => {
    const r = await post("mule", { listing_id: "lst_own" });
    assert.equal(r.status, 400);
    assert.equal(r.body.error, "cannot_buy_from_self");
  });

  it("the listing sets the price and seller; a client that disagrees is refused", async () => {
    const wrongPrice = await post("mule", { listing_id: "lst_pub", amount: 90 });
    assert.equal(wrongPrice.status, 409);
    assert.equal(wrongPrice.body.error, "price_mismatch");
    const wrongSeller = await post("mule", { listing_id: "lst_pub", seller_id: "someone_else" });
    assert.equal(wrongSeller.status, 409);
    const ok = await post("mule", { listing_id: "lst_pub" });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(getBalance(db, "mule").balance, Math.round((98.54 - 25) * 100) / 100, "charged the listing price, 25 CC");
  });
});

describe("3 — refunds and chargebacks take the coin back", () => {
  let db;
  before(async () => { db = await freshDb(); });
  after(() => db?.close());

  it("finds the card purchase by its PaymentIntent", () => {
    buyWithCard(db, { userId: "buyer", tokens: 100, pi: "pi_refund", cashCents: 9680 });
    const p = findTokenPurchase(db, "pi_refund");
    assert.deepEqual(p, { userId: "buyer", netCents: 9854, feeCents: 146, grossCents: 10000 });
  });

  it("a partial refund claws back the matching share; a re-delivery takes nothing more", () => {
    const before = getTreasuryState(db);
    const r = clawBackTokenPurchase(db, { paymentIntentId: "pi_refund", reason: "refund", fraction: 0.5, cashOutCents: 5000, sourceId: "ch_1" });
    assert.equal(r.action, "clawed_back");
    assert.equal(getBalance(db, "buyer").balance, 49.27, "half of the 98.54 CC credited");
    const again = clawBackTokenPurchase(db, { paymentIntentId: "pi_refund", reason: "refund", fraction: 0.5, cashOutCents: 5000, sourceId: "ch_1" });
    assert.equal(again.action, "already_clawed_back");
    assert.equal(getBalance(db, "buyer").balance, 49.27);
    const after1 = getTreasuryState(db);
    assert.equal(Math.round((before.total_coins - after1.total_coins) * 100), 5000, "50 coins left the treasury");
    assert.equal(Math.round((before.total_usd - after1.total_usd) * 100), 5000, "$50 cash refunded");
  });

  it("the rest of the refund takes only the difference", () => {
    clawBackTokenPurchase(db, { paymentIntentId: "pi_refund", reason: "refund", fraction: 1, cashOutCents: 5000, sourceId: "ch_1" });
    assert.equal(getBalance(db, "buyer").balance, 0);
  });

  it("a chargeback after the coin was spent leaves a debt that blocks spending", () => {
    buyWithCard(db, { userId: "spender", tokens: 100, pi: "pi_cb", cashCents: 9680 });
    const spend = executeMarketplacePurchase(db, { buyerId: "spender", sellerId: "shop", amount: 90, listingId: "l" });
    assert.equal(spend.ok, true);
    const r = clawBackTokenPurchase(db, { paymentIntentId: "pi_cb", reason: "dispute", fraction: 1, cashOutCents: 11500, sourceId: "dp_1" });
    assert.equal(r.action, "clawed_back");
    assert.equal(getBalance(db, "spender").balance, Math.round((8.54 - 98.54) * 100) / 100, "-90 CC owed");
    const debt = db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'chargeback_debt' AND user_id = 'spender'").get();
    assert.equal(debt.c, 1);
    const blocked = executeMarketplacePurchase(db, { buyerId: "spender", sellerId: "shop", amount: 1, listingId: "l" });
    assert.equal(blocked.ok, false, "a negative balance cannot spend");
  });

  it("a won dispute gives the coin back once", () => {
    const r = restoreDisputedPurchase(db, { paymentIntentId: "pi_cb", disputeId: "dp_1", cashInCents: 10000 });
    assert.equal(r.action, "restored");
    assert.equal(getBalance(db, "spender").balance, 8.54);
    assert.equal(restoreDisputedPurchase(db, { paymentIntentId: "pi_cb", disputeId: "dp_1", cashInCents: 10000 }).action, "already_restored");
    assert.equal(getBalance(db, "spender").balance, 8.54);
  });

  it("the platform's purchase-fee share is clawed back too", () => {
    const platformRows = db.prepare(`
      SELECT COUNT(*) AS c FROM economy_ledger
      WHERE type = 'REVERSAL' AND from_user_id = ? AND json_extract(metadata_json, '$.clawbackFor') = 'pi_refund'
    `).get(PLATFORM_ACCOUNT_ID);
    assert.ok(platformRows.c >= 1);
  });

  it("a payment that is not a CC purchase is left alone", () => {
    const r = clawBackTokenPurchase(db, { paymentIntentId: "pi_unknown", reason: "refund", fraction: 1, cashOutCents: 100 });
    assert.equal(r.action, "not_a_token_purchase");
  });
});

describe("4 — creator onboarding completes from Stripe's account object", () => {
  let db;
  before(async () => {
    db = await freshDb();
    db.prepare(`INSERT INTO stripe_connected_accounts (id, user_id, stripe_account_id, onboarding_complete, created_at, updated_at)
      VALUES ('sa_1', 'creator', 'acct_creator', 0, datetime('now'), datetime('now'))`).run();
  });
  after(() => db?.close());

  it("a submitted, payout-enabled account becomes ready even without charges_enabled", () => {
    const r = applyConnectAccountState(db, "acct_creator", { details_submitted: true, payouts_enabled: true, charges_enabled: false }, "test");
    assert.deepEqual(r, { userId: "creator", ready: true });
    assert.equal(payeeConnectedAccount(db, "creator"), "acct_creator");
  });

  it("a later restriction turns payouts back off", () => {
    applyConnectAccountState(db, "acct_creator", { details_submitted: true, payouts_enabled: false }, "test");
    assert.equal(payeeConnectedAccount(db, "creator"), null);
  });

  it("an unknown account is ignored", () => {
    assert.equal(applyConnectAccountState(db, "acct_nobody", { details_submitted: true, payouts_enabled: true }, "test"), null);
  });
});

describe("5 — lens charges go to the owner's account", () => {
  it("the payer is charged the card fee on top; the owner gets the full price", () => {
    assert.deepEqual(destinationChargeFields("acct_shop", 10000), {
      amount: "10330",
      on_behalf_of: "acct_shop",
      "transfer_data[destination]": "acct_shop",
      application_fee_amount: "330",
      "metadata[concord_base_cents]": "10000",
      "metadata[concord_card_fee_cents]": "330",
    });
    // Stripe's estimated cut of the charged $103.30 is exactly the $3.30.
    assert.equal(estimateStripeFeeCents(10330), 330);
  });

  it("the gross-up is the smallest charge that leaves the full price", () => {
    for (let base = 50; base < 300000; base += 37) {
      const { chargeCents } = grossUpForStripeFee(base);
      assert.ok(chargeCents - estimateStripeFeeCents(chargeCents) >= base, `base ${base}`);
      assert.ok(chargeCents - 1 - estimateStripeFeeCents(chargeCents - 1) < base, `base ${base} overcharged`);
    }
  });
});

describe("6 — the treasury holds the real cash, net of Stripe's fee", () => {
  let db;
  before(async () => { db = await freshDb(); });
  after(() => db?.close());

  it("Stripe's fee is 2.9% + 30¢", () => {
    assert.equal(estimateStripeFeeCents(10000), 320);
    assert.equal(estimateStripeFeeCents(100), 33);
    assert.equal(estimateStripeFeeCents(0), 0);
  });

  it("a $100 purchase adds $96.80 of cash and 100 coins", () => {
    const t0 = getTreasuryState(db);
    buyWithCard(db, { userId: "b", tokens: 100, pi: "pi_t", cashCents: 9680 });
    const t1 = getTreasuryState(db);
    assert.equal(Math.round((t1.total_usd - t0.total_usd) * 100), 9680);
    assert.equal(Math.round((t1.total_coins - t0.total_coins) * 100), 10000);
  });

  it("reconciliation expects the net cash, so the fee is not reported as drift", () => {
    const r = runTreasuryReconciliation(db);
    assert.equal(r.ok, true);
    const details = db.prepare("SELECT details_json FROM treasury_reconciliation_log ORDER BY created_at DESC LIMIT 1").get();
    const d = JSON.parse(details.details_json);
    assert.equal(d.ledger.processingCost, 3.2);
    assert.equal(d.ledger.expectedTreasury, 96.8);
    assert.equal(d.drifts.treasury, 0);
  });
});

describe("7 — card costs are the user's, never Concord's", () => {
  // A $100 coin purchase is charged $103.30: $3.30 is the card fee the buyer
  // pays on top, so Stripe's 2.9% + 30¢ of $103.30 leaves exactly $100 to back
  // the 100 coins. Anything a refund or dispute costs beyond the coin coming
  // back is charged to whoever caused it.
  let db;
  const reversals = [];
  const transfers = [];
  const failReversal = new Set();
  const fake = {
    webhooks: { constructEvent: (raw) => JSON.parse(raw) },
    charges: { retrieve: async (id) => charges[id] },
    transfers: {
      retrieve: async (id) => ({ id, amount: 10000, amount_reversed: reversedSoFar(id), destination: "acct_shop", currency: "usd" }),
      createReversal: async (id, body) => {
        if (failReversal.has(id)) throw new Error("insufficient_funds");
        reversals.push({ id, amount: body.amount, metadata: body.metadata });
        return { id: `trr_${reversals.length}` };
      },
      create: async (body, opts) => { transfers.push({ ...body, idempotencyKey: opts?.idempotencyKey }); return { id: `tr_back_${transfers.length}` }; },
      listReversals: async (id) => ({ data: reversals.filter((r) => r.id === id) }),
    },
  };
  const reversedSoFar = (id) => reversals.filter((r) => r.id === id).reduce((n, r) => n + r.amount, 0);
  const charges = {
    ch_lens_d: { id: "ch_lens_d", amount: 10330, transfer: "tr_lens_d", on_behalf_of: "acct_shop", metadata: { concord_base_cents: "10000" } },
  };
  let n = 0;
  const send = (type, object, extra = {}) => handleWebhook(db, {
    rawBody: JSON.stringify({ id: `evt_${++n}`, type, data: { object, ...extra } }),
    signature: "t=1,v1=fake",
  });
  const priorSecret = process.env.STRIPE_WEBHOOK_SECRET;

  before(async () => {
    db = await freshDb();
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_card_costs";
    _setStripeClientForTest(fake);
    db.prepare("INSERT INTO stripe_connected_accounts (id, user_id, stripe_account_id, onboarding_complete) VALUES ('sca1', 'shop', 'acct_shop', 1)").run();
    // Other people's coin, as in any live economy: card costs are debts, and
    // burning them needs coin in the treasury beyond the buyer's own.
    buyWithCard(db, { userId: "bystander", tokens: 1000, pi: "pi_bystander", cashCents: 100000 });
  });
  after(() => {
    _setStripeClientForTest(null);
    if (priorSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET; else process.env.STRIPE_WEBHOOK_SECRET = priorSecret;
    db?.close();
  });

  const tokenCharge = (pi, refunded) => ({
    id: `ch_${pi}`, payment_intent: pi, amount: 10330, amount_refunded: refunded,
    metadata: { concord_base_cents: "10000", concord_card_fee_cents: "330" },
  });

  it("buying 100 CC charges $103.30: the price, and the card fee as its own line", async () => {
    let params;
    fake.checkout = { sessions: { create: async (p) => { params = p; return { id: "cs_1", url: "https://checkout.example/cs_1" }; } } };
    const r = await createCheckoutSession(db, { userId: "buyer9", tokens: 100 });
    assert.equal(r.ok, true);
    assert.deepEqual([r.priceUsd, r.cardFeeUsd, r.totalUsd], [100, 3.3, 103.3]);
    assert.deepEqual(params.line_items.map((l) => [l.price_data.product_data.name, l.price_data.unit_amount]), [
      ["100 Concord Tokens", 10000],
      ["Card processing fee (Stripe)", 330],
    ]);
    assert.equal(params.payment_intent_data.metadata.concord_base_cents, "10000");
  });

  it("refunding only the coin price takes the coin and nothing more", async () => {
    buyWithCard(db, { userId: "r1", tokens: 100, pi: "pi_r1", cashCents: 10000 });
    const r = await send("charge.refunded", tokenCharge("pi_r1", 10000));
    assert.equal(r.ok, true);
    assert.equal(getBalance(db, "r1").balance, 0);
  });

  it("refunding the card fee too charges the buyer the $3.30 Stripe kept", async () => {
    buyWithCard(db, { userId: "r2", tokens: 100, pi: "pi_r2", cashCents: 10000 });
    await send("charge.refunded", tokenCharge("pi_r2", 10330));
    assert.equal(getBalance(db, "r2").balance, -3.3);
    // A re-delivery (new event id, same refund) charges nothing more.
    await send("charge.refunded", tokenCharge("pi_r2", 10330), { previous_attributes: { amount_refunded: 0 } });
    assert.equal(getBalance(db, "r2").balance, -3.3);
  });

  it("a lost chargeback charges the buyer the card fee and Stripe's $15 dispute fee", async () => {
    buyWithCard(db, { userId: "d1", tokens: 100, pi: "pi_d1", cashCents: 10000 });
    await send("charge.dispute.created", {
      id: "dp_d1", payment_intent: "pi_d1", amount: 10330, charge: tokenCharge("pi_d1", 0),
      balance_transactions: [{ net: -11830 }],
    });
    assert.equal(getBalance(db, "d1").balance, -18.3, "coin back, plus $3.30 card fee and $15 dispute fee owed");
  });

  it("a won chargeback restores the coin and the card costs, less a dispute fee Stripe kept", async () => {
    await send("charge.dispute.closed", {
      id: "dp_d1", payment_intent: "pi_d1", amount: 10330, status: "won", charge: "ch_pi_d1",
      balance_transactions: [{ net: -11830 }, { net: 10330 }],
    });
    assert.equal(getBalance(db, "d1").balance, 83.54, "98.54 CC back, the kept $15 fee still owed");
  });

  it("a fully refunded lens payment reverses the owner's $100 and charges them the $3.30 card fee", async () => {
    await send("charge.refunded", {
      id: "ch_lens_r", amount: 10330, amount_refunded: 10330, transfer: "tr_lens_r", on_behalf_of: "acct_shop",
      metadata: { concord_base_cents: "10000", concord_user_id: "shop" },
    });
    assert.deepEqual(reversals.filter((r) => r.id === "tr_lens_r").map((r) => r.amount), [10000]);
    assert.equal(getBalance(db, "shop").balance, -3.3);
  });

  it("a lens chargeback the owner's Stripe balance cannot cover is charged to the owner in full", async () => {
    failReversal.add("tr_lens_d");
    await send("charge.dispute.created", {
      id: "dp_lens", amount: 10330, charge: "ch_lens_d", balance_transactions: [{ net: -11830 }],
    });
    assert.equal(getBalance(db, "shop").balance, Math.round((-3.3 - 118.3) * 100) / 100);
    failReversal.delete("tr_lens_d");
  });

  it("winning that dispute refunds the owner's card costs; nothing was reversed, so no transfer back", async () => {
    await send("charge.dispute.closed", {
      id: "dp_lens", amount: 10330, status: "won", charge: "ch_lens_d",
      balance_transactions: [{ net: -11830 }, { net: 11830 }],
    });
    assert.equal(transfers.length, 0);
    assert.equal(getBalance(db, "shop").balance, -3.3);
  });

  it("a lens chargeback that was reversed, then won, sends the reversed $100 back once", async () => {
    charges.ch_lens_w = { id: "ch_lens_w", amount: 10330, transfer: "tr_lens_w", on_behalf_of: "acct_shop", metadata: { concord_base_cents: "10000" } };
    await send("charge.dispute.created", { id: "dp_w", amount: 10330, charge: "ch_lens_w", balance_transactions: [{ net: -11830 }] });
    assert.equal(getBalance(db, "shop").balance, Math.round((-3.3 - 18.3) * 100) / 100, "$100 reversed on Stripe; $18.30 card costs owed");
    const won = { id: "dp_w", amount: 10330, status: "won", charge: "ch_lens_w", balance_transactions: [{ net: -11830 }, { net: 10330 }] };
    await send("charge.dispute.closed", won);
    await send("charge.dispute.closed", won);
    const sent = transfers.filter((t) => t.metadata?.disputeId === "dp_w");
    assert.equal(new Set(sent.map((t) => t.idempotencyKey)).size, 1, "a re-delivery reuses the idempotency key, so Stripe pays once");
    assert.equal(transfers[0].amount, 10000);
    assert.equal(getBalance(db, "shop").balance, Math.round((-3.3 - 15) * 100) / 100, "card fee back; the $15 Stripe kept stays owed");
  });

  it("the treasury stays whole across all of it", () => {
    const t = runTreasuryReconciliation(db);
    assert.equal(t.reconciliation.invariantHolds, true);
    assert.equal(t.reconciliation.drifts.treasury, 0, "expected cash matches the treasury exactly");
    assert.equal(t.reconciliation.drifts.coins, 0, "treasury coins match the ledger, debts included");
    const state = getTreasuryState(db);
    assert.ok(state.total_usd + 0.001 >= state.total_coins, `usd ${state.total_usd} backs coins ${state.total_coins}`);
  });
});
