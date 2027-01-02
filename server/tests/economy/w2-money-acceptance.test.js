import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

process.env.CONCORD_MONEY_LIVE = "1";
process.env.STRIPE_SECRET_KEY = "sk_test_w2_fake_only";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_w2_fake_only";

const { runMigrations } = await import("../../migrate.js");
const {
  createCheckoutSession, handleWebhook, _setStripeClientForTest,
  createConnectOnboarding, processStripeWithdrawal,
} = await import("../../economy/stripe.js");
const { depositChargeCents, cashOutFeeCents } = await import("../../economy/policy-registry.js");
const { calculateFee, PLATFORM_ACCOUNT_ID } = await import("../../economy/fees.js");
const { FEE_RATES_BPS, calculateFeeForType } = await import("../../economy/micro-cc.js");
const { evaluateDepositControl } = await import("../../economy/recon-worker.js");
const { executePurchase } = await import("../../economy/transfer.js");
const { getBalance } = await import("../../economy/balances.js");
const { getTreasuryState, mintCoins } = await import("../../economy/coin-service.js");
const { requestWithdrawal, approveWithdrawal } = await import("../../economy/withdrawals.js");
const { studioTerms } = await import("../../economy/studio-publish.js");
const {
  ensureCommissionTables, requestCommission, respondToCommission,
  holdEscrow, deliverCommission, approveDelivery,
} = await import("../../economy/commission-service.js");
const { settleTransaction } = await import("../../economy/transaction-engine.js");
const { createPurchase, transitionPurchase, recordSettlement } = await import("../../economy/purchases.js");
const { executeCorrection } = await import("../../economy/reconciliation.js");
const { taxCenterPosition } = await import("../../economy/tax-center.js");
const { STUCK_CASH_OUT_MS, stuckPayouts } = await import("../../economy/daily-money-check.js");

let db;
let fakeStripe;
let checkoutParams;
let accountCreates;
let accountLinks;
let transferCalls;
let eventForSignature;

function signedEvent(event) {
  eventForSignature = event;
  return { rawBody: Buffer.from("{}"), signature: "fake-signature" };
}

function installFakeStripe({ amountTotal = 557, balanceNet = 527 } = {}) {
  let session = 0;
  fakeStripe = {
    checkout: {
      sessions: {
        create: async (params) => {
          checkoutParams = params;
          session += 1;
          return { id: `cs_w2_${session}`, url: `https://checkout.invalid/${session}` };
        },
      },
    },
    paymentIntents: {
      retrieve: async () => ({
        latest_charge: { balance_transaction: { net: balanceNet, fee: amountTotal - balanceNet } },
      }),
    },
    webhooks: { constructEvent: () => eventForSignature },
    accounts: {
      create: async (params) => {
        accountCreates.push(params);
        return { id: `acct_w2_${accountCreates.length}` };
      },
      retrieve: async (id) => ({
        id, details_submitted: true, payouts_enabled: true,
        business_profile: { mcc: "5734" },
      }),
    },
    accountLinks: {
      create: async (params) => {
        accountLinks.push(params);
        return { url: "https://connect.invalid/express" };
      },
    },
    transfers: {
      create: async (params, options) => {
        transferCalls.push({ params, options });
        return { id: `tr_w2_${transferCalls.length}` };
      },
    },
  };
  _setStripeClientForTest(fakeStripe);
}

beforeEach(async () => {
  db = new Database(":memory:");
  await runMigrations(db);
  checkoutParams = null;
  accountCreates = [];
  accountLinks = [];
  transferCalls = [];
  eventForSignature = null;
  installFakeStripe();
});

afterEach(() => {
  _setStripeClientForTest(null);
  db.close();
});

