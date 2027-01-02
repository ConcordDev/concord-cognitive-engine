// economy/stripe.js
// Stripe integration: Checkout sessions, webhook handling, Connect onboarding.
// All token credits go through the append-only ledger. Stripe handles fiat only.

import { randomUUID, createHash } from "crypto";
import { executePurchase } from "./transfer.js";
import { assertMoneyMovementAllowed } from "./money-gate.js";
import { PLATFORM_ACCOUNT_ID, minWithdrawCoins } from "./fees.js";
import { depositChargeCents } from "./policy-registry.js";
import { recordTransactionBatch, generateTxId, appendLedgerStatus, compensatingEntriesFor } from "./ledger.js";
import { economyAudit } from "./audit.js";
import { log } from "../logger.js";
import { getBalance } from "./balances.js";
import { mintCoins, burnCoins } from "./coin-service.js";
import { handleChargeback } from "./chargeback-handler.js";
import { resolveFrontendUrl } from "../lib/frontend-url.js";
import {
  stripeSecretKey, isStripeSecretConfigured, stripeWebhookSecrets, estimateStripeFeeCents,
  CENTS_PER_COIN, MIN_COIN_PURCHASE, MAX_COIN_PURCHASE_PER_DAY_CENTS,
} from "../lib/stripe.js";
import { clawBackTokenPurchase, restoreDisputedPurchase, findTokenPurchase } from "./purchase-clawback.js";
import { earnedCoversWithdrawal } from "./withdrawals.js";
import { moneyLive } from "./money-gate.js";
import { servicesMoneyLive } from "./services-money.js";
import { isAirgapEnabled, airgapOfflineResult } from "../lib/airgap.js";
import { evaluateDepositControl, riskHoldFor } from "./recon-worker.js";
import { handleOperatorSaleEvent, settleForUser, settleWaitingSales } from "./operator-sales.js";

// ── Config ──────────────────────────────────────────────────────────────────

// A placeholder key (sk_REPLACE_ME…) is NOT a configured key: payments stay
// off and the UI shows them as unavailable, rather than reading as on and
// failing at the first buy. See stripeSecretKey() in lib/stripe.js.
// Read lazily, on every call: this module is imported before server.js loads
// .env, so import-time constants never saw a key that lives in .env.
export function stripeEnabled() {
  // Air-gap guard only (identical to lib/stripe.js): payments cannot reach
  // Stripe offline, so they read as off instead of failing at the first
  // charge. Fee/pricing logic is untouched.
  if (isAirgapEnabled()) return false;
  return isStripeSecretConfigured();
}

const MIN_WITHDRAW_TOKENS = minWithdrawCoins(); // ruled 15-coin minimum (config can only raise it)
const MAX_WITHDRAW_TOKENS_PER_DAY = Number(process.env.MAX_WITHDRAW_TOKENS_PER_DAY) || 5000;

function frontendUrl() {
  return resolveFrontendUrl({ mode: "public", extraEnv: ["NEXT_PUBLIC_API_URL"] });
}

let _stripe = null;
let _stripeForTest = null;

/** Tests only: stand in a fake Stripe client (webhooks, transfers, charges). */
export function _setStripeClientForTest(client) {
  _stripeForTest = client || null;
}

async function getStripe() {
  // The SDK opens its own https sockets (not fetch), so it must never be
  // constructed — or handed out — under air-gap.
  if (isAirgapEnabled()) return null;
  if (_stripeForTest) return _stripeForTest;
  if (!stripeEnabled()) return null;
  if (!_stripe) {
    try {
      const Stripe = (await import("stripe")).default;
      _stripe = new Stripe(stripeSecretKey(), { apiVersion: "2023-10-16" });
    } catch (e) {
      console.warn("[Stripe] stripe package not available:", e.message);
    }
  }
  return _stripe;
}

function nowISO() {
  return new Date().toISOString().replace("T", " ").replace("Z", "");
}

// ── Idempotency ─────────────────────────────────────────────────────────────

function isEventProcessed(db, eventId) {
  const row = db.prepare("SELECT event_id FROM stripe_events_processed WHERE event_id = ?").get(eventId);
  return Boolean(row);
}

function markEventProcessed(db, eventId, eventType) {
  db.prepare(
    "INSERT OR IGNORE INTO stripe_events_processed (event_id, event_type, processed_at) VALUES (?, ?, ?)",
  ).run(eventId, eventType, nowISO());
}

// ── Stripe Account Storage ──────────────────────────────────────────────────
//
// A creator can be paid out when their connected account has finished
// onboarding and Stripe will pay out to it. Both are read from Stripe's own
// account object, by the webhook and by refreshConnectStatus below.
function accountReadyForPayouts(account) {
  return Boolean(account?.details_submitted && account?.payouts_enabled);
}

function getStripeAccount(db, userId) {
  return db.prepare("SELECT * FROM stripe_connected_accounts WHERE user_id = ?").get(userId) || null;
}

function upsertStripeAccount(db, userId, stripeAccountId) {
  const now = nowISO();
  db.prepare(`
    INSERT INTO stripe_connected_accounts (id, user_id, stripe_account_id, onboarding_complete, created_at, updated_at)
    VALUES (?, ?, ?, 0, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET stripe_account_id = ?, updated_at = ?
  `).run(
    "sa_" + randomUUID().replace(/-/g, "").slice(0, 16),
    userId, stripeAccountId, now, now,
    stripeAccountId, now,
  );
}

function setOnboardingComplete(db, userId, complete) {
  db.prepare("UPDATE stripe_connected_accounts SET onboarding_complete = ?, updated_at = ? WHERE user_id = ?")
    .run(complete ? 1 : 0, nowISO(), userId);
}

/**
 * Record what Stripe says about a connected account. Shared by the
 * account.updated webhook and refreshConnectStatus. Returns the user it
 * belongs to and whether payouts are ready, or null for an unknown account.
 */
export function applyConnectAccountState(db, accountId, account, source) {
  const row = db.prepare(
    "SELECT user_id, onboarding_complete FROM stripe_connected_accounts WHERE stripe_account_id = ?",
  ).get(accountId);
  if (!row) return null;
  // The kind of business decides Concord's share of its card payments
  // (lib/stripe.js#shopFeeRate).
  const mcc = account?.business_profile?.mcc;
  if (account?.business_profile && Object.hasOwn(account.business_profile, "mcc")) {
    // Stripe owns this field. Persist a cleared value too, so a later
    // account.updated event cannot leave an old fee exemption in place.
    try {
      db.prepare("UPDATE stripe_connected_accounts SET business_mcc = ?, updated_at = ? WHERE stripe_account_id = ?")
        .run(mcc == null || mcc === "" ? null : String(mcc), nowISO(), accountId);
    } catch {
      // Pre-605 minimal schemas do not have business_mcc. Onboarding state
      // still applies; the production migration supplies the column.
    }
  }
  const ready = accountReadyForPayouts(account);
  if (ready !== Boolean(row.onboarding_complete)) {
    setOnboardingComplete(db, row.user_id, ready);
    economyAudit(db, {
      action: ready ? "stripe_connect_onboarding_complete" : "stripe_connect_payouts_disabled",
      userId: row.user_id,
      details: { stripeAccountId: accountId, source },
    });
  }
  return { userId: row.user_id, ready };
}

/** An operator whose payouts just became ready gets the shares that waited. */
async function settleOperatorShares(db, stripeClient, userId) {
  try { await settleForUser(db, stripeClient, userId); } catch (err) {
    // Still recorded as waiting; the next sale or the admin command retries.
    console.error("[economy] operator_share_settle_failed:", err.message);
  }
}

