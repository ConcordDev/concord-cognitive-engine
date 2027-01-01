// Wallet send clarity: recipient validation and a non-production test credit.
//
// Money movement stays on executePurchase / executeTransfer. This module only
// decides who a @username or email refers to, and whether a test-credit grant
// is allowed. It does not change fees, ledger shape, or withdrawal rules.
//
// Email existence: a match returns the public card (id, username, display
// name, avatarUrl — never the email). A miss is
// always `unknown_user`, for a handle and for an email, including inactive
// accounts. Nothing in the payload says which kind of lookup failed.

import { randomUUID } from "crypto";
import { executePurchase } from "./transfer.js";
import { mintCoins } from "./coin-service.js";
import { economyAudit } from "./audit.js";
import { getBalance } from "./balances.js";
import { earnedWithdrawableBalance, WITHDRAWAL_HOLD_HOURS } from "./withdrawals.js";
import { FEES, minWithdrawCoins } from "./fees.js";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_RECIPIENT_LEN = 254;

/** Gross CC per test grant. The token-purchase fee still applies. */
export const TEST_CREDIT_GROSS = 100;
/** How many grants one account may receive per rolling 24h. */
export const TEST_CREDIT_DAILY_GRANTS = 10;

/**
 * @param {string} raw
 * @returns {{ kind: 'empty' | 'invalid' | 'username' | 'email' | 'token', value?: string }}
 */
export function parseRecipient(raw) {
  if (typeof raw !== "string") return { kind: "empty" };
  const text = raw.trim();
  if (!text || text.length > MAX_RECIPIENT_LEN) return { kind: "empty" };
  if (text.startsWith("@")) {
    const username = text.slice(1).trim();
    if (!username || /\s/.test(username) || username.includes("@")) return { kind: "invalid" };
    return { kind: "username", value: username };
  }
  if (EMAIL_RE.test(text)) return { kind: "email", value: text };
  return { kind: "token", value: text };
}

function userColumns(db) {
  try {
    const rows = db.prepare("PRAGMA table_info(users)").all();
    return new Set(rows.map((c) => c.name));
  } catch {
    return new Set();
  }
}

function selectList(cols) {
  const fields = ["id", "username"];
  if (cols.has("display_name")) fields.push("display_name");
  // users has no avatar column today (avatars live on social_profiles /
  // oauth_connections); pick it up automatically if one is ever added.
  if (cols.has("avatar_url")) fields.push("avatar_url");
  return fields.join(", ");
}

function toPublic(row) {
  const named = row.display_name != null ? String(row.display_name).trim() : "";
  return {
    id: row.id,
    username: row.username,
    displayName: named || row.username,
    avatarUrl: row.avatar_url || null,
  };
}

function oneActive(db, cols, whereSql, param) {
  const rows = db.prepare(
    `SELECT ${selectList(cols)} FROM users WHERE is_active = 1 AND (${whereSql}) LIMIT 2`,
  ).all(param);
  return rows.length === 1 ? rows[0] : null;
}

function findUsername(db, cols, username) {
  const exact = oneActive(db, cols, "username = ?", username);
  if (exact) return exact;
  return oneActive(db, cols, "lower(username) = lower(?)", username);
}

function findEmail(db, cols, email) {
  return oneActive(db, cols, "lower(email) = lower(?)", email);
}

function findId(db, cols, id) {
  return oneActive(db, cols, "id = ?", id);
}

/**
 * Resolve a recipient for the confirm screen.
 * @username, an email, a bare username, or an active user id.
 * Unknown handles and unknown emails share one error.
 *
 * @returns {{ ok: true, user: { id: string, username: string, displayName: string, avatarUrl: string | null } } | { ok: false, error: 'unknown_user' }}
 */
export function resolveTransferRecipient(db, raw) {
  const parsed = parseRecipient(raw);
  if (parsed.kind === "empty" || parsed.kind === "invalid" || !parsed.value) {
    return { ok: false, error: "unknown_user" };
  }
  const cols = userColumns(db);
  let row = null;
  if (parsed.kind === "email") row = findEmail(db, cols, parsed.value);
  else if (parsed.kind === "username") row = findUsername(db, cols, parsed.value);
  else {
    row = findUsername(db, cols, parsed.value) || findId(db, cols, parsed.value);
  }
  if (!row) return { ok: false, error: "unknown_user" };
  return { ok: true, user: toPublic(row) };
}

/**
 * Validation in front of executeTransfer.
 * @username and email must resolve to an active user id.
 * Any other token is the existing raw user-id path, unchanged.
 *
 * @returns {{ ok: true, id: string } | { ok: false, error: string }}
 */
