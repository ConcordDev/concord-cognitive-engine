// server/lib/finance-plaid.js
//
// Plaid account linking for the Finance lens — read-only (balances +
// transactions), private by construction:
//  - PLAID_CLIENT_ID / PLAID_SECRET / PLAID_ENV /
//    CONCORD_FINANCE_ENCRYPTION_KEY come from server env only, never the
//    client, never logged.
//  - The Plaid access_token is exchanged server-side, encrypted at rest
//    with AES-256-GCM, and NEVER returned in any client response.
//  - FAIL CLOSED: without the encryption key we refuse to link/exchange
//    rather than store a token in plaintext (unlike the legacy connector
//    token store, financial credentials get no plaintext fallback).
//  - No payment initiation exists here. Products requested: transactions
//    only (balances arrive with /accounts/get). Concord never sees the
//    user's bank password — Plaid Link handles bank authentication.

import crypto from "node:crypto";
import { isAirgapEnabled, AIRGAP_ERROR_CODE } from "./airgap.js";

export const PLAID_ENV_NAMES = [
  "PLAID_CLIENT_ID",
  "PLAID_SECRET",
  "PLAID_ENV",
  "CONCORD_FINANCE_ENCRYPTION_KEY",
];

const ENC_PREFIX = "enc:fin1:";

export function plaidConfig(env = process.env) {
  const clientId = String(env.PLAID_CLIENT_ID || "").trim();
  const secret = String(env.PLAID_SECRET || "").trim();
  const environment = String(env.PLAID_ENV || "").trim().toLowerCase();
  const encryptionKey = String(env.CONCORD_FINANCE_ENCRYPTION_KEY || "");
  const missing = [];
  if (!clientId) missing.push("PLAID_CLIENT_ID");
  if (!secret) missing.push("PLAID_SECRET");
  if (!["sandbox", "production"].includes(environment)) missing.push("PLAID_ENV");
  if (!encryptionKey) missing.push("CONCORD_FINANCE_ENCRYPTION_KEY");
  return {
    // Air-gap: Plaid is a hosted third party; it reads as not configured
    // offline and the client below refuses structured (audit D7).
    configured: missing.length === 0 && !isAirgapEnabled(env),
    offline: isAirgapEnabled(env),
    missing,
    environment: ["sandbox", "production"].includes(environment) ? environment : null,
    sandbox: environment === "sandbox",
    // Secrets stay server-side; callers must not serialize this object.
    _clientId: clientId,
    _secret: secret,
    _encryptionKey: encryptionKey,
  };
}

function financeKey(env = process.env) {
  const raw = String(env.CONCORD_FINANCE_ENCRYPTION_KEY || "");
  if (!raw) return null;
  return crypto.createHash("sha256").update(raw).digest(); // 32 bytes
}

/** Encrypt a financial secret. Returns null (fail closed) with no key. */
export function encryptFinanceSecret(plain, env = process.env) {
  if (plain == null) return null;
  const key = financeKey(env);
  if (!key) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString("hex")}:${tag.toString("hex")}:${ct.toString("hex")}`;
}

export function decryptFinanceSecret(stored, env = process.env) {
  if (stored == null) return null;
  const s = String(stored);
  if (!s.startsWith(ENC_PREFIX)) return null; // plaintext is never accepted
  const key = financeKey(env);
  if (!key) return null;
  try {
    const [ivHex, tagHex, ctHex] = s.slice(ENC_PREFIX.length).split(":");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivHex, "hex"));
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    return Buffer.concat([decipher.update(Buffer.from(ctHex, "hex")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** Plaid client_user_id: stable per user, hashed — never the raw id/PII. */
export function plaidClientUserId(userId) {
  return crypto.createHash("sha256").update(`concord-finance:${userId}`).digest("hex").slice(0, 48);
}

export class PlaidError extends Error {
  constructor(code, message) {
    super(message || code || "Plaid request failed");
    this.code = code || "PLAID_ERROR";
  }
}

/**
 * Minimal Plaid API client. fetchImpl injectable for tests.
 * Auth goes in headers, request bodies are never logged, and error
 * messages are Plaid's own error_code/message (no secrets in either).
 */
export function createPlaidClient({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const cfg = plaidConfig(env);
  async function post(path, body) {
    if (isAirgapEnabled(env)) throw new PlaidError(AIRGAP_ERROR_CODE, "Bank linking is unavailable offline (air-gap mode).");
    if (!cfg.configured) throw new PlaidError("PLAID_NOT_CONFIGURED", "Plaid is not configured on this server.");
    let res;
    try {
      res = await fetchImpl(`https://${cfg.environment}.plaid.com${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "PLAID-CLIENT-ID": cfg._clientId,
          "PLAID-SECRET": cfg._secret,
        },
        body: JSON.stringify(body || {}),
      });
    } catch (e) {
      throw new PlaidError("PLAID_UNREACHABLE", `Plaid could not be reached: ${e?.message || "network error"}`);
    }
    let data = null;
    try { data = await res.json(); } catch { /* non-JSON */ }
    if (!res.ok || !data) {
      throw new PlaidError(data?.error_code || `PLAID_HTTP_${res.status}`, data?.error_message || "Plaid request failed.");
    }
    return data;
  }
  return {
    config: cfg,
    linkTokenCreate(userId) {
      return post("/link/token/create", {
        user: { client_user_id: plaidClientUserId(userId) },
        client_name: "Concord",
        products: ["transactions"],
        country_codes: ["US"],
        language: "en",
      });
    },
    exchangePublicToken(publicToken) {
      return post("/item/public_token/exchange", { public_token: publicToken });
    },
    accountsGet(accessToken) {
      return post("/accounts/get", { access_token: accessToken });
    },
    transactionsSync(accessToken, cursor) {
      return post("/transactions/sync", {
        access_token: accessToken,
        ...(cursor ? { cursor } : {}),
        count: 500,
      });
    },
    itemRemove(accessToken) {
      return post("/item/remove", { access_token: accessToken });
    },
  };
}

