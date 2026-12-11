/**
 * server/lib/stripe.js
 * Stripe SDK initialization.
 *
 * Provides a lazy-loaded, cached Stripe instance using STRIPE_SECRET_KEY
 * from the environment.  Other modules should import `getStripe` and await it
 * rather than constructing their own Stripe instance.
 *
 * Usage:
 *   import { getStripe, STRIPE_ENABLED } from "../lib/stripe.js";
 *   const stripe = await getStripe();
 */

// ── Constants ──────────────────────────────────────────────────────────────────

/**
 * Stripe is enabled only for a real secret (sk_test_/sk_live_). A placeholder
 * such as `sk_REPLACE_ME` must leave payments OFF so the UI shows them as
 * unavailable, instead of reading as on and failing at the first charge.
 */
export const STRIPE_ENABLED = isStripeSecretConfigured();

/** Webhook signing secret — required for verifying inbound Stripe events. */
export const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "";

/**
 * CC-to-USD conversion rate.
 * 1 CC = $0.01 USD  (i.e., 100 CC = $1.00 USD)
 * Override with the TOKENS_PER_USD env var (tokens you get per $1).
 */
export const TOKENS_PER_USD = Number(process.env.TOKENS_PER_USD) || 100;
const CC_TO_USD = 1 / TOKENS_PER_USD; // 0.01

// ── Singleton ──────────────────────────────────────────────────────────────────

let _stripe = null;

/**
 * Returns the Stripe SDK instance, lazily initialised.
 * Returns `null` when STRIPE_SECRET_KEY is not set.
 *
 * @returns {Promise<import('stripe').default | null>}
 */
export async function getStripe() {
  if (!STRIPE_ENABLED) return null;
  if (_stripe) return _stripe;

  try {
    const Stripe = (await import("stripe")).default;
    _stripe = new Stripe(stripeSecretKey(), {
      apiVersion: "2023-10-16",
    });
  } catch (err) {
    console.warn("[stripe] stripe package not available:", err.message);
    return null;
  }

  return _stripe;
}

/**
 * A real Stripe secret. Placeholders (`sk_REPLACE_ME…`) and empty values are
 * not configured — they must not be sent to Stripe and must not unlock a
 * "paid" state. Restricted keys (`rk_…`) are not accepted here.
 */
// The pattern lives inside the function: STRIPE_ENABLED above calls this at
// module load, before a module-level const here would be initialised.
export function stripeSecretKey() {
  const key = String(process.env.STRIPE_SECRET_KEY || "").trim();
  return /^sk_(test|live)_/.test(key) && !/REPLACE|PLACEHOLDER|CHANGE_?ME|YOUR_/i.test(key) ? key : "";
}

export function isStripeSecretConfigured() {
  return stripeSecretKey() !== "";
}

/**
 * Webhook signing secrets, platform first. A Connect endpoint (one that
 * listens to events on connected accounts — account.updated for a creator's
 * onboarding) is a SEPARATE endpoint in the Stripe dashboard with its own
 * signing secret, STRIPE_CONNECT_WEBHOOK_SECRET. Placeholders are dropped.
 */
export function stripeWebhookSecrets() {
  return [process.env.STRIPE_WEBHOOK_SECRET, process.env.STRIPE_CONNECT_WEBHOOK_SECRET]
    .map((v) => String(v || "").trim())
    .filter((v) => /^whsec_./.test(v) && !/REPLACE|PLACEHOLDER|CHANGE_?ME|YOUR_/i.test(v));
}

/**
 * Stripe's card processing fee, used only when Stripe's own number is not
 * available (the balance transaction is the authority). US standard pricing:
 * 2.9% + 30¢. Override with STRIPE_FEE_PERCENT / STRIPE_FEE_FIXED_CENTS.
 */
function stripeFeeTerms() {
  const pct = Number.isFinite(Number(process.env.STRIPE_FEE_PERCENT)) && process.env.STRIPE_FEE_PERCENT !== undefined
    ? Number(process.env.STRIPE_FEE_PERCENT) : 0.029;
  const fixed = Number.isFinite(Number(process.env.STRIPE_FEE_FIXED_CENTS)) && process.env.STRIPE_FEE_FIXED_CENTS !== undefined
    ? Number(process.env.STRIPE_FEE_FIXED_CENTS) : 30;
  return { pct, fixed };
}

export function estimateStripeFeeCents(amountCents) {
  const { pct, fixed } = stripeFeeTerms();
  const cents = Math.round(Number(amountCents) || 0);
  if (cents <= 0) return 0;
  return Math.min(cents, Math.round(cents * pct) + fixed);
}

