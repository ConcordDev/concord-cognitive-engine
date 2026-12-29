// tests/economy/staking-retired.test.js
// Phase 1 slice 6: staking yield retired (never-touch: staking/yield).
// No new stakes, no accrual, no yield payout, no early penalty.
// Good-faith: principal of existing positions returns in full on
// redeem/early-exit; yield already paid in the past is NOT clawed back
// from innocent holders. Test balances: seeded positions below are test
// fixtures only; production test-account balances keep principal claim.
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
function seedPosition(id, principal, unlocksAt) {
  const now = Math.floor(Date.now() / 1000);
  recordTransaction(db, { type: "STAKE_ESCROW", from: "staker", to: "staking_escrow", amount: principal, net: principal, fee: 0, refId: `stake_open:${id}` });
  db.prepare(`INSERT INTO staking_positions (id,user_id,pool_id,pool_name,principal_cc,stake_months,locked_at,unlocks_at,yield_rate_bps,auto_compound,compound_count,final_yield_cc,penalty_cc,status,receipt_token_id)
    VALUES (?,?,?,?,?,?,?,?,?,0,0,0,0,'active',NULL)`)
    .run(id, "staker", "core", "Core Pool", principal, 12, now - 86400 * 400, unlocksAt, 1200);
}
beforeEach(() => {
  db = new Database(":memory:");
  db.exec(`CREATE TABLE economy_ledger (id TEXT PRIMARY KEY, type TEXT NOT NULL, from_user_id TEXT, to_user_id TEXT,
    amount REAL NOT NULL, fee REAL NOT NULL DEFAULT 0, net REAL NOT NULL, status TEXT NOT NULL DEFAULT 'complete',
    metadata_json TEXT DEFAULT '{}', request_id TEXT, ip TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), ref_id TEXT);`);
  stakingUp(db);
  recordTransaction(db, { type: "TOKEN_PURCHASE", from: null, to: "staker", amount: 1000, net: 1000, fee: 0, metadata: { source: "test_seed" } });
  recordTransaction(db, { type: "FEE", from: null, to: "__PLATFORM__", amount: 1000, net: 1000, fee: 0 });
  globalThis._concordSTATE = {};
});
afterEach(() => { db.close(); delete globalThis._concordSTATE; });

describe("staking retired (slice 6)", () => {
  it("no new stakes / estimates / pools / compound / APR", () => {
    const bal = getBalance(db, "staker").balance;
    const open = call("open_stake", ctx(), { poolId: "core", principalCc: 100, months: 12 });
    assert.equal(open.ok, false); assert.equal(open.error, "staking_retired");
    assert.equal(getBalance(db, "staker").balance, bal);
    const pools = call("list_pools", ctx(), { months: 12 });
    assert.equal(pools.result.retired, true); assert.equal(pools.result.pools.length, 0);
    assert.equal(call("estimate_rewards", ctx(), { poolId: "core", principalCc: 100, months: 12 }).error, "staking_retired");
    assert.equal(call("apr_history", ctx(), { poolId: "core" }).result.series.length, 0);
    seedPosition("stk1", 100, Math.floor(Date.now() / 1000) - 10);
    assert.equal(call("compound_now", ctx(), { stakeId: "stk1" }).error, "staking_retired");
  });

  it("matured redeem returns principal only — no yield rows, no clawback", () => {
    seedPosition("stk2", 200, Math.floor(Date.now() / 1000) - 10);
    const bal = getBalance(db, "staker").balance;
    const r = call("redeem_stake", ctx(), { stakeId: "stk2" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.yieldPaidCc, 0);
    assert.equal(r.result.principalCc, 200);
    assert.equal(getBalance(db, "staker").balance, bal + 200);
    assert.equal(db.prepare("SELECT COUNT(*) c FROM economy_ledger WHERE type='STAKE_YIELD'").get().c, 0);
  });

  it("early exit returns full principal — no penalty", () => {
    seedPosition("stk3", 300, Math.floor(Date.now() / 1000) + 86400 * 300);
    const bal = getBalance(db, "staker").balance;
    const r = call("early_unstake", ctx(), { stakeId: "stk3" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.returnedCc, 300);
    assert.equal(r.result.principalPenaltyCc, 0);
    assert.equal(getBalance(db, "staker").balance, bal + 300);
    assert.equal(db.prepare("SELECT COUNT(*) c FROM economy_ledger WHERE type='STAKE_PENALTY'").get().c, 0);
  });

  it("positions show zero accrual + retired state", () => {
    seedPosition("stk4", 100, Math.floor(Date.now() / 1000) + 86400 * 30);
    const r = call("list_positions", ctx(), {});
    assert.equal(r.result.retired, true);
    assert.equal(r.result.totalAccruedYieldCc, 0);
    assert.equal(r.result.positions[0].accruedYieldCc, 0);
  });
});
