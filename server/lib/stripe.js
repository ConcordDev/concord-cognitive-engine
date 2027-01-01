/**
 * server/lib/stripe.js
 * Stripe SDK initialization.
 *
 * Provides a lazy-loaded, cached Stripe instance using STRIPE_SECRET_KEY
 * from the environment.  Other modules should import `getStripe` and await it
 * rather than constructing their own Stripe instance.
 *
 * Usage:
 *   import { getStripe, stripeEnabled } from "../lib/stripe.js";
 *   const stripe = await getStripe();
 */

import { isAirgapEnabled, AirgapOfflineError } from "./airgap.js";

// ── Constants ──────────────────────────────────────────────────────────────────

/**
 * Stripe is enabled only for a real secret (sk_test_/sk_live_). A placeholder
 * such as `sk_REPLACE_ME` must leave payments OFF so the UI shows them as
 * unavailable, instead of reading as on and failing at the first charge.
 */
//
// Read on every call, never at import: server.js loads .env after its static
// imports are evaluated, so an import-time constant stayed false even with a
// real key in .env. A missing key remains the off switch.
export function stripeEnabled() {
  // Air-gap guard only: payments cannot reach Stripe, so they read as off
  // (honest unavailable) instead of failing at the first charge. Fee and
  // pricing logic below is untouched.
  if (isAirgapEnabled()) return false;
  return isStripeSecretConfigured();
}

/** Webhook signing secret — required for verifying inbound Stripe events. */
export const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "";

/**
 * 1 Concord Coin = $1, backed 1:1 (locked).
 * Not configurable: an env override could silently re-price every coin.
 */
export const CENTS_PER_COIN = 100;
/** Minimum coin purchase: $5. */
export const MIN_COIN_PURCHASE = 5;
/** Coin purchases are capped at $2,000 per user per rolling 24 hours. */
export const MAX_COIN_PURCHASE_PER_DAY_CENTS = 200_000;

// ── Singleton ──────────────────────────────────────────────────────────────────

let _stripe = null;

/**
 * Returns the Stripe SDK instance, lazily initialised.
 * Returns `null` when STRIPE_SECRET_KEY is not set.
 *
 * @returns {Promise<import('stripe').default | null>}
 */
export async function getStripe() {
  if (isAirgapEnabled()) return null; // SDK would open its own sockets; never construct it offline
  if (!stripeEnabled()) return null;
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
// Reads process.env on every call (see stripeEnabled above).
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
export function estimateStripeFeeCents(amountCents) {
  const pct = Number.isFinite(Number(process.env.STRIPE_FEE_PERCENT)) && process.env.STRIPE_FEE_PERCENT !== undefined
    ? Number(process.env.STRIPE_FEE_PERCENT) : 0.029;
  const fixed = Number.isFinite(Number(process.env.STRIPE_FEE_FIXED_CENTS)) && process.env.STRIPE_FEE_FIXED_CENTS !== undefined
    ? Number(process.env.STRIPE_FEE_FIXED_CENTS) : 30;
  const cents = Math.round(Number(amountCents) || 0);
  if (cents <= 0) return 0;
  return Math.min(cents, Math.round(cents * pct) + fixed);
}

// ── Lens payments: money goes to the shop owner, not Concord ────────────────
//
// Retail, services, accounting and government take card payments for a
// Concord user's own business. Those charges must settle in THAT user's
// Stripe account (Stripe Connect), never Concord's. They are destination
// charges: on_behalf_of + transfer_data[destination] make the owner the
// merchant of record and send them the funds; application_fee_amount
// recovers Stripe's processing cost so Concord does not pay it out of pocket,
// plus Concord's 2% (ruled by the owner 2027-01-01). Concord takes nothing
// from a healthcare or government payment. Changing either needs the owner.

export const LENS_PLATFORM_FEE_RATE = 0.02;

/** Stripe merchant category codes Concord takes no share from. */
export const NO_FEE_BUSINESS_CODES = Object.freeze({
  healthcare: Object.freeze([
    "4119", // ambulance services
    "5912", // pharmacies
    "5975", // hearing aids
    "5976", // orthopedic goods, prosthetic devices
    "8011", "8021", "8031", "8041", "8042", "8043", "8049", // doctors, dentists, osteopaths, chiropractors, optometrists, opticians, podiatrists
    "8050", "8062", "8071", "8099", // nursing care, hospitals, medical and dental labs, other health practitioners
  ]),
  government: Object.freeze([
    "9211", "9222", "9223", "9311", "9399", "9402", "9405", // courts, fines, bail, taxes, other government, postal, intra-government
  ]),
});
const NO_FEE_CODES = new Set(Object.values(NO_FEE_BUSINESS_CODES).flat());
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
 * Concord's share of a card payment to `accountId`: 2%, or 0 for a healthcare
 * or government business. The kind of business is what Stripe has on file
 * (stripe_connected_accounts.business_mcc, written whenever Stripe describes
 * the account). When it is not known the share is 0, so a clinic is never
 * charged by mistake.
 */
export function shopFeeRate(dbOrCtx, accountId) {
  const db = typeof dbOrCtx?.prepare === "function"
    ? dbOrCtx
    : (dbOrCtx?.db || globalThis._concordSTATE?.db || null);
  if (!db || !accountId) return 0;
  try {
    const code = db.prepare(
      "SELECT business_mcc FROM stripe_connected_accounts WHERE stripe_account_id = ?",
    ).get(String(accountId))?.business_mcc;
    return !code || NO_FEE_CODES.has(String(code)) ? 0 : LENS_PLATFORM_FEE_RATE;
  } catch {
    return 0;
  }
}

/**
 * Form fields that make a PaymentIntent or Invoice a destination charge to
 * `accountId`. `feeRate` is Concord's share, from shopFeeRate; government
 * payments leave it out and Concord only recovers Stripe's own cost.
 */
export function destinationChargeFields(accountId, amountCents, feeRate = 0) {
  const cents = Math.round(Number(amountCents) || 0);
  const fee = Math.min(cents, estimateStripeFeeCents(cents) + Math.round(cents * feeRate));
  return {
    on_behalf_of: accountId,
    "transfer_data[destination]": accountId,
    application_fee_amount: String(fee),
  };
}

async function stripeV1(path, { method, body } = {}) {
  if (isAirgapEnabled()) throw new AirgapOfflineError("stripe", "api.stripe.com");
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