/** Send operators the shares whose hold has ended. Run hourly; does nothing while money is off for services too. */
export async function settleDueOperatorSales(db) {
  if (!moneyLive() && !servicesMoneyLive()) return { ok: true, skipped: "money_off" };
  const stripeClient = await getStripe();
  return stripeClient ? settleWaitingSales(db, stripeClient) : { ok: true, skipped: "stripe_not_configured" };
}

/**
 * Ask Stripe whether a creator's connected account is ready, and record it.
 *
 * Why this exists: `account.updated` for a CONNECTED account is only sent to a
 * Connect webhook endpoint ("Listen to events on Connected accounts"), which
 * is a separate endpoint from the platform one. With only the platform
 * endpoint set up, that event never arrived, onboarding_complete stayed 0,
 * and every withdrawal failed with stripe_connect_not_complete. Reading the
 * account directly works with or without the Connect endpoint: the status
 * route calls this when a creator returns from onboarding, and the payout
 * path calls it before refusing.
 */
export async function refreshConnectStatus(db, userId) {
  if (isAirgapEnabled()) return { ...airgapOfflineResult("stripe"), connected: false, refreshed: false };
  const account = getStripeAccount(db, userId);
  if (!account?.stripe_account_id) return { connected: false };
  const stripeClient = await getStripe();
  if (!stripeClient) return { connected: true, onboardingComplete: Boolean(account.onboarding_complete), refreshed: false };
  try {
    const remote = await stripeClient.accounts.retrieve(account.stripe_account_id);
    const applied = applyConnectAccountState(db, account.stripe_account_id, remote, "account_retrieve");
    if (applied?.ready) await settleOperatorShares(db, stripeClient, userId);
    return { connected: true, onboardingComplete: Boolean(applied?.ready), refreshed: true };
  } catch (err) {
    console.error("[economy] connect_status_refresh_failed:", err.message);
    return { connected: true, onboardingComplete: Boolean(account.onboarding_complete), refreshed: false };
  }
}

/**
 * The cash Stripe actually paid Concord for a charge, in cents: the balance
 * transaction's `net` (amount minus Stripe's fee). Falls back to the amount
 * minus the standard 2.9% + 30¢ when Stripe's number cannot be read.
 */
async function netCashCents(stripeClient, paymentIntentId, amountCents) {
  try {
    if (paymentIntentId) {
      const pi = await stripeClient.paymentIntents.retrieve(String(paymentIntentId), {
        expand: ["latest_charge.balance_transaction"],
      });
      const bt = pi?.latest_charge?.balance_transaction;
      if (bt && typeof bt === "object" && Number.isFinite(bt.net)) {
        return { cents: bt.net, feeCents: bt.fee, source: "stripe_balance_transaction" };
      }
    }
  } catch (err) {
    console.warn("[economy] balance_transaction_lookup_failed:", err.message);
  }
  const fee = estimateStripeFeeCents(amountCents);
  return { cents: Math.max(0, amountCents - fee), feeCents: fee, source: "estimate_2.9pct_30c" };
}

// ── B2: Create Checkout Session ─────────────────────────────────────────────

/** Coin in this user's checkout sessions over the last 24h that have not expired. */
export function coinsPurchasedLast24h(db, userId) {
  return db.prepare(`
    SELECT COALESCE(SUM(coins), 0) AS c FROM coin_checkout_sessions
    WHERE user_id = ? AND status != 'expired' AND created_at > datetime('now', '-24 hours')
  `).get(userId)?.c || 0;
}

export async function createCheckoutSession(db, { userId, tokens, requestId, ip }) {
  if (isAirgapEnabled()) return airgapOfflineResult("stripe");
  // Coin buying gate (slice 5): no new checkout while money is off.
  // Webhook settlement of an already-paid session carves out in
  // executePurchase/mintCoins; refunds/disputes/withdrawals untouched.
  const movement = assertMoneyMovementAllowed("coin_purchase");
  if (!movement.ok) return movement;

  const capCoins = MAX_COIN_PURCHASE_PER_DAY_CENTS / CENTS_PER_COIN;
  if (!Number.isInteger(tokens) || tokens > capCoins) {
    return { ok: false, error: "invalid_token_amount", min: MIN_COIN_PURCHASE, max: capCoins };
  }
  if (tokens < MIN_COIN_PURCHASE) {
    return { ok: false, error: "below_minimum_purchase", min: MIN_COIN_PURCHASE };
  }
  // D6: deposit velocity + risk-hold control wired into checkout,
  // after the money-off gate (refusal ordering preserved) and before
  // any Stripe session is created. Candidate fee quoted, never settled.
  const depositControl = evaluateDepositControl(db, { userId, amountCents: tokens * CENTS_PER_COIN });
  if (!depositControl.ok) return depositControl;
  // $2,000 per user per rolling 24h, counting completed and still-open
  // sessions (spec R2/D11).
  const usedCoins = coinsPurchasedLast24h(db, userId);
  if ((usedCoins + tokens) * CENTS_PER_COIN > MAX_COIN_PURCHASE_PER_DAY_CENTS) {
    return { ok: false, error: "daily_purchase_cap", usedCoins, capCoins };
  }
  const stripeClient = await getStripe();
  if (!stripeClient) return { ok: false, error: "stripe_not_configured" };

  // 1 coin = $1.
  const priceInCents = tokens * CENTS_PER_COIN;
  // The card covers its own processing, so the coins stay fully backed.
  const chargeCents = depositChargeCents(priceInCents);

  // Per-request idempotency key for THIS create call. A fresh nonce each call
  // is intentional: two deliberate purchases of the same token amount must each
  // open their own checkout session, so this guards a single request's network
  // retries (Stripe recommends a key on every mutating request), NOT cross-click
  // dedup. Authoritative double-credit prevention lives at the webhook, where
  // executePurchase is idempotent on refId = `stripe_checkout:${session.id}`.
  const nonce = randomUUID();
  const idempotencyKey = createHash("sha256")
    .update(`${userId}:${tokens}:${nonce}`)
    .digest("hex")
    .slice(0, 32);

  try {
    const session = await stripeClient.checkout.sessions.create({
      payment_method_types: ["card"],
      line_items: [{
        price_data: {
          currency: "usd",
          product_data: {
            name: `${tokens} Concord Tokens`,
          },
          unit_amount: priceInCents,
        },
        quantity: 1,
      }, {
        price_data: {
          currency: "usd",
          product_data: { name: "Card processing & service fee" },
          unit_amount: chargeCents - priceInCents,
        },
        quantity: 1,
      }],
      mode: "payment",
      // Stripe's minimum. An abandoned checkout stops counting against the
      // daily cap once Stripe expires it (checkout.session.expired).
      expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
      success_url: `${frontendUrl()}/lenses/billing?success=true&tokens=${tokens}`,
      cancel_url: `${frontendUrl()}/lenses/billing?canceled=true`,
      metadata: {
        userId,
        tokens: String(tokens),
        purpose: "TOKEN_PURCHASE",
      },
    }, {
      // Stripe's REAL idempotency mechanism is the request-options second
      // argument (it becomes the `Idempotency-Key` header), NOT metadata —
      // where the key previously sat inert. Mirrors the payout side's
      // `{ idempotencyKey: withdrawal_payout:<id> }`.
      idempotencyKey,
    });

    db.prepare(
      "INSERT OR IGNORE INTO coin_checkout_sessions (session_id, user_id, coins) VALUES (?, ?, ?)",
    ).run(session.id, userId, tokens);

    economyAudit(db, {
      action: "checkout_session_created",
      userId,
      amount: tokens,
      details: { sessionId: session.id, priceInCents, chargeCents },
      requestId,
      ip,
    });

    return { ok: true, checkoutUrl: session.url, sessionId: session.id };
  } catch (err) {
    console.error("[economy] checkout_creation_failed:", err.message);
    return { ok: false, error: "checkout_creation_failed" };
  }
}