export function coerceTransferRecipient(db, raw) {
  const parsed = parseRecipient(raw);
  if (parsed.kind === "empty") return { ok: false, error: "missing_recipient" };
  if (parsed.kind === "invalid") return { ok: false, error: "unknown_user" };
  if (parsed.kind === "token") return { ok: true, id: parsed.value };
  const resolved = resolveTransferRecipient(db, raw);
  if (!resolved.ok) return resolved;
  return { ok: true, id: resolved.user.id };
}

/**
 * Test credit is coin nobody paid for. On a developer's machine and in tests
 * it goes through the ordinary purchase path. On any other server (a server
 * that doesn't say what it is counts as live) only an account flagged as a
 * test account gets it, and there it is kept in its own table,
 * `test_credit_ledger`: it never writes to `economy_ledger`, never mints
 * treasury coins and never counts toward a balance or a money total.
 */
export function testCreditDecision({ nodeEnv, role, isTestAccount }) {
  if (nodeEnv === "development" || nodeEnv === "test") return { ok: true, separate: false };
  if (role === "test" || isTestAccount === true) return { ok: true, separate: true };
  return { ok: false, error: "test_credit_unavailable" };
}

export function loadAccountTestFlag(db, userId) {
  const none = { found: false, role: null, isTestAccount: false };
  if (!userId) return none;
  let cols;
  try { cols = new Set(db.prepare("PRAGMA table_info(users)").all().map((c) => c.name)); } catch { return none; }
  if (!cols.has("id")) return none;
  let row = null;
  try {
    row = cols.has("is_test_account")
      ? db.prepare("SELECT role, is_test_account FROM users WHERE id = ?").get(userId)
      : db.prepare("SELECT role FROM users WHERE id = ?").get(userId);
  } catch { return none; }
  if (!row) return none;
  return { found: true, role: row.role || null, isTestAccount: Number(row.is_test_account) === 1 };
}

export function ensureTestCreditLedger(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS test_credit_ledger (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    amount REAL NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  db.exec("CREATE INDEX IF NOT EXISTS idx_test_credit_ledger_user ON test_credit_ledger(user_id, created_at)");
}

/** A test account's test credit on a live server. Never part of any real balance. */
export function testCreditBalance(db, userId) {
  ensureTestCreditLedger(db);
  const row = db.prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM test_credit_ledger WHERE user_id = ?").get(userId);
  return Number(row?.total || 0);
}

function testCreditGrantCount(db, userId, separate) {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000)
    .toISOString()
    .replace("T", " ")
    .replace("Z", "");
  if (separate) {
    ensureTestCreditLedger(db);
    return Number(db.prepare("SELECT COUNT(*) AS c FROM test_credit_ledger WHERE user_id = ? AND created_at >= ?").get(userId, cutoff)?.c || 0);
  }
  const row = db.prepare(`
    SELECT COUNT(*) AS c FROM economy_ledger
    WHERE to_user_id = ?
      AND type = 'TOKEN_PURCHASE'
      AND json_extract(metadata_json, '$.source') = 'test_credit'
      AND created_at >= ?
  `).get(userId, cutoff);
  return Number(row?.c || 0);
}

/**
 * Credit the caller only. Amount is fixed. Body-supplied user ids and
 * amounts are ignored by the route. Uses the token-purchase ledger path
 * (closed-loop CC, not withdrawable earnings) plus the same treasury mint
 * the admin purchase uses.
 */
export function grantTestCredit(db, { userId, nodeEnv, requestId, ip }) {
  if (!userId) return { ok: false, status: 401, error: "unauthorized" };
  const flag = loadAccountTestFlag(db, userId);
  const decision = testCreditDecision({ nodeEnv, role: flag.role, isTestAccount: flag.isTestAccount });
  if (!decision.ok) {
    return { ok: false, status: 403, error: "test_credit_unavailable" };
  }
  if (testCreditGrantCount(db, userId, decision.separate) >= TEST_CREDIT_DAILY_GRANTS) {
    return { ok: false, status: 429, error: "test_credit_cap" };
  }
  if (decision.separate) {
    ensureTestCreditLedger(db);
    const id = `test_credit:${userId}:${randomUUID()}`;
    db.prepare("INSERT INTO test_credit_ledger (id, user_id, amount) VALUES (?, ?, ?)").run(id, userId, TEST_CREDIT_GROSS);
    return {
      ok: true,
      status: 200,
      gross: TEST_CREDIT_GROSS,
      net: TEST_CREDIT_GROSS,
      separate: true,
      testBalance: testCreditBalance(db, userId),
      treasuryMinted: false,
    };
  }

  const result = executePurchase(db, {
    userId,
    amount: TEST_CREDIT_GROSS,
    metadata: { source: "test_credit" },
    refId: `test_credit:${userId}:${Date.now()}:${randomUUID()}`,
    requestId,
    ip,
  });
  if (!result.ok) return { ok: false, status: 400, error: result.error || "test_credit_failed" };

  const mintResult = mintCoins(db, {
    amount: TEST_CREDIT_GROSS,
    userId,
    refId: `test_credit_mint:${result.batchId}`,
    requestId,
    ip,
  });

  return {
    ok: true,
    status: 200,
    gross: TEST_CREDIT_GROSS,
    net: result.net,
    batchId: result.batchId,
    treasuryMinted: mintResult.ok === true,
  };
}

