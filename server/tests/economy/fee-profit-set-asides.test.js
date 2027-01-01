/**
 * Owner-ruled 2027-01-01: before the staged treasury/operating/payroll split,
 * 10% of net fee profit goes to the fraud reserve and 25% is held for tax.
 * Also pins the two places a rate used to be written out by hand.
 *
 * Run: node --test server/tests/economy/fee-profit-set-asides.test.js
 */
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
process.env.CONCORD_MONEY_LIVE = "1";

import * as mig002 from "../../migrations/002_economy_tables.js";
import * as mig008 from "../../migrations/008_economic_system.js";
import { distributeFee, getFeeDistributions, getFeeSplitBalances } from "../../economy/fee-split.js";
import {
  FRAUD_RESERVE_ACCOUNT_ID, MARKETPLACE_FEE_RATE, PLATFORM_ACCOUNT_ID, TAX_ACCOUNT_ID, isReservedDebitAccount,
} from "../../economy/fees.js";
import { ECONOMIC_POLICY } from "../../economy/policy-registry.js";
import { FEE_RATES_BPS, calculateFeeForType } from "../../economy/micro-cc.js";
import { executeTransfer } from "../../economy/transfer.js";
import { fraudReserveBalance } from "../../economy/recon-worker.js";

const cents = (n) => Math.round(n * 100);
let db;
beforeEach(() => { db = new Database(":memory:"); mig002.up(db); mig008.up(db); });
afterEach(() => { try { db?.close(); } catch { /* intentional */ } });

function platformFees(amount, id = `seed_${amount}`) {
  db.prepare(`INSERT INTO economy_ledger (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at)
    VALUES (?, 'FEE', NULL, ?, ?, 0, ?, 'complete', '{}', datetime('now'))`).run(id, PLATFORM_ACCOUNT_ID, amount, amount);
}

describe("fee profit set-asides", () => {
  it("10% fraud reserve and 25% tax come off first, at every reserve stage", () => {
    platformFees(3000);
    for (const [reserveMonths, treasury, operating, payroll] of [
      [0, 325, 162.5, 162.5], [6, 227.5, 211.25, 211.25], [12, 130, 260, 260],
    ]) {
      const r = distributeFee(db, { distributableFeeProfit: 1000, reserveMonths, sourceTxId: `stage_${reserveMonths}` });
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal(r.distribution.fraudReserve, 100);
      assert.equal(r.distribution.tax, 250);
      assert.deepEqual([r.distribution.treasury, r.distribution.operating, r.distribution.payroll], [treasury, operating, payroll]);
    }
    const b = getFeeSplitBalances(db);
    assert.equal(b.fraudReserve, 300);
    assert.equal(b.tax, 750);
    assert.equal(b.platform, 0);
    assert.equal(fraudReserveBalance(db).balanceCents, 30000, "the same fraud reserve the one-off contributions fund");
  });

  it("places every cent once, for awkward amounts too", () => {
    for (let c = 1; c <= 400; c += 7) {
      platformFees(c / 100, `odd_${c}`);
      const r = distributeFee(db, { distributableFeeProfit: c / 100, sourceTxId: `odd_src_${c}` });
      assert.equal(r.ok, true, JSON.stringify(r));
      const d = r.distribution;
      assert.equal([d.fraudReserve, d.tax, d.treasury, d.operating, d.payroll].reduce((s, v) => s + cents(v), 0), c);
      assert.ok([d.fraudReserve, d.tax, d.treasury, d.operating, d.payroll].every((v) => v >= 0));
    }
    assert.equal(getFeeSplitBalances(db).platform, 0);
  });

  it("a replay reports the recorded set-asides and moves nothing", () => {
    platformFees(500);
    distributeFee(db, { distributableFeeProfit: 200, sourceTxId: "once" });
    const before = getFeeSplitBalances(db);
    const again = distributeFee(db, { distributableFeeProfit: 200, sourceTxId: "once" });
    assert.equal(again.idempotent, true);
    assert.equal(again.distribution.fraudReserve, 20);
    assert.equal(again.distribution.tax, 50);
    assert.deepEqual(getFeeSplitBalances(db), before);
  });

  it("the history shows both set-asides, and zero for a split made before they existed", () => {
    platformFees(100);
    distributeFee(db, { distributableFeeProfit: 100, sourceTxId: "new" });
    db.prepare(`INSERT INTO fee_distributions (id, source_tx_id, total_fee, reserves_amount, operating_amount, payroll_amount, created_at)
      VALUES ('old', 'old', 100, 50, 25, 25, '2026-12-27 00:00:00')`).run();
    const bySource = Object.fromEntries(getFeeDistributions(db).items.map((i) => [i.source_tx_id, i]));
    assert.deepEqual([bySource.new.fraudReserve, bySource.new.tax], [10, 25]);
    assert.deepEqual([bySource.old.fraudReserve, bySource.old.tax], [0, 0]);
  });

  it("money held for tax cannot be moved out through a user transfer", () => {
    platformFees(100);
    distributeFee(db, { distributableFeeProfit: 100, sourceTxId: "t" });
    assert.equal(isReservedDebitAccount(TAX_ACCOUNT_ID), true);
    assert.equal(isReservedDebitAccount(FRAUD_RESERVE_ACCOUNT_ID), true);
    assert.equal(executeTransfer(db, { from: TAX_ACCOUNT_ID, to: "someone", amount: 5, internalKind: "tip" }).ok, false);
    assert.equal(getFeeSplitBalances(db).tax, 25);
  });
});

describe("rates written out as basis points match the registry", () => {
  it("micro-CC pricing uses the same marketplace and cash-out rates", () => {
    assert.equal(FEE_RATES_BPS.MARKETPLACE_PURCHASE, Math.round(ECONOMIC_POLICY.marketplace.rate * 10000));
    assert.equal(FEE_RATES_BPS.musicDistribution, Math.round(MARKETPLACE_FEE_RATE * 10000));
    assert.equal(FEE_RATES_BPS.artDistribution, Math.round(MARKETPLACE_FEE_RATE * 10000));
    assert.equal(FEE_RATES_BPS.WITHDRAWAL, Math.round(ECONOMIC_POLICY.cashOut.rate * 10000));
    assert.equal(calculateFeeForType("WITHDRAWAL", 10_000_000_000).fee, 25_000_000, "still capped at 25 coins");
  });
});
