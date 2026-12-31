// economy/tax-summary.js
// Ledger-traceable tax summary (Phase 1 slice 11). Classification is by
// ledger type + direction — the old route matched lowercase type names
// that never occur in economy_ledger, so marketplace/royalty income was
// counted as spending, and a 10,000-row fetch silently truncated.
// Aggregation runs in SQL over the full period: no row cap.
// CC-denominated record summary, not tax advice and not a tax form;
// canonical-event Tax Center projection is Phase 2/3.
//
// Audit 1 D9 hardening:
//   - Date bounds compare via datetime() so ISO (`2026-12-31T12:00:00Z`)
//     and space-format (`2026-12-31 12:00:00`) created_at rows both land
//     inside the period; a date-only end bound includes that whole day.
//   - json_extract is guarded by json_valid: one malformed
//     metadata_json row no longer crashes the whole summary.
//   - Refunds PAID (debit) classify as totalRefundsPaid and net against
//     position; self-rows (from = to = user) are neither income nor
//     spending.
//   - Split debit+credit rows count once per side via
//     CREDIT_ROW_PREDICATE: the seller's income is the from-NULL credit
//     row at net, not gross+net double-counted.

import { CREDIT_ROW_PREDICATE } from "./balances.js";

const INCOME_CREDIT_TYPES = new Set([
  "ROYALTY_PAYOUT", "MARKETPLACE_PURCHASE", "BOUNTY_CLAIM", "MAKE_GOOD",
]);
const SPENDING_DEBIT_TYPES = new Set([
  "MARKETPLACE_PURCHASE", "BOUNTY_ESCROW",
]);

const r2 = (n) => Math.round(n * 100) / 100;

export function queryTaxSummary(db, userId, startIso, endIso) {
  // Date-only end = whole day inclusive; otherwise end is an instant.
  const endExclusive = /^\d{4}-\d{2}-\d{2}$/.test(String(endIso || "").trim());
  const rows = db.prepare(`
    SELECT type,
      CASE WHEN from_user_id = @userId AND to_user_id = @userId THEN 'self'
           WHEN from_user_id = @userId THEN 'debit'
           ELSE 'credit' END AS direction,
      CASE WHEN json_valid(metadata_json)
           THEN json_extract(metadata_json, '$.subtype') END AS subtype,
      COUNT(*) AS count,
      COALESCE(SUM(CASE WHEN from_user_id = @userId THEN amount ELSE net END), 0) AS total,
      COALESCE(SUM(fee), 0) AS fees
    FROM economy_ledger
    WHERE (from_user_id = @userId OR (to_user_id = @userId AND ${CREDIT_ROW_PREDICATE}))
      AND status = 'complete'
      AND datetime(created_at) >= datetime(@start)
      AND datetime(created_at) ${endExclusive ? "< datetime(@end, '+1 day')" : "<= datetime(@end)"}
    GROUP BY type, direction, subtype
  `).all({ userId, start: startIso, end: endIso });

  const byType = {};
  let totalIncome = 0, totalSpending = 0, totalFees = 0,
      totalRefunds = 0, totalRefundsPaid = 0, totalWithdrawals = 0,
      totalCoinPurchases = 0, transactionCount = 0;
  const unclassified = { count: 0, total: 0 };

  for (const row of rows) {
    const total = Number(row.total) || 0;
    transactionCount += row.count;
    byType[row.type] ??= { count: 0, creditTotal: 0, debitTotal: 0, selfTotal: 0 };
    byType[row.type].count += row.count;
    byType[row.type][row.direction === "credit" ? "creditTotal"
      : row.direction === "self" ? "selfTotal" : "debitTotal"] += total;
    // A royalty row's fee is the recipient's, already out of their net.
    if (row.direction === "debit" && row.type !== "ROYALTY_PAYOUT") totalFees += Number(row.fees) || 0;
    if (row.direction === "self") continue; // neither income nor spending

    if (row.type === "TOKEN_PURCHASE" && row.direction === "credit") totalCoinPurchases += total;
    else if (row.type === "WITHDRAWAL" && row.direction === "debit") totalWithdrawals += total;
    else if ((row.type === "REFUND" || row.type === "REVERSAL") && row.direction === "credit") totalRefunds += total;
    else if ((row.type === "REFUND" || row.type === "REVERSAL") && row.direction === "debit") totalRefundsPaid += total;
    else if (row.direction === "credit" && INCOME_CREDIT_TYPES.has(row.type)) totalIncome += total;
    else if (row.type === "TRANSFER" && row.subtype === "TIP" && row.direction === "credit") totalIncome += total;
    else if (row.direction === "debit" && SPENDING_DEBIT_TYPES.has(row.type)) totalSpending += total;
    else if (row.type === "TRANSFER" && row.subtype === "TIP" && row.direction === "debit") totalSpending += total;
    else if (row.type === "FEE" && row.direction === "credit") { /* platform fee credit, not user income */ }
    else { unclassified.count += row.count; unclassified.total += total; }
  }
  for (const t of Object.values(byType)) {
    t.creditTotal = r2(t.creditTotal); t.debitTotal = r2(t.debitTotal); t.selfTotal = r2(t.selfTotal);
  }
  return {
    currency: "CC",
    basis: "economy_ledger complete rows, type+direction classification, SQL aggregation over full period",
    disclaimer: "Record summary only — not tax advice, not a tax form. Amounts are Concord Coin; fiat conversion and reporting responsibility are separate.",
    truncated: false,
    totalIncome: r2(totalIncome),
    totalSpending: r2(totalSpending),
    totalFees: r2(totalFees),
    totalRefunds: r2(totalRefunds),
    totalRefundsPaid: r2(totalRefundsPaid),
    totalWithdrawals: r2(totalWithdrawals),
    totalCoinPurchases: r2(totalCoinPurchases),
    netPosition: r2(totalIncome - totalSpending + totalRefunds - totalRefundsPaid),
    unclassified: { count: unclassified.count, total: r2(unclassified.total) },
    transactionCount,
    byType,
  };
}