export function testCreditAvailability(db, { userId, nodeEnv }) {
  if (!userId) return { ok: false, status: 401, error: "unauthorized", available: false };
  const flag = loadAccountTestFlag(db, userId);
  const decision = testCreditDecision({ nodeEnv, role: flag.role, isTestAccount: flag.isTestAccount });
  return {
    ok: true,
    status: 200,
    available: decision.ok === true,
    gross: decision.ok ? TEST_CREDIT_GROSS : null,
    separate: decision.separate === true,
    ...(decision.separate ? { testBalance: testCreditBalance(db, userId) } : {}),
  };
}

/**
 * Read-only wallet summary for The Ledger display. No money moves here:
 * balance/available are spendable now (on-hold earnings included — the hold
 * gates cash-out only), while eligibleCashOut is the exact figure the
 * withdrawal gate would accept, from earnedWithdrawableBalance.
 *
 * Earned rows use the same predicate as withdrawals.js: marketplace seller
 * credit rows (from_user_id IS NULL) plus royalty rows the system stamped
 * (metadata role creative_royalty_cascade / royalty). Settled means
 * created_at <= now - hold; anything newer is on hold until created_at + hold.
 *
 * Tips report 0: tipContent writes a TRANSFER whose credit row carries
 * metadata subtype 'TIP', but the transfer route passes caller-supplied
 * metadata through verbatim, so any peer can stamp that subtype on an
 * ordinary transfer. The stamp is forgeable, so it is not counted as
 * earnings until tips get a writer-only marker.
 */
