// Audit 2 E1 (D2 residual): executeTransfer writes a split debit+credit
// pair unconditionally on `type`, but CREDIT_ROW_PREDICATE only excludes
// the debit half for the sanctioned split types. Money-on, the other
// known fee types (ROYALTY_PAYOUT / EMERGENT_TRANSFER / WITHDRAWAL /
// TOKEN_PURCHASE / musicDistribution / artDistribution) therefore
// double-credit the recipient and mint CC (100 -> bob 196, sum 1098).
// Fix: type allowlist in executeTransfer, refuse before any write.
// The predicate must NOT generalize to all role='debit' rows:
// emergent-accounts transferToReserve writes a genuine single both-sided
// EMERGENT_TRANSFER with role debit whose credit must count (pinned below).
import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { executeTransfer } from "../../economy/transfer.js";
import { recordTransaction, recordTransactionBatch } from "../../economy/ledger.js";
import { getBalance } from "../../economy/balances.js";
import { FEES, FEE_EXEMPT_TYPES, PLATFORM_ACCOUNT_ID } from "../../economy/fees.js";

const ALL_TYPES = [...Object.keys(FEES), ...FEE_EXEMPT_TYPES];
const SANCTIONED = new Set([
  "TRANSFER", "MARKETPLACE_PURCHASE", "BOUNTY_ESCROW", "BOUNTY_CLAIM",
  "REFUND", "REVERSAL", "FEE",
]);
const r2 = (n) => Math.round(n * 100) / 100;

