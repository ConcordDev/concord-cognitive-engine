// Phase 3-2 pin: reconciliation worker (ledger<->Stripe test fixtures,
// duplicate/out-of-order events, diffs named), fraud reserve + velocity
// limits, deposit/withdrawal controls (deposit candidate slot only),
// observability dashboard data layer (GMV->gross->contribution->
// distributable->allocation->cash chain), admin-only.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up002 } from "../../migrations/002_economy_tables.js";
import { up as up567 } from "../../migrations/567_ledger_refund_type.js";
import { up as up569 } from "../../migrations/569_treasury_ops_status_history.js";
import { up as up570 } from "../../migrations/570_recon_fraud_velocity.js";
import { getBalance } from "../../economy/balances.js";
import {
  ingestStripeEvent, runStripeReconciliation, openReconDiffs,
  contributeFraudReserve, fraudReserveBalance, checkVelocity,
  evaluateDepositControl, evaluateWithdrawalControl, placeRiskHold,
  economyDashboard,
} from "../../economy/recon-worker.js";

const ADMIN = { id: "admin1", role: "admin" };
let db;
function ledgerRow(id, type, from, to, amount, net, ref, meta = {}) {
  db.prepare(`INSERT INTO economy_ledger
    (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
    VALUES (?,?,?,?,?,0,?,'complete',?,datetime('now'),?)`)
    .run(id, type, from, to, amount, net, JSON.stringify(meta), ref);
}
const evt = (id, type, object) => ({ id, type, created: 1766793600, data: { object } });

beforeEach(() => {
  db = new Database(":memory:");
  up002(db); up567(db); up569(db); up570(db);
  db.exec(`CREATE TABLE IF NOT EXISTS fee_distributions (
    id TEXT PRIMARY KEY, source_tx_id TEXT, total_fee REAL,
    reserves_amount REAL, operating_amount REAL, payroll_amount REAL, created_at TEXT)`);
});
afterEach(() => db.close());

