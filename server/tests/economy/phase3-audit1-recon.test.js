// Phase 3 Audit 1 repass pins — D2 (dashboard honest chain),
// D3 (recon match validation + sweep resolution + null-ref named),
// D8 fraud-reserve replay mismatch.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up002 } from "../../migrations/002_economy_tables.js";
import { up as up567 } from "../../migrations/567_ledger_refund_type.js";
import { up as up569 } from "../../migrations/569_treasury_ops_status_history.js";
import { up as up570 } from "../../migrations/570_recon_fraud_velocity.js";
import { executeReversal } from "../../economy/transfer.js";
import {
  ingestStripeEvent, runStripeReconciliation, openReconDiffs,
  contributeFraudReserve, economyDashboard,
} from "../../economy/recon-worker.js";

const ADMIN = { id: "admin1", role: "admin" };
let db;
function row(id, type, from, to, amount, net, ref, meta = {}, created = "datetime('now')") {
  db.prepare(`INSERT INTO economy_ledger
    (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
    VALUES (?,?,?,?,?,0,?,'complete',?,${created},?)`)
    .run(id, type, from, to, amount, net, JSON.stringify(meta), ref);
}
const evt = (id, type, object) => ({ id, type, data: { object } });
beforeEach(() => {
  db = new Database(":memory:");
  up002(db); up567(db); up569(db); up570(db);
  db.exec(`CREATE TABLE IF NOT EXISTS fee_distributions (
    id TEXT PRIMARY KEY, source_tx_id TEXT, total_fee REAL,
    reserves_amount REAL, operating_amount REAL, payroll_amount REAL, created_at TEXT)`);
});
afterEach(() => db.close());

