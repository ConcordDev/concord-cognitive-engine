// Phase 3-1 pin: treasury/reserve/allocation disbursement + append-only
// ledger status. Reserve = Concord-owned segregated cash only; burn =
// trailing-3-month reconciled actuals ($700 stale labelled); stages with
// hysteresis from policy registry; distributable fee profit only;
// disbursement request+approval threshold+receipt, two-person admin,
// immutable audit; allocation idempotent/bounded (2a A2); reversal is
// compensating entries + status history, never UPDATE-in-place.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up002 } from "../../migrations/002_economy_tables.js";
import { up as up567 } from "../../migrations/567_ledger_refund_type.js";
import { up as up569 } from "../../migrations/569_treasury_ops_status_history.js";
import { getBalance } from "../../economy/balances.js";
import { executeReversal } from "../../economy/transfer.js";
import { appendLedgerStatus, effectiveLedgerStatus } from "../../economy/ledger.js";
import {
  recordBurnActual, computeBurn, reservePosition, distributableFeeProfit,
  allocateDistributable, requestDisbursement, approveDisbursement,
  executeDisbursement, treasuryAuditTrail,
} from "../../economy/treasury-ops.js";

const ADMIN1 = { id: "admin1", role: "admin" };
const ADMIN2 = { id: "admin2", role: "admin" };
let db, prev;
function seedFee(amount, ref = "fee:1") {
  db.prepare(`INSERT INTO economy_ledger
    (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
    VALUES (?,?,?,?,?,0,?,'complete','{"role":"fee"}',datetime('now'),?)`)
    .run(`tx_${ref}`, "FEE", null, "__PLATFORM__", amount, amount, ref);
}
beforeEach(() => {
  prev = process.env.CONCORD_MONEY_LIVE;
  db = new Database(":memory:");
  up002(db); up567(db); up569(db);
  db.exec(`CREATE TABLE IF NOT EXISTS fee_distributions (
    id TEXT PRIMARY KEY, source_tx_id TEXT, total_fee REAL,
    reserves_amount REAL, operating_amount REAL, payroll_amount REAL, created_at TEXT)`);
});
afterEach(() => {
  db.close();
  if (prev === undefined) delete process.env.CONCORD_MONEY_LIVE;
  else process.env.CONCORD_MONEY_LIVE = prev;
});

