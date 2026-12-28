// RETIRED CONTRACT (Phase 1 slice 6, 2026-12-26): staking/yield is
// never-touch. This file previously asserted live pools/APR/yield
// payout/penalty/compound behavior; those assertions are superseded by
// the retirement ruling (git history retains them). What remains pinned:
// every macro stays registered, new stakes/estimates/compound refuse
// staking_retired, and existing principal returns in full with no yield
// and no penalty. Full coverage: tests/economy/staking-retired.test.js.
import { describe, it, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { recordTransaction } from "../../economy/ledger.js";
import { getBalance } from "../../economy/balances.js";
import { up as stakingUp } from "../../migrations/371_staking_positions.js";
import registerStakingActions from "../../domains/staking.js";

const ACTIONS = new Map();
const call = (name, ctx, params = {}) => ACTIONS.get(`staking.${name}`)(ctx, { id: null, data: {}, meta: {} }, params);
before(() => registerStakingActions((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn)));
let db;
const ctx = () => ({ db, actor: { userId: "staker" }, userId: "staker" });
beforeEach(() => {
  db = new Database(":memory:");
  db.exec(`CREATE TABLE economy_ledger (id TEXT PRIMARY KEY, type TEXT NOT NULL, from_user_id TEXT, to_user_id TEXT,
    amount REAL NOT NULL, fee REAL NOT NULL DEFAULT 0, net REAL NOT NULL, status TEXT NOT NULL DEFAULT 'complete',
    metadata_json TEXT DEFAULT '{}', request_id TEXT, ip TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), ref_id TEXT);`);
  stakingUp(db);
  recordTransaction(db, { type: "TOKEN_PURCHASE", from: null, to: "staker", amount: 1000, net: 1000, fee: 0, metadata: { source: "test_seed" } });
  globalThis._concordSTATE = {};
});
afterEach(() => { db.close(); delete globalThis._concordSTATE; });

describe("staking retired contract", () => {
  it("all macros remain registered", () => {
    for (const m of ["list_pools","estimate_rewards","open_stake","list_positions","redeem_stake","early_unstake","set_auto_compound","compound_now","earnings_ledger","apr_history","list_receipts","transfer_receipt","maturity_reminders"]) {
      assert.equal(typeof ACTIONS.get(`staking.${m}`), "function", m);
    }
  });
  it("open/estimate/compound/transfer refuse; pools/APR honestly empty", () => {
    assert.equal(call("open_stake", ctx(), { poolId: "core", principalCc: 100, months: 6 }).error, "staking_retired");
    assert.equal(call("estimate_rewards", ctx(), { poolId: "core", principalCc: 100, months: 6 }).error, "staking_retired");
    assert.equal(call("compound_now", ctx(), { stakeId: "x" }).error, "staking_retired");
    assert.equal(call("transfer_receipt", ctx(), { receiptId: "x", toUserId: "y" }).error, "staking_retired");
    assert.deepEqual(call("list_pools", ctx(), {}).result.pools, []);
    assert.deepEqual(call("apr_history", ctx(), {}).result.series, []);
    assert.equal(getBalance(db, "staker").balance, 1000);
  });
  it("existing principal returns in full, no yield, no penalty", () => {
    const now = Math.floor(Date.now() / 1000);
    recordTransaction(db, { type: "STAKE_ESCROW", from: "staker", to: "staking_escrow", amount: 250, net: 250, fee: 0, refId: "stake_open:stkT" });
    db.prepare(`INSERT INTO staking_positions (id,user_id,pool_id,pool_name,principal_cc,stake_months,locked_at,unlocks_at,yield_rate_bps,auto_compound,compound_count,final_yield_cc,penalty_cc,status,receipt_token_id)
      VALUES ('stkT','staker','core','Core Pool',250,12,?,?,?,0,0,0,0,'active',NULL)`).run(now - 86400, now + 86400 * 300, 1200);
    const r = call("early_unstake", ctx(), { stakeId: "stkT" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.returnedCc, 250);
    assert.equal(getBalance(db, "staker").balance, 1000);
    assert.equal(db.prepare("SELECT COUNT(*) c FROM economy_ledger WHERE type IN ('STAKE_YIELD','STAKE_PENALTY')").get().c, 0);
  });
});
