/**
 * Phase 2a-1 pin — owner-ruled parameters (2026-12-26, doc 16 §3 + 15):
 * marketplace 6% flat total; cash-out 1% capped $25, $5 minimum, 48h hold,
 * earned-only; royalty payout fee 0; allocation staged on fee profit only
 * (50/25/25 -> 35/32.5/32.5 @6mo reserve -> 20/40/40 @12mo, revert <9mo);
 * deposit 3.5%+$0.30 is a CANDIDATE, never settled at; no P2P; routing
 * 5% org/agent, BYOK 0%, individuals never charged (policy slot, Phase 4).
 * Supersedes the old 2% cash-out / 15-coin minimum / 80-10-10 / 2% royalty
 * spec pinned by coin-fee-rates-spec.test.js (updated consciously).
 */
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
process.env.CONCORD_MONEY_LIVE = "1";

import * as mig002 from "../../migrations/002_economy_tables.js";
import { calculateFee, FEES, minWithdrawCoins, PLATFORM_ACCOUNT_ID } from "../../economy/fees.js";
import { requestWithdrawal } from "../../economy/withdrawals.js";
import { getBalance } from "../../economy/balances.js";

let db;
beforeEach(() => { db = new Database(":memory:"); mig002.up(db); });
afterEach(() => { try { db?.close(); } catch { /* intentional */ } });

function seedEarned(userId, net, hoursAgo = 72) {
  const ts = new Date(Date.now() - hoursAgo * 3600 * 1000)
    .toISOString().replace("T", " ").replace("Z", "");
  db.prepare(`
    INSERT INTO economy_ledger (id, type, from_user_id, to_user_id, amount, fee, net, status, metadata_json, created_at)
    VALUES (?, 'ROYALTY_PAYOUT', ?, ?, ?, 0, ?, 'complete', ?, ?)
  `).run(`seed_${userId}_${net}_${hoursAgo}`, PLATFORM_ACCOUNT_ID, userId, net, net,
    JSON.stringify({ role: "royalty" }), ts);
}

describe("ruled fee parameters", () => {
  it("$100 sale -> $94.00 proceeds -> cash-out $93.06", () => {
    assert.deepEqual(calculateFee("MARKETPLACE_PURCHASE", 100), { fee: 6, net: 94, rate: 0.06 });
    assert.deepEqual(calculateFee("WITHDRAWAL", 94), { fee: 0.94, net: 93.06, rate: 0.01 });
  });

  it("$10,000 cash-out fee is the $25 cap, not 1%", () => {
    const r = calculateFee("WITHDRAWAL", 10000);
    assert.equal(r.fee, 25);
    assert.equal(r.net, 9975);
  });

  it("royalty payout carries the coin fee; emergent transfer carries none", () => {
    assert.equal(FEES.ROYALTY_PAYOUT, 0.02);
    assert.deepEqual(calculateFee("ROYALTY_PAYOUT", 19.74), { fee: 0.39, net: 19.35, rate: 0.02 });
    assert.equal(FEES.EMERGENT_TRANSFER, 0);
  });

  it("$4.99 withdrawal refused, $5 allowed (earned, aged past 48h)", () => {
    assert.equal(minWithdrawCoins(), 5);
    seedEarned("creator", 100);
    const small = requestWithdrawal(db, { userId: "creator", amount: 4.99 });
    assert.equal(small.ok, false);
    assert.equal(small.error, "below_minimum_withdrawal");
    assert.equal(small.min, 5);
    const ok = requestWithdrawal(db, { userId: "creator", amount: 5 });
    assert.ok(ok.ok, JSON.stringify(ok));
    assert.equal(ok.withdrawal.fee, 0.05);
    assert.equal(ok.withdrawal.net, 4.95);
  });

  it("unaged earnings stay held (48h)", () => {
    seedEarned("fresh", 100, 1);
    const r = requestWithdrawal(db, { userId: "fresh", amount: 50 });
    assert.equal(r.ok, false);
    assert.equal(r.error, "insufficient_earned_balance");
  });
});

