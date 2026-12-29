// Phase 3 Audit 1 repass pins — D1 (distributable net fees only),
// D5 (burn trailing-3 consecutive past months), D8 treasury parts
// (receipt at >= $1,000 incl. split aggregate, failed attempts audited,
// idempotent replay parameter mismatch refused).
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up002 } from "../../migrations/002_economy_tables.js";
import { up as up567 } from "../../migrations/567_ledger_refund_type.js";
import { up as up569 } from "../../migrations/569_treasury_ops_status_history.js";
import { getBalance } from "../../economy/balances.js";
import { executeReversal } from "../../economy/transfer.js";
import {
  recordBurnActual, computeBurn, reservePosition, distributableFeeProfit,
  allocateDistributable, requestDisbursement, approveDisbursement,
  executeDisbursement, treasuryAuditTrail,
} from "../../economy/treasury-ops.js";

const ADMIN1 = { id: "admin1", role: "admin" };
const ADMIN2 = { id: "admin2", role: "admin" };
let db, prev;
function row(id, type, from, to, amount, net, ref, meta = {}, created = "datetime('now')") {
  db.prepare(`INSERT INTO economy_ledger
    (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
    VALUES (?,?,?,?,?,0,?,'complete',?,${created},?)`)
    .run(id, type, from, to, amount, net, JSON.stringify(meta), ref);
}
beforeEach(() => {
  prev = process.env.CONCORD_MONEY_LIVE;
  delete process.env.CONCORD_MONEY_LIVE;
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

describe("phase3 audit1 D1/D5/D8 treasury", () => {
  it("D1: reversed fee original excluded; allocation cannot drain processor-cost cash", () => {
    row("fee_rev", "FEE", null, "__PLATFORM__", 100, 100, "fee:rev", { role: "fee" });
    row("fee_keep", "FEE", null, "__PLATFORM__", 100, 100, "fee:keep", { role: "fee" });
    assert.equal(executeReversal(db, { originalTxId: "fee_rev", reason: "probe" }).ok, true);
    assert.equal(getBalance(db, "__PLATFORM__").balance, 100);
    const d = distributableFeeProfit(db, { processorCostsCents: 10000 });
    assert.equal(d.grossFeeCents, 10000, "gross is net fees, not reversed+live");
    assert.equal(d.distributableCents, 0);
    const alloc = allocateDistributable(db, {
      actor: ADMIN1, sourceTxId: "alloc:d1", processorCostsCents: 10000, segregatedCashCents: 0,
    });
    assert.equal(alloc.ok, false);
    assert.equal(alloc.error, "no_distributable_profit");
    assert.equal(getBalance(db, "__PLATFORM__").balance, 100, "processor-cost cash retained");
  });

  it("D1: debit-half FEE rows never counted; compensating leg without history netted", () => {
    // Split-batch fee: debit half (payer -> platform, role debit) + credit half.
    row("fee_debit", "FEE", "buyer", "__PLATFORM__", 6, 6, "fee:split", { role: "debit" });
    row("fee_credit", "FEE", null, "__PLATFORM__", 6, 6, "fee:split", { role: "credit" });
    assert.equal(getBalance(db, "__PLATFORM__").balance, 6);
    assert.equal(distributableFeeProfit(db, {}).grossFeeCents, 600);
    // Compensating debit exists but no status-history row (legacy/other
    // writer): netting must still remove it from distributable gross.
    row("fee_comp", "REVERSAL", "__PLATFORM__", null, 6, 6, "reversal:fee_credit",
      { role: "reversal", originalTxId: "fee_credit" });
    assert.equal(getBalance(db, "__PLATFORM__").balance, 0);
    assert.equal(distributableFeeProfit(db, {}).grossFeeCents, 0);
  });

  it("D5: burn requires 3 consecutive past reconciled months; invalid/future/partial refused or stale", () => {
    assert.equal(recordBurnActual(db, { actor: ADMIN1, month: "2026-13", outflowCents: 1, reconciled: true }).error, "invalid_month");
    assert.equal(recordBurnActual(db, { actor: ADMIN1, month: "2026-00", outflowCents: 1, reconciled: true }).error, "invalid_month");
    // Future months are not actuals.
    for (const m of ["2099-01", "2099-02", "2099-03"]) {
      assert.equal(recordBurnActual(db, { actor: ADMIN1, month: m, outflowCents: 90000, reconciled: true }).ok, false, m);
    }
    // Non-consecutive years never form a trailing window.
    for (const m of ["2020-01", "2023-06", "2026-11"]) {
      recordBurnActual(db, { actor: ADMIN1, month: m, outflowCents: 90000, reconciled: true });
    }
    let burn = computeBurn(db, { asOf: "2026-12-26" });
    assert.equal(burn.stale, true);
    assert.equal(burn.burnMonthlyCents, 70000);
    // Consecutive Sep/Oct/Nov 2026 -> actuals; a later UNRECONCILED
    // correction to Nov supersedes the reconciled row (month no longer
    // reconciled) instead of being silently ignored.
    for (const [m, c] of [["2026-09", 90000], ["2026-10", 120000]]) {
      recordBurnActual(db, { actor: ADMIN1, month: m, outflowCents: c, reconciled: true });
    }
    burn = computeBurn(db, { asOf: "2026-12-26" });
    assert.equal(burn.stale, false);
    assert.equal(burn.burnMonthlyCents, 100000); // (90+120+90)/3
    recordBurnActual(db, { actor: ADMIN1, month: "2026-11", outflowCents: 300000, reconciled: false });
    burn = computeBurn(db, { asOf: "2026-12-26" });
    assert.equal(burn.stale, true, "unreconciled correction breaks the reconciled window");
    // Partial current month: with asOf omitted, current month never counts.
    const now = new Date();
    const cur = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
    assert.equal(recordBurnActual(db, { actor: ADMIN1, month: cur, outflowCents: 1, reconciled: true }).ok, false,
      "current (partial) month cannot be recorded as a reconciled actual");
    assert.equal(computeBurn(db, {}).stale, true);
  });

  it("D8: receipt at exactly $1,000 and split disbursements aggregating over threshold", () => {
    const exact = requestDisbursement(db, { actor: ADMIN1, fromAccount: "__OPERATING__", amountCents: 100000, purpose: "hosting", refId: "disb:exact" });
    assert.equal(approveDisbursement(db, { actor: ADMIN2, disbursementId: exact.disbursement.id }).error,
      "receipt_required_at_or_above_threshold");
    assert.equal(approveDisbursement(db, { actor: ADMIN2, disbursementId: exact.disbursement.id, receiptRef: "rcpt:exact" }).ok, true);
    // Split evasion: two $600 requests by same requester same purpose
    // aggregate over $1,000 — second approval needs a receipt.
    const s1 = requestDisbursement(db, { actor: ADMIN1, fromAccount: "__OPERATING__", amountCents: 60000, purpose: "vendor-x", refId: "disb:s1" });
    assert.equal(approveDisbursement(db, { actor: ADMIN2, disbursementId: s1.disbursement.id }).ok, true);
    const s2 = requestDisbursement(db, { actor: ADMIN1, fromAccount: "__OPERATING__", amountCents: 60000, purpose: "vendor-x", refId: "disb:s2" });
    assert.equal(approveDisbursement(db, { actor: ADMIN2, disbursementId: s2.disbursement.id }).error,
      "receipt_required_at_or_above_threshold");
    assert.equal(approveDisbursement(db, { actor: ADMIN2, disbursementId: s2.disbursement.id, receiptRef: "rcpt:vendor-x" }).ok, true);
  });

  it("D8: failed approve/execute attempts are in the immutable audit trail", () => {
    const req = requestDisbursement(db, { actor: ADMIN1, fromAccount: "__OPERATING__", amountCents: 50000, purpose: "hosting", refId: "disb:fail" });
    assert.equal(approveDisbursement(db, { actor: ADMIN1, disbursementId: req.disbursement.id }).error, "two_person_rule");
    assert.equal(approveDisbursement(db, { actor: ADMIN2, disbursementId: req.disbursement.id }).ok, true);
    assert.equal(executeDisbursement(db, { actor: ADMIN2, disbursementId: req.disbursement.id }).error, "money_off");
    const trail = treasuryAuditTrail(db, { entityId: req.disbursement.id });
    assert.ok(trail.some((t) => t.action === "approve_refused" && t.details.error === "two_person_rule"), JSON.stringify(trail));
    assert.ok(trail.some((t) => t.action === "execute_refused" && t.details.error === "money_off"));
  });

  it("D8: idempotent replay with mismatched parameters refused (disbursement + snapshot)", () => {
    const req = requestDisbursement(db, { actor: ADMIN1, fromAccount: "__OPERATING__", amountCents: 50000, purpose: "hosting", refId: "disb:mismatch" });
    assert.equal(req.ok, true);
    const same = requestDisbursement(db, { actor: ADMIN1, fromAccount: "__OPERATING__", amountCents: 50000, purpose: "hosting", refId: "disb:mismatch" });
    assert.equal(same.idempotent, true);
    const diffAmount = requestDisbursement(db, { actor: ADMIN1, fromAccount: "__OPERATING__", amountCents: 99900, purpose: "hosting", refId: "disb:mismatch" });
    assert.equal(diffAmount.ok, false);
    assert.equal(diffAmount.error, "idempotent_param_mismatch");
    const diffAccount = requestDisbursement(db, { actor: ADMIN1, fromAccount: "__TREASURY__", amountCents: 50000, purpose: "hosting", refId: "disb:mismatch" });
    assert.equal(diffAccount.error, "idempotent_param_mismatch");

    const snap = reservePosition(db, { segregatedCashCents: 840000, actor: ADMIN1, recordSnapshotRefId: "snap:1" });
    assert.equal(snap.ok, true);
    assert.ok(snap.snapshotId);
    const replaySame = reservePosition(db, { segregatedCashCents: 840000, actor: ADMIN1, recordSnapshotRefId: "snap:1" });
    assert.equal(replaySame.snapshotId, snap.snapshotId);
    assert.equal(replaySame.reserveMonths, snap.reserveMonths);
    const replayDiff = reservePosition(db, { segregatedCashCents: 0, actor: ADMIN1, recordSnapshotRefId: "snap:1" });
    assert.equal(replayDiff.ok, false);
    assert.equal(replayDiff.error, "idempotent_param_mismatch");
  });
});