export function ledgerSummary(db, userId) {
  const { balance, totalCredits, totalDebits } = getBalance(db, userId);
  const { earnedSettled, claimed, eligible } = earnedWithdrawableBalance(db, userId);

  const row = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN type = 'MARKETPLACE_PURCHASE' AND pending THEN cents ELSE 0 END), 0) AS sales_pending_cents,
      COALESCE(SUM(CASE WHEN type = 'MARKETPLACE_PURCHASE' AND NOT pending THEN cents ELSE 0 END), 0) AS sales_available_cents,
      COALESCE(SUM(CASE WHEN type = 'ROYALTY_PAYOUT' AND pending THEN cents ELSE 0 END), 0) AS royalties_pending_cents,
      COALESCE(SUM(CASE WHEN type = 'ROYALTY_PAYOUT' AND NOT pending THEN cents ELSE 0 END), 0) AS royalties_available_cents,
      MIN(CASE WHEN pending THEN created_at END) AS earliest_pending_at
    FROM (
      SELECT type, created_at,
             CAST(ROUND(net * 100) AS INTEGER) AS cents,
             created_at > datetime('now', ?) AS pending
      FROM economy_ledger
      WHERE to_user_id = ?
        AND status = 'complete'
        AND (
          (type = 'MARKETPLACE_PURCHASE' AND from_user_id IS NULL)
          OR (type = 'ROYALTY_PAYOUT'
              AND json_extract(metadata_json, '$.role') IN ('creative_royalty_cascade', 'royalty'))
        )
    )
  `).get(`-${WITHDRAWAL_HOLD_HOURS} hours`, userId);

  const salesPending = row.sales_pending_cents;
  const salesAvailable = row.sales_available_cents;
  const royaltiesPending = row.royalties_pending_cents;
  const royaltiesAvailable = row.royalties_available_cents;
  const onHoldCents = salesPending + royaltiesPending;
  const earningsAvailableCents = salesAvailable + royaltiesAvailable;
  const salesCents = salesPending + salesAvailable;
  const royaltiesCents = royaltiesPending + royaltiesAvailable;

  let nextReleaseAt = null;
  if (row.earliest_pending_at) {
    // Ledger timestamps are UTC 'YYYY-MM-DD HH:MM:SS'.
    const createdMs = Date.parse(`${String(row.earliest_pending_at).replace(" ", "T")}Z`);
    if (Number.isFinite(createdMs)) {
      nextReleaseAt = new Date(createdMs + WITHDRAWAL_HOLD_HOURS * 60 * 60 * 1000).toISOString();
    }
  }

  return {
    ok: true,
    balance,
    totalCredits,
    totalDebits,
    available: balance,
    earnedSettled,
    claimed,
    eligibleCashOut: eligible,
    onHold: onHoldCents / 100,
    nextReleaseAt,
    earnings: {
      sales: salesCents / 100,
      royalties: royaltiesCents / 100,
      tips: 0,
      total: (salesCents + royaltiesCents) / 100,
      pending: onHoldCents / 100,
      available: earningsAvailableCents / 100,
    },
    fees: {
      transferRate: FEES.TRANSFER,
      withdrawalRate: FEES.WITHDRAWAL,
      marketplaceRate: FEES.MARKETPLACE_PURCHASE,
      marketplaceTotalRate: FEES.MARKETPLACE_PURCHASE,
      royaltyRate: FEES.ROYALTY_PAYOUT,
      minWithdrawCoins: minWithdrawCoins(),
      holdHours: WITHDRAWAL_HOLD_HOURS,
      pegUsd: 1,
    },
  };
}

/**
 * @param {import('express').Express} app
 * @param {import('better-sqlite3').Database} db
 * @param {{ log?: Function }} [opts]
 */
export function attachWalletClarityRoutes(app, db, opts = {}) {
  const log = opts.log || ((level, event, data) => {
    console[level === "error" ? "error" : "log"](`[economy] ${event}`, data);
  });

  app.get("/api/economy/resolve-recipient", (req, res) => {
    try {
      if (!req.user?.id) return res.status(401).json({ ok: false, error: "unauthorized" });
      const q = typeof req.query?.q === "string" ? req.query.q : "";
      const resolved = resolveTransferRecipient(db, q);
      if (!resolved.ok) return res.json({ ok: false, error: "unknown_user" });
      return res.json({
        ok: true,
        user: {
          id: resolved.user.id,
          username: resolved.user.username,
          displayName: resolved.user.displayName,
          avatarUrl: resolved.user.avatarUrl,
        },
      });
    } catch (err) {
      log("error", "resolve_recipient_failed", { error: err.message });
      return res.status(500).json({ ok: false, error: "resolve_failed" });
    }
  });

  app.get("/api/economy/ledger-summary", (req, res) => {
    try {
      if (!req.user?.id) return res.status(401).json({ ok: false, error: "unauthorized" });
      return res.json(ledgerSummary(db, req.user.id));
    } catch (err) {
      log("error", "ledger_summary_failed", { error: err.message });
      return res.status(500).json({ ok: false, error: "ledger_summary_failed" });
    }
  });

  app.get("/api/economy/test-credit", (req, res) => {
    try {
      const result = testCreditAvailability(db, {
        userId: req.user?.id,
        nodeEnv: process.env.NODE_ENV,
      });
      if (!result.ok) return res.status(result.status).json({ ok: false, error: result.error });
      return res.json({ ok: true, available: result.available, gross: result.gross, separate: result.separate, ...(result.separate ? { testBalance: result.testBalance } : {}) });
    } catch (err) {
      log("error", "test_credit_status_failed", { error: err.message });
      return res.status(500).json({ ok: false, error: "test_credit_failed" });
    }
  });

  app.post("/api/economy/test-credit", (req, res) => {
    try {
      const result = grantTestCredit(db, {
        userId: req.user?.id,
        nodeEnv: process.env.NODE_ENV,
        requestId: req.headers["x-request-id"] || null,
        ip: req.ip,
      });
      if (!result.ok) return res.status(result.status).json({ ok: false, error: result.error });
      economyAudit(db, {
        action: "test_credit",
        userId: req.user.id,
        amount: result.gross,
        txId: result.batchId,
        requestId: req.headers["x-request-id"] || null,
        ip: req.ip,
        details: { net: result.net, source: result.separate ? "test_credit_separate" : "test_credit" },
      });
      if (result.separate) {
        return res.json({ ok: true, gross: result.gross, net: result.net, separate: true, testBalance: result.testBalance, treasuryMinted: false });
      }
      return res.json({
        ok: true,
        gross: result.gross,
        net: result.net,
        batchId: result.batchId,
      });
    } catch (err) {
      log("error", "test_credit_failed", { error: err.message });
      return res.status(500).json({ ok: false, error: "test_credit_failed" });
    }
  });
}