describe("phase3-1 treasury ops", () => {
  it("burn: stale placeholder labelled until 3 reconciled months; then trailing-3mo actuals", () => {
    const stale = computeBurn(db, { asOf: "2026-12-26" });
    assert.equal(stale.burnMonthlyCents, 70000);
    assert.equal(stale.stale, true);
    assert.match(stale.basis, /stale/);
    for (const [month, cents] of [["2026-09", 90000], ["2026-10", 120000], ["2026-11", 150000]]) {
      assert.equal(recordBurnActual(db, { actor: ADMIN1, month, outflowCents: cents, reconciled: true, source: "bank" }).ok, true);
    }
    const burn = computeBurn(db, { asOf: "2026-12-26" });
    assert.equal(burn.burnMonthlyCents, 120000);
    assert.equal(burn.stale, false);
    assert.equal(burn.reconciledMonths, 3);
    // Non-admin cannot record actuals; unreconciled months do not count.
    assert.equal(recordBurnActual(db, { actor: { id: "u", role: "user" }, month: "2026-12", outflowCents: 1, reconciled: true }).ok, false);
  });

  it("reserve: creator liabilities/Connect/coin/unsettled never count; stage hysteresis", () => {
    const pos = reservePosition(db, {
      segregatedCashCents: 840000, // 12mo at stale $700
      excluded: { creatorLiabilitiesCents: 99999999, connectBalancesCents: 8888, coinLiabilityCents: 7777, unsettledCents: 6666 },
      currentStageId: "growth",
    });
    assert.equal(pos.reserveCents, 840000);
    assert.equal(pos.reserveMonths, 12);
    assert.equal(pos.stage.id, "mature");
    assert.equal(pos.excluded.creatorLiabilitiesCents, 99999999);
    // Hysteresis: mature at 10 months stays mature; below 9 reverts one stage.
    assert.equal(reservePosition(db, { segregatedCashCents: 700000, currentStageId: "mature" }).stage.id, "mature");
    assert.equal(reservePosition(db, { segregatedCashCents: 560000, currentStageId: "mature" }).stage.id, "growth");
    assert.equal(reservePosition(db, { segregatedCashCents: 0 }).stage.id, "bootstrap");
    assert.equal(pos.burn.stale, true);
  });

  it("distributable profit = fees - processor - Concord-borne refunds/chargebacks - fraud contribution", () => {
    seedFee(1000);
    const d = distributableFeeProfit(db, {
      processorCostsCents: 20000, concordBorneRefundsCents: 5000,
      concordBorneChargebacksCents: 3000, fraudReserveContributionCents: 2000,
    });
    assert.equal(d.grossFeeCents, 100000);
    assert.equal(d.distributableCents, 70000);
    assert.equal(d.policyVersion, "economy-policy-2027-01-01-v3");
  });

  it("allocation idempotent + bounded; replay writes nothing", () => {
    seedFee(100);
    const args = { actor: ADMIN1, sourceTxId: "alloc:2026-12", processorCostsCents: 1000, segregatedCashCents: 0 };
    const a = allocateDistributable(db, args);
    assert.equal(a.ok, true, JSON.stringify(a));
    assert.equal(a.distribution.distributableFeeProfit, 90);
    assert.equal(a.stage.id, "bootstrap");
    const bal = getBalance(db, "__TREASURY__").balance;
    const replay = allocateDistributable(db, args);
    assert.equal(replay.ok, true);
    assert.equal(replay.idempotent, true);
    assert.equal(getBalance(db, "__TREASURY__").balance, bal);
    // Bounded (R1): re-allocating the same period's profit under a new
    // source id is refused at the period distributable cap — cumulative
    // allocation already equals it — nothing minted.
    const over = allocateDistributable(db, { actor: ADMIN1, sourceTxId: "alloc:over", processorCostsCents: 1000, segregatedCashCents: 0 });
    assert.equal(over.ok, false);
    assert.equal(over.error, "allocation_exceeds_period_distributable");
  });

  it("disbursement: two-person admin, threshold receipt, money-off execute refuses, audit immutable", () => {
    // Operating gets 16.25% of this (25% of what is left after the 10% fraud
    // reserve and 25% tax), which covers the 1200 disbursement below.
    seedFee(8000);
    allocateDistributable(db, { actor: ADMIN1, sourceTxId: "alloc:d", segregatedCashCents: 0 });
    const req = requestDisbursement(db, { actor: ADMIN1, fromAccount: "__OPERATING__", amountCents: 120000, purpose: "hosting", refId: "disb:1" });
    assert.equal(req.ok, true, JSON.stringify(req));
    // Same person cannot approve own request.
    assert.equal(approveDisbursement(db, { actor: ADMIN1, disbursementId: req.disbursement.id }).error, "two_person_rule");
    // Above threshold: receipt required before approval completes.
    assert.equal(approveDisbursement(db, { actor: ADMIN2, disbursementId: req.disbursement.id }).error, "receipt_required_at_or_above_threshold");
    assert.equal(approveDisbursement(db, { actor: ADMIN2, disbursementId: req.disbursement.id, receiptRef: "rcpt:hosting-dec" }).ok, true);
    // Money OFF: execution refuses, balance unchanged.
    delete process.env.CONCORD_MONEY_LIVE;
    const before = getBalance(db, "__OPERATING__").balance;
    assert.equal(executeDisbursement(db, { actor: ADMIN2, disbursementId: req.disbursement.id }).error, "money_off");
    assert.equal(getBalance(db, "__OPERATING__").balance, before);
    // Money on (test only): executes once, replay idempotent, bounded.
    process.env.CONCORD_MONEY_LIVE = "1";
    const ex = executeDisbursement(db, { actor: ADMIN2, disbursementId: req.disbursement.id });
    assert.equal(ex.ok, true, JSON.stringify(ex));
    assert.equal(getBalance(db, "__OPERATING__").balance, before - 1200);
    assert.equal(executeDisbursement(db, { actor: ADMIN2, disbursementId: req.disbursement.id }).idempotent, true);
    assert.equal(getBalance(db, "__OPERATING__").balance, before - 1200);
    // Audit trail immutable at schema level.
    const trail = treasuryAuditTrail(db, { entityId: req.disbursement.id });
    assert.ok(trail.length >= 3);
    assert.throws(() => db.prepare("UPDATE treasury_audit_log SET actor='x'").run(), /immutable/);
    assert.throws(() => db.prepare("DELETE FROM treasury_audit_log").run(), /immutable/);
    // Non-admin refused everywhere.
    assert.equal(requestDisbursement(db, { actor: { id: "u", role: "user" }, fromAccount: "__OPERATING__", amountCents: 1, purpose: "x", refId: "disb:2" }).ok, false);
    // Creator-liability accounts are not disbursement sources.
    assert.equal(requestDisbursement(db, { actor: ADMIN1, fromAccount: "creator1", amountCents: 1, purpose: "x", refId: "disb:3" }).error, "invalid_source_account");
  });

  it("reversal: compensating entry + status history; original row untouched; balances net zero", () => {
    db.prepare(`INSERT INTO economy_ledger
      (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
      VALUES ('orig1','MARKETPLACE_PURCHASE',NULL,'alice',100,0,100,'complete','{"role":"credit"}',datetime('now'),'sale:x')`).run();
    assert.equal(getBalance(db, "alice").balance, 100);
    const rev = executeReversal(db, { originalTxId: "orig1", reason: "test" });
    assert.equal(rev.ok, true, JSON.stringify(rev));
    assert.equal(getBalance(db, "alice").balance, 0);
    const orig = db.prepare("SELECT status FROM economy_ledger WHERE id='orig1'").get();
    assert.equal(orig.status, "complete", "original row never UPDATE-in-place");
    assert.equal(effectiveLedgerStatus(db, "orig1"), "reversed");
    assert.equal(executeReversal(db, { originalTxId: "orig1", reason: "again" }).error, "already_reversed");
    // Status history itself append-only.
    assert.throws(() => db.prepare("UPDATE economy_ledger_status_history SET to_status='complete'").run(), /immutable/);
    // appendLedgerStatus idempotent by ref.
    const h = appendLedgerStatus(db, { ledgerId: "orig1", toStatus: "reversed", reason: "dup", refId: "rev:orig1" });
    assert.equal(h.ok, true);
    const h2 = appendLedgerStatus(db, { ledgerId: "orig1", toStatus: "reversed", reason: "dup", refId: "rev:orig1" });
    assert.equal(h2.idempotent, true);
  });
});
