// Audit 1 D9: tax-summary date boundaries (ISO vs space format),
// malformed metadata_json, refund-debit classification, self-rows, and
// split-row double counting of seller income.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { queryTaxSummary } from "../../economy/tax-summary.js";

let db;
beforeEach(() => {
  db = new Database(":memory:");
  db.exec(`CREATE TABLE economy_ledger (id TEXT PRIMARY KEY, type TEXT NOT NULL, from_user_id TEXT, to_user_id TEXT,
    amount REAL NOT NULL, fee REAL NOT NULL DEFAULT 0, net REAL NOT NULL, status TEXT NOT NULL DEFAULT 'complete',
    metadata_json TEXT DEFAULT '{}', request_id TEXT, ip TEXT, created_at TEXT NOT NULL, ref_id TEXT);`);
});
afterEach(() => db.close());
let seq = 0;
const seed = (type, from, to, amount, { fee = 0, net, created = "2026-06-01 12:00:00", meta = "{}" } = {}) =>
  db.prepare(`INSERT INTO economy_ledger (id,type,from_user_id,to_user_id,amount,fee,net,metadata_json,created_at)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(`r${seq++}`, type, from, to, amount, fee, net ?? amount - fee, meta, created);

describe("D9 tax summary boundaries/robustness", () => {
  it("ISO-format created_at inside period is included; outside excluded", () => {
    seed("ROYALTY_PAYOUT", null, "alice", 10, { created: "2026-12-31T12:00:00.000Z" });
    seed("ROYALTY_PAYOUT", null, "alice", 20, { created: "2026-01-01T00:00:00.000Z" });
    seed("ROYALTY_PAYOUT", null, "alice", 40, { created: "2027-01-01T00:00:00.000Z" });
    const s = queryTaxSummary(db, "alice", "2026-01-01 00:00:00", "2026-12-31 23:59:59");
    assert.equal(s.totalIncome, 30);
    assert.equal(s.transactionCount, 2);
  });
  it("date-only end bound includes that whole day", () => {
    seed("ROYALTY_PAYOUT", null, "alice", 10, { created: "2026-12-31 12:00:00" });
    const s = queryTaxSummary(db, "alice", "2026-01-01", "2026-12-31");
    assert.equal(s.totalIncome, 10);
  });
  it("malformed metadata_json does not crash the summary", () => {
    seed("ROYALTY_PAYOUT", null, "alice", 10, { meta: "{not json" });
    seed("TRANSFER", null, "alice", 5, { meta: "garbage" });
    const s = queryTaxSummary(db, "alice", "2026-01-01", "2026-12-31");
    assert.equal(s.totalIncome, 10);
    assert.equal(s.transactionCount, 2);
  });
  it("refund paid out is classified, netted; self-row is not spending", () => {
    seed("MARKETPLACE_PURCHASE", null, "alice", 94);          // sale income
    seed("REFUND", "alice", "bob", 30);                        // refund paid
    seed("REFUND", null, "alice", 12);                         // refund received
    seed("MARKETPLACE_PURCHASE", "alice", "alice", 50);        // self-row
    const s = queryTaxSummary(db, "alice", "2026-01-01", "2026-12-31");
    assert.equal(s.totalIncome, 94);
    assert.equal(s.totalRefunds, 12);
    assert.equal(s.totalRefundsPaid, 30);
    assert.equal(s.totalSpending, 0);
    assert.equal(s.unclassified.total, 0);
    assert.equal(s.netPosition, 94 - 30 + 12);
  });
  it("split marketplace rows count seller income once at net", () => {
    // executeMarketplacePurchase shape: debit row buyer->seller gross,
    // credit row null->seller net, fee row null->platform.
    seed("MARKETPLACE_PURCHASE", "buyer", "alice", 100, { fee: 6, net: 94, meta: '{"role":"debit"}' });
    seed("MARKETPLACE_PURCHASE", null, "alice", 94, { net: 94, meta: '{"role":"credit"}' });
    const s = queryTaxSummary(db, "alice", "2026-01-01", "2026-12-31");
    assert.equal(s.totalIncome, 94);
    assert.equal(s.transactionCount, 1);
    const b = queryTaxSummary(db, "buyer", "2026-01-01", "2026-12-31");
    assert.equal(b.totalSpending, 100);
    assert.equal(b.totalFees, 6);
  });
});