describe("phase3-2 recon + observability", () => {
  it("duplicate Stripe event is idempotent; matched event reconciles", () => {
    ledgerRow("tx1", "TOKEN_PURCHASE", null, "buyer", 100, 100, "stripe_checkout:cs_1", { stripeSessionId: "cs_1" });
    const e = evt("evt_1", "checkout.session.completed", { id: "cs_1", amount_total: 10000, currency: "usd", metadata: { ledgerRefId: "stripe_checkout:cs_1" } });
    const first = ingestStripeEvent(db, e);
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.status, "matched");
    const dup = ingestStripeEvent(db, e);
    assert.equal(dup.status, "duplicate");
    assert.equal(openReconDiffs(db).length, 0);
  });

  it("out-of-order refund parks with named diff, resolves when settlement arrives", () => {
    const refund = evt("evt_r", "charge.refunded", { id: "ch_1", amount_refunded: 10000, currency: "usd", metadata: { ledgerRefId: "stripe_checkout:cs_9", refundOfRefId: "stripe_checkout:cs_9" } });
    const parked = ingestStripeEvent(db, refund);
    assert.equal(parked.status, "parked_out_of_order");
    assert.ok(openReconDiffs(db).some((d) => d.kind === "out_of_order_refund_before_settlement"));
    ledgerRow("tx9", "TOKEN_PURCHASE", null, "buyer", 100, 100, "stripe_checkout:cs_9", {});
    const settle = ingestStripeEvent(db, evt("evt_s", "checkout.session.completed", { id: "cs_9", amount_total: 10000, currency: "usd", metadata: { ledgerRefId: "stripe_checkout:cs_9" } }));
    assert.equal(settle.status, "matched");
    assert.ok(!openReconDiffs(db).some((d) => d.kind === "out_of_order_refund_before_settlement"),
      "parked diff resolves on settlement arrival");
  });

  it("amount mismatch and missing ledger entry are named diffs; sweep finds ledger without Stripe", () => {
    ledgerRow("tx2", "TOKEN_PURCHASE", null, "buyer", 100, 100, "stripe_checkout:cs_2", {});
    const bad = ingestStripeEvent(db, evt("evt_2", "checkout.session.completed", { id: "cs_2", amount_total: 9000, currency: "usd", metadata: { ledgerRefId: "stripe_checkout:cs_2" } }));
    assert.equal(bad.status, "diff");
    assert.ok(openReconDiffs(db).some((d) => d.kind === "amount_mismatch" && d.expected_cents === 10000 && d.actual_cents === 9000));
    const missing = ingestStripeEvent(db, evt("evt_3", "checkout.session.completed", { id: "cs_3", amount_total: 5000, currency: "usd", metadata: { ledgerRefId: "stripe_checkout:cs_3" } }));
    assert.equal(missing.status, "diff");
    assert.ok(openReconDiffs(db).some((d) => d.kind === "missing_ledger_entry"));
    ledgerRow("tx4", "TOKEN_PURCHASE", null, "buyer", 25, 25, "stripe_checkout:cs_4", { stripeSessionId: "cs_4" });
    const run = runStripeReconciliation(db, { actor: ADMIN });
    assert.equal(run.ok, true);
    assert.ok(run.diffs.some((d) => d.kind === "ledger_without_stripe_event" && d.ledger_tx_id === "tx4"));
    // Sweep is idempotent: second run adds no duplicate diff for tx4.
    const again = runStripeReconciliation(db, { actor: ADMIN });
    assert.equal(again.diffs.filter((d) => d.kind === "ledger_without_stripe_event" && d.ledger_tx_id === "tx4").length, 1);
    assert.equal(runStripeReconciliation(db, { actor: { id: "u", role: "user" } }).ok, false);
  });

  it("fraud reserve: contribution bounded by platform balance, idempotent, never creator funds", () => {
    ledgerRow("fee1", "FEE", null, "__PLATFORM__", 1000, 1000, "fee:x", { role: "fee" });
    const c = contributeFraudReserve(db, { actor: ADMIN, amountCents: 10000, sourceTxId: "fraud:2026-12" });
    assert.equal(c.ok, true, JSON.stringify(c));
    assert.equal(fraudReserveBalance(db).balanceCents, 10000);
    assert.equal(contributeFraudReserve(db, { actor: ADMIN, amountCents: 10000, sourceTxId: "fraud:2026-12" }).idempotent, true);
    assert.equal(fraudReserveBalance(db).balanceCents, 10000);
    assert.equal(contributeFraudReserve(db, { actor: ADMIN, amountCents: 99999999, sourceTxId: "fraud:over" }).ok, false);
    assert.equal(contributeFraudReserve(db, { actor: { id: "u", role: "user" }, amountCents: 1, sourceTxId: "fraud:u" }).ok, false);
  });

  it("velocity limits + deposit candidate slot + withdrawal controls + risk hold", () => {
    // Deposit: candidate quoted, never settled at, labelled.
    const dep = evaluateDepositControl(db, { userId: "buyer", amountCents: 10000, method: "card" });
    assert.equal(dep.candidate.status, "candidate_not_approved");
    assert.equal(dep.candidate.settleAtCandidate, false);
    assert.equal(dep.candidate.feeCents, 380); // 3.5% + $0.30 candidate arithmetic
    assert.match(dep.basis, /candidate/);
    // Velocity: seed withdrawals near limit.
    for (let i = 0; i < 5; i++) {
      db.prepare(`INSERT INTO economy_withdrawals (id,user_id,amount,fee,net,status,created_at)
        VALUES (?,?,?,?,?,'complete',datetime('now'))`).run(`wd${i}`, "seller", 100, 1, 99);
    }
    const v = checkVelocity(db, { userId: "seller", action: "withdrawal", amountCents: 10000 });
    assert.equal(v.ok, false);
    assert.equal(v.error, "velocity_limit_exceeded");
    const wd = evaluateWithdrawalControl(db, { userId: "seller", amountCents: 10000 });
    assert.equal(wd.ok, false);
    // Below $5 minimum refused by ruled policy.
    assert.equal(evaluateWithdrawalControl(db, { userId: "fresh", amountCents: 499 }).error, "below_minimum");
    // Risk hold blocks withdrawal, admin-only placement.
    assert.equal(placeRiskHold(db, { actor: { id: "u", role: "user" }, userId: "fresh", reason: "x" }).ok, false);
    assert.equal(placeRiskHold(db, { actor: ADMIN, userId: "fresh", reason: "chargeback_review" }).ok, true);
    assert.equal(evaluateWithdrawalControl(db, { userId: "fresh", amountCents: 10000 }).error, "risk_hold");
  });

  it("dashboard: admin-only, GMV->gross->contribution->distributable->allocation->cash chain, honest empty", () => {
    assert.equal(economyDashboard(db, { actor: { id: "u", role: "user" } }).ok, false);
    const empty = economyDashboard(db, { actor: ADMIN });
    assert.equal(empty.ok, true);
    assert.equal(empty.chain.gmvCents, 0);
    assert.equal(empty.chain.cashCents, null); // no segregated snapshot: honest null, not invented
    assert.match(empty.chain.cashBasis, /not_configured|no_segregated/);
    // $100 sale: debit half + seller credit 94 + fee 6; refund 10.
    ledgerRow("sale_debit", "MARKETPLACE_PURCHASE", "buyer", "seller", 100, 94, "sale:1", { role: "debit" });
    ledgerRow("sale_credit", "MARKETPLACE_PURCHASE", null, "seller", 94, 94, "sale:1", { role: "credit" });
    ledgerRow("sale_fee", "FEE", null, "__PLATFORM__", 6, 6, "sale:1", { role: "fee" });
    ledgerRow("seed", "TOKEN_PURCHASE", null, "buyer", 100, 100, "seed:buyer", {});
    db.prepare(`INSERT INTO fee_distributions VALUES ('fd1','alloc:1',6,3,1.5,1.5,datetime('now'))`).run();
    const dash = economyDashboard(db, { actor: ADMIN, processorCostsCents: 100, segregatedCashCents: 50000 });
    assert.equal(dash.chain.gmvCents, 10000);
    assert.equal(dash.chain.grossFeeRevenueCents, 600);
    assert.equal(dash.chain.contributionCents, 500);
    assert.equal(dash.chain.distributableCents, 500);
    assert.equal(dash.chain.allocationCents, 600);
    assert.equal(dash.chain.cashCents, 50000);
    assert.equal(dash.creatorProceedsCents, 9400);
    assert.ok(dash.creatorLiabilitiesCents >= 9400);
    assert.equal(dash.refundsCents, 0);
    assert.equal(typeof dash.reconDiffs.open, "number");
    assert.equal(dash.policyVersion, "economy-policy-2026-12-26-v1");
    // getBalance sanity: seller holds proceeds (liability, not reserve).
    assert.equal(getBalance(db, "seller").balance, 94);
  });
});