// ── B2: Webhook Handler ─────────────────────────────────────────────────────

// Exported for the atomicity pinning test — see
// tests/economy/stripe-webhook-atomicity.test.js. Money-hygiene fix
// (verification-audit campaign): the withdrawal-status revert and the
// ledger reversal entry must land together. A crash between them
// previously could restore the withdrawal to 'approved' (eligible for
// retry/cancel) while the CC debit was never reversed in the ledger, or
// leave a reversal ledger row while the withdrawal stayed stuck
// 'processing' forever.
//
// A Connect payout transfer Stripe reversed in full (transfer.reversed; spec
// P0, R9). The amounts come from the withdrawal row, never from the
// transfer's metadata (the old transfer.failed path parseInt'd the gross
// ccAmount, dropping cents, and re-credited it from __PLATFORM__ while the
// platform kept the fee and the treasury never got the burned coin back). Undoing the payout means: the withdrawal's own debit and
// fee rows are reversed, so the creator has the coin again and the fee leaves
// __PLATFORM__; the returned cash is re-minted as wd.net coin (only if the
// payout had burned); and the withdrawal ends 'cancelled' (the payout never
// landed), releasing its earned claim so the creator can request again.
// Idempotent; all in one transaction.
export function _reverseConnectTransfer(db, { withdrawalId, concordUserId, stripeTransferId }) {
  const wd = db.prepare("SELECT * FROM economy_withdrawals WHERE id = ?").get(withdrawalId);
  if (!wd || (concordUserId && wd.user_id !== concordUserId)) return { ok: false, error: "withdrawal_not_found" };
  if (wd.status === "cancelled") return { ok: true, action: "already_reversed" };
  if (wd.status !== "processing" && wd.status !== "complete") {
    return { ok: false, error: "withdrawal_not_paid_out", currentStatus: wd.status };
  }

  let burned = false;
  try {
    burned = !!db.prepare(
      "SELECT 1 FROM treasury_events WHERE ref_id = ? AND event_type = 'BURN'",
    ).get(`withdrawal_burn:${withdrawalId}`);
  } catch { /* treasury_events missing on minimal builds: nothing was burned */ }

  db.transaction(() => {
    // Append-only (Phase 3-1): originals untouched; complete rows get
    // compensating entries (creator re-credited gross, platform fee
    // debited back), every row gets a status-history transition.
    const originals = db.prepare(`
      SELECT * FROM economy_ledger
      WHERE type IN ('WITHDRAWAL', 'FEE') AND status IN ('pending', 'complete')
        AND json_extract(metadata_json, '$.withdrawalId') = ?
    `).all(withdrawalId);
    const compensating = compensatingEntriesFor(
      originals.filter((o) => o.status === "complete"),
      { refId: `withdrawal_payout_reversed:${withdrawalId}`,
        metadata: { withdrawalId, stripeTransferId, reason: "transfer_reversed" } },
    );
    if (compensating.length) recordTransactionBatch(db, compensating);
    for (const orig of originals) {
      appendLedgerStatus(db, {
        ledgerId: orig.id, toStatus: "reversed", reason: "transfer_reversed",
        compensatingTxId: compensating.find((e) => e.metadata.originalTxId === orig.id)?.id || null,
        refId: `withdrawal_payout_reversed:${withdrawalId}`,
      });
    }
    db.prepare("UPDATE economy_withdrawals SET status = 'cancelled', updated_at = ? WHERE id = ?")
      .run(nowISO(), withdrawalId);
    if (burned) {
      const mint = mintCoins(db, {
        amount: wd.net,
        usdAmount: wd.net,
        userId: wd.user_id,
        refId: `withdrawal_payout_returned:${withdrawalId}`,
        internalCarveout: "earned_withdrawal",
      });
      if (!mint.ok) throw Object.assign(new Error("remint_failed"), { detail: mint.error });
    }
    // Keep the transfer id on record next to the reversal.
    economyAudit(db, {
      action: "withdrawal_payout_reversed",
      userId: wd.user_id,
      amount: wd.amount,
      details: { withdrawalId, stripeTransferId, reason: "transfer_reversed", net: wd.net, fee: wd.fee, reminted: burned },
    });
  })();
  return { ok: true, action: "reversed", reminted: burned };
}

async function retrieveCharge(stripeClient, chargeOrId) {
  if (chargeOrId && typeof chargeOrId === "object") return chargeOrId;
  if (!chargeOrId) return null;
  try { return await stripeClient.charges.retrieve(String(chargeOrId)); } catch { return null; }
}

/** Cash a chargeback cost Concord: Stripe's dispute balance transactions, else amount + $15. */
function disputeCashOutCents(dispute, amountCents) {
  const bts = Array.isArray(dispute?.balance_transactions) ? dispute.balance_transactions : [];
  const net = bts.reduce((sum, bt) => sum + (Number.isFinite(bt?.net) ? bt.net : 0), 0);
  if (net < 0) return -net;
  return amountCents + 1500;
}

/**
 * A lens payment (destination charge) was refunded or charged back. Stripe
 * takes the money from Concord's platform balance, but the funds had already
 * been transferred to the shop owner — reverse that transfer pro rata so the
 * owner, not Concord, bears their own refund. Idempotent on the cumulative
 * target, so a re-delivery or a second partial refund only reverses the rest.
 */
async function reverseDestinationTransfer(db, stripeClient, { charge, fraction, reason, sourceId, requestId, ip }) {
  try {
    const transferId = typeof charge.transfer === "string" ? charge.transfer : charge.transfer?.id;
    if (!transferId) return { ok: false, error: "no_transfer" };
    const transfer = await stripeClient.transfers.retrieve(transferId);
    const f = Math.max(0, Math.min(1, Number(fraction) || 0));
    const target = Math.round(transfer.amount * f);
    const delta = target - (transfer.amount_reversed || 0);
    if (delta <= 0) return { ok: true, action: "already_reversed" };
    const reversal = await stripeClient.transfers.createReversal(
      transferId,
      { amount: delta, metadata: { reason, sourceId: String(sourceId || "") } },
      { idempotencyKey: `lens_reversal:${transferId}:${reason}:${target}` },
    );
    economyAudit(db, {
      action: "lens_payment_transfer_reversed",
      userId: charge.metadata?.concord_user_id || "unknown",
      amount: delta / 100,
      details: { reason, sourceId, chargeId: charge.id, transferId, reversalId: reversal?.id, destination: transfer.destination },
      requestId, ip,
    });
    return { ok: true, action: "reversed", cents: delta };
  } catch (err) {
    // The owner's balance may be too low to reverse; Stripe then leaves the
    // loss on the platform. Record it for manual follow-up.
    economyAudit(db, {
      action: "lens_payment_reversal_failed",
      userId: charge?.metadata?.concord_user_id || "unknown",
      details: { reason, sourceId, chargeId: charge?.id, error: err.message },
      requestId, ip,
    });
    return { ok: false, error: "reversal_failed" };
  }
}

