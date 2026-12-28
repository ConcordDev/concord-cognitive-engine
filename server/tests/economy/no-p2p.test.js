// tests/economy/no-p2p.test.js
// Phase 1 slice 9: backend no-P2P. Plain TRANSFER refuses always
// (money on or off) at the policy layer; typed circulation (tip-for-work,
// bounty, commission escrow/refund, marketplace) still settles money-on.
// Caller-supplied metadata cannot reclassify a user transfer as a tip.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { executeTransfer } from "../../economy/transfer.js";
import { recordTransaction } from "../../economy/ledger.js";
import { getBalance } from "../../economy/balances.js";

let db, prev;
beforeEach(() => {
  prev = process.env.CONCORD_MONEY_LIVE;
  db = new Database(":memory:");
  db.exec(`CREATE TABLE economy_ledger (id TEXT PRIMARY KEY, type TEXT NOT NULL, from_user_id TEXT, to_user_id TEXT,
    amount REAL NOT NULL, fee REAL NOT NULL DEFAULT 0, net REAL NOT NULL, status TEXT NOT NULL DEFAULT 'complete',
    metadata_json TEXT DEFAULT '{}', request_id TEXT, ip TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), ref_id TEXT);`);
  recordTransaction(db, { type: "TOKEN_PURCHASE", from: null, to: "alice", amount: 500, net: 500, fee: 0, metadata: { source: "test_seed" } });
});
afterEach(() => { db.close(); if (prev === undefined) delete process.env.CONCORD_MONEY_LIVE; else process.env.CONCORD_MONEY_LIVE = prev; });

describe("no P2P backend (slice 9)", () => {
  it("plain TRANSFER refuses money-off and money-on", () => {
    delete process.env.CONCORD_MONEY_LIVE;
    let r = executeTransfer(db, { from: "alice", to: "bob", amount: 100, type: "TRANSFER" });
    assert.equal(r.ok, false); assert.equal(r.error, "p2p_disabled");
    process.env.CONCORD_MONEY_LIVE = "1";
    r = executeTransfer(db, { from: "alice", to: "bob", amount: 100, type: "TRANSFER" });
    assert.equal(r.ok, false); assert.equal(r.error, "p2p_disabled");
    assert.equal(getBalance(db, "alice").balance, 500);
    assert.equal(getBalance(db, "bob").balance, 0);
  });
  it("typed tip-for-work settles money-on, refuses money-off", () => {
    process.env.CONCORD_MONEY_LIVE = "1";
    const r = executeTransfer(db, { from: "alice", to: "bob", amount: 100, type: "TRANSFER", internalKind: "tip", metadata: { subtype: "TIP", workId: "w1" } });
    assert.equal(r.ok, true, JSON.stringify(r));
    delete process.env.CONCORD_MONEY_LIVE;
    const r2 = executeTransfer(db, { from: "alice", to: "bob", amount: 100, type: "TRANSFER", internalKind: "tip", metadata: { subtype: "TIP" } });
    assert.equal(r2.ok, false);
  });
  it("commission escrow hold + refund settle (typed, not P2P)", () => {
    process.env.CONCORD_MONEY_LIVE = "1";
    const hold = executeTransfer(db, { from: "alice", to: "__ESCROW__", amount: 100, type: "TRANSFER", internalKind: "commission", metadata: { role: "escrow_hold", commissionRequestId: "c1" } });
    assert.equal(hold.ok, true, JSON.stringify(hold));
    const refund = executeTransfer(db, { from: "__ESCROW__", to: "alice", amount: 50, type: "TRANSFER", internalKind: "refund", metadata: { role: "escrow_refund" } });
    assert.equal(refund.ok, true, JSON.stringify(refund));
  });
});
