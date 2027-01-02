import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import {
  cashoutLive,
  depositsLive,
  marketplaceLive,
} from "../../economy/money-gate.js";
import { burnCoins, mintCoins } from "../../economy/coin-service.js";
import { createCheckoutSession, processStripeWithdrawal, _setStripeClientForTest } from "../../economy/stripe.js";
import { executeMarketplacePurchase, executePurchase, executeTransfer } from "../../economy/transfer.js";
import { processWithdrawal, requestWithdrawal } from "../../economy/withdrawals.js";

const STAGE_ENV_KEYS = [
  "CONCORD_MONEY_LIVE",
  "CONCORD_DEPOSITS_LIVE",
  "CONCORD_MARKETPLACE_LIVE",
  "CONCORD_CASHOUT_LIVE",
  "STRIPE_SECRET_KEY",
];
const savedEnv = Object.fromEntries(STAGE_ENV_KEYS.map((key) => [key, process.env[key]]));

afterEach(() => {
  for (const key of STAGE_ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  _setStripeClientForTest(null);
});

function setStages({ global = "0", deposits = "0", marketplace = "0", cashout = "0" } = {}) {
  process.env.CONCORD_MONEY_LIVE = global;
  process.env.CONCORD_DEPOSITS_LIVE = deposits;
  process.env.CONCORD_MARKETPLACE_LIVE = marketplace;
  process.env.CONCORD_CASHOUT_LIVE = cashout;
}

function moneyDb() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE economy_ledger (
      id TEXT PRIMARY KEY, type TEXT NOT NULL, from_user_id TEXT, to_user_id TEXT,
      amount REAL NOT NULL, fee REAL NOT NULL DEFAULT 0, net REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'complete', metadata_json TEXT DEFAULT '{}',
      request_id TEXT, ip TEXT, ref_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE treasury (
      id TEXT PRIMARY KEY, total_usd REAL DEFAULT 0, total_coins REAL DEFAULT 0, updated_at TEXT
    );
    INSERT INTO treasury VALUES ('treasury_main', 10000, 10000, '');
    CREATE TABLE treasury_events (
      id TEXT PRIMARY KEY, event_type TEXT, amount REAL, usd_before REAL,
      usd_after REAL, coins_before REAL, coins_after REAL, ref_id TEXT,
      metadata_json TEXT, created_at TEXT
    );
    CREATE TABLE economy_withdrawals (
      id TEXT PRIMARY KEY, user_id TEXT, amount REAL, fee REAL, net REAL,
      status TEXT, created_at TEXT, updated_at TEXT
    );
    INSERT INTO economy_ledger
      (id, type, to_user_id, amount, fee, net, status, metadata_json)
    VALUES
      ('escrow_seed', 'TRANSFER', '__ESCROW__', 10, 0, 10, 'complete', '{"source":"test_seed"}');
  `);
  return db;
}

describe("staged money switches", () => {
  it("all 16 global/deposit/marketplace/cashout combinations match exact-'1' stage helpers", () => {
    for (let mask = 0; mask < 16; mask += 1) {
      const env = {
        CONCORD_MONEY_LIVE: mask & 1 ? "1" : "0",
        CONCORD_DEPOSITS_LIVE: mask & 2 ? "1" : "0",
        CONCORD_MARKETPLACE_LIVE: mask & 4 ? "1" : "0",
        CONCORD_CASHOUT_LIVE: mask & 8 ? "1" : "0",
      };
      assert.equal(depositsLive(env), Boolean(mask & 1) && Boolean(mask & 2), `mask ${mask}`);
      assert.equal(marketplaceLive(env), Boolean(mask & 1) && Boolean(mask & 4), `mask ${mask}`);
      assert.equal(cashoutLive(env), Boolean(mask & 1) && Boolean(mask & 8), `mask ${mask}`);
    }

    for (const value of ["", "0", "true", "yes", "01", " 1"]) {
      const env = {
        CONCORD_MONEY_LIVE: "1",
        CONCORD_DEPOSITS_LIVE: value,
        CONCORD_MARKETPLACE_LIVE: value,
        CONCORD_CASHOUT_LIVE: value,
      };
      assert.equal(depositsLive(env), false, value);
      assert.equal(marketplaceLive(env), false, value);
      assert.equal(cashoutLive(env), false, value);
    }
  });

  it("coin checkout and ordinary purchase minting require deposits, while paid settlement is a carveout", async () => {
    const db = moneyDb();
    try {
      setStages({ global: "1" });
      const checkout = await createCheckoutSession(db, { userId: "buyer", tokens: 10 });
      assert.equal(checkout.error, "money_off");
      assert.equal(mintCoins(db, { amount: 10, userId: "buyer", refId: "ordinary" }).error, "money_off");
      assert.equal(executePurchase(db, { userId: "buyer", amount: 10, refId: "ordinary_purchase" }).error, "money_off");

      setStages({ global: "0" });
      assert.equal(executePurchase(db, {
        userId: "paid", amount: 10, refId: "paid_checkout",
        internalCarveout: "paid_checkout_settlement",
      }).ok, true);
      assert.equal(mintCoins(db, {
        amount: 10, userId: "paid", refId: "paid_mint",
        internalCarveout: "paid_checkout_settlement",
      }).ok, true);
      assert.equal(mintCoins(db, {
        amount: 5, userId: "paid", refId: "dispute_won",
        internalCarveout: "clawback",
      }).ok, true);
      assert.equal(burnCoins(db, {
        amount: 5, userId: "paid", refId: "dispute_lost",
        internalCarveout: "clawback",
      }).ok, true);
    } finally {
      db.close();
    }
  });

  it("paid marketplace entry points require marketplace; refunds remain carveouts", () => {
    const db = moneyDb();
    try {
      setStages({ global: "1", deposits: "1", cashout: "1" });
      const purchase = executeMarketplacePurchase(db, {
        buyerId: "buyer", sellerId: "seller", amount: 10, listingId: "listing",
      });
      assert.equal(purchase.error, "money_off");

      const refund = executeTransfer(db, {
        from: "__ESCROW__", to: "buyer", amount: 10, type: "TRANSFER",
        internalKind: "refund", metadata: { role: "escrow_refund" },
      });
      assert.equal(refund.ok, true, JSON.stringify(refund));
    } finally {
      db.close();
    }
  });

  it("Stripe and manual withdrawal processing require cashout while withdrawal requests remain ungated", async () => {
    const db = moneyDb();
    try {
      db.prepare(`
        INSERT INTO economy_withdrawals (id, user_id, amount, fee, net, status, created_at, updated_at)
        VALUES ('wd', 'processing_creator', 10, 0, 10, 'approved', datetime('now'), datetime('now'))
      `).run();
      setStages({ global: "1", deposits: "1", marketplace: "1" });
      process.env.STRIPE_SECRET_KEY = "sk_test_cashout_gate";
      let stripeUsed = false;
      _setStripeClientForTest(new Proxy({}, {
        get() {
          stripeUsed = true;
          return () => { throw new Error("Stripe should not be reached"); };
        },
      }));

      const stripe = await processStripeWithdrawal(db, { withdrawalId: "wd" });
      assert.equal(stripe.error, "money_off");
      assert.equal(stripeUsed, false, "cash-out refusal precedes Stripe access");
      const manual = processWithdrawal(db, { withdrawalId: "wd" });
      assert.equal(manual.error, "money_off");
      assert.equal(
        db.prepare("SELECT status FROM economy_withdrawals WHERE id = 'wd'").get().status,
        "approved",
      );

      db.prepare(`
        INSERT INTO economy_ledger
          (id, type, to_user_id, amount, fee, net, status, metadata_json, created_at)
        VALUES
          ('earned_credit', 'MARKETPLACE_PURCHASE', 'creator', 20, 0, 20, 'complete',
           '{"role":"credit"}', datetime('now', '-15 days'))
      `).run();
      const request = requestWithdrawal(db, { userId: "creator", amount: 15 });
      assert.equal(request.ok, true, JSON.stringify(request));
    } finally {
      db.close();
    }
  });
});