/** Map a Plaid account to a Concord finance account record (sanitized). */
export function mapPlaidAccount(acct, { itemLocalId, institutionName, asOf }) {
  const type = String(acct.type || "");
  const subtype = String(acct.subtype || "");
  const kind = type === "credit" ? "credit"
    : type === "loan" ? (subtype === "mortgage" ? "mortgage" : "loan")
    : type === "investment" ? "investment"
    : subtype === "savings" ? "savings"
    : "checking";
  const current = Number(acct.balances?.current);
  const owed = kind === "credit" || kind === "loan" || kind === "mortgage";
  // Card/loan "current" is what is owed, so it is stored negative. An overpaid
  // card reports a negative "current": that is money the person is owed.
  const balance = Number.isFinite(current) ? Math.round((owed ? -current : current) * 100) / 100 || 0 : 0;
  return {
    plaidAccountId: String(acct.account_id || ""),
    plaidItemLocalId: itemLocalId,
    institution: institutionName || "Linked institution",
    name: String(acct.name || acct.official_name || "Linked account"),
    officialName: acct.official_name ? String(acct.official_name) : null,
    kind,
    accountType: type || null,
    accountSubtype: subtype || null,
    mask: acct.mask ? String(acct.mask).replace(/\D/g, "").slice(-4) || null : null,
    balance,
    availableBalance: Number.isFinite(Number(acct.balances?.available)) && acct.balances?.available != null
      ? Number(acct.balances.available) : null,
    creditLimit: Number.isFinite(Number(acct.balances?.limit)) && acct.balances?.limit != null
      ? Number(acct.balances.limit) : null,
    currency: String(acct.balances?.iso_currency_code || acct.balances?.unofficial_currency_code || "USD"),
    balanceAsOf: asOf,
    provider: "plaid",
    status: "linked",
  };
}

const PLAID_CATEGORY_MAP = {
  FOOD_AND_DRINK: "Dining",
  TRANSPORTATION: "Transportation",
  TRAVEL: "Travel",
  RENT_AND_UTILITIES: "Bills",
  LOAN_PAYMENTS: "Bills",
  MEDICAL: "Health",
  PERSONAL_CARE: "Health",
  ENTERTAINMENT: "Entertainment",
  GENERAL_MERCHANDISE: "Shopping",
  GENERAL_SERVICES: "Other",
  GOVERNMENT_AND_NON_PROFIT: "Other",
  HOME_IMPROVEMENT: "Home",
  INCOME: "Income",
  TRANSFER_IN: "Transfer",
  TRANSFER_OUT: "Transfer",
  BANK_FEES: "Bills",
};

/** Map a Plaid transaction to a ledger record. Plaid amount > 0 is money
 *  OUT; the Concord ledger uses negative for spending. */
export function mapPlaidTransaction(txn, { localAccountId }) {
  const amount = Number(txn.amount);
  const primary = txn.personal_finance_category?.primary || null;
  return {
    externalId: `plaid:${txn.transaction_id}`,
    plaidTransactionId: String(txn.transaction_id || ""),
    pendingTransactionId: txn.pending_transaction_id ? `plaid:${txn.pending_transaction_id}` : null,
    accountId: localAccountId,
    date: String(txn.date || txn.authorized_date || "").slice(0, 10),
    authorizedDate: txn.authorized_date ? String(txn.authorized_date).slice(0, 10) : null,
    description: String(txn.merchant_name || txn.name || "Linked transaction"),
    amount: Number.isFinite(amount) ? Math.round(-amount * 100) / 100 : 0,
    category: (primary && PLAID_CATEGORY_MAP[primary]) || "Other",
    plaidCategory: primary,
    plaidCategoryDetailed: txn.personal_finance_category?.detailed || null,
    autoCategorised: true,
    categorySource: "plaid",
    pending: !!txn.pending,
    currency: String(txn.iso_currency_code || txn.unofficial_currency_code || "USD"),
    source: "linked-plaid",
    sourceLabel: "Linked account via Plaid",
  };
}
