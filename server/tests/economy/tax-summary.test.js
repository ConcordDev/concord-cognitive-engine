// tests/economy/tax-summary.test.js
// Phase 1 slice 11: economy tax-summary misclassification/truncation fix.
// Ledger uppercase types classified by type+direction; SQL aggregation
// (no 10k row cap); fees/refunds/withdrawals/coin purchases separated;
// unknown types land in an explicit unclassified bucket, never spending.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { queryTaxSummary } from "../../economy/tax-summary.js";
import { recordTransaction } from "../../economy/ledger.js";

let db;
beforeEach(() => {
  db = new Database(":memory:");
  db.exec(`CREATE TABLE economy_ledger (id TEXT PRIMARY KEY, type TEXT NOT NULL, from_user_id TEXT, to_user_id TEXT,
    amount REAL NOT NULL, fee REAL NOT NULL DEFAULT 0, net REAL NOT NULL, status TEXT NOT NULL DEFAULT 'complete',
    metadata_json TEXT DEFAULT '{}', request_id TEXT, ip TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), ref_id TEXT);`);
});
afterEach(() => db.close());
const seed = (type, from, to, amount, fee = 0, metadata = {}) =>
  recordTransaction(db, { type, from, to, amount, fee, net: amount - fee, metadata });

describe("tax summary classification (slice 11)", () => {
  it("marketplace/royalty income is income, purchases spending, rest separated", () => {
    seed("MARKETPLACE_PURCHASE", null, "alice", 94);            // seller credit
    seed("ROYALTY_PAYOUT", null, "alice", 20);
    seed("MARKETPLACE_PURCHASE", "alice", "bob", 100, 6);       // buyer debit
    seed("TOKEN_PURCHASE", null, "alice", 500);                 // coin buy, not income
    seed("WITHDRAWAL", "alice", null, 50);                      // cash-out, not spending
    seed("REFUND", null, "alice", 30);
    seed("TRANSFER", null, "alice", 9.8, 0, { subtype: "TIP" });
    seed("SOME_FUTURE_TYPE", null, "alice", 7);
    const s = queryTaxSummary(db, "alice", "2000-01-01", "2100-01-01");
    assert.equal(s.totalIncome, 94 + 20 + 9.8);
    assert.equal(s.totalSpending, 100);
    assert.equal(s.totalFees, 6);
    assert.equal(s.totalRefunds, 30);
    assert.equal(s.totalWithdrawals, 50);
    assert.equal(s.totalCoinPurchases, 500);
    assert.equal(s.unclassified.total, 7);
    assert.equal(s.byType.MARKETPLACE_PURCHASE.creditTotal, 94);
    assert.equal(s.byType.MARKETPLACE_PURCHASE.debitTotal, 100);
    assert.equal(s.truncated, false);
  });

  it("no row cap: >10000 rows aggregate fully", () => {
    const ins = db.prepare(`INSERT INTO economy_ledger (id,type,from_user_id,to_user_id,amount,fee,net,metadata_json,created_at)
      VALUES (?,?,?,?,1,0,1,'{}',datetime('now'))`);
    const tx = db.transaction(() => {
      for (let i = 0; i < 10050; i++) ins.run(`r${i}`, "ROYALTY_PAYOUT", null, "alice");
    });
    tx();
    const s = queryTaxSummary(db, "alice", "2000-01-01", "2100-01-01");
    assert.equal(s.totalIncome, 10050);
    assert.equal(s.transactionCount, 10050);
  });

  it("period filter applies in SQL", () => {
    seed("ROYALTY_PAYOUT", null, "alice", 10);
    db.prepare("UPDATE economy_ledger SET created_at='2020-06-01 00:00:00'").run();
    const s = queryTaxSummary(db, "alice", "2026-01-01", "2026-12-31");
    assert.equal(s.totalIncome, 0);
    assert.equal(s.transactionCount, 0);
  });
});
