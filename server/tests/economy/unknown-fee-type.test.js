// tests/economy/unknown-fee-type.test.js
// Phase 1 slice 8: fail-closed unknown fee/transaction types — refuse,
// never silently 0%. Known fee-exempt types are explicit.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { calculateFee, FEE_EXEMPT_TYPES } from "../../economy/fees.js";
import { executeTransfer } from "../../economy/transfer.js";
import { recordTransaction } from "../../economy/ledger.js";
import { getBalance } from "../../economy/balances.js";

describe("unknown fee type fail-closed (slice 8)", () => {
  it("calculateFee throws on unknown type, never 0%", () => {
    assert.throws(() => calculateFee("TOTALLY_MADE_UP", 100), /unknown_transaction_type/);
    assert.throws(() => calculateFee("", 100), /unknown_transaction_type/);
    assert.throws(() => calculateFee(undefined, 100), /unknown_transaction_type/);
    assert.throws(() => calculateFee("transfer", 100), /unknown_transaction_type/); // case-sensitive
  });
  it("known rates unchanged; exempt types explicit 0%", () => {
    assert.equal(calculateFee("MARKETPLACE_PURCHASE", 100).fee, 6);
    assert.equal(calculateFee("TRANSFER", 100).fee, 0); // ruled: typed circulation 0%
    for (const t of ["BOUNTY_ESCROW", "BOUNTY_CLAIM", "REFUND", "REVERSAL", "FEE"]) {
      assert.ok(FEE_EXEMPT_TYPES.has(t), t);
      assert.deepEqual(calculateFee(t, 100), { fee: 0, net: 100, rate: 0 });
    }
  });

  let db, prev;
  beforeEach(() => {
    prev = process.env.CONCORD_MONEY_LIVE;
    process.env.CONCORD_MONEY_LIVE = "1"; // settlement-subject test (money-gate pattern)
    db = new Database(":memory:");
    db.exec(`CREATE TABLE economy_ledger (id TEXT PRIMARY KEY, type TEXT NOT NULL, from_user_id TEXT, to_user_id TEXT,
      amount REAL NOT NULL, fee REAL NOT NULL DEFAULT 0, net REAL NOT NULL, status TEXT NOT NULL DEFAULT 'complete',
      metadata_json TEXT DEFAULT '{}', request_id TEXT, ip TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), ref_id TEXT);`);
    recordTransaction(db, { type: "TOKEN_PURCHASE", from: null, to: "alice", amount: 500, net: 500, fee: 0, metadata: { source: "test_seed" } });
  });
  afterEach(() => { db.close(); if (prev === undefined) delete process.env.CONCORD_MONEY_LIVE; else process.env.CONCORD_MONEY_LIVE = prev; });

  it("executeTransfer unknown type refuses even money-on, no writes", () => {
    const r = executeTransfer(db, { from: "alice", to: "bob", amount: 100, type: "WAGER_PAYOUT" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "unknown_transaction_type");
    assert.equal(getBalance(db, "alice").balance, 500);
    assert.equal(getBalance(db, "bob").balance, 0);
  });
  it("executeTransfer known exempt type still settles", () => {
    const r = executeTransfer(db, { from: "alice", to: "bob", amount: 100, type: "BOUNTY_ESCROW" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.fee, 0);
    // Canonical bounty escrow (2b-1): funds land in __ESCROW__, never
    // directly with a named payee.
    assert.equal(getBalance(db, "__ESCROW__").balance, 100);
    assert.equal(getBalance(db, "bob").balance, 0);
  });
});
