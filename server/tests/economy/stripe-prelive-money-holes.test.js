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
import { recordTransactionBatch } from "../../economy/ledger.js";
import { PLATFORM_ACCOUNT_ID } from "../../economy/fees.js";
import { clawBackTokenPurchase, restoreDisputedPurchase, findTokenPurchase } from "../../economy/purchase-clawback.js";
import { runTreasuryReconciliation } from "../../economy/treasury-reconciliation.js";
import { applyConnectAccountState } from "../../economy/stripe.js";
import { registerEconomyRoutes } from "../../economy/routes.js";
import {
  stripeSecretKey, stripeWebhookSecrets, estimateStripeFeeCents, destinationChargeFields,
  payeeConnectedAccount, shopFeeRate, LENS_PLATFORM_FEE_RATE, NO_FEE_BUSINESS_CODES,
} from "../../lib/stripe.js";

// Settlement subject: paid purchases must settle here, so money is
// explicitly ON for this file only (economy/money-gate.js; default OFF).
process.env.CONCORD_MONEY_LIVE = "1";
process.env.CONCORD_DEPOSITS_LIVE = "1";
process.env.CONCORD_MARKETPLACE_LIVE = "1";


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

  it("every Stripe-enabled flag the UI reads is false under the .env.example placeholder", () => {
    // Read in a fresh process with the placeholder set.
    const out = execFileSync(process.execPath, ["--input-type=module", "-e", `
      const lib = await import("./lib/stripe.js");
      const econ = await import("./economy/stripe.js");
      console.log(JSON.stringify({ lib: lib.stripeEnabled(), econ: econ.stripeEnabled() }));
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
    assert.equal(getBalance(db, "mule").balance, 75, "charged the listing price, 25 CC");
  });
});

describe("3 — refunds and chargebacks take the coin back", () => {
  let db;
  before(async () => {
    db = await freshDb();
    // Other buyers' cash in the treasury. A full refund returns the whole card
    // amount while Stripe keeps its fee, so one purchase alone can't cover
    // its own refund; the burn is atomic now and needs the cash to be there.
    buyWithCard(db, { userId: "bystander", tokens: 100, pi: "pi_bystander", cashCents: 9680 });
  });
  after(() => db?.close());

  it("finds the card purchase by its PaymentIntent", () => {
    buyWithCard(db, { userId: "buyer", tokens: 100, pi: "pi_refund", cashCents: 9680 });
    const p = findTokenPurchase(db, "pi_refund");
    assert.deepEqual(p, { userId: "buyer", netCents: 10000, feeCents: 0, grossCents: 10000 });
  });

  it("a partial refund claws back the matching share; a re-delivery takes nothing more", () => {
    const before = getTreasuryState(db);
    const r = clawBackTokenPurchase(db, { paymentIntentId: "pi_refund", reason: "refund", fraction: 0.5, cashOutCents: 5000, sourceId: "ch_1" });
    assert.equal(r.action, "clawed_back");
    assert.equal(getBalance(db, "buyer").balance, 50, "half of the 100 CC credited");
    const again = clawBackTokenPurchase(db, { paymentIntentId: "pi_refund", reason: "refund", fraction: 0.5, cashOutCents: 5000, sourceId: "ch_1" });
    assert.equal(again.action, "already_clawed_back");
    assert.equal(getBalance(db, "buyer").balance, 50);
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
    assert.equal(getBalance(db, "spender").balance, -90, "-90 CC owed");
    const debt = db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'chargeback_debt' AND user_id = 'spender'").get();
    assert.equal(debt.c, 1);
    const blocked = executeMarketplacePurchase(db, { buyerId: "spender", sellerId: "shop", amount: 1, listingId: "l" });
    assert.equal(blocked.ok, false, "a negative balance cannot spend");
  });

  it("a won dispute gives the coin back once", () => {
    const r = restoreDisputedPurchase(db, { paymentIntentId: "pi_cb", disputeId: "dp_1", cashInCents: 10000 });
    assert.equal(r.action, "restored");
    assert.equal(getBalance(db, "spender").balance, 10);
    assert.equal(restoreDisputedPurchase(db, { paymentIntentId: "pi_cb", disputeId: "dp_1", cashInCents: 10000 }).action, "already_restored");
    assert.equal(getBalance(db, "spender").balance, 10);
  });

  it("a purchase made when the platform still took a fee gives that share back too", () => {
    // Older purchases carry a FEE row beside the credit; new ones never do.
    const platform = getBalance(db, PLATFORM_ACCOUNT_ID).balance;
    recordTransactionBatch(db, [
      { id: "old_credit", type: "TOKEN_PURCHASE", from: null, to: "early", amount: 98.54, fee: 0, net: 98.54, status: "complete", refId: "stripe_checkout:cs_old", metadata: { stripePaymentIntentId: "pi_old" } },
      { id: "old_fee", type: "FEE", from: null, to: PLATFORM_ACCOUNT_ID, amount: 1.46, fee: 0, net: 1.46, status: "complete", refId: "stripe_checkout:cs_old", metadata: {} },
    ]);
    assert.equal(mintCoins(db, { amount: 100, usdAmount: 100, userId: "early", refId: "stripe_mint:cs_old" }).ok, true);
    assert.deepEqual(findTokenPurchase(db, "pi_old"), { userId: "early", netCents: 9854, feeCents: 146, grossCents: 10000 });
    const r = clawBackTokenPurchase(db, { paymentIntentId: "pi_old", reason: "refund", fraction: 1, cashOutCents: 10000, sourceId: "ch_old" });
    assert.equal(r.clawedCents, 10000);
    assert.equal(getBalance(db, "early").balance, 0);
    assert.equal(getBalance(db, PLATFORM_ACCOUNT_ID).balance, platform);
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
  it("destination charge fields name the owner and recover Stripe's fee", () => {
    assert.deepEqual(destinationChargeFields("acct_shop", 10000), {
      on_behalf_of: "acct_shop",
      "transfer_data[destination]": "acct_shop",
      application_fee_amount: "320",
    });
  });

  describe("Concord's share", () => {
    let db;
    const shop = (user, mcc) => {
      db.prepare(`INSERT INTO stripe_connected_accounts (id, user_id, stripe_account_id, onboarding_complete, created_at, updated_at)
        VALUES (?, ?, ?, 0, datetime('now'), datetime('now'))`).run(`sa_${user}`, user, `acct_${user}`);
      applyConnectAccountState(db, `acct_${user}`, { details_submitted: true, payouts_enabled: true, ...(mcc ? { business_profile: { mcc } } : {}) }, "test");
      return `acct_${user}`;
    };
    const feeOn100 = (acct) => destinationChargeFields(acct, 10000, shopFeeRate(db, acct)).application_fee_amount;
    before(async () => { db = await freshDb(); });
    after(() => db?.close());

    it("is 2% of a shop's card payment, on top of Stripe's own fee", () => {
      assert.equal(LENS_PLATFORM_FEE_RATE, 0.02);
      assert.equal(feeOn100(shop("bakery", "5462")), "520");
    });

    it("is nothing for healthcare and government businesses", () => {
      assert.equal(feeOn100(shop("dentist", "8021")), "320");
      assert.equal(feeOn100(shop("court", "9211")), "320");
      for (const code of Object.values(NO_FEE_BUSINESS_CODES).flat()) {
        assert.equal(shopFeeRate(db, shop(`k${code}`, code)), 0, code);
      }
    });

    it("is nothing until Stripe says what kind of business it is", () => {
      assert.equal(feeOn100(shop("newshop", null)), "320");
      assert.equal(shopFeeRate(db, "acct_nobody"), 0);
      assert.equal(shopFeeRate(null, "acct_bakery"), 0);
      applyConnectAccountState(db, "acct_newshop", { details_submitted: true, payouts_enabled: true, business_profile: { mcc: "5999" } }, "test");
      assert.equal(feeOn100("acct_newshop"), "520");
      // A later message that leaves the kind out doesn't wipe it.
      applyConnectAccountState(db, "acct_newshop", { details_submitted: true, payouts_enabled: true }, "test");
      assert.equal(feeOn100("acct_newshop"), "520");
    });

    it("never takes more than the payment itself", () => {
      assert.equal(destinationChargeFields("acct_bakery", 20, 0.02).application_fee_amount, "20");
    });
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