/**
 * The card fee is the payer's, not Concord's. Given the amount the payee (or
 * the CC treasury) must actually receive, return the amount to charge the
 * card so that, after Stripe keeps its ~2.9% + 30¢ of the CHARGED amount,
 * at least `baseCents` is left. `cardFeeCents` is the line the payer sees.
 *
 *   charge = ceil((base + fixed) / (1 - pct))
 *
 * @returns {{ baseCents: number, chargeCents: number, cardFeeCents: number }}
 */
export function grossUpForStripeFee(baseCents) {
  const base = Math.round(Number(baseCents) || 0);
  if (base <= 0) return { baseCents: 0, chargeCents: 0, cardFeeCents: 0 };
  const { pct, fixed } = stripeFeeTerms();
  let charge = Math.ceil((base + fixed) / (1 - pct));
  // Stripe rounds its percentage per charge; walk up until the estimate
  // leaves the full base, so a rounding cent never comes out of Concord.
  while (charge - estimateStripeFeeCents(charge) < base) charge += 1;
  // ...and take the smallest charge that does, so the payer is never over-charged.
  while (charge - 1 - estimateStripeFeeCents(charge - 1) >= base) charge -= 1;
  return { baseCents: base, chargeCents: charge, cardFeeCents: charge - base };
}

// ── Lens payments: money goes to the shop owner, not Concord ────────────────
//
// Retail, services, accounting and government take card payments for a
// Concord user's own business. Those charges must settle in THAT user's
// Stripe account (Stripe Connect), never Concord's. They are destination
// charges: on_behalf_of + transfer_data[destination] make the owner the
// merchant of record and send them the funds. The payer pays the card fee on
// top of the price (grossUpForStripeFee); application_fee_amount is exactly
// that fee, so the owner gets the full price and Concord pays nothing.
// Concord takes no cut of lens payments (LENS_PLATFORM_FEE_RATE = 0); adding
// one is a fee change and needs governance approval.

export const LENS_PLATFORM_FEE_RATE = 0;
export const PAYEE_NOT_CONNECTED = "payee_not_connected";
export const PAYEE_NOT_CONNECTED_MESSAGE =
  "Card payments go straight to your own Stripe account. Connect Stripe in Billing first; no charge was made.";

/**
 * The payee's connected Stripe account id, or null when they have not
 * finished Stripe onboarding. `dbOrCtx` is a better-sqlite3 handle or a
 * macro ctx (ctx.db, else the global STATE db).
 */
export function payeeConnectedAccount(dbOrCtx, userId) {
  if (!userId) return null;
  const db = typeof dbOrCtx?.prepare === "function"
    ? dbOrCtx
    : (dbOrCtx?.db || globalThis._concordSTATE?.db || null);
  if (!db) return null;
  try {
    const row = db.prepare(
      "SELECT stripe_account_id, onboarding_complete FROM stripe_connected_accounts WHERE user_id = ?",
    ).get(String(userId));
    if (!row?.stripe_account_id || !row.onboarding_complete) return null;
    return row.stripe_account_id;
  } catch {
    return null;
  }
}

/**
 * Form fields for a destination charge of `baseCents` to `accountId`. The
 * payer is charged base + the card fee (grossUpForStripeFee); the owner
 * receives the full base; the application fee is exactly the card fee, which
 * pays Stripe. Spread this AFTER any `amount` field: it sets `amount`.
 */
export function destinationChargeFields(accountId, baseCents) {
  const { baseCents: base, chargeCents, cardFeeCents } = grossUpForStripeFee(baseCents);
  const fee = Math.min(chargeCents, cardFeeCents + Math.round(base * LENS_PLATFORM_FEE_RATE));
  return {
    amount: String(chargeCents),
    on_behalf_of: accountId,
    "transfer_data[destination]": accountId,
    application_fee_amount: String(fee),
    "metadata[concord_base_cents]": String(base),
    "metadata[concord_card_fee_cents]": String(cardFeeCents),
  };
}

async function stripeV1(path, { method, body } = {}) {
  const key = stripeSecretKey();
  if (!key) {
    const err = new Error("stripe_not_configured");
    err.code = "stripe_not_configured";
    throw err;
  }
  const headers = { Authorization: `Bearer ${key}` };
  const init = { method: method || "GET", headers };
  if (body) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    headers["Stripe-Version"] = "2025-09-30.acacia";
    init.body = new URLSearchParams(body).toString();
  }
  const res = await fetch(`https://api.stripe.com/v1${path}`, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || `stripe ${path} failed`);
    err.code = "stripe_http_error";
    throw err;
  }
  return data;
}

/** GET /v1/payment_intents/:id — the charge is real only when Stripe says so. */
export function retrievePaymentIntent(paymentIntentId) {
  const id = String(paymentIntentId || "");
  return stripeV1(`/payment_intents/${encodeURIComponent(id)}`, { method: "GET" });
}

/** POST /v1/payment_intents. `formBody` values are Stripe form fields. */
export function createPaymentIntent(formBody) {
  return stripeV1("/payment_intents", { method: "POST", body: formBody });
}