function seededDb() {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE economy_ledger (id TEXT PRIMARY KEY, type TEXT NOT NULL, from_user_id TEXT, to_user_id TEXT,
    amount REAL NOT NULL, fee REAL NOT NULL DEFAULT 0, net REAL NOT NULL, status TEXT NOT NULL DEFAULT 'complete',
    metadata_json TEXT DEFAULT '{}', request_id TEXT, ip TEXT, ref_id TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));`);
  recordTransaction(db, { type: "TOKEN_PURCHASE", from: null, to: "alice", amount: 1000, fee: 0, net: 1000 });
  return db;
}
const rows = (db) => db.prepare("SELECT COUNT(*) AS c FROM economy_ledger").get().c;

afterEach(() => { delete process.env.CONCORD_MONEY_LIVE; });

describe("E1 executeTransfer type allowlist + conservation over every fee/exempt type", () => {
  it("money-on: every FEES + exempt type conserves (deltas sum zero) or refuses with no rows", () => {
    process.env.CONCORD_MONEY_LIVE = "1";
    for (const type of ALL_TYPES) {
      const db = seededDb();
      const before = {
        a: getBalance(db, "alice").balance,
        b: getBalance(db, "bob").balance,
        p: getBalance(db, PLATFORM_ACCOUNT_ID).balance,
        e: getBalance(db, "__ESCROW__").balance,
        n: rows(db),
      };
      const r = executeTransfer(db, {
        from: "alice", to: "bob", amount: 100, type,
        ...(type === "TRANSFER" ? { internalKind: "tip" } : {}),
        refId: `e1:on:${type}`,
      });
      const d = {
        a: r2(getBalance(db, "alice").balance - before.a),
        b: r2(getBalance(db, "bob").balance - before.b),
        p: r2(getBalance(db, PLATFORM_ACCOUNT_ID).balance - before.p),
        e: r2(getBalance(db, "__ESCROW__").balance - before.e),
      };
      // Canonical bounty escrow lands in __ESCROW__ (2b-1), so escrow
      // is part of the conservation sum.
      assert.equal(r2(d.a + d.b + d.p + d.e), 0, `${type} money-on minted/destroyed: ${JSON.stringify(d)} r=${JSON.stringify(r)}`);
      if (type === "BOUNTY_CLAIM") {
        // Canonical claim pays from __ESCROW__ (2b-1); unfunded escrow
        // refuses insufficient_balance with no rows — never mints.
        assert.equal(r.ok, false, JSON.stringify(r));
        assert.equal(r.error, "insufficient_balance");
        assert.equal(rows(db), before.n);
      } else if (SANCTIONED.has(type)) {
        assert.equal(r.ok, true, `${type} sanctioned must settle: ${JSON.stringify(r)}`);
        assert.equal(d.a, -100, type);
        assert.equal(r2(d.b + d.p + d.e), 100, type);
      } else {
        assert.equal(r.ok, false, `${type} must refuse via executeTransfer, got ${JSON.stringify(r)}`);
        assert.equal(r.error, "unsupported_transfer_type", type);
        assert.equal(rows(db), before.n, `${type} refusal wrote rows`);
        assert.deepEqual(d, { a: 0, b: 0, p: 0, e: 0 }, type);
      }
      db.close();
    }
  });

  it("money-off: every FEES + exempt type conserves; only refund/reversal carve-outs settle", () => {
    delete process.env.CONCORD_MONEY_LIVE;
    for (const type of ALL_TYPES) {
      const db = seededDb();
      const before = {
        a: getBalance(db, "alice").balance,
        b: getBalance(db, "bob").balance,
        p: getBalance(db, PLATFORM_ACCOUNT_ID).balance,
        e: getBalance(db, "__ESCROW__").balance,
        n: rows(db),
      };
      const r = executeTransfer(db, {
        from: "alice", to: "bob", amount: 100, type,
        ...(type === "TRANSFER" ? { internalKind: "tip" } : {}),
        refId: `e1:off:${type}`,
      });
      const d = {
        a: r2(getBalance(db, "alice").balance - before.a),
        b: r2(getBalance(db, "bob").balance - before.b),
        p: r2(getBalance(db, PLATFORM_ACCOUNT_ID).balance - before.p),
        e: r2(getBalance(db, "__ESCROW__").balance - before.e),
      };
      // Canonical bounty escrow lands in __ESCROW__ (2b-1), so escrow
      // is part of the conservation sum.
      assert.equal(r2(d.a + d.b + d.p + d.e), 0, `${type} money-off minted/destroyed: ${JSON.stringify(d)}`);
      if (type === "REFUND" || type === "REVERSAL") {
        assert.equal(r.ok, true, `${type} carve-out must settle money-off`);
        assert.deepEqual(d, { a: -100, b: 100, p: 0, e: 0 }, type);
      } else {
        assert.equal(r.ok, false, `${type} money-off must refuse`);
        assert.equal(r.error, "money_off", type);
        assert.equal(rows(db), before.n, `${type} refusal wrote rows`);
      }
      db.close();
    }
  });

  it("unknown / case-variant types still refuse unknown_transaction_type money-on, no rows", () => {
    process.env.CONCORD_MONEY_LIVE = "1";
    for (const type of ["WAGER_PAYOUT", "transfer", "Refund", "ROYALTY_PAYOUT ", ""]) {
      const db = seededDb();
      const n = rows(db);
      const r = executeTransfer(db, { from: "alice", to: "bob", amount: 100, type });
      assert.equal(r.ok, false, JSON.stringify(type));
      assert.equal(r.error, "unknown_transaction_type", JSON.stringify(type));
      assert.equal(rows(db), n, JSON.stringify(type));
      db.close();
    }
  });

  it("genuine single-row EMERGENT_TRANSFER role=debit (operating->reserve) still credits once", () => {
    // emergent-accounts.js transferToReserve shape: ONE both-sided row,
    // role debit, net to reserve + separate FEE row to platform. The
    // credit predicate must keep counting it (no blanket role=debit ban).
    const db = seededDb();
    recordTransactionBatch(db, [
      { type: "EMERGENT_TRANSFER", from: "alice", to: "bob", amount: 100, fee: 2, net: 98, status: "complete", metadata: { role: "debit" } },
      { type: "FEE", from: null, to: PLATFORM_ACCOUNT_ID, amount: 2, fee: 0, net: 2, status: "complete", metadata: { role: "fee", sourceType: "EMERGENT_TRANSFER" } },
    ]);
    assert.equal(getBalance(db, "alice").balance, 900);
    assert.equal(getBalance(db, "bob").balance, 98);
    assert.equal(getBalance(db, PLATFORM_ACCOUNT_ID).balance, 2);
  });
});