describe("phase3 audit1 D2/D3/D8 recon", () => {
  it("D2: unknown processor costs -> distributable honestly null, not silently zero-cost", () => {
    row("fee1", "FEE", null, "__PLATFORM__", 6, 6, "sale:1", { role: "fee" });
    const dash = economyDashboard(db, { actor: ADMIN, processorCostsCents: null });
    assert.equal(dash.chain.grossFeeRevenueCents, 600);
    assert.equal(dash.chain.contributionCents, null);
    assert.equal(dash.chain.distributableCents, null);
    assert.match(dash.chain.distributableBasis, /processor_costs_not_supplied/);
    const known = economyDashboard(db, { actor: ADMIN, processorCostsCents: 100 });
    assert.equal(known.chain.distributableCents, 500);
  });

  it("D2: allocation is period-scoped; GMV/proceeds reversal-aware", () => {
    row("sale_debit", "MARKETPLACE_PURCHASE", "buyer", "seller", 100, 94, "sale:1", { role: "debit" });
    row("sale_credit", "MARKETPLACE_PURCHASE", null, "seller", 94, 94, "sale:1", { role: "credit" });
    row("sale_fee", "FEE", null, "__PLATFORM__", 6, 6, "sale:1", { role: "fee" });
    db.prepare(`INSERT INTO fee_distributions VALUES ('fd_old','alloc:2020',500,250,125,125,'2020-06-01 00:00:00')`).run();
    db.prepare(`INSERT INTO fee_distributions VALUES ('fd_new','alloc:2026',6,3,1.5,1.5,datetime('now'))`).run();
    const year = new Date().getUTCFullYear();
    const dash = economyDashboard(db, {
      actor: ADMIN, processorCostsCents: 0,
      from: `${year}-01-01`, to: `${year + 1}-01-01`,
    });
    assert.equal(dash.chain.allocationCents, 600, "2020 allocation outside period");
    assert.equal(dash.chain.gmvCents, 10000);
    assert.equal(dash.creatorProceedsCents, 9400);
    // Reverse the seller credit: sale unwound — GMV and proceeds drop.
    assert.equal(executeReversal(db, { originalTxId: "sale_credit", reason: "probe" }).ok, true);
    const after = economyDashboard(db, { actor: ADMIN, processorCostsCents: 0 });
    assert.equal(after.creatorProceedsCents, 0);
    assert.equal(after.chain.gmvCents, 0);
    assert.equal(after.chain.grossFeeRevenueCents, 600, "fee leg itself not reversed");
  });

  it("D3: refund amount bound, amount-less and unknown-type events never match", () => {
    row("tx1", "TOKEN_PURCHASE", null, "buyer", 100, 100, "stripe_checkout:cs_1", { stripeSessionId: "cs_1" });
    const bigRefund = ingestStripeEvent(db, evt("evt_big", "charge.refunded",
      { id: "ch_1", amount_refunded: 100000, currency: "usd", metadata: { ledgerRefId: "stripe_checkout:cs_1" } }));
    assert.equal(bigRefund.status, "diff");
    assert.ok(openReconDiffs(db).some((d) => d.kind === "refund_exceeds_ledger_amount" && d.actual_cents === 100000));
    const noAmount = ingestStripeEvent(db, evt("evt_none", "checkout.session.completed",
      { id: "cs_1", currency: "usd", metadata: { ledgerRefId: "stripe_checkout:cs_1" } }));
    assert.equal(noAmount.status, "diff");
    assert.ok(openReconDiffs(db).some((d) => d.kind === "missing_event_amount"));
    const canceled = ingestStripeEvent(db, evt("evt_cancel", "payment_intent.canceled",
      { id: "pi_1", amount: 10000, currency: "usd", metadata: { ledgerRefId: "stripe_checkout:cs_1" } }));
    assert.equal(canceled.status, "diff");
    assert.ok(openReconDiffs(db).some((d) => d.kind === "unsupported_event_type"));
    // Control: a bounded partial refund and an exact settlement match.
    const partial = ingestStripeEvent(db, evt("evt_part", "charge.refunded",
      { id: "ch_2", amount_refunded: 4000, currency: "usd", metadata: { ledgerRefId: "stripe_checkout:cs_1" } }));
    assert.equal(partial.status, "matched");
    const settle = ingestStripeEvent(db, evt("evt_ok", "checkout.session.completed",
      { id: "cs_1", amount_total: 10000, currency: "usd", metadata: { ledgerRefId: "stripe_checkout:cs_1" } }));
    assert.equal(settle.status, "matched");
  });

  it("D3: sweep resolves parked refund + ledger-without-event when missing side arrives; null-ref named", () => {
    const parked = ingestStripeEvent(db, evt("evt_r", "charge.refunded",
      { id: "ch_9", amount_refunded: 10000, currency: "usd", metadata: { ledgerRefId: "stripe_checkout:cs_9" } }));
    assert.equal(parked.status, "parked_out_of_order");
    // Ledger row arrives WITHOUT a matched settlement event: sweep alone resolves.
    row("tx9", "TOKEN_PURCHASE", null, "buyer", 100, 100, "stripe_checkout:cs_9", { stripeSessionId: "cs_9" });
    let run = runStripeReconciliation(db, { actor: ADMIN });
    assert.ok(!run.diffs.some((d) => d.kind === "out_of_order_refund_before_settlement"),
      "parked diff resolved by sweep once ledger row exists");
    // ...but the ledger row itself has no matched settlement event yet.
    assert.ok(run.diffs.some((d) => d.kind === "ledger_without_stripe_event" && d.ledger_tx_id === "tx9"));
    const settle = ingestStripeEvent(db, evt("evt_s", "checkout.session.completed",
      { id: "cs_9", amount_total: 10000, currency: "usd", metadata: { ledgerRefId: "stripe_checkout:cs_9" } }));
    assert.equal(settle.status, "matched");
    run = runStripeReconciliation(db, { actor: ADMIN });
    assert.ok(!run.diffs.some((d) => d.kind === "ledger_without_stripe_event" && d.ledger_tx_id === "tx9"),
      "ledger_without_stripe_event resolves once matched event exists");
    // Stripe-claimed row with null ref_id is named, never silently skipped.
    row("tx_null", "TOKEN_PURCHASE", null, "buyer", 25, 25, null, { stripeSessionId: "cs_null" });
    run = runStripeReconciliation(db, { actor: ADMIN });
    assert.ok(run.diffs.some((d) => d.kind === "ledger_stripe_claim_missing_ref" && d.ledger_tx_id === "tx_null"));
  });

  it("D8: fraud-reserve replay with different amount refused", () => {
    row("fee1", "FEE", null, "__PLATFORM__", 1000, 1000, "fee:x", { role: "fee" });
    assert.equal(contributeFraudReserve(db, { actor: ADMIN, amountCents: 10000, sourceTxId: "fraud:1" }).ok, true);
    assert.equal(contributeFraudReserve(db, { actor: ADMIN, amountCents: 10000, sourceTxId: "fraud:1" }).idempotent, true);
    const mismatch = contributeFraudReserve(db, { actor: ADMIN, amountCents: 20000, sourceTxId: "fraud:1" });
    assert.equal(mismatch.ok, false);
    assert.equal(mismatch.error, "idempotent_param_mismatch");
  });
});