describe("W2 deposits", () => {
  it("charges $5.57, credits 5 backed coins, and settles the Checkout session once", async () => {
    assert.equal(depositChargeCents(500), 557);
    assert.equal(FEE_RATES_BPS.TOKEN_PURCHASE, 0);
    assert.equal(calculateFeeForType("TOKEN_PURCHASE", 5_000_000).net, 5_000_000);
    const opened = await createCheckoutSession(db, { userId: "buyer_w2", tokens: 5 });
    assert.equal(opened.ok, true, JSON.stringify(opened));
    assert.equal(
      checkoutParams.line_items.reduce((sum, line) => sum + line.price_data.unit_amount, 0),
      557,
    );

    const event = {
      id: "evt_w2_checkout_1", type: "checkout.session.completed", livemode: false,
      data: { object: {
        id: opened.sessionId, payment_intent: "pi_w2_checkout_1",
        status: "complete", mode: "payment", livemode: false,
        payment_status: "paid", currency: "usd", amount_total: 557,
        metadata: checkoutParams.metadata,
      } },
    };
    assert.equal((await handleWebhook(db, signedEvent(event))).ok, true);
    assert.equal(getBalance(db, "buyer_w2").balance, 5);
    const treasury = getTreasuryState(db);
    assert.equal(treasury.total_coins, 5);
    assert.ok(treasury.total_usd >= treasury.total_coins);

    const replay = structuredClone(event);
    replay.id = "evt_w2_checkout_replay";
    assert.equal((await handleWebhook(db, signedEvent(replay))).ok, true);
    assert.equal(getBalance(db, "buyer_w2").balance, 5, "same Stripe session cannot credit twice");
  });

  it("enforces the $5 minimum plus rolling amount and checkout velocity before Stripe", async () => {
    assert.equal((await createCheckoutSession(db, { userId: "too_small", tokens: 4 })).error, "below_minimum_purchase");

    for (let i = 0; i < 10; i++) {
      db.prepare(`
        INSERT INTO coin_checkout_sessions (session_id, user_id, coins, status, created_at)
        VALUES (?, 'velocity', 5, 'open', datetime('now'))
      `).run(`cs_velocity_${i}`);
    }
    const velocity = evaluateDepositControl(db, { userId: "velocity", amountCents: 500 });
    assert.equal(velocity.ok, false);
    assert.equal(velocity.error, "velocity_limit_exceeded");
    assert.equal(velocity.velocity.count, 10);

    db.prepare("DELETE FROM coin_checkout_sessions WHERE user_id = 'velocity'").run();
    db.prepare(`
      INSERT INTO coin_checkout_sessions (session_id, user_id, coins, status, created_at)
      VALUES ('cs_cap', 'cap_user', 1995, 'open', datetime('now'))
    `).run();
    const capped = await createCheckoutSession(db, { userId: "cap_user", tokens: 10 });
    assert.equal(capped.error, "daily_purchase_cap");
  });
});