export async function handleWebhook(db, { rawBody, signature, requestId, ip }) {
  const stripeClient = await getStripe();
  if (!stripeClient) return { ok: false, error: "stripe_not_configured" };

  // Guard: a webhook secret must be configured for signature verification.
  // Two endpoints can deliver here: the platform endpoint
  // (STRIPE_WEBHOOK_SECRET) and the Connect endpoint that carries events from
  // creators' connected accounts (STRIPE_CONNECT_WEBHOOK_SECRET). An event
  // signed by either is accepted; placeholders are ignored.
  const secrets = stripeWebhookSecrets();
  if (secrets.length === 0) {
    console.error("[Stripe Webhook] STRIPE_WEBHOOK_SECRET is not configured — rejecting webhook");
    return { ok: false, error: "webhook_secret_not_configured" };
  }

  let event;
  let lastErr = null;
  for (const secret of secrets) {
    try {
      event = stripeClient.webhooks.constructEvent(rawBody, signature, secret);
      break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (!event) {
    console.error("[economy] webhook_signature_invalid:", lastErr?.message);
    return { ok: false, error: "webhook_signature_invalid" };
  }

  // Idempotency: skip already-processed events
  if (isEventProcessed(db, event.id)) {
    return { ok: true, skipped: true, eventId: event.id };
  }

  try {
    const operatorSale = await handleOperatorSaleEvent(db, stripeClient, event, {
      refreshBusiness: async (businessId) => {
        const { refreshBusinessPayment } = await import("../lib/ops-provisioning.js");
        return refreshBusinessPayment(db, businessId, { stripe: stripeClient });
      },
    });
    if (operatorSale) {
      if (!operatorSale.ok) return { ok: false, error: operatorSale.error };
      markEventProcessed(db, event.id, event.type);
      return { ok: true, eventId: event.id, eventType: event.type };
    }

    switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const session = event.data.object || {};
      const { userId, tokens, purpose } = session.metadata || {};
      if (purpose !== "TOKEN_PURCHASE") break;

      if (purpose === "TOKEN_PURCHASE" && userId && tokens) {
        // Strict token count: "20abc" / "20.9" are not amounts we sold.
        const tokenCount = /^\d+$/.test(String(tokens)) ? parseInt(tokens, 10) : 0;
        // A completed session is not a paid one: delayed payment methods
        // complete unpaid and settle later via async_payment_succeeded.
        // Settlement is fail-closed on every payment field: an absent
        // payment_status/currency/amount_total is not paid/usd/full,
        // and the session metadata alone is not payment.
        const expectedCoinCents = tokenCount * CENTS_PER_COIN;
        const expectedCents = tokenCount > 0 ? depositChargeCents(expectedCoinCents) : 0;
        const paymentIntentId = typeof session.payment_intent === "string" && session.payment_intent
          ? session.payment_intent
          : typeof session.payment_intent?.id === "string" && session.payment_intent.id
            ? session.payment_intent.id
            : null;
        // livemode must be stated, agree between event and session,
        // and match the configured key's mode: a test-mode session
        // never settles against a live key (or the reverse), and an
        // absent flag is not evidence of either.
        const keyMode = stripeSecretKey().startsWith("sk_live_") ? true
          : stripeSecretKey().startsWith("sk_test_") ? false
          : null;
        const refusal =
          tokenCount <= 0 ? "invalid_token_amount"
          // Token purchases are platform checkout sessions. An event
          // carrying a connected account came from a creator's account
          // endpoint and never settles one.
          : event.account ? "connected_account_event"
          : !paymentIntentId ? "payment_intent_missing"
          : session.status !== "complete" ? "session_not_complete"
          : session.mode !== "payment" ? "session_mode_not_payment"
          : typeof session.livemode !== "boolean" || event.livemode !== session.livemode
            || (keyMode !== null && session.livemode !== keyMode) ? "livemode_mismatch"
          : session.payment_status !== "paid" ? "session_unpaid"
          : String(session.currency || "").toLowerCase() !== "usd" ? "wrong_currency"
          : !Number.isInteger(session.amount_total) ? "amount_invalid"
          : session.amount_total !== expectedCents ? "amount_mismatch"
          : null;
        // The row we opened at checkout time is the record of who
        // bought how much. No row — or metadata that disagrees with
        // it — does not settle.
        let sessionRow = null;
        try {
          sessionRow = db.prepare(
            "SELECT user_id, coins, status FROM coin_checkout_sessions WHERE session_id = ?",
          ).get(session.id) || null;
        } catch { /* table absent on minimal builds: no row, no settlement */ }
        const rowRefusal = !sessionRow ? "session_record_missing"
          : (sessionRow.user_id !== userId || Number(sessionRow.coins) !== tokenCount || sessionRow.status === "expired")
            ? "session_record_mismatch"
            : null;
        if (refusal || rowRefusal) {
          economyAudit(db, {
            action: "token_purchase_refused",
            userId,
            amount: tokenCount,
            details: {
              stripeSessionId: session.id, eventId: event.id,
              error: refusal || rowRefusal, needsReview: true,
              paymentStatus: session.payment_status || null,
              sessionStatus: session.status || null,
              sessionMode: session.mode || null,
              livemode: typeof session.livemode === "boolean" ? session.livemode : null,
              currency: session.currency || null,
              amountTotalCents: session.amount_total ?? null, expectedCents,
            },
            requestId, ip,
          });
        } else if (tokenCount > 0) {
          // Determine purchase source (web, ios_app, android_app)
          const purchaseSource = session.metadata?.source || "web";

          // Read the cash Stripe actually paid out for this charge (after its
          // ~2.9% + 30¢) BEFORE writing anything, so nothing is committed
          // until every write below can land together.
          const amountCents = session.amount_total; // integer >= expected, checked above
          const cash = await netCashCents(stripeClient, paymentIntentId, amountCents);

          // The buyer's credit, the treasury mint and the processed-event
          // marker commit in ONE transaction (spec P0, R9). A failed mint used
          // to be only audited after the credit had committed and the event
          // was still marked processed, leaving coin in a wallet with no
          // treasury backing and no retry. Now any failure rolls everything
          // back and returns ok:false, so Stripe re-delivers the event.
          let result;
          try {
            db.transaction(() => {
              result = executePurchase(db, {
                userId,
                amount: tokenCount,
                metadata: {
                  source: purchaseSource,
                  stripeSessionId: session.id,
                  stripePaymentIntentId: paymentIntentId,
                },
                // Session-keyed, not event-keyed: a replay under a new
                // event id (or completed + async_payment_succeeded for
                // one session) credits exactly once.
                refId: `stripe_checkout:${session.id}`,
                internalCarveout: "paid_checkout_settlement",
                requestId,
                ip,
              });
              if (!result.ok) throw Object.assign(new Error("token_credit_failed"), { detail: result.error });
              const mintResult = mintCoins(db, {
                amount: tokenCount,
                usdAmount: cash.cents / 100,
                userId,
                refId: `stripe_mint:${session.id}`,
                internalCarveout: "paid_checkout_settlement",
                requestId,
                ip,
              });
              if (!mintResult.ok) throw Object.assign(new Error("mint_failed"), { detail: mintResult.error });
              markEventProcessed(db, event.id, event.type);
            })();
          } catch (err) {
            console.error(`[Stripe Webhook] purchase not booked for session ${session.id}:`, err.message, err.detail);
            economyAudit(db, {
              action: "token_purchase_not_booked",
              userId,
              amount: tokenCount,
              details: { stripeSessionId: session.id, eventId: event.id, error: err.message, detail: err.detail },
              requestId,
              ip,
            });
            return { ok: false, error: err.message === "mint_failed" ? "mint_failed" : "token_credit_failed", detail: err.detail };
          }
      // A card that costs more than the standard rate (a foreign one, say)
      // can return less cash than the coins are worth. The buyer paid the
      // stated price and keeps every coin; the gap is flagged for the owner.
      const shortCents = expectedCoinCents - cash.cents;
      if (!result.idempotent && shortCents > 0) {
        economyAudit(db, {
          action: "deposit_reserve_shortfall",
          userId,
          amount: shortCents / 100,
          details: {
            stripeSessionId: session.id, chargedCents: amountCents,
            stripeFeeCents: cash.feeCents, cashReceivedCents: cash.cents, needsReview: true,
          },
          requestId, ip,
        });
      }
      if (!result.alreadyFulfilled) {
        log("info", "economy", "checkout_complete", { tokenCount, userId, purchaseSource });
        economyAudit(db, {
          action: "token_purchase_completed",
          userId,
          amount: tokenCount,
          txId: result.batchId,
          details: {
            stripeSessionId: session.id,
            stripePaymentIntentId: paymentIntentId,
            fee: result.fee,
            net: result.net,
            source: purchaseSource,
            stripeFeeCents: cash.feeCents,
            cashReceivedCents: cash.cents,
            cashSource: cash.source,
          },
          requestId,
          ip,
        });
      }
        }
      }
      break;
    }

    case "checkout.session.async_payment_failed": {
      const session = event.data.object || {};
      economyAudit(db, {
        action: "checkout_async_payment_failed",
        userId: session.metadata?.userId || "unknown",
        amount: session.metadata?.tokens ? parseInt(session.metadata.tokens, 10) || 0 : 0,
        details: { stripeSessionId: session.id || null, eventId: event.id },
        requestId, ip,
      });
      break;
    }

    case "checkout.session.expired": {
      // Handle expired checkout sessions — record for audit trail completeness
      const session = event.data.object;
      const { userId: expiredUserId, tokens: expiredTokens } = session.metadata || {};
      // An expired session no longer counts against the daily purchase cap.
      db.prepare("UPDATE coin_checkout_sessions SET status = 'expired' WHERE session_id = ?").run(session.id);

      economyAudit(db, {
        action: "checkout_session_expired",
        userId: expiredUserId || "unknown",
        amount: expiredTokens ? parseInt(expiredTokens, 10) : 0,
        details: {
          stripeSessionId: session.id,
          expiredAt: nowISO(),
        },
        requestId,
        ip,
      });
      break;
    }

    case "payment_intent.payment_failed": {
      // Handle failed payment intents — record for audit trail completeness
      const paymentIntent = event.data.object;
      const failureMessage = paymentIntent.last_payment_error?.message || "unknown_failure";
      const failureCode = paymentIntent.last_payment_error?.code || "unknown";

      economyAudit(db, {
        action: "payment_intent_failed",
        userId: paymentIntent.metadata?.userId || "unknown",
        amount: paymentIntent.amount ? paymentIntent.amount / 100 : 0,
        details: {
          paymentIntentId: paymentIntent.id,
          failureMessage,
          failureCode,
          failedAt: nowISO(),
        },
        requestId,
        ip,
      });
      break;
    }

    case "account.updated": {
      // Stripe Connect: onboarding status. Delivered only to a Connect
      // endpoint (STRIPE_CONNECT_WEBHOOK_SECRET); refreshConnectStatus covers
      // the case where that endpoint is not set up. Payouts need the account
      // to be submitted and payout-enabled; charges_enabled is not required
      // for a creator who only receives transfers. A later restriction
      // (payouts disabled) flips it back off.
      const account = event.data.object;
      const applied = applyConnectAccountState(db, event.account || account.id, account, "webhook");
      if (applied?.ready) await settleOperatorShares(db, stripeClient, applied.userId);
      break;
    }

    // Connect payouts. Stripe no longer sends transfer.paid / transfer.failed
    // for transfers to connected accounts; a transfer that comes back is
    // transfer.reversed, and a creator's bank payout failing is payout.failed
    // on the Connect endpoint (STRIPE_CONNECT_WEBHOOK_SECRET).
    case "transfer.reversed": {
      const transfer = event.data.object;
      const { concordUserId, withdrawalId } = transfer.metadata || {};
      if (withdrawalId && concordUserId) {
        const full = transfer.reversed === true
          || (Number.isFinite(transfer.amount_reversed) && transfer.amount_reversed >= transfer.amount);
        if (full) {
          // Throws (and so leaves the event unprocessed for retry) if the
          // re-mint can't land; refusals are answered, never retried.
          const r = _reverseConnectTransfer(db, { withdrawalId, concordUserId, stripeTransferId: transfer.id });
          if (!r.ok) {
            economyAudit(db, {
              action: "withdrawal_transfer_reversal_refused",
              userId: concordUserId,
              details: { withdrawalId, stripeTransferId: transfer.id, error: r.error },
              requestId, ip,
            });
          }
        } else {
          // A partial reversal has no rule in the spec: book nothing, flag it
          // for review. Reconciliation shows the returned cash as drift.
          economyAudit(db, {
            action: "withdrawal_transfer_partially_reversed",
            userId: concordUserId,
            details: {
              withdrawalId, stripeTransferId: transfer.id,
              amountCents: transfer.amount, amountReversedCents: transfer.amount_reversed, needsReview: true,
            },
            requestId, ip,
          });
        }
      }
      break;
    }

    case "payout.failed": {
      // The creator's bank payout from their Express balance failed. The money
      // is still in their Stripe balance (Stripe pauses payouts until the bank
      // details are fixed), so no coin moves; record it against the creator.
      const payout = event.data.object;
      const acct = event.account || null;
      const owner = acct
        ? db.prepare("SELECT user_id FROM stripe_connected_accounts WHERE stripe_account_id = ?").get(acct)
        : null;
      economyAudit(db, {
        action: "connect_bank_payout_failed",
        userId: owner?.user_id || "unknown",
        amount: Number.isFinite(payout.amount) ? payout.amount / 100 : undefined,
        details: {
          stripeAccountId: acct, payoutId: payout.id,
          failureCode: payout.failure_code || null, failureMessage: payout.failure_message || null,
        },
        requestId, ip,
      });
      break;
    }

    case "charge.dispute.created": {
      // Chargeback. Stripe has already taken the disputed amount plus its
      // dispute fee. A card purchase of CC is clawed back from the buyer's
      // wallet (it used to be only logged, leaving the buyer the coin AND the
      // cash). A lens payment that went to a shop owner reverses that
      // transfer. Anything else falls to the reserve path.
      const dispute = event.data.object;
      const amountCents = dispute.amount; // Stripe amounts are already in cents
      const charge = await retrieveCharge(stripeClient, dispute.charge);
      const chargeAmount = charge?.amount || amountCents;
      const disputeCostCents = disputeCashOutCents(dispute, amountCents);
      if (findTokenPurchase(db, dispute.payment_intent)) {
        const booked = clawBackTokenPurchase(db, {
          paymentIntentId: dispute.payment_intent,
          reason: "dispute",
          fraction: chargeAmount > 0 ? amountCents / chargeAmount : 1,
          cashOutCents: disputeCostCents,
          sourceId: dispute.id,
          requestId, ip,
        });
        // The coin and the treasury move together; on failure let Stripe retry.
        if (booked && booked.ok === false) return { ok: false, error: booked.error, detail: booked.detail };
      } else if (charge?.transfer) {
        await reverseDestinationTransfer(db, stripeClient, {
          charge, fraction: chargeAmount > 0 ? amountCents / chargeAmount : 1,
          reason: "dispute", sourceId: dispute.id, requestId, ip,
        });
      } else {
        await handleChargeback(db, {
          chargebackAmountCents: amountCents,
          stripeDisputeId: dispute.id,
          paymentIntentId: dispute.payment_intent,
          requestId,
          ip,
        });
      }
      break;
    }

    case "charge.dispute.closed": {
      // Won: Stripe returns the disputed funds, so the clawed-back coin goes
      // back to the buyer. Lost: the clawback stands; nothing to do.
      const dispute = event.data.object;
      if (dispute.status === "won") {
        const booked = restoreDisputedPurchase(db, {
          paymentIntentId: dispute.payment_intent,
          disputeId: dispute.id,
          cashInCents: dispute.amount,
          requestId, ip,
        });
        // The coin and the treasury move together; on failure let Stripe retry.
        if (booked && booked.ok === false) return { ok: false, error: booked.error, detail: booked.detail };
      }
      break;
    }

    case "charge.refunded": {
      // A refund — including one issued by hand from Stripe's dashboard,
      // which previously had no handler at all. amount_refunded is
      // cumulative, so the clawback is computed against the running total
      // and a second partial refund only takes the difference.
      const charge = event.data.object;
      const fraction = charge.amount > 0 ? charge.amount_refunded / charge.amount : 0;
      if (findTokenPurchase(db, charge.payment_intent)) {
        const prior = event.data.previous_attributes?.amount_refunded;
        const deltaCents = Number.isFinite(prior) ? charge.amount_refunded - prior : charge.amount_refunded;
        const booked = clawBackTokenPurchase(db, {
          paymentIntentId: charge.payment_intent,
          reason: "refund",
          fraction,
          cashOutCents: Math.max(0, deltaCents),
          sourceId: charge.id,
          requestId, ip,
        });
        // The coin and the treasury move together; on failure let Stripe retry.
        if (booked && booked.ok === false) return { ok: false, error: booked.error, detail: booked.detail };
      } else if (charge.transfer) {
        await reverseDestinationTransfer(db, stripeClient, {
          charge, fraction, reason: "refund", sourceId: charge.id, requestId, ip,
        });
      }
      break;
    }

    case "payment_intent.succeeded": {
      // Two purposes route through PaymentIntent succeeded today:
      //   1. retail.cart-create-payment-intent → cart capture
      //   2. healthcare.appointment-charge-copay → copay paid
      // Disambiguated by metadata.concord_purpose ("healthcare_copay")
      // or by presence of concord_cart_id vs concord_appointment_id.
      const pi = event.data.object;
      const concordUserId = pi?.metadata?.concord_user_id;
      const concordCartId = pi?.metadata?.concord_cart_id;
      const concordAppointmentId = pi?.metadata?.concord_appointment_id;
      const concordPurpose = pi?.metadata?.concord_purpose;

      if (concordUserId && (concordAppointmentId || concordPurpose === "healthcare_copay")) {
        try {
          const STATE = globalThis._concordSTATE;
          const list = STATE?.healthLens?.appointments?.get(concordUserId) || [];
          const appt = list.find((a) => a.id === concordAppointmentId || a.stripePaymentIntentId === pi.id);
          if (appt) {
            appt.copayStatus = "paid";
            appt.copayPaidAt = nowISO();
            appt.stripePaymentIntentId = pi.id;
            appt.stripeChargeId = pi.latest_charge || null;
            if (typeof globalThis._concordSaveStateDebounced === "function") {
              try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
            }
          }
          economyAudit(db, {
            action: "healthcare_copay_paid",
            userId: concordUserId,
            amount: pi.amount ? pi.amount / 100 : 0,
            details: {
              stripePaymentIntentId: pi.id,
              concordAppointmentId,
              matchFound: !!appt,
            },
            requestId,
            ip,
          });
        } catch (err) {
          console.error("[Stripe Webhook] healthcare copay handler failed:", err.message);
        }
        break;
      }

      // services.bookingCreatePaymentIntent → real Stripe card flow for
      // booking payments. Disambiguated by metadata.concord_purpose ===
      // "services_booking" (set at PaymentIntent creation). Mirrors the
      // retail cart branch below: never trust the client, only flip the
      // local payment + linked booking to paid because THIS event says the
      // PaymentIntent reached status:"succeeded". Idempotent — a payment
      // already at status:"captured" (e.g. flipped synchronously by
      // services.bookingConfirmPayment before this webhook arrives) is left
      // untouched.
      if (concordUserId && concordPurpose === "services_booking") {
        try {
          const STATE = globalThis._concordSTATE;
          const concordPaymentId = pi?.metadata?.concord_payment_id;
          const concordBookingId = pi?.metadata?.concord_booking_id;
          const list = STATE?.servicesLens?.payments?.get(concordUserId) || [];
          const payment = list.find((x) => x.id === concordPaymentId || x.stripePaymentIntentId === pi.id);
          if (payment && payment.status !== "captured") {
            payment.status = "captured";
            payment.paymentStatus = "paid";
            payment.capturedAt = nowISO();
            payment.stripePaymentStatus = pi.status;
            payment.stripeChargeId = pi.latest_charge || null;
            if (payment.bookingId) {
              const bk = STATE?.servicesLens?.bookings?.get(concordUserId)?.find((b) => b.id === payment.bookingId);
              if (bk) { bk.status = "completed"; bk.paymentId = payment.id; delete bk.pendingPaymentId; }
            }
            if (typeof globalThis._concordSaveStateDebounced === "function") {
              try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
            }
          }
          economyAudit(db, {
            action: "services_booking_payment_succeeded",
            userId: concordUserId,
            amount: pi.amount ? pi.amount / 100 : 0,
            details: {
              stripePaymentIntentId: pi.id,
              concordBookingId,
              concordPaymentId,
              matchFound: !!payment,
            },
            requestId,
            ip,
          });
        } catch (err) {
          console.error("[Stripe Webhook] services booking payment handler failed:", err.message);
        }
        break;
      }

      if (concordUserId && concordCartId) {
        try {
          const STATE = globalThis._concordSTATE;
          const cart = STATE?.retailLens?.carts?.get(concordUserId)?.get(concordCartId);
          if (cart && cart.pendingPaymentIntentId === pi.id && cart.lines.length > 0) {
            const taxRate = cart.pendingPaymentIntentTaxRate ?? 0;
            const subtotal = cart.lines.reduce((sum, l) => sum + l.qty * l.unitPrice, 0);
            const discount = (subtotal * cart.discountPercent) / 100;
            const subtotalAfter = subtotal - discount;
            const tax = subtotalAfter * (taxRate / 100);
            const total = cart.pendingPaymentIntentTotal ?? (pi.amount / 100);
            for (const line of cart.lines) {
              const product = STATE.retailLens.products?.get(concordUserId)?.get(line.sku);
              if (product) product.stock = Math.max(0, product.stock - line.qty);
            }
            if (!STATE.retailLens.seq) STATE.retailLens.seq = new Map();
            if (!STATE.retailLens.seq.has(concordUserId)) STATE.retailLens.seq.set(concordUserId, { order: 1 });
            const seq = STATE.retailLens.seq.get(concordUserId);
            const order = {
              id: `ord_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
              number: `ORD-${String(seq.order).padStart(5, "0")}`,
              lines: cart.lines,
              subtotal: Math.round(subtotal * 100) / 100,
              discount: Math.round(discount * 100) / 100,
              tax: Math.round(tax * 100) / 100,
              total: Math.round(total * 100) / 100,
              tenders: [{ kind: "card", amount: total, provider: "stripe", paymentIntentId: pi.id, charge: pi.latest_charge || null }],
              tendered: total,
              change: 0,
              stripePaymentIntentId: pi.id,
              stripePaymentStatus: pi.status,
              completedAt: nowISO(),
              paidVia: "stripe",
              autoConfirmedByWebhook: true,
            };
            seq.order++;
            if (!STATE.retailLens.orders.has(concordUserId)) STATE.retailLens.orders.set(concordUserId, []);
            STATE.retailLens.orders.get(concordUserId).unshift(order);
            STATE.retailLens.carts.get(concordUserId).delete(concordCartId);
            if (typeof globalThis._concordSaveStateDebounced === "function") {
              try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
            }
            economyAudit(db, {
              action: "retail_payment_intent_succeeded",
              userId: concordUserId,
              amount: total,
              details: {
                stripePaymentIntentId: pi.id,
                concordCartId,
                orderId: order.id,
              },
              requestId,
              ip,
            });
          }
        } catch (err) {
          console.error("[Stripe Webhook] payment_intent.succeeded handler failed:", err.message);
        }
      }
      break;
    }

    case "invoice.payment_succeeded": {
      // accounting.invoice-create-payment-link → Stripe Invoice paid.
      // Locate the matching local invoice in STATE.accountingLens and
      // mark it paid. metadata.concord_user_id + concord_invoice_id are
      // attached at creation time, so correlation is direct.
      const stripeInvoice = event.data.object;
      const concordUserId = stripeInvoice?.metadata?.concord_user_id;
      const concordInvoiceId = stripeInvoice?.metadata?.concord_invoice_id;
      if (concordUserId && concordInvoiceId) {
        try {
          const STATE = globalThis._concordSTATE;
          const list = STATE?.accountingLens?.invoices?.get(concordUserId) || [];
          const inv = list.find((i) => i.id === concordInvoiceId || i.stripeInvoiceId === stripeInvoice.id);
          if (inv) {
            inv.status = "paid";
            inv.paidAt = nowISO().slice(0, 10);
            inv.paidVia = "stripe";
            if (typeof globalThis._concordSaveStateDebounced === "function") {
              try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
            }
          }
          economyAudit(db, {
            action: "stripe_invoice_paid",
            userId: concordUserId,
            amount: stripeInvoice.amount_paid ? stripeInvoice.amount_paid / 100 : 0,
            details: {
              stripeInvoiceId: stripeInvoice.id,
              concordInvoiceId,
              matchFound: !!inv,
            },
            requestId,
            ip,
          });
        } catch (err) {
          console.error("[Stripe Webhook] invoice.payment_succeeded handler failed:", err.message);
        }
      }
      break;
    }
    }

    // Mark event processed (idempotency)
    markEventProcessed(db, event.id, event.type);

    return { ok: true, eventId: event.id, eventType: event.type };
  } catch (err) {
    console.error("[economy] webhook_processing_failed:", err.message);
    return { ok: false, error: "webhook_processing_failed" };
  }
}

// ── B4: Stripe Connect Onboarding ───────────────────────────────────────────

export async function createConnectOnboarding(db, { userId, requestId, ip }) {
  if (isAirgapEnabled()) return airgapOfflineResult("stripe");
  const stripeClient = await getStripe();
  if (!stripeClient) return { ok: false, error: "stripe_not_configured" };

  const existing = getStripeAccount(db, userId);
  let accountId;

  if (existing?.stripe_account_id) {
    accountId = existing.stripe_account_id;
  } else {
    // Create new Express account
    try {
      // Request the capabilities the account is used for: transfers (creator
      // payouts) and card_payments (lens payments settle on behalf of the
      // owner). Without them Stripe never enables payouts on the account.
      const account = await stripeClient.accounts.create({
        type: "express",
        metadata: { userId },
        capabilities: {
          transfers: { requested: true },
          card_payments: { requested: true },
        },
      });
      accountId = account.id;
      upsertStripeAccount(db, userId, accountId);
    } catch (err) {
      console.error("[economy] connect_account_creation_failed:", err.message);
    return { ok: false, error: "connect_account_creation_failed" };
    }
  }

  // Generate account link for onboarding
  try {
    const accountLink = await stripeClient.accountLinks.create({
      account: accountId,
      refresh_url: `${frontendUrl()}/lenses/billing?connect_refresh=true`,
      return_url: `${frontendUrl()}/lenses/billing?connect_return=true`,
      type: "account_onboarding",
    });

    economyAudit(db, {
      action: "stripe_connect_onboarding_started",
      userId,
      details: { stripeAccountId: accountId },
      requestId,
      ip,
    });

    return { ok: true, onboardingUrl: accountLink.url, stripeAccountId: accountId };
  } catch (err) {
    console.error("[economy] connect_link_creation_failed:", err.message);
    return { ok: false, error: "connect_link_creation_failed" };
  }
}

/**
 * Get Stripe Connect status for a user.
 */
export function getConnectStatus(db, userId) {
  const account = getStripeAccount(db, userId);
  if (!account) {
    return { connected: false };
  }
  return {
    connected: true,
    stripeAccountId: account.stripe_account_id,
    onboardingComplete: Boolean(account.onboarding_complete),
  };
}

// ── B4: Process Withdrawal via Stripe Connect ───────────────────────────────

export async function processStripeWithdrawal(db, { withdrawalId, requestId, ip }) {
  if (isAirgapEnabled()) return airgapOfflineResult("stripe");
  const stripeClient = await getStripe();
  if (!stripeClient) return { ok: false, error: "stripe_not_configured" };
  // Founder money switch: no Connect payout while money is off, however
  // Stripe is configured. The withdrawal stays approved, coin untouched.
  if (!moneyLive()) {
    return { ok: false, error: "money_off", message: "Payouts are not live yet." };
  }

  // Get withdrawal record
  const wd = db.prepare("SELECT * FROM economy_withdrawals WHERE id = ?").get(withdrawalId);
  if (!wd) return { ok: false, error: "withdrawal_not_found" };
  if (wd.status !== "approved") return { ok: false, error: "withdrawal_not_approved", currentStatus: wd.status };

  // D6: a risk hold placed after approval stops the payout.
  const hold = riskHoldFor(db, wd.user_id);
  if (hold) return { ok: false, error: "risk_hold", holdId: hold.id, reason: hold.reason };

  // Check user has connected Stripe account
  let account = getStripeAccount(db, wd.user_id);
  if (account && !account.onboarding_complete) {
    // The webhook may not have arrived (see refreshConnectStatus); ask Stripe.
    await refreshConnectStatus(db, wd.user_id);
    account = getStripeAccount(db, wd.user_id);
  }
  if (!account || !account.onboarding_complete) {
    return { ok: false, error: "stripe_connect_not_complete" };
  }

  // Re-verify balance
  const { balance } = getBalance(db, wd.user_id);
  if (balance < wd.amount) {
    return { ok: false, error: "insufficient_balance_at_processing", balance };
  }
  // ...and that it is still earned, settled coin: bought coin never cashes out.
  const earned = earnedCoversWithdrawal(db, wd);
  if (!earned.ok) {
    return { ok: false, error: "insufficient_earned_balance_at_processing", earnedBalance: earned.eligible };
  }

  // Convert tokens to USD cents
  const payoutAmountCents = Math.round(wd.net * CENTS_PER_COIN);

  // CRITICAL: Correct withdrawal order to prevent money loss on crash.
  // Step 1: Debit ledger with "pending_payout" status FIRST
  // Step 2: Execute Stripe transfer
  // Step 3: Mark ledger entry as complete
  // If Stripe fails, reverse the ledger entry. If server crashes between
  // steps 1 and 2, the pending_payout entry is visible for reconciliation.

  const batchId = generateTxId();
  const now = nowISO();
  let ledgerResults;

  // Step 1: Debit ledger with pending_payout status. The withdrawal is
  // CLAIMED atomically first (approved -> processing): two concurrent
  // processors both passed the status check above (the Connect refresh
  // awaits in between), and both used to debit the ledger even though
  // Stripe deduped the transfer. The loser's claim changes 0 rows and
  // its whole transaction — debit included — rolls back.
  try {
    const doLedgerDebit = db.transaction(() => {
      const claim = db.prepare(
        "UPDATE economy_withdrawals SET status = 'processing', updated_at = ? WHERE id = ? AND status = 'approved'",
      ).run(now, withdrawalId);
      if (claim.changes !== 1) throw new Error("withdrawal_not_approved");
      const entries = [{
        id: generateTxId(),
        type: "WITHDRAWAL",
        from: wd.user_id,
        to: null,
        amount: wd.amount,
        fee: wd.fee,
        net: wd.net,
        status: "pending",
        metadata: {
          withdrawalId,
          batchId,
          role: "debit",
          payoutStatus: "pending_payout",
          stripeAccountId: account.stripe_account_id,
        },
        requestId,
        ip,
      }];

      if (wd.fee > 0) {
        entries.push({
          id: generateTxId(),
          type: "FEE",
          from: null,
          to: PLATFORM_ACCOUNT_ID,
          amount: wd.fee,
          fee: 0,
          net: wd.fee,
          status: "pending",
          metadata: {
            withdrawalId, batchId, role: "fee", sourceType: "WITHDRAWAL",
            payoutStatus: "pending_payout", stripeAccountId: account.stripe_account_id,
          },
          requestId,
          ip,
        });
      }

      const results = recordTransactionBatch(db, entries);

      db.prepare(
        "UPDATE economy_withdrawals SET ledger_id = ?, updated_at = ? WHERE id = ? AND status = 'processing'",
      ).run(results[0].id, now, withdrawalId);

      return results;
    });

    ledgerResults = doLedgerDebit();
  } catch (err) {
    if (err.message === "withdrawal_not_approved") {
      const current = db.prepare("SELECT status FROM economy_withdrawals WHERE id = ?").get(withdrawalId);
      return { ok: false, error: "withdrawal_not_approved", currentStatus: current?.status };
    }
    console.error("[economy] ledger_debit_failed:", err.message);
    return { ok: false, error: "ledger_debit_failed" };
  }

  // Step 2: Execute Stripe transfer
  let transfer;
  try {
    transfer = await stripeClient.transfers.create({
      amount: payoutAmountCents,
      currency: "usd",
      destination: account.stripe_account_id,
      metadata: {
        withdrawalId,
        userId: wd.user_id,
        concordUserId: wd.user_id,
        ccAmount: String(wd.amount),
        tokens: String(wd.amount),
      },
    }, {
      // Idempotency key keyed to the withdrawal — a retry of processStripeWithdrawal
      // (network blip, double admin-click, crash-replay) returns the SAME transfer
      // instead of paying the creator twice. Stripe dedupes for 24h on this key.
      idempotencyKey: `withdrawal_payout:${withdrawalId}`,
    });
  } catch (err) {
    // Stripe transfer failed — reverse the ledger entries.
    // Single batched UPDATE replaces the per-entry loop (was N+1).
    try {
      const doReverse = db.transaction(() => {
        // Pending rows never counted in balances; append-only history
        // records the reversal, originals untouched (Phase 3-1).
        for (const e of ledgerResults) {
          appendLedgerStatus(db, {
            ledgerId: e.id, toStatus: "reversed", reason: "stripe_transfer_failed",
            refId: `withdrawal_payout_failed:${withdrawalId}:${e.id}`,
          });
        }

        db.prepare(`
          UPDATE economy_withdrawals SET status = 'approved', updated_at = ?
          WHERE id = ? AND status = 'processing'
        `).run(nowISO(), withdrawalId);
      });
      doReverse();
    } catch (reverseErr) {
      console.error("[Stripe Withdrawal] CRITICAL: Failed to reverse ledger after Stripe failure:", reverseErr.message);
    }

    economyAudit(db, {
      action: "withdrawal_stripe_failed",
      userId: wd.user_id,
      amount: wd.amount,
      details: { withdrawalId, error: err.message, ledgerReversed: true },
      requestId,
      ip,
    });

    console.error("[economy] stripe_payout_failed:", err.message);
    return { ok: false, error: "stripe_payout_failed" };
  }

  // Step 3: the money has left. Mark the ledger complete and burn the coins
  // from the treasury in ONE transaction (spec P0, R9): the burn used to run
  // after the commit, so a failed burn left paid-out coin counted as backed.
  // If this fails, do NOT reverse the debit (the creator was paid): leave
  // the rows pending_payout, visible to reconciliation, and report it.
  try {
    db.transaction(() => {
      // Append-only settlement (Phase 3-1): pending originals are never
      // updated; complete settlement copies carry the balance effect
      // and status history links each pending row to its copy.
      const ids = ledgerResults.map(e => e.id);
      if (ids.length > 0) {
        const placeholders = ids.map(() => "?").join(",");
        const pendingRows = db.prepare(
          `SELECT * FROM economy_ledger WHERE id IN (${placeholders})`,
        ).all(...ids);
        const copies = pendingRows.map((row) => {
          const meta = (() => { try { return JSON.parse(row.metadata_json || "{}"); } catch { return {}; } })();
          return {
            id: generateTxId(), type: row.type, from: row.from_user_id, to: row.to_user_id,
            amount: row.amount, fee: row.fee, net: row.net, status: "complete",
            refId: `withdrawal_payout_settled:${withdrawalId}`,
            metadata: {
              ...meta, payoutStatus: "settled", supersedesPendingTxId: row.id,
              stripeTransferId: transfer.id, stripeAccountId: account.stripe_account_id,
            },
            requestId, ip,
          };
        });
        recordTransactionBatch(db, copies);
        pendingRows.forEach((row, i) => {
          appendLedgerStatus(db, {
            ledgerId: row.id, toStatus: "complete", reason: "stripe_transfer_settled",
            compensatingTxId: copies[i].id,
            refId: `withdrawal_payout_settled:${withdrawalId}:${row.id}`,
          });
        });
      }

      db.prepare(`
        UPDATE economy_withdrawals
        SET status = 'complete', processed_at = ?, updated_at = ?
        WHERE id = ?
      `).run(now, now, withdrawalId);

      // Burn coins from treasury (withdrawal removes coins from system)
      const burn = burnCoins(db, {
        amount: wd.net,
        userId: wd.user_id,
        refId: `withdrawal_burn:${withdrawalId}`,
        internalCarveout: "earned_withdrawal",
        requestId,
        ip,
      });
      if (!burn.ok) throw Object.assign(new Error("burn_failed"), { detail: burn.error });
    })();
  } catch (err) {
    economyAudit(db, {
      action: "withdrawal_paid_not_booked",
      userId: wd.user_id,
      amount: wd.amount,
      details: { withdrawalId, stripeTransferId: transfer.id, error: err.message, detail: err.detail },
      requestId,
      ip,
    });
    console.error("[economy] CRITICAL: payout sent but not booked:", withdrawalId, err.message);
    return { ok: false, error: "payout_sent_not_booked", stripeTransferId: transfer.id };
  }

  economyAudit(db, {
    action: "withdrawal_processed_stripe",
    userId: wd.user_id,
    amount: wd.amount,
    txId: batchId,
    details: {
      withdrawalId,
      stripeTransferId: transfer.id,
      payoutAmountCents,
      fee: wd.fee,
      net: wd.net,
    },
    requestId,
    ip,
  });

  return {
    ok: true,
    batchId,
    transactions: ledgerResults,
    stripeTransferId: transfer.id,
    withdrawal: { ...wd, status: "complete" },
  };
}

export { getStripe, getStripeAccount, MIN_WITHDRAW_TOKENS, MAX_WITHDRAW_TOKENS_PER_DAY };
