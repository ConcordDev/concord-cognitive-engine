// economy/stripe.js
// Stripe integration: Checkout sessions, webhook handling, Connect onboarding.
// All token credits go through the append-only ledger. Stripe handles fiat only.

import { randomUUID, createHash } from "crypto";
import { executePurchase } from "./transfer.js";
import { PLATFORM_ACCOUNT_ID } from "./fees.js";
import { recordTransactionBatch, generateTxId } from "./ledger.js";
import { economyAudit } from "./audit.js";
import { log } from "../logger.js";
import { getBalance } from "./balances.js";
import { mintCoins, burnCoins } from "./coin-service.js";
import { handleChargeback } from "./chargeback-handler.js";
import { resolveFrontendUrl } from "../lib/frontend-url.js";
import { stripeSecretKey, isStripeSecretConfigured, stripeWebhookSecrets, estimateStripeFeeCents, grossUpForStripeFee } from "../lib/stripe.js";
import { clawBackTokenPurchase, restoreDisputedPurchase, findTokenPurchase } from "./purchase-clawback.js";

// ── Config ──────────────────────────────────────────────────────────────────

// A placeholder key (sk_REPLACE_ME…) is NOT a configured key: payments stay
// off and the UI shows them as unavailable, rather than reading as on and
// failing at the first buy. See stripeSecretKey() in lib/stripe.js.
const STRIPE_SECRET_KEY = stripeSecretKey();
const STRIPE_ENABLED = isStripeSecretConfigured();

const TOKENS_PER_USD = Number(process.env.TOKENS_PER_USD) || 1;
const MIN_PURCHASE_TOKENS = 1;
const MAX_PURCHASE_TOKENS = 100_000;
const MIN_WITHDRAW_TOKENS = Number(process.env.MIN_WITHDRAW_TOKENS) || 10; // GB-1630: minimum is 10 CC (founder ruling, 2026-12-02)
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
  if (_stripeForTest) return _stripeForTest;
  if (!STRIPE_ENABLED) return null;
  if (!_stripe) {
    try {
      const Stripe = (await import("stripe")).default;
      _stripe = new Stripe(STRIPE_SECRET_KEY, { apiVersion: "2023-10-16" });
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

export async function createCheckoutSession(db, { userId, tokens, requestId, ip }) {
  const stripeClient = await getStripe();
  if (!stripeClient) return { ok: false, error: "stripe_not_configured" };

  if (!Number.isInteger(tokens) || tokens < MIN_PURCHASE_TOKENS || tokens > MAX_PURCHASE_TOKENS) {
    return { ok: false, error: "invalid_token_amount", min: MIN_PURCHASE_TOKENS, max: MAX_PURCHASE_TOKENS };
  }

  // Convert tokens to USD cents (1 token = $1 * TOKENS_PER_USD)
  const priceInCents = Math.round((tokens / TOKENS_PER_USD) * 100);

  // Per-request idempotency key for THIS create call. A fresh nonce each call
  // is intentional: two deliberate purchases of the same token amount must each
  // open their own checkout session, so this guards a single request's network
  // retries (Stripe recommends a key on every mutating request), NOT cross-click
  // dedup. Authoritative double-credit prevention lives at the webhook, where
  // executePurchase is idempotent on refId = `stripe_checkout:${event.id}`.
  const nonce = randomUUID();
  const idempotencyKey = createHash("sha256")
    .update(`${userId}:${tokens}:${nonce}`)
    .digest("hex")
    .slice(0, 32);

  // The card fee is the buyer's: it is its own line on top of the price, so
  // after Stripe keeps its cut the full price is left to back the coins.
  const { chargeCents, cardFeeCents } = grossUpForStripeFee(priceInCents);
  const meta = {
    userId,
    tokens: String(tokens),
    purpose: "TOKEN_PURCHASE",
    concord_base_cents: String(priceInCents),
    concord_card_fee_cents: String(cardFeeCents),
  };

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
      }, ...(cardFeeCents > 0 ? [{
        price_data: {
          currency: "usd",
          product_data: { name: "Card processing fee (Stripe)" },
          unit_amount: cardFeeCents,
        },
        quantity: 1,
      }] : [])],
      mode: "payment",
      success_url: `${frontendUrl()}/billing?success=true&tokens=${tokens}`,
      cancel_url: `${frontendUrl()}/billing?canceled=true`,
      metadata: meta,
      // Copied onto the PaymentIntent (and so its charge), where refund and
      // dispute events read how much of the charge was the coin price.
      payment_intent_data: { metadata: meta },
    }, {
      // Stripe's REAL idempotency mechanism is the request-options second
      // argument (it becomes the `Idempotency-Key` header), NOT metadata —
      // where the key previously sat inert. Mirrors the payout side's
      // `{ idempotencyKey: withdrawal_payout:<id> }`.
      idempotencyKey,
    });

    economyAudit(db, {
      action: "checkout_session_created",
      userId,
      amount: tokens,
      details: { sessionId: session.id, priceInCents, cardFeeCents, chargeCents },
      requestId,
      ip,
    });

    return {
      ok: true, checkoutUrl: session.url, sessionId: session.id,
      priceUsd: priceInCents / 100, cardFeeUsd: cardFeeCents / 100, totalUsd: chargeCents / 100,
    };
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
export function _reverseFailedWithdrawal(db, { withdrawalId, concordUserId, amount, stripeTransferId }) {
  const tx = db.transaction(() => {
    db.prepare("UPDATE economy_withdrawals SET status = 'approved' WHERE id = ? AND status = 'processing'")
      .run(withdrawalId);
    if (amount > 0) {
      const txId = generateTxId();
      // Field names must be from/to/metadata — recordTransactionBatch reads
      // tx.from/tx.to/tx.metadata (it JSON.stringifies metadata itself), not
      // from_user_id/to_user_id/metadata_json. The pre-fix code used the
      // wrong names here, so every reversal silently recorded a ledger row
      // with NULL parties and empty metadata. Compare processStripeWithdrawal
      // below, which already uses the correct shape.
      recordTransactionBatch(db, [{
        id: txId, type: "REVERSAL", from: PLATFORM_ACCOUNT_ID,
        to: concordUserId, amount, fee: 0, net: amount,
        status: "complete", metadata: { reason: "transfer_failed", withdrawalId, stripeTransferId },
      }]);
    }
  });
  tx();
}