describe("W2 marketplace rails and reversal", () => {
  it("uses 4% for a $100 creative/studio/commission sale", () => {
    assert.deepEqual(calculateFee("MARKETPLACE_PURCHASE", 100), {
      fee: 4, net: 96, rate: 0.04,
    });
    assert.equal(studioTerms().marketplaceFeeRate, 0.04);

    ensureCommissionTables(db);
    executePurchase(db, { userId: "client", amount: 100 });
    const requested = requestCommission(db, {
      clientId: "client", creatorId: "creative", brief: "Exact cents", proposedPrice: 100,
    });
    respondToCommission(db, { requestId: requested.request.id, creatorId: "creative", action: "ACCEPT" });
    assert.equal(holdEscrow(db, {
      requestId: requested.request.id, clientId: "client", amount: 100,
    }).ok, true);
    deliverCommission(db, { requestId: requested.request.id, creatorId: "creative", dtuId: "dtu_w2" });
    const released = approveDelivery(db, { requestId: requested.request.id, clientId: "client" });
    assert.equal(released.fee, 4);
    assert.equal(released.released, 96);
    assert.equal(getBalance(db, "creative").balance, 96);
    assert.equal(getBalance(db, PLATFORM_ACCOUNT_ID).balance, 4);
  });

  it("bases royalty on the 96 net and reverses fee, seller, buyer and royalty legs together", () => {
    executePurchase(db, { userId: "buyer_refund", amount: 100, refId: "seed_refund_buyer" });
    const before = {
      buyer: getBalance(db, "buyer_refund").balance,
      seller: getBalance(db, "seller_refund").balance,
      royalty: getBalance(db, "royalty_refund").balance,
      platform: getBalance(db, PLATFORM_ACCOUNT_ID).balance,
    };
    createPurchase(db, {
      purchaseId: "pur_w2_refund", buyerId: "buyer_refund",
      sellerId: "seller_refund", listingId: "lst_w2_refund",
      amount: 100, source: "marketplace",
    });
    transitionPurchase(db, "pur_w2_refund", "PAID");
    const sale = settleTransaction(db, {
      type: "marketplace",
      payerId: "buyer_refund",
      payeeId: "seller_refund",
      amount: 100,
      royaltyRecipients: [{
        recipientId: "royalty_refund", contentId: "parent_w2",
        generation: 0, weight: 1,
      }],
      refId: "marketplace:pur_w2_refund",
      royaltyRefId: "marketplace:pur_w2_refund:royalties",
      metadata: { purchaseId: "pur_w2_refund" },
    });
    assert.equal(sale.ok, true, JSON.stringify(sale));
    assert.equal(sale.quote.feeCents, 400);
    assert.equal(sale.quote.royaltyPoolCents, 2016, "21% of the $96 fee-net proceeds");
    recordSettlement(db, "pur_w2_refund", {
      settlementBatchId: sale.batchId, marketplaceFee: sale.fee,
      sellerNet: sale.quote.seller, totalRoyalties: sale.royaltySettlement.totalRoyalties,
    });
    transitionPurchase(db, "pur_w2_refund", "SETTLED");
    transitionPurchase(db, "pur_w2_refund", "FULFILLED");

    const refund = executeCorrection(db, {
      correctionType: "REVERSAL", purchaseId: "pur_w2_refund",
      reason: "w2_refund", actor: "admin_w2",
    });
    assert.equal(refund.ok, true, JSON.stringify(refund));
    assert.deepEqual({
      buyer: getBalance(db, "buyer_refund").balance,
      seller: getBalance(db, "seller_refund").balance,
      royalty: getBalance(db, "royalty_refund").balance,
      platform: getBalance(db, PLATFORM_ACCOUNT_ID).balance,
    }, before, "every settlement leg is restored");
    assert.equal(executeCorrection(db, {
      correctionType: "REVERSAL", purchaseId: "pur_w2_refund",
      reason: "retry", actor: "admin_w2",
    }).idempotent, true);
  });
});

