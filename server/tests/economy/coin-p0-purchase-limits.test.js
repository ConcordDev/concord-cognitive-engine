/**
 * P0: 1 coin = $1, a $5 minimum
 * purchase, and $2,000 per user per rolling 24h counting completed and
 * still-open checkout sessions. Replaces the 100,000-coin single-checkout
 * limit, the routes' 1..1,000,000 range and lib/stripe.js's
 * 100-coins-per-$1 default.
 *
 * Run: node --test server/tests/economy/coin-p0-purchase-limits.test.js
 */

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

// Settlement subject: purchases/payouts must move here, so money is
// explicitly ON for this file only (economy/money-gate.js; default OFF).
process.env.CONCORD_MONEY_LIVE = "1";
process.env.CONCORD_DEPOSITS_LIVE = "1";

import { runMigrations } from "../../migrate.js";
import * as libStripe from "../../lib/stripe.js";
import { createCheckoutSession, handleWebhook, _setStripeClientForTest } from "../../economy/stripe.js";

const here = path.dirname(fileURLToPath(import.meta.url));
// Checkout creation is money-gated; this suite is its subject, opt in explicitly.
process.env.CONCORD_MONEY_LIVE = "1";
process.env.CONCORD_DEPOSITS_LIVE = "1";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_purchase_limits";

let db;
let created;
beforeEach(async () => {
  db = new Database(":memory:");
  await runMigrations(db);
  created = [];
  let n = 0;
  _setStripeClientForTest({
    checkout: {
      sessions: {
        create: async (params) => {
          created.push(params);
          n += 1;
          return { id: `cs_test_${n}`, url: `https://checkout.stripe.test/${n}` };
        },
      },
    },
  });
});
afterEach(() => {
  _setStripeClientForTest(null);
  try { db.close(); } catch { /* noop */ }
});

describe("P0: 1 coin = $1, fixed", () => {
  it("lib/stripe.js exports the locked peg and no TOKENS_PER_USD", () => {
    assert.equal(libStripe.CENTS_PER_COIN, 100);
    assert.equal(libStripe.MIN_COIN_PURCHASE, 5);
    assert.equal(libStripe.MAX_COIN_PURCHASE_PER_DAY_CENTS, 200_000);
    assert.equal("TOKENS_PER_USD" in libStripe, false, "the 100-coins-per-$1 default is gone");
  });

  it("no money path reads a TOKENS_PER_USD override", () => {
    for (const f of ["../../lib/stripe.js", "../../economy/stripe.js", "../../routes/mobile-checkout.js"]) {
      const src = fs.readFileSync(path.join(here, f), "utf8");
      assert.doesNotMatch(src, /process\.env\.TOKENS_PER_USD/, f);
    }
  });

  it("20 coin is priced at 2000¢", async () => {
    const r = await createCheckoutSession(db, { userId: "u1", tokens: 20 });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(created[0].line_items[0].price_data.unit_amount, 2000);
    assert.ok(created[0].expires_at > Date.now() / 1000, "abandoned sessions expire");
  });
});

describe("P0: $5 minimum, $2,000 per rolling 24h", () => {
  it("rejects under 5 coin with below_minimum_purchase (spec R2), and fractional coin", async () => {
    for (const tokens of [0, 1, 4]) {
      const r = await createCheckoutSession(db, { userId: "u1", tokens });
      assert.equal(r.ok, false, String(tokens));
      assert.equal(r.error, "below_minimum_purchase");
      assert.equal(r.min, 5);
    }
    for (const tokens of [4.5, 20.5]) {
      const r = await createCheckoutSession(db, { userId: "u1", tokens });
      assert.equal(r.ok, false, String(tokens));
      assert.equal(r.error, "invalid_token_amount");
    }
    assert.equal((await createCheckoutSession(db, { userId: "u1", tokens: 5 })).ok, true);
  });

  it("$2,000 in one checkout is accepted; 100,000 is not", async () => {
    assert.equal((await createCheckoutSession(db, { userId: "u1", tokens: 2000 })).ok, true);
    const big = await createCheckoutSession(db, { userId: "u2", tokens: 100_000 });
    assert.equal(big.ok, false);
    assert.equal(big.error, "invalid_token_amount");
  });

  it("a purchase that takes the rolling 24h total over $2,000 → daily_purchase_cap (spec test 2)", async () => {
    assert.equal((await createCheckoutSession(db, { userId: "u1", tokens: 1500 })).ok, true);
    assert.equal((await createCheckoutSession(db, { userId: "u1", tokens: 500 })).ok, true, "exactly $2,000 is allowed");
    const over = await createCheckoutSession(db, { userId: "u1", tokens: 5 });
    assert.equal(over.ok, false);
    assert.equal(over.error, "daily_purchase_cap");
    assert.equal(over.usedCoins, 2000);
    assert.equal(created.length, 2, "no Stripe session opened past the cap");
    assert.equal((await createCheckoutSession(db, { userId: "u2", tokens: 2000 })).ok, true, "the cap is per user");
  });

  it("an expired session stops counting; one older than 24h does not count", async () => {
    assert.equal((await createCheckoutSession(db, { userId: "u1", tokens: 2000 })).ok, true);
    assert.equal((await createCheckoutSession(db, { userId: "u1", tokens: 5 })).error, "daily_purchase_cap");

    _setStripeClientForTest({
      webhooks: {
        constructEvent: () => ({
          id: "evt_exp_1", type: "checkout.session.expired",
          data: { object: { id: "cs_test_1", metadata: { userId: "u1", tokens: "2000" } } },
        }),
      },
      checkout: { sessions: { create: async () => ({ id: "cs_test_2", url: "u" }) } },
    });
    const wh = await handleWebhook(db, { rawBody: "{}", signature: "sig" });
    assert.equal(wh.ok, true);
    assert.equal((await createCheckoutSession(db, { userId: "u1", tokens: 2000 })).ok, true);

    db.prepare("UPDATE coin_checkout_sessions SET created_at = datetime('now', '-25 hours')").run();
    _setStripeClientForTest({ checkout: { sessions: { create: async () => ({ id: "cs_test_3", url: "u" }) } } });
    assert.equal((await createCheckoutSession(db, { userId: "u1", tokens: 2000 })).ok, true);
  });
});
