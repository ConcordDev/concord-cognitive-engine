// Audit 1 D6: legacy tournament refund must repay seed+stake in full.
// Organizer seed 50 + stake 20, bob stake 20, pool 90: everyone whole,
// escrow empty, reported refundedCC == actually moved.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { completeTournament } from "../../lib/tournament.js";
import { recordTransaction } from "../../economy/ledger.js";
import { getBalance } from "../../economy/balances.js";

let db;
const ESCROW = "escrow:tournament:t1";
beforeEach(() => {
  db = new Database(":memory:");
  db.exec(`
    CREATE TABLE tournaments (id TEXT PRIMARY KEY, title TEXT, organizer_id TEXT, world_id TEXT,
      district_id TEXT, status TEXT, bracket_kind TEXT, rules_json TEXT, prize_pool_cc REAL,
      escrow_user_id TEXT, max_entrants INTEGER, winner_id TEXT, completed_at INTEGER, chronicle_dtu_id TEXT);
    CREATE TABLE economy_ledger (id TEXT PRIMARY KEY, type TEXT NOT NULL, from_user_id TEXT, to_user_id TEXT,
      amount REAL NOT NULL, fee REAL NOT NULL DEFAULT 0, net REAL NOT NULL, status TEXT NOT NULL DEFAULT 'complete',
      metadata_json TEXT DEFAULT '{}', request_id TEXT, ip TEXT, ref_id TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    INSERT INTO tournaments (id,title,organizer_id,status,rules_json,prize_pool_cc,escrow_user_id)
      VALUES ('t1','T','org','in_progress','{}',90,'${ESCROW}');
  `);
  recordTransaction(db, { type: "TOKEN_PURCHASE", from: null, to: "org", amount: 100, fee: 0, net: 100 });
  recordTransaction(db, { type: "TOKEN_PURCHASE", from: null, to: "bob", amount: 20, fee: 0, net: 20 });
  // Legacy escrow contributions (seed + stakes), as pre-disable code wrote.
  recordTransaction(db, { type: "tournament_escrow", from: "org", to: ESCROW, amount: 50, fee: 0, net: 50, refId: "tournament_seed:t1:org" });
  recordTransaction(db, { type: "tournament_escrow", from: "org", to: ESCROW, amount: 20, fee: 0, net: 20, refId: "tournament_stake:t1:org" });
  recordTransaction(db, { type: "tournament_escrow", from: "bob", to: ESCROW, amount: 20, fee: 0, net: 20, refId: "tournament_stake:t1:bob" });
});
afterEach(() => db.close());
const bal = (u) => getBalance(db, u).balance;

describe("D6 tournament legacy refund in full", () => {
  it("seed+stake contributor repaid both; pool fully refunded; report accurate", () => {
    assert.equal(bal("org"), 30);
    assert.equal(bal(ESCROW), 90);
    const r = completeTournament(db, "t1", "bob");
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.refundedCC, 90);
    assert.equal(bal("org"), 100);
    assert.equal(bal("bob"), 20);
    assert.equal(bal(ESCROW), 0);
    assert.equal(db.prepare("SELECT status FROM tournaments WHERE id='t1'").get().status, "completed");
  });
  it("retry does not double-refund", () => {
    completeTournament(db, "t1", "bob");
    const r = completeTournament(db, "t1", "bob");
    assert.equal(r.alreadyComplete, true);
    assert.equal(bal("org"), 100);
    assert.equal(bal(ESCROW), 0);
  });
});
