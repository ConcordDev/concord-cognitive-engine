// economy/ledger.js
// Append-only ledger — the single source of truth for all economic activity.
// Rows are NEVER updated or deleted. Reversals create new counter-entries.
//
// Transaction types:
//   TOKEN_PURCHASE       — Fiat → Coin via Stripe checkout
//   TRANSFER             — User-to-user coin transfer
//   MARKETPLACE_PURCHASE — Buyer purchases listing from seller
//   WITHDRAWAL           — Coin → Fiat via Stripe Connect (users only)
//   FEE                  — Platform fee collection entry
//   REVERSAL             — Counter-entry for disputed or failed transactions
//   ROYALTY              — Cascade royalty payout to ancestor creators
//   EMERGENT_TRANSFER    — Operating wallet → Reserve account

import { randomUUID } from "crypto";
import { POLICY_VERSION } from "./policy-registry.js";

// Every new ledger row records the policy version that priced it
// (policy-registry.js). Forced here, at the single writer, so no caller
// can omit or spoof it; historical rows keep the version they settled
// under because rows are never rewritten.
function stampedMetadata(tx) {
  return JSON.stringify({ ...(tx.metadata || {}), policyVersion: POLICY_VERSION });
}

function uid() {
  return "txn_" + randomUUID().replace(/-/g, "").slice(0, 16);
}

function nowISO() {
  return new Date().toISOString().replace("T", " ").replace("Z", "");
}

/**
 * Check whether a ref_id has already been processed in the ledger.
 * Used for idempotency: if the ref_id exists, the operation was already done.
 * @param {object} db — better-sqlite3 instance
 * @param {string} refId — the idempotency reference ID
 * @returns {{ exists: boolean, entries?: object[] }}
 */
export function checkRefIdProcessed(db, refId) {
  if (!refId) return { exists: false };
  try {
    const rows = db.prepare(
      "SELECT id, type, amount, net, status, created_at FROM economy_ledger WHERE ref_id = ?"
    ).all(refId);
    if (rows.length > 0) return { exists: true, entries: rows };
  } catch {
    // ref_id column may not exist yet (pre-migration); treat as not processed
  }
  return { exists: false };
}

/**
 * Record a single ledger transaction.
 * @param {object} db — better-sqlite3 instance
 * @param {object} tx — transaction data (optional: tx.refId for idempotency)
 * @returns {{ id: string, createdAt: string }}
 */
export function recordTransaction(db, tx) {
  const id = tx.id || uid();
  const createdAt = nowISO();

  // Try inserting with ref_id column; fall back to without if column doesn't exist yet
  try {
    db.prepare(`
      INSERT INTO economy_ledger
        (id, type, from_user_id, to_user_id, amount, fee, net, status, metadata_json, request_id, ip, created_at, ref_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      tx.type,
      tx.from || null,
      tx.to || null,
      tx.amount,
      tx.fee ?? 0,
      tx.net ?? (tx.amount - (tx.fee ?? 0)),
      tx.status || "complete",
      stampedMetadata(tx),
      tx.requestId || null,
      tx.ip || null,
      createdAt,
      tx.refId || null,
    );
  } catch (e) {
    if (e.message?.includes('ref_id')) {
      // Fallback: column doesn't exist yet
      db.prepare(`
        INSERT INTO economy_ledger
          (id, type, from_user_id, to_user_id, amount, fee, net, status, metadata_json, request_id, ip, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id, tx.type, tx.from || null, tx.to || null, tx.amount,
        tx.fee ?? 0, tx.net ?? (tx.amount - (tx.fee ?? 0)),
        tx.status || "complete", stampedMetadata(tx),
        tx.requestId || null, tx.ip || null, createdAt,
      );
    } else {
      throw e;
    }
  }

  return { id, createdAt };
}

/**
 * Record multiple ledger entries atomically inside an existing transaction.
 * Caller must wrap this in db.transaction().
 * Each entry can optionally include a refId for idempotency tracking.
 */