describe("W2 cash-out and Connect", () => {
  it("prices $100 at $1 and caps the fee at $25 from $2500", () => {
    assert.equal(cashOutFeeCents(10_000), 100);
    assert.equal(cashOutFeeCents(250_000), 2500);
    assert.equal(calculateFee("WITHDRAWAL", 100).fee, 1);
    assert.equal(calculateFee("WITHDRAWAL", 2500).fee, 25);
  });

  it("refuses day 13 but permits exactly 14-day settled earned coin and the $15 minimum", () => {
    const seed = (id, hoursAgo) => {
      const ts = new Date(Date.now() - hoursAgo * 3_600_000)
        .toISOString().replace("T", " ").replace("Z", "");
      db.prepare(`
        INSERT INTO economy_ledger
          (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at)
        VALUES (?, 'ROYALTY_PAYOUT', NULL, ?, 100, 0, 100, 'complete', '{"role":"royalty"}', ?)
      `).run(id, id, ts);
    };
    seed("day13", 13 * 24);
    seed("day14", 14 * 24);
    assert.equal(requestWithdrawal(db, { userId: "day13", amount: 15 }).error, "insufficient_earned_balance");
    assert.equal(requestWithdrawal(db, { userId: "day14", amount: 14.99 }).error, "below_minimum_withdrawal");
    const day14 = requestWithdrawal(db, { userId: "day14", amount: 15 });
    assert.equal(day14.ok, true, JSON.stringify(day14));
  });

  it("flags a cash-out only after it has been stuck for more than 48 hours", () => {
    const now = Date.now();
    const at = (age) => new Date(now - age).toISOString();
    db.prepare(`
      INSERT INTO economy_withdrawals (id,user_id,amount,fee,net,status,created_at,updated_at)
      VALUES ('at_48','stuck_user',20,0.2,19.8,'approved',?,?),
             ('over_48','stuck_user',20,0.2,19.8,'processing',?,?)
    `).run(
      at(STUCK_CASH_OUT_MS), at(STUCK_CASH_OUT_MS),
      at(STUCK_CASH_OUT_MS + 1), at(STUCK_CASH_OUT_MS + 1),
    );
    assert.deepEqual(stuckPayouts(db, now).cashOuts.map((row) => row.id), ["over_48"]);
  });

  it("creates an Express account link, records account.updated MCC/readiness, and reports payout by account", async () => {
    const onboard = await createConnectOnboarding(db, { userId: "creator_connect" });
    assert.equal(onboard.ok, true, JSON.stringify(onboard));
    assert.equal(accountCreates[0].type, "express");
    assert.equal(accountCreates[0].capabilities.transfers.requested, true);
    assert.equal(accountLinks[0].account, onboard.stripeAccountId);
    assert.equal(accountLinks[0].type, "account_onboarding");

    const event = {
      id: "evt_w2_account", type: "account.updated", account: onboard.stripeAccountId,
      data: { object: {
        id: onboard.stripeAccountId, details_submitted: true, payouts_enabled: true,
        business_profile: { mcc: "5734" },
      } },
    };
    assert.equal((await handleWebhook(db, signedEvent(event))).ok, true);
    const account = db.prepare(
      "SELECT onboarding_complete, business_mcc FROM stripe_connected_accounts WHERE user_id='creator_connect'",
    ).get();
    assert.equal(account.onboarding_complete, 1);
    assert.equal(account.business_mcc, "5734");
    const cleared = structuredClone(event);
    cleared.id = "evt_w2_account_clear";
    cleared.data.object.business_profile = { mcc: null };
    assert.equal((await handleWebhook(db, signedEvent(cleared))).ok, true);
    assert.equal(db.prepare(
      "SELECT business_mcc FROM stripe_connected_accounts WHERE user_id='creator_connect'",
    ).get().business_mcc, null, "a later Stripe account state clears a stale MCC");

    const ts = new Date(Date.now() - 15 * 86_400_000).toISOString().replace("T", " ").replace("Z", "");
    db.prepare(`
      INSERT INTO economy_ledger
        (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at)
      VALUES ('earned_connect','ROYALTY_PAYOUT',NULL,'creator_connect',100,0,100,
        'complete','{"role":"royalty"}',?)
    `).run(ts);
    assert.equal(mintCoins(db, {
      amount: 100, userId: "creator_connect", usdAmount: 100, refId: "connect_seed",
    }).ok, true);
    const requested = requestWithdrawal(db, { userId: "creator_connect", amount: 100 });
    assert.equal(requested.ok, true, JSON.stringify(requested));
    assert.equal(approveWithdrawal(db, {
      withdrawalId: requested.withdrawal.id, reviewerId: "reviewer",
    }).ok, true);
    const payout = await processStripeWithdrawal(db, { withdrawalId: requested.withdrawal.id });
    assert.equal(payout.ok, true, JSON.stringify(payout));
    assert.equal(transferCalls[0].params.destination, onboard.stripeAccountId);

    const position = taxCenterPosition(db, "creator_connect", {
      taxYear: new Date().getUTCFullYear(),
    });
    assert.equal(position.connectedAccountPayouts.length, 1);
    assert.deepEqual(
      position.connectedAccountPayouts.map((row) => [
        row.stripeAccountId, row.payoutCount, row.grossCents, row.feeCents, row.netCents,
      ]),
      [[onboard.stripeAccountId, 1, 10_000, 100, 9900]],
    );
  });
});