async function retrieveCharge(stripeClient, chargeOrId) {
  if (chargeOrId && typeof chargeOrId === "object") return chargeOrId;
  if (!chargeOrId) return null;
  try { return await stripeClient.charges.retrieve(String(chargeOrId)); } catch { return null; }
}

/**
 * The part of a token-purchase charge that bought coin. The rest is the card
 * fee the buyer paid on top, which Stripe keeps; refunding only that part
 * gives no coin back. Older purchases carry no split: the whole charge.
 */
function coinPriceCents(charge, purchase) {
  const fromMeta = Number(charge?.metadata?.concord_base_cents);
  if (Number.isFinite(fromMeta) && fromMeta > 0) return fromMeta;
  if (purchase?.grossCents > 0) return Math.round(purchase.grossCents / TOKENS_PER_USD);
  return Number(charge?.amount) || 0;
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
 * been transferred to the shop owner — reverse that transfer so the owner,
 * not Concord, bears their own refund. `targetCents` is the cumulative amount
 * that should be reversed (refunded so far, or the disputed amount), capped
 * at what was transferred; idempotent on that target.
 *
 * Whatever this step cost Concord beyond what came back from the owner — the
 * card fee the payer had paid (Stripe keeps it), Stripe's dispute fee, or the
 * whole amount when the owner's Stripe balance cannot cover the reversal — is
 * the owner's card cost too, debited from their Concord wallet like a
 * chargeback debt. Concord does not carry card costs.
 */
async function reverseDestinationTransfer(db, stripeClient, { charge, targetCents, cashOutCents, stepKey, reason, sourceId, requestId, ip }) {
  let reversedCents = 0;
  let destination = null;
  let result;
  try {
    const transferId = typeof charge.transfer === "string" ? charge.transfer : charge.transfer?.id;
    if (!transferId) return { ok: false, error: "no_transfer" };
    const transfer = await stripeClient.transfers.retrieve(transferId);
    destination = transfer.destination;
    const target = Math.max(0, Math.min(transfer.amount, Math.round(Number(targetCents) || 0)));
    const delta = target - (transfer.amount_reversed || 0);
    if (delta <= 0) {
      result = { ok: true, action: "already_reversed" };
    } else {
      const reversal = await stripeClient.transfers.createReversal(
        transferId,
        { amount: delta, metadata: { reason, sourceId: String(sourceId || "") } },
        { idempotencyKey: `lens_reversal:${transferId}:${reason}:${target}` },
      );
      reversedCents = delta;
      economyAudit(db, {
        action: "lens_payment_transfer_reversed",
        userId: charge.metadata?.concord_user_id || "unknown",
        amount: delta / 100,
        details: { reason, sourceId, chargeId: charge.id, transferId, reversalId: reversal?.id, destination },
        requestId, ip,
      });
      result = { ok: true, action: "reversed", cents: delta };
    }
  } catch (err) {
    // The owner's balance may be too low to reverse; Stripe then leaves the
    // loss on the platform, and it becomes the owner's card cost below.
    economyAudit(db, {
      action: "lens_payment_reversal_failed",
      userId: charge?.metadata?.concord_user_id || "unknown",
      details: { reason, sourceId, chargeId: charge?.id, error: err.message },
      requestId, ip,
    });
    result = { ok: false, error: "reversal_failed" };
  }

  const costs = Math.max(0, Math.round(Number(cashOutCents) || 0) - reversedCents);
  if (costs > 0) {
    chargeLensCardCosts(db, { charge, destination, costsCents: costs, stepKey, reason, sourceId, requestId, ip });
  }
  return result;
}

/** Debit a lens payee's Concord wallet for card costs Concord paid on their charge. */
function chargeLensCardCosts(db, { charge, destination, costsCents, stepKey, reason, sourceId, requestId, ip }) {
  const accountId = destination || charge?.on_behalf_of || charge?.transfer_data?.destination || null;
  let ownerId = null;
  try {
    ownerId = accountId
      ? db.prepare("SELECT user_id FROM stripe_connected_accounts WHERE stripe_account_id = ?").get(String(accountId))?.user_id || null
      : null;
  } catch { ownerId = null; }
  if (!ownerId) {
    economyAudit(db, {
      action: "lens_card_costs_unassigned",
      userId: "unknown",
      amount: costsCents / 100,
      details: { reason, sourceId, chargeId: charge?.id, accountId },
      requestId, ip,
    });
    return { ok: false, error: "owner_not_found" };
  }
  const refId = `lens_card_costs:${charge?.id}:${reason}:${stepKey}`;
  if (db.prepare("SELECT 1 FROM economy_ledger WHERE ref_id = ? LIMIT 1").get(refId)) {
    return { ok: true, action: "already_charged" };
  }
  try {
    db.transaction(() => recordTransactionBatch(db, [{
      id: generateTxId(), type: "REVERSAL", from: ownerId, to: null,
      amount: costsCents / 100, fee: 0, net: costsCents / 100, status: "complete", refId,
      metadata: {
        clawbackFor: String(charge?.id || ""), clawbackReason: `lens_${reason}_card_costs`,
        sourceId: sourceId || null, role: "debit", clawbackRole: "lens_card_costs",
      },
      requestId, ip,
    }]))();
  } catch (err) {
    if (/UNIQUE constraint/.test(String(err?.message))) return { ok: true, action: "already_charged" };
    throw err;
  }
  burnCoins(db, {
    amount: costsCents / 100, usdAmount: costsCents / 100, userId: ownerId,
    refId: `lens_card_costs_burn:${charge?.id}:${reason}:${stepKey}`, requestId, ip,
  });
  const { balance } = getBalance(db, ownerId);
  economyAudit(db, {
    action: "lens_card_costs_charged",
    userId: ownerId,
    amount: costsCents / 100,
    details: { reason, sourceId, chargeId: charge?.id, balanceAfter: balance },
    requestId, ip,
  });
  if (balance < 0) {
    economyAudit(db, {
      action: "chargeback_debt",
      userId: ownerId,
      amount: -balance,
      details: { chargeId: charge?.id, reason, sourceId, lens: true },
      requestId, ip,
    });
  }
  return { ok: true, action: "charged", cents: costsCents };
}

/**
 * A lens-payment dispute Concord WON: Stripe returned the funds, so the
 * owner gets back what was reversed from them, and the card costs charged
 * to their wallet for the dispute, less any fee Stripe kept.
 */
async function restoreLensDispute(db, stripeClient, { charge, dispute, unreturnedCostCents, requestId, ip }) {
  try {
    const transferId = typeof charge.transfer === "string" ? charge.transfer : charge.transfer?.id;
    const transfer = transferId ? await stripeClient.transfers.retrieve(transferId) : null;
    // Send back only what was actually reversed for this dispute. A reversal
    // that failed took nothing from the owner (their card costs covered it
    // instead), so there is nothing to return on the transfer.
    let amount = 0;
    if (transfer) {
      const list = await stripeClient.transfers.listReversals(transferId, { limit: 100 });
      amount = (list?.data || [])
        .filter((r) => r?.metadata?.sourceId === String(dispute.id))
        .reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
    }
    if (transfer && amount > 0) {
      await stripeClient.transfers.create(
        { amount, currency: transfer.currency || "usd", destination: transfer.destination, metadata: { reason: "dispute_won", disputeId: dispute.id } },
        { idempotencyKey: `lens_dispute_won:${dispute.id}` },
      );
    }
  } catch (err) {
    economyAudit(db, {
      action: "lens_dispute_won_transfer_failed",
      userId: charge?.metadata?.concord_user_id || "unknown",
      details: { disputeId: dispute.id, chargeId: charge?.id, error: err.message },
      requestId, ip,
    });
  }
  const debit = db.prepare("SELECT from_user_id, amount FROM economy_ledger WHERE ref_id = ? AND from_user_id IS NOT NULL LIMIT 1")
    .get(`lens_card_costs:${charge.id}:dispute:${dispute.id}`);
  if (!debit) return { ok: true, action: "restored_transfer_only" };
  const backCents = Math.max(0, Math.round(debit.amount * 100) - Math.max(0, Math.round(Number(unreturnedCostCents) || 0)));
  const refId = `lens_card_costs_restore:${dispute.id}`;
  if (backCents <= 0 || db.prepare("SELECT 1 FROM economy_ledger WHERE ref_id = ? LIMIT 1").get(refId)) {
    return { ok: true, action: "nothing_to_restore" };
  }
  db.transaction(() => recordTransactionBatch(db, [{
    id: generateTxId(), type: "REVERSAL", from: null, to: debit.from_user_id,
    amount: backCents / 100, fee: 0, net: backCents / 100, status: "complete", refId,
    metadata: { clawbackFor: String(charge.id), clawbackReason: "lens_dispute_card_costs", sourceId: dispute.id, role: "dispute_won" },
    requestId, ip,
  }]))();
  mintCoins(db, {
    amount: backCents / 100, usdAmount: backCents / 100, userId: debit.from_user_id,
    refId: `lens_card_costs_restore_mint:${dispute.id}`, requestId, ip,
  });
  return { ok: true, action: "restored", cents: backCents };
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
    case "checkout.session.completed": {
      const session = event.data.object;
      const { userId, tokens, purpose } = session.metadata || {};

      if (purpose === "TOKEN_PURCHASE" && userId && tokens) {
        const tokenCount = parseInt(tokens, 10);
        if (tokenCount > 0) {
          // Determine purchase source (web, ios_app, android_app)
          const purchaseSource = session.metadata?.source || "web";

          // Credit tokens through the ledger (atomic, idempotent via refId)
          const result = executePurchase(db, {
            userId,
            amount: tokenCount,
            metadata: {
              source: purchaseSource,
              stripeSessionId: session.id,
              stripePaymentIntentId: session.payment_intent,
            },
            refId: `stripe_checkout:${event.id}`,
            requestId,
            ip,
          });

          if (!result.ok) {
            console.error(`[Stripe Webhook] executePurchase failed for session ${session.id}:`, result.error, result.detail);
            return { ok: false, error: "token_credit_failed", detail: result.error };
          }

          // Mint coins in treasury. The USD side is the cash Stripe actually
          // paid out for this charge (after its ~2.9% + 30¢), not the sticker
          // price — otherwise the treasury overstates the real cash it holds.
          const amountCents = Number.isFinite(session.amount_total)
            ? session.amount_total
            : Math.round((tokenCount / TOKENS_PER_USD) * 100);
          const cash = await netCashCents(stripeClient, session.payment_intent, amountCents);
          const mintResult = mintCoins(db, {
            amount: tokenCount,
            usdAmount: cash.cents / 100,
            userId,
            refId: `stripe_mint:${event.id}`,
            requestId,
            ip,
          });

          if (!mintResult.ok) {
            console.error(`[Stripe Webhook] mintCoins failed for session ${session.id}:`, mintResult.error);
            // Purchase already credited — log critical alert but don't fail the webhook
            // (treasury reconciliation will catch this)
            economyAudit(db, {
              action: "mint_coins_failed_after_purchase",
              userId,
              amount: tokenCount,
              details: { stripeSessionId: session.id, error: mintResult.error },
              requestId,
              ip,
            });
          }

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
      }
      break;
    }

    case "checkout.session.expired": {
      // Handle expired checkout sessions — record for audit trail completeness
      const session = event.data.object;
      const { userId: expiredUserId, tokens: expiredTokens } = session.metadata || {};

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

    case "transfer.paid": {
      // Stripe Connect payout landed — mark withdrawal as complete
      const transfer = event.data.object;
      const { concordUserId, withdrawalId } = transfer.metadata || {};
      if (withdrawalId) {
        db.prepare("UPDATE economy_withdrawals SET status = 'complete', processed_at = ? WHERE id = ?")
          .run(nowISO(), withdrawalId);
        economyAudit(db, {
          action: "withdrawal_payout_complete",
          userId: concordUserId || "unknown",
          details: { stripeTransferId: transfer.id, withdrawalId, amount: transfer.amount },
          requestId, ip,
        });
      }
      break;
    }

    case "transfer.failed": {
      // Stripe Connect payout failed — refund CC to user
      const transfer = event.data.object;
      const { concordUserId, withdrawalId, ccAmount } = transfer.metadata || {};
      if (withdrawalId && concordUserId) {
        const amount = ccAmount ? parseInt(ccAmount, 10) : 0;
        _reverseFailedWithdrawal(db, { withdrawalId, concordUserId, amount, stripeTransferId: transfer.id });
        economyAudit(db, {
          action: "withdrawal_payout_failed",
          userId: concordUserId,
          details: { stripeTransferId: transfer.id, withdrawalId, failureMessage: transfer.failure_message || "unknown" },
          requestId, ip,
        });
      }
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
      const disputedPurchase = findTokenPurchase(db, dispute.payment_intent);
      if (disputedPurchase) {
        const priceCents = coinPriceCents(charge, disputedPurchase);
        clawBackTokenPurchase(db, {
          paymentIntentId: dispute.payment_intent,
          reason: "dispute",
          fraction: priceCents > 0 ? Math.min(1, amountCents / priceCents) : 1,
          cashOutCents: disputeCostCents,
          sourceId: dispute.id,
          stepKey: dispute.id,
          requestId, ip,
        });
      } else if (charge?.transfer) {
        await reverseDestinationTransfer(db, stripeClient, {
          charge, targetCents: amountCents, cashOutCents: disputeCostCents, stepKey: dispute.id,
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
        // What the dispute still cost after the win (a dispute fee Stripe
        // kept), from its balance transactions; unknown → assume the fee.
        const bts = Array.isArray(dispute.balance_transactions) ? dispute.balance_transactions : [];
        const netAfter = bts.reduce((sum, bt) => sum + (Number.isFinite(bt?.net) ? bt.net : 0), 0);
        const unreturned = bts.length > 1 ? Math.max(0, -netAfter) : 1500;
        const cashIn = bts.length > 1
          ? bts.reduce((sum, bt) => sum + (Number.isFinite(bt?.net) && bt.net > 0 ? bt.net : 0), 0)
          : dispute.amount;
        if (findTokenPurchase(db, dispute.payment_intent)) {
          restoreDisputedPurchase(db, {
            paymentIntentId: dispute.payment_intent,
            disputeId: dispute.id,
            cashInCents: cashIn,
            unreturnedCostCents: unreturned,
            requestId, ip,
          });
        } else {
          const charge = await retrieveCharge(stripeClient, dispute.charge);
          if (charge?.transfer) {
            await restoreLensDispute(db, stripeClient, { charge, dispute, unreturnedCostCents: unreturned, requestId, ip });
          }
        }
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
      const refundedPurchase = findTokenPurchase(db, charge.payment_intent);
      if (refundedPurchase) {
        // Coin comes back in proportion to the coin price refunded; a refund
        // that also returns the card fee costs Concord that fee (Stripe keeps
        // it), which the clawback charges to the buyer as card costs.
        const priceCents = coinPriceCents(charge, refundedPurchase);
        const prior = event.data.previous_attributes?.amount_refunded;
        const deltaCents = Number.isFinite(prior) ? charge.amount_refunded - prior : charge.amount_refunded;
        clawBackTokenPurchase(db, {
          paymentIntentId: charge.payment_intent,
          reason: "refund",
          fraction: priceCents > 0 ? Math.min(1, charge.amount_refunded / priceCents) : fraction,
          cashOutCents: Math.max(0, deltaCents),
          sourceId: charge.id,
          stepKey: charge.amount_refunded,
          requestId, ip,
        });
      } else if (charge.transfer) {
        const prior = event.data.previous_attributes?.amount_refunded;
        const deltaCents = Number.isFinite(prior) ? charge.amount_refunded - prior : charge.amount_refunded;
        await reverseDestinationTransfer(db, stripeClient, {
          charge, targetCents: charge.amount_refunded, cashOutCents: Math.max(0, deltaCents),
          stepKey: charge.amount_refunded, reason: "refund", sourceId: charge.id, requestId, ip,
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
      refresh_url: `${frontendUrl()}/billing?connect_refresh=true`,
      return_url: `${frontendUrl()}/billing?connect_return=true`,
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
  const stripeClient = await getStripe();
  if (!stripeClient) return { ok: false, error: "stripe_not_configured" };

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

  // Convert tokens to USD cents
  const payoutAmountCents = Math.round((wd.net / TOKENS_PER_USD) * 100);

  // CRITICAL: Correct withdrawal order to prevent money loss on crash.
  // Step 1: Debit ledger with "pending_payout" status FIRST
  // Step 2: Execute Stripe transfer
  // Step 3: Mark ledger entry as complete
  // If Stripe fails, reverse the ledger entry. If server crashes between
  // steps 1 and 2, the pending_payout entry is visible for reconciliation.

  const batchId = generateTxId();
  const now = nowISO();
  let ledgerResults;

  // Step 1: Debit ledger with pending_payout status
  try {
    const doLedgerDebit = db.transaction(() => {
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

      db.prepare(`
        UPDATE economy_withdrawals
        SET status = 'processing', ledger_id = ?, updated_at = ?
        WHERE id = ?
      `).run(results[0].id, now, withdrawalId);

      return results;
    });

    ledgerResults = doLedgerDebit();
  } catch (err) {
    console.error("[economy] ledger_debit_failed:", err.message);
    return { ok: false, error: "ledger_debit_failed" };
  }

  // Step 2: Execute Stripe transfer
  try {
    const transfer = await stripeClient.transfers.create({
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

    // Step 3: Mark ledger entries as complete and burn coins from treasury.
    // Single batched UPDATE replaces the per-entry loop (was N+1).
    const doComplete = db.transaction(() => {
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
    });

    doComplete();

    // Burn coins from treasury (withdrawal removes coins from system)
    burnCoins(db, {
      amount: wd.net,
      userId: wd.user_id,
      refId: `withdrawal_burn:${withdrawalId}`,
      requestId,
      ip,
    });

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
}

export { STRIPE_ENABLED, getStripe, getStripeAccount, MIN_WITHDRAW_TOKENS, MAX_WITHDRAW_TOKENS_PER_DAY };