export function recordTransactionBatch(db, entries) {
  const now = nowISO();
  const results = [];

  // Try with ref_id column first; fall back if it doesn't exist
  let useRefId = true;
  let stmt;
  try {
    // Probe whether ref_id column exists by checking table info
    const cols = db.prepare("PRAGMA table_info(economy_ledger)").all();
    const hasRefId = cols.some(c => c.name === "ref_id");
    if (!hasRefId) throw new Error("no ref_id column");

    stmt = db.prepare(`
      INSERT INTO economy_ledger
        (id, type, from_user_id, to_user_id, amount, fee, net, status, metadata_json, request_id, ip, created_at, ref_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
  } catch {
    useRefId = false;
    stmt = db.prepare(`
      INSERT INTO economy_ledger
        (id, type, from_user_id, to_user_id, amount, fee, net, status, metadata_json, request_id, ip, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
  }

  for (const tx of entries) {
    const id = tx.id || uid();
    if (useRefId) {
      stmt.run(
        id, tx.type, tx.from || null, tx.to || null, tx.amount,
        tx.fee ?? 0, tx.net ?? (tx.amount - (tx.fee ?? 0)),
        tx.status || "complete", stampedMetadata(tx),
        tx.requestId || null, tx.ip || null, now, tx.refId || null,
      );
    } else {
      stmt.run(
        id, tx.type, tx.from || null, tx.to || null, tx.amount,
        tx.fee ?? 0, tx.net ?? (tx.amount - (tx.fee ?? 0)),
        tx.status || "complete", stampedMetadata(tx),
        tx.requestId || null, tx.ip || null, now,
      );
    }
    results.push({ id, createdAt: now });
  }

  return results;
}

/**
 * Get all transactions for a user (both sent and received), most recent first.
 */
export function getTransactions(db, userId, { limit = 50, offset = 0, type } = {}) {
  let sql = `
    SELECT * FROM economy_ledger
    WHERE (from_user_id = ? OR to_user_id = ?)
  `;
  const params = [userId, userId];

  if (type) {
    sql += " AND type = ?";
    params.push(type);
  }

  sql += " ORDER BY created_at DESC LIMIT ? OFFSET ?";
  params.push(limit, offset);

  const items = db.prepare(sql).all(...params);

  const countSql = type
    ? "SELECT COUNT(*) as c FROM economy_ledger WHERE (from_user_id = ? OR to_user_id = ?) AND type = ?"
    : "SELECT COUNT(*) as c FROM economy_ledger WHERE (from_user_id = ? OR to_user_id = ?)";
  const countParams = type ? [userId, userId, type] : [userId, userId];
  const total = db.prepare(countSql).get(...countParams)?.c || 0;

  return {
    items: items.map(parseRow),
    total,
    limit,
    offset,
  };
}

/**
 * Get all transactions system-wide (admin view).
 */
export function getAllTransactions(db, { limit = 100, offset = 0, type, status } = {}) {
  let sql = "SELECT * FROM economy_ledger WHERE 1=1";
  const params = [];

  if (type) {
    sql += " AND type = ?";
    params.push(type);
  }
  if (status) {
    sql += " AND status = ?";
    params.push(status);
  }

  const countSql = sql.replace("SELECT *", "SELECT COUNT(*) as c");
  const total = db.prepare(countSql).get(...params)?.c || 0;

  sql += " ORDER BY created_at DESC LIMIT ? OFFSET ?";
  params.push(limit, offset);

  return {
    items: db.prepare(sql).all(...params).map(parseRow),
    total,
    limit,
    offset,
  };
}

/**
 * Get a single transaction by ID.
 */
export function getTransaction(db, txId) {
  const row = db.prepare("SELECT * FROM economy_ledger WHERE id = ?").get(txId);
  return row ? parseRow(row) : null;
}

function parseRow(row) {
  return {
    ...row,
    metadata: safeJsonParse(row.metadata_json),
  };
}

function safeJsonParse(str) {
  try { return JSON.parse(str); } catch (err) { console.debug('[ledger] JSON parse failed', err?.message); return {}; }
}

/**
 * Append-only ledger status history (Phase 3-1, doc 16 amendment E).
 * Ledger rows are NEVER updated in place: a status transition (reversed,
 * superseded, settled) is a new history row here, and any money effect
 * is a compensating ledger entry. The original row keeps the status it
 * was written with, so every `status='complete'` balance reader keeps
 * seeing original + compensating entries netting correctly.
 * Table from migration 569; ensured here for minimal builds.
 */
export function ensureLedgerStatusHistoryTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS economy_ledger_status_history (
      id TEXT PRIMARY KEY, ledger_id TEXT NOT NULL, from_status TEXT,
      to_status TEXT NOT NULL, reason TEXT, actor TEXT,
      compensating_tx_id TEXT, ref_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_ledger_status_history_ref
      ON economy_ledger_status_history(ref_id, ledger_id) WHERE ref_id IS NOT NULL;
    CREATE TRIGGER IF NOT EXISTS trg_ledger_status_history_immutable_update
      BEFORE UPDATE ON economy_ledger_status_history
      BEGIN SELECT RAISE(ABORT, 'economy_ledger_status_history is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS trg_ledger_status_history_immutable_delete
      BEFORE DELETE ON economy_ledger_status_history
      BEGIN SELECT RAISE(ABORT, 'economy_ledger_status_history is immutable'); END;
  `);
}

/** Effective status: latest history transition, else the row's own status. */
export function effectiveLedgerStatus(db, ledgerId) {
  const row = db.prepare("SELECT status FROM economy_ledger WHERE id = ?").get(ledgerId);
  if (!row) return null;
  try {
    const h = db.prepare(
      "SELECT to_status FROM economy_ledger_status_history WHERE ledger_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
    ).get(ledgerId);
    return h ? h.to_status : row.status;
  } catch { return row.status; }
}

export function ledgerStatusHistory(db, ledgerId) {
  try {
    return db.prepare(
      "SELECT * FROM economy_ledger_status_history WHERE ledger_id = ? ORDER BY created_at ASC, rowid ASC",
    ).all(ledgerId);
  } catch { return []; }
}

/**
 * Record a status transition without touching the ledger row.
 * Idempotent by (refId, ledgerId) when refId is given.
 */
export function appendLedgerStatus(db, { ledgerId, toStatus, reason = null, actor = null, compensatingTxId = null, refId = null } = {}) {
  if (!ledgerId || !toStatus) return { ok: false, error: "ledger_id_and_to_status_required" };
  ensureLedgerStatusHistoryTable(db);
  if (refId) {
    const prior = db.prepare(
      "SELECT id FROM economy_ledger_status_history WHERE ref_id = ? AND ledger_id = ?",
    ).get(refId, ledgerId);
    if (prior) return { ok: true, idempotent: true, id: prior.id };
  }
  const fromStatus = effectiveLedgerStatus(db, ledgerId);
  const id = "lsh_" + randomUUID().replace(/-/g, "").slice(0, 16);
  db.prepare(`
    INSERT INTO economy_ledger_status_history
      (id, ledger_id, from_status, to_status, reason, actor, compensating_tx_id, ref_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, ledgerId, fromStatus, toStatus, reason, actor, compensatingTxId, refId, nowISO());
  return { ok: true, id, fromStatus, toStatus };
}

/**
 * Compensating entries that exactly negate the BALANCE effect of each
 * original row (Phase 3-1). A row's effect is: from_user debited
 * `amount`; to_user credited `net` unless the row is the redundant
 * debit-half of a split batch (balances.js CREDIT_ROW_PREDICATE).
 * Negation is therefore up to two single-sided REVERSAL entries per
 * original — credit the payer back `amount`, debit the recipient
 * `net` — never a naive from/to swap, which double-counts debit
 * halves and loses the fee wedge on debit-only rows.
 */
export function compensatingEntriesFor(originals, { refId = null, metadata = {}, requestId = null, ip = null } = {}) {
  const entries = [];
  for (const orig of originals) {
    const meta = (() => { try { return JSON.parse(orig.metadata_json || "{}"); } catch { return {}; } })();
    const isDebitHalf = orig.from_user_id != null && (
      ["TRANSFER", "MARKETPLACE_PURCHASE", "BOUNTY_ESCROW", "BOUNTY_CLAIM"].includes(orig.type)
      || (["REFUND", "FEE", "REVERSAL"].includes(orig.type) && meta.role === "debit"));
    const base = {
      type: "REVERSAL", fee: 0, status: "complete", refId,
      metadata: { ...metadata, role: "reversal", originalTxId: orig.id, originalType: orig.type },
      requestId, ip,
    };
    if (orig.from_user_id != null && orig.amount > 0) {
      entries.push({ ...base, id: uid(), from: null, to: orig.from_user_id, amount: orig.amount, net: orig.amount });
    }
    if (orig.to_user_id != null && !isDebitHalf && orig.net > 0) {
      entries.push({ ...base, id: uid(), from: orig.to_user_id, to: null, amount: orig.net, net: orig.net });
    }
  }
  return entries;
}

/**
 * SQL fragment excluding rows whose append-only status history marks
 * them reversed (Phase 3 Audit 1 D1/D2/D4: reversed originals stay
 * status='complete' forever, so every aggregate reader must net them
 * out explicitly). Empty fragment when the history table does not
 * exist yet (minimal builds) — no reversal can have been recorded.
 */
export function notReversedPredicate(db, alias = "economy_ledger") {
  try {
    const exists = db.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'economy_ledger_status_history'",
    ).get();
    if (!exists) return "";
  } catch { return ""; }
  return `NOT EXISTS (SELECT 1 FROM economy_ledger_status_history h
    WHERE h.ledger_id = ${alias}.id AND h.to_status = 'reversed')`;
}

/** True for a compensating REVERSAL leg written to negate an original. */
export function isCompensatingReversalLeg(row) {
  if (!row || row.type !== "REVERSAL") return false;
  try {
    const meta = JSON.parse(row.metadata_json || "{}");
    return meta.role === "reversal" && Boolean(meta.originalTxId);
  } catch { return false; }
}

export { uid as generateTxId, nowISO };