describe("versioned policy registry is the single source", () => {
  it("records every ruled policy with a version id", async () => {
    const reg = await import("../../economy/policy-registry.js");
    assert.ok(reg.POLICY_VERSION);
    const p = reg.ECONOMIC_POLICY;
    assert.equal(p.version, reg.POLICY_VERSION);
    assert.equal(p.marketplace.rate, 0.06);
    assert.equal(p.cashOut.rate, 0.01);
    assert.equal(p.cashOut.feeCap, 25);
    assert.equal(p.cashOut.minimum, 5);
    assert.equal(p.cashOut.holdHours, 48);
    assert.equal(p.cashOut.earnedOnly, true);
    assert.equal(p.royalty.initialRate, 0.21);
    assert.equal(p.royalty.floorRate, 0.0005);
    assert.equal(p.royalty.poolCapRate, 0.30);
    assert.equal(p.royalty.sellerFloorRate, 0.70);
    assert.equal(p.royalty.microAccrualThreshold, 1);
    assert.equal(p.royalty.payoutFeeRate, 0.02);
    assert.equal(p.noP2P.enabled, false);
    assert.equal(p.routing.orgAgentRate, 0.05);
    assert.equal(p.routing.byokRate, 0);
    assert.equal(p.routing.individualRate, 0);
    // Deposit candidate is a slot, explicitly not approved / not settled at.
    assert.equal(p.depositCandidate.status, "not_active");
    assert.equal(p.depositCandidate.rate, 0.035);
    assert.equal(p.depositCandidate.fixedFee, 0.30);
    assert.notEqual(calculateFee("TOKEN_PURCHASE", 100).fee, 3.80);
  });

  it("allocation stages follow reserve months with <9mo revert", async () => {
    const reg = await import("../../economy/policy-registry.js");
    const boot = reg.allocationStageForReserveMonths(0);
    assert.deepEqual([boot.treasury, boot.operating, boot.payroll], [0.50, 0.25, 0.25]);
    const growth = reg.allocationStageForReserveMonths(6);
    assert.deepEqual([growth.treasury, growth.operating, growth.payroll], [0.35, 0.325, 0.325]);
    const mature = reg.allocationStageForReserveMonths(12);
    assert.deepEqual([mature.treasury, mature.operating, mature.payroll], [0.20, 0.40, 0.40]);
    // Hysteresis: mature at 10mo stays mature; below 9 reverts one stage.
    assert.equal(reg.allocationStageForReserveMonths(10, "mature").id, "mature");
    assert.equal(reg.allocationStageForReserveMonths(8.9, "mature").id, "growth");
    assert.equal(reg.allocationStageForReserveMonths(5, "growth").id, "bootstrap");
  });

  it("fee-split allocates only declared distributable fee profit, staged", async () => {
    const { distributeFee } = await import("../../economy/fee-split.js");
    // Gross fee with no profit basis must NOT be split (80/10/10 is dead).
    const refused = distributeFee(db, { feeAmount: 100, sourceTxId: "gross" });
    assert.equal(refused.ok, false);
    assert.equal(getBalance(db, "__TREASURY__").balance, 0);
    // Declared distributable profit at bootstrap stage: 50/25/25.
    db.prepare(`INSERT INTO economy_ledger (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at)
      VALUES ('seed_platform','FEE',NULL,?,100,0,100,'complete','{}',datetime('now'))`).run(PLATFORM_ACCOUNT_ID);
    db.exec(`CREATE TABLE IF NOT EXISTS fee_distributions (
      id TEXT PRIMARY KEY, source_tx_id TEXT NOT NULL, total_fee REAL NOT NULL,
      reserves_amount REAL NOT NULL, operating_amount REAL NOT NULL,
      payroll_amount REAL NOT NULL, created_at TEXT NOT NULL)`);
    const ok = distributeFee(db, {
      distributableFeeProfit: 100, reserveMonths: 0, sourceTxId: "profit1",
    });
    assert.ok(ok.ok, JSON.stringify(ok));
    assert.deepEqual(
      [ok.distribution.treasury, ok.distribution.operating, ok.distribution.payroll],
      [50, 25, 25]);
    assert.ok(ok.policyVersion);
    const rows = db.prepare(
      "SELECT metadata_json FROM economy_ledger WHERE type='FEE' AND from_user_id=?",
    ).all(PLATFORM_ACCOUNT_ID);
    assert.ok(rows.length >= 3);
    for (const r of rows) assert.equal(JSON.parse(r.metadata_json).policyVersion, ok.policyVersion);
  });
});
