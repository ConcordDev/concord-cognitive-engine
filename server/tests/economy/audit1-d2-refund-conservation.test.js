// Audit 1 D2: REFUND split rows double-credited recipient (mint).
// Refund 40 money-off: sender -40, recipient +40, platform 0, sum zero.
// Single-row REFUND (account-lifecycle shape, no role) still credits once.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { executeTransfer } from "../../economy/transfer.js";
import { recordTransaction } from "../../economy/ledger.js";
import { getBalance } from "../../economy/balances.js";
import { PLATFORM_ACCOUNT_ID } from "../../economy/fees.js";

let db;
beforeEach(() => {
  delete process.env.CONCORD_MONEY_LIVE;
  db = new Database(":memory:");
  db.exec(`CREATE TABLE economy_ledger (id TEXT PRIMARY KEY, type TEXT NOT NULL, from_user_id TEXT, to_user_id TEXT,
    amount REAL NOT NULL, fee REAL NOT NULL DEFAULT 0, net REAL NOT NULL, status TEXT NOT NULL DEFAULT 'complete',
    metadata_json TEXT DEFAULT '{}', request_id TEXT, ip TEXT, ref_id TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));`);
  recordTransaction(db, { type: "TOKEN_PURCHASE", from: null, to: "alice", amount: 100, fee: 0, net: 100 });
});
afterEach(() => { delete process.env.CONCORD_MONEY_LIVE; db.close(); });
const bal = (u) => getBalance(db, u).balance;

describe("D2 refund conservation", () => {
  it("REFUND 40 money-off credits recipient exactly 40, sum of deltas zero", () => {
    const before = { a: bal("alice"), b: bal("bob"), p: bal(PLATFORM_ACCOUNT_ID) };
    const r = executeTransfer(db, { from: "alice", to: "bob", amount: 40, type: "REFUND", refId: "refund:test:1" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(bal("alice") - before.a, -40);
    assert.equal(bal("bob") - before.b, 40);
    assert.equal(bal(PLATFORM_ACCOUNT_ID) - before.p, 0);
    assert.equal((bal("alice") - before.a) + (bal("bob") - before.b) + (bal(PLATFORM_ACCOUNT_ID) - before.p), 0);
  });
  it("FEE-typed split transfer does not double-credit money-on", () => {
    process.env.CONCORD_MONEY_LIVE = "1";
    const r = executeTransfer(db, { from: "alice", to: "bob", amount: 10, type: "FEE", refId: "fee:test:1" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(bal("alice"), 90);
    assert.equal(bal("bob"), 10);
  });
  it("REVERSAL split transfer credits once; single-row REVERSAL/REFUND still credit", () => {
    const r = executeTransfer(db, { from: "alice", to: "bob", amount: 25, type: "REVERSAL", refId: "rev:test:1" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(bal("bob"), 25);
    // account-lifecycle single-row REFUND: both-sided, no role metadata.
    recordTransaction(db, { type: "REFUND", from: "alice", to: "carol", amount: 15, fee: 0, net: 15, metadata: { disputeId: "d1" } });
    assert.equal(bal("carol"), 15);
    assert.equal(bal("alice"), 100 - 25 - 15);
    // executeReversal single-row shape: role "reversal".
    recordTransaction(db, { type: "REVERSAL", from: "alice", to: "dave", amount: 5, fee: 0, net: 5, metadata: { role: "reversal" } });
    assert.equal(bal("dave"), 5);
  });
  it("malformed metadata_json row does not break balance reads", () => {
    db.prepare(`INSERT INTO economy_ledger (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json)
      VALUES ('bad1','REFUND','alice','bob',3,0,3,'complete','{not json')`).run();
    assert.equal(bal("bob"), 3);
  });
});
