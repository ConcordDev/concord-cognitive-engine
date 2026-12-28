// economy/stripe.js
// Stripe integration: Checkout sessions, webhook handling, Connect onboarding.
// All token credits go through the append-only ledger. Stripe handles fiat only.

import { randomUUID, createHash } from "crypto";
import { executePurchase } from "./transfer.js";
import { PLATFORM_ACCOUNT_ID, minWithdrawCoins } from "./fees.js";
import { recordTransactionBatch, generateTxId } from "./ledger.js";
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
import { isAirgapEnabled, airgapOfflineResult } from "../lib/airgap.js";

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

const MIN_WITHDRAW_TOKENS = minWithdrawCoins(); // spec D8: 15 coin, locked (config can only raise it)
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
  const stripeClient = await getStripe();
  if (!stripeClient) return { ok: false, error: "stripe_not_configured" };
  // Founder money switch: configured Stripe is NOT the switch. While money
  // is off, no coin checkout opens (web and mobile share this path).
  if (!moneyLive()) {
    return { ok: false, error: "money_off", message: "Coin purchases are not live yet; money switches on only by founder ruling (CONCORD_MONEY_LIVE=1)." };
  }

  const capCoins = MAX_COIN_PURCHASE_PER_DAY_CENTS / CENTS_PER_COIN;
  if (!Number.isInteger(tokens) || tokens > capCoins) {
    return { ok: false, error: "invalid_token_amount", min: MIN_COIN_PURCHASE, max: capCoins };
  }
  if (tokens < MIN_COIN_PURCHASE) {
    return { ok: false, error: "below_minimum_purchase", min: MIN_COIN_PURCHASE };
  }
  // $2,000 per user per rolling 24h, counting completed and still-open
  // sessions (spec R2/D11).
  const usedCoins = coinsPurchasedLast24h(db, userId);
  if ((usedCoins + tokens) * CENTS_PER_COIN > MAX_COIN_PURCHASE_PER_DAY_CENTS) {
    return { ok: false, error: "daily_purchase_cap", usedCoins, capCoins };
  }

  // 1 coin = $1.
  const priceInCents = tokens * CENTS_PER_COIN;

  // Per-request idempotency key for THIS create call. A fresh nonce each call
  // is intentional: two deliberate purchases of the same token amount must each
  // open their own checkout session, so this guards a single request's network
  // retries (Stripe recommends a key on every mutating request), NOT cross-click
  // dedup. Authoritative double-credit prevention lives at the webhook, where
  // fulfillment is idempotent on the checkout session id (see handleWebhook).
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
      details: { sessionId: session.id, priceInCents },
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
    db.prepare(`
      UPDATE economy_ledger SET status = 'reversed'
      WHERE type IN ('WITHDRAWAL', 'FEE') AND status IN ('pending', 'complete')
        AND json_extract(metadata_json, '$.withdrawalId') = ?
    `).run(withdrawalId);
    db.prepare("UPDATE economy_withdrawals SET status = 'cancelled', updated_at = ? WHERE id = ?")
      .run(nowISO(), withdrawalId);
    if (burned) {
      const mint = mintCoins(db, {
        amount: wd.net,
        usdAmount: wd.net,
        userId: wd.user_id,
        refId: `withdrawal_payout_returned:${withdrawalId}`,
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
    switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const session = event.data.object || {};
      const { userId, tokens, purpose } = session.metadata || {};
      if (purpose !== "TOKEN_PURCHASE") break;

      // Never trust metadata alone. A signature proves Stripe sent the
      // event; it does not prove this session paid for these coins to this
      // account (another product/env sharing the Stripe account, a legacy
      // or tampered session, an unpaid async session). Validate against
      // what Stripe says was paid and the session row we recorded at
      // creation. Every field a genuine session carries is REQUIRED:
      // recorded row (user/coins match, not expired), currency "usd",
      // payment_status "paid", and amount_total EXACTLY coins x
      // CENTS_PER_COIN — creation prices exactly that (no gross-up), so
      // an overpayment is a foreign/tampered session, not a tip. Sessions
      // expire in 30 minutes and creation has always recorded the row,
      // so there is no legacy session this can strand.
      const mismatch = (reason) => {
        economyAudit(db, {
          action: "checkout_session_mismatch",
          userId: userId || "unknown",
          details: {
            reason, stripeSessionId: session.id || null, eventId: event.id,
            amountTotal: session.amount_total ?? null, currency: session.currency ?? null,
            paymentStatus: session.payment_status ?? null, tokens: tokens ?? null,
          },
          requestId, ip,
        });
        // Not marked processed: Stripe retries and the audit row is the
        // operator's signal that a paid session needs a human look.
        return { ok: false, error: "checkout_session_mismatch", reason };
      };

      if (!session.id || !userId) return mismatch("missing_session_or_user");
      if (!/^\d+$/.test(String(tokens ?? ""))) return mismatch("tokens_not_an_integer");
      const tokenCount = parseInt(tokens, 10);
      const capCoins = MAX_COIN_PURCHASE_PER_DAY_CENTS / CENTS_PER_COIN;
      if (tokenCount < MIN_COIN_PURCHASE || tokenCount > capCoins) return mismatch("tokens_out_of_range");
      if (session.currency !== "usd") return mismatch("currency_mismatch");
      if (!Number.isInteger(session.amount_total) || session.amount_total !== tokenCount * CENTS_PER_COIN) {
        return mismatch("amount_mismatch");
      }
      let recorded = null;
      try {
        recorded = db.prepare(
          "SELECT user_id, coins, status FROM coin_checkout_sessions WHERE session_id = ?",
        ).get(session.id);
      } catch { /* table absent: fail closed below, never fulfill unrecorded */ }
      if (!recorded) return mismatch("session_not_recorded");
      if (recorded.user_id !== userId) return mismatch("session_account_mismatch");
      if (recorded.coins !== tokenCount) return mismatch("session_coins_mismatch");
      if (recorded.status === "expired") return mismatch("session_expired");
      if (!session.payment_status) return mismatch("payment_status_missing");
      if (event.type === "checkout.session.async_payment_succeeded" && session.payment_status !== "paid") {
        return mismatch("payment_status_not_paid");
      }

      // Completed but not yet paid (delayed/async payment method): credit
      // nothing now; checkout.session.async_payment_succeeded fulfills when
      // the money actually lands, async_payment_failed audits the failure.
      if (session.payment_status !== "paid") {
        economyAudit(db, {
          action: "checkout_session_unpaid",
          userId,
          amount: tokenCount,
          details: { stripeSessionId: session.id, eventId: event.id, paymentStatus: session.payment_status },
          requestId, ip,
        });
        break;
      }

      const purchaseSource = session.metadata?.source || "web";
      const amountCents = session.amount_total;
      // Read the cash Stripe actually paid out BEFORE writing anything.
      const cash = await netCashCents(stripeClient, session.payment_intent, amountCents);

      // Credit + mint + processed marker commit in ONE transaction (spec
      // P0, R9). Fulfillment is idempotent on the SESSION, not the event:
      // the same session delivered again under a new event id (completed +
      // async success, a re-sent event) must not credit or mint twice.
      // The ledger-metadata check also covers sessions fulfilled before
      // this change, whose refIds were event-keyed.
      let result;
      try {
        db.transaction(() => {
          const already = db.prepare(
            `SELECT 1 FROM economy_ledger WHERE type = 'TOKEN_PURCHASE'
               AND json_extract(metadata_json, '$.stripeSessionId') = ? LIMIT 1`,
          ).get(session.id);
          if (already) {
            result = { ok: true, idempotent: true, alreadyFulfilled: true };
            markEventProcessed(db, event.id, event.type);
            return;
          }
          result = executePurchase(db, {
            userId,
            amount: tokenCount,
            metadata: {
              source: purchaseSource,
              stripeSessionId: session.id,
              stripePaymentIntentId: session.payment_intent,
            },
            refId: `stripe_checkout_session:${session.id}`,
            requestId,
            ip,
          });
          if (!result.ok) throw Object.assign(new Error("token_credit_failed"), { detail: result.error });
          const mintResult = mintCoins(db, {
            amount: tokenCount,
            usdAmount: cash.cents / 100,
            userId,
            refId: `stripe_mint_session:${session.id}`,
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

      if (!result.alreadyFulfilled) {
        log("info", "economy", "checkout_complete", { tokenCount, userId, purchaseSource });
        economyAudit(db, {
          action: "token_purchase_completed",
          userId,
          amount: tokenCount,
          txId: result.batchId,
          details: {
            stripeSessionId: session.id,
            stripePaymentIntentId: session.payment_intent,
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
      applyConnectAccountState(db, event.account || account.id, account, "webhook");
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
    return { ok: false, error: "money_off", message: "Payouts are not live yet; money switches on only by founder ruling (CONCORD_MONEY_LIVE=1)." };
  }

  // Get withdrawal record
  const wd = db.prepare("SELECT * FROM economy_withdrawals WHERE id = ?").get(withdrawalId);
  if (!wd) return { ok: false, error: "withdrawal_not_found" };
  if (wd.status !== "approved") return { ok: false, error: "withdrawal_not_approved", currentStatus: wd.status };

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
          metadata: { withdrawalId, batchId, role: "fee", sourceType: "WITHDRAWAL", payoutStatus: "pending_payout" },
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
        const ids = ledgerResults.map(e => e.id);
        if (ids.length > 0) {
          const placeholders = ids.map(() => "?").join(",");
          db.prepare(
            `UPDATE economy_ledger SET status = 'reversed' WHERE id IN (${placeholders})`,
          ).run(...ids);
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
      const ids = ledgerResults.map(e => e.id);
      if (ids.length > 0) {
        const placeholders = ids.map(() => "?").join(",");
        db.prepare(
          `UPDATE economy_ledger SET status = 'complete' WHERE id IN (${placeholders})`,
        ).run(...ids);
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
