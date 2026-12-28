// Phase 3 Audit 2 repass pins — R1 (cumulative allocation capped at
// period distributable), R2 (tax totals credit/income legs only +
// duplicate issuance refused), R3 (amount-class diffs resolve/supersede
// when the event later validates; malformed metadata_json named diff,
// never a sweep crash), R4 (dashboard invalid processor costs /
// segregated cash refused honest error, incl. route ?processorCostsCents=abc).
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import express from "express";
import { up as up002 } from "../../migrations/002_economy_tables.js";
import { up as up567 } from "../../migrations/567_ledger_refund_type.js";
import { up as up569 } from "../../migrations/569_treasury_ops_status_history.js";
import { up as up570 } from "../../migrations/570_recon_fraud_velocity.js";
import { up as up571 } from "../../migrations/571_tax_center.js";
import { getBalance } from "../../economy/balances.js";
import { allocateDistributable } from "../../economy/treasury-ops.js";
import {
  ingestStripeEvent, runStripeReconciliation, openReconDiffs, economyDashboard,
} from "../../economy/recon-worker.js";
import { generateTaxDocument, correctTaxDocument, listTaxDocuments } from "../../economy/tax-center.js";
import { registerEconomyRoutes } from "../../economy/routes.js";

const ADMIN = { id: "admin1", role: "admin" };
const OBLIGATION = {
  responsibleParty: "concord", arrangement: "concord_pays_creator",
  determinedBy: "counsel_memo_test", basis: "concord_pays_creator",
};
let db, prevMoney;
function row(id, type, from, to, amount, net, ref, meta = {}, created = "datetime('now')") {
  db.prepare(`INSERT INTO economy_ledger
    (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
    VALUES (?,?,?,?,?,0,?,'complete',?,${created},?)`)
    .run(id, type, from, to, amount, net, typeof meta === "string" ? meta : JSON.stringify(meta), ref);
}
const evt = (id, type, object) => ({ id, type, data: { object } });
function freshDb() {
  const d = new Database(":memory:");
  up002(d); up567(d); up569(d); up570(d); up571(d);
  d.exec(`CREATE TABLE IF NOT EXISTS fee_distributions (
    id TEXT PRIMARY KEY, source_tx_id TEXT, total_fee REAL,
    reserves_amount REAL, operating_amount REAL, payroll_amount REAL, created_at TEXT)`);
  return d;
}
beforeEach(() => {
  prevMoney = process.env.CONCORD_MONEY_LIVE;
  delete process.env.CONCORD_MONEY_LIVE;
  db = freshDb();
});
afterEach(() => {
  db.close();
  if (prevMoney === undefined) delete process.env.CONCORD_MONEY_LIVE;
  else process.env.CONCORD_MONEY_LIVE = prevMoney;
});

describe("phase3 audit2 R1 cumulative allocation cap", () => {
  it("R1: new source id same period cannot exceed period distributable; July cash not drained", () => {
    row("fee_june", "FEE", null, "__PLATFORM__", 100, 100, "fee:june", { role: "fee" }, "'2026-06-15 00:00:00'");
    const june = { from: "2026-06-01", to: "2026-07-01", processorCostsCents: 0, segregatedCashCents: 0 };
    const a1 = allocateDistributable(db, { actor: ADMIN, sourceTxId: "alloc:june", ...june });
    assert.equal(a1.ok, true, JSON.stringify(a1));
    assert.equal(a1.distribution.distributableFeeProfit, 100);
    // July fees replenish the platform balance.
    row("fee_july", "FEE", null, "__PLATFORM__", 100, 100, "fee:july", { role: "fee" }, "'2026-07-15 00:00:00'");
    assert.equal(getBalance(db, "__PLATFORM__").balance, 100);
    const again = allocateDistributable(db, { actor: ADMIN, sourceTxId: "alloc:june-again", ...june });
    assert.equal(again.ok, false, "second June allocation must not drain July cash");
    assert.equal(again.error, "allocation_exceeds_period_distributable");
    assert.equal(again.alreadyAllocatedCents, 10000);
    assert.equal(getBalance(db, "__PLATFORM__").balance, 100, "July profit untouched");
    // July period itself allocates its own distributable exactly once.
    const july = allocateDistributable(db, {
      actor: ADMIN, sourceTxId: "alloc:july",
      from: "2026-07-01", to: "2026-08-01", processorCostsCents: 0, segregatedCashCents: 0,
    });
    assert.equal(july.ok, true, JSON.stringify(july));
    assert.equal(july.distribution.distributableFeeProfit, 100);
    assert.equal(getBalance(db, "__PLATFORM__").balance, 0);
    // Dashboard June chain: allocation attributed to its period, not
    // exceeding June distributable.
    const dash = economyDashboard(db, { actor: ADMIN, processorCostsCents: 0, from: "2026-06-01", to: "2026-07-01" });
    assert.equal(dash.chain.distributableCents, 10000);
    assert.equal(dash.chain.allocationCents, 10000);
  });

  it("R1: later fees in same period allocate only the unallocated remainder; replay of remainder idempotent", () => {
    row("fee_a", "FEE", null, "__PLATFORM__", 60, 60, "fee:a", { role: "fee" }, "'2026-06-10 00:00:00'");
    const june = { from: "2026-06-01", to: "2026-07-01", processorCostsCents: 0, segregatedCashCents: 0 };
    assert.equal(allocateDistributable(db, { actor: ADMIN, sourceTxId: "alloc:j1", ...june }).distribution.distributableFeeProfit, 60);
    row("fee_b", "FEE", null, "__PLATFORM__", 40, 40, "fee:b", { role: "fee" }, "'2026-06-20 00:00:00'");
    const second = allocateDistributable(db, { actor: ADMIN, sourceTxId: "alloc:j2", ...june });
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.equal(second.distribution.distributableFeeProfit, 40, "remainder only, cumulative = period distributable");
    const replay = allocateDistributable(db, { actor: ADMIN, sourceTxId: "alloc:j2", ...june });
    assert.equal(replay.ok, true, JSON.stringify(replay));
    assert.equal(replay.idempotent, true);
    assert.equal(replay.distribution.distributableFeeProfit, 40);
    // Overlapping-but-different period and all-time after a period
    // allocation would double-count: refused named.
    const overlap = allocateDistributable(db, {
      actor: ADMIN, sourceTxId: "alloc:overlap",
      from: "2026-06-15", to: "2026-07-15", processorCostsCents: 0, segregatedCashCents: 0,
    });
    assert.equal(overlap.ok, false);
    assert.equal(overlap.error, "allocation_period_overlaps_prior_allocation");
    const allTime = allocateDistributable(db, { actor: ADMIN, sourceTxId: "alloc:all", processorCostsCents: 0, segregatedCashCents: 0 });
    assert.equal(allTime.ok, false);
    assert.equal(allTime.error, "allocation_period_overlaps_prior_allocation");
  });
});

describe("phase3 audit2 R2 tax credit legs + duplicate issuance", () => {
  function seedSale() {
    const year = new Date().getUTCFullYear();
    row("debit1", "MARKETPLACE_PURCHASE", "buyer", "seller", 100, 94, "sale:1", { role: "debit" });
    row("credit1", "MARKETPLACE_PURCHASE", null, "seller", 94, 94, "sale:1", { role: "credit" });
    return year;
  }
  it("R2: debit-linkage leg never totals; both-legs and debit-alone refused, credit alone = 9400", () => {
    const year = seedSale();
    const both = generateTaxDocument(db, {
      ownerId: "seller", taxYear: year, formType: "1099-NEC",
      ledgerTxIds: ["debit1", "credit1"], obligation: OBLIGATION,
    });
    assert.equal(both.ok, false, "18800 double-count must not issue");
    assert.equal(both.error, "ledger_tx_not_income_credit");
    const debitAlone = generateTaxDocument(db, {
      ownerId: "seller", taxYear: year, formType: "1099-NEC",
      ledgerTxIds: ["debit1"], obligation: OBLIGATION,
    });
    assert.equal(debitAlone.ok, false);
    assert.equal(debitAlone.error, "ledger_tx_not_income_credit");
    // Buyer side: a purchase debit is not negative income on a form.
    const buyerDoc = generateTaxDocument(db, {
      ownerId: "buyer", taxYear: year, formType: "1099-NEC",
      ledgerTxIds: ["debit1"], obligation: OBLIGATION,
    });
    assert.equal(buyerDoc.ok, false);
    assert.equal(buyerDoc.error, "ledger_tx_not_income_credit");
    assert.equal(listTaxDocuments(db, "seller").length, 0);
    const ok = generateTaxDocument(db, {
      ownerId: "seller", taxYear: year, formType: "1099-NEC",
      ledgerTxIds: ["credit1"], obligation: OBLIGATION,
    });
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.equal(ok.document.totals.totalCents, 9400);
  });

  it("R2: duplicate issuance over same/overlapping rows refused; correction chain still works", () => {
    const year = seedSale();
    row("credit2", "ROYALTY_PAYOUT", "__PLATFORM__", "seller", 10, 10, "roy:1", { role: "royalty" });
    const gen = generateTaxDocument(db, {
      ownerId: "seller", taxYear: year, formType: "1099-NEC",
      ledgerTxIds: ["credit1"], obligation: OBLIGATION,
    });
    assert.equal(gen.ok, true, JSON.stringify(gen));
    const dup = generateTaxDocument(db, {
      ownerId: "seller", taxYear: year, formType: "1099-NEC",
      ledgerTxIds: ["credit1"], obligation: OBLIGATION,
    });
    assert.equal(dup.ok, false, "same owner/form/year/rows must not issue twice");
    assert.equal(dup.error, "duplicate_tax_document_for_ledger_rows");
    assert.equal(dup.existingDocumentId, gen.document.id);
    const overlap = generateTaxDocument(db, {
      ownerId: "seller", taxYear: year, formType: "1099-NEC",
      ledgerTxIds: ["credit1", "credit2"], obligation: OBLIGATION,
    });
    assert.equal(overlap.ok, false, "overlapping row would double-report credit1");
    assert.equal(listTaxDocuments(db, "seller").length, 1);
    // Non-overlapping rows issue; correction of the live doc over the
    // same rows is the sanctioned path, not a duplicate.
    const other = generateTaxDocument(db, {
      ownerId: "seller", taxYear: year, formType: "1099-NEC",
      ledgerTxIds: ["credit2"], obligation: OBLIGATION,
    });
    assert.equal(other.ok, true, JSON.stringify(other));
    const corr = correctTaxDocument(db, {
      ownerId: "seller", documentId: gen.document.id, reason: "fix",
      ledgerTxIds: ["credit1"], obligation: OBLIGATION,
    });
    assert.equal(corr.ok, true, JSON.stringify(corr));
    const dupAfterCorr = generateTaxDocument(db, {
      ownerId: "seller", taxYear: year, formType: "1099-NEC",
      ledgerTxIds: ["credit1"], obligation: OBLIGATION,
    });
    assert.equal(dupAfterCorr.ok, false, "live correction still covers credit1");
    assert.equal(dupAfterCorr.existingDocumentId, corr.document.id);
  });
});

describe("phase3 audit2 R3 recon diff resolution + malformed metadata", () => {
  it("R3: amount_mismatch diff resolves when the matching leg arrives and sweep validates", () => {
    row("tx50", "TOKEN_PURCHASE", null, "buyer", 50, 50, "stripe_checkout:cs_a", { stripeSessionId: "cs_a" });
    const ev = ingestStripeEvent(db, evt("evt_a", "checkout.session.completed",
      { id: "cs_a", amount_total: 10000, currency: "usd", metadata: { ledgerRefId: "stripe_checkout:cs_a" } }));
    assert.equal(ev.status, "diff");
    assert.ok(openReconDiffs(db).some((d) => d.kind === "amount_mismatch" && d.stripe_event_id === "evt_a"));
    row("tx100", "TOKEN_PURCHASE", null, "buyer", 100, 100, "stripe_checkout:cs_a", { stripeSessionId: "cs_a" });
    const run = runStripeReconciliation(db, { actor: ADMIN });
    assert.equal(run.ok, true);
    assert.ok(!run.diffs.some((d) => d.stripe_event_id === "evt_a"),
      `false-open amount diff must resolve: ${JSON.stringify(run.diffs)}`);
    const stored = db.prepare("SELECT status FROM stripe_recon_events WHERE stripe_event_id = 'evt_a'").get();
    assert.equal(stored.status, "matched");
  });

  it("R3: refund_exceeds diff resolves when gross leg arrives; still-exceeding stays open", () => {
    row("tx50", "TOKEN_PURCHASE", null, "buyer", 50, 50, "stripe_checkout:cs_b", { stripeSessionId: "cs_b" });
    const ev = ingestStripeEvent(db, evt("evt_b", "charge.refunded",
      { id: "ch_b", amount_refunded: 8000, currency: "usd", metadata: { ledgerRefId: "stripe_checkout:cs_b" } }));
    assert.equal(ev.status, "diff");
    assert.ok(openReconDiffs(db).some((d) => d.kind === "refund_exceeds_ledger_amount"));
    let run = runStripeReconciliation(db, { actor: ADMIN });
    assert.ok(run.diffs.some((d) => d.kind === "refund_exceeds_ledger_amount"),
      "still exceeding: diff stays open");
    row("tx100", "TOKEN_PURCHASE", null, "buyer", 100, 100, "stripe_checkout:cs_b", { stripeSessionId: "cs_b" });
    run = runStripeReconciliation(db, { actor: ADMIN });
    assert.ok(!run.diffs.some((d) => d.stripe_event_id === "evt_b"),
      `refund diff must resolve once gross covers it: ${JSON.stringify(run.diffs)}`);
  });

  it("R3: malformed metadata_json is a named diff and never crashes the sweep", () => {
    row("tx_bad", "TOKEN_PURCHASE", null, "buyer", 25, 25, null, "{not json");
    row("tx_null", "TOKEN_PURCHASE", null, "buyer", 25, 25, null, { stripeSessionId: "cs_null" });
    const run = runStripeReconciliation(db, { actor: ADMIN });
    assert.equal(run.ok, true, JSON.stringify(run));
    assert.ok(run.diffs.some((d) => d.kind === "ledger_metadata_malformed" && d.ledger_tx_id === "tx_bad"),
      JSON.stringify(run.diffs));
    assert.ok(run.diffs.some((d) => d.kind === "ledger_stripe_claim_missing_ref" && d.ledger_tx_id === "tx_null"),
      "null-ref claim beside the malformed row still named");
    // Sweep is repeatable (dedupe, no crash, no duplicate diffs).
    const again = runStripeReconciliation(db, { actor: ADMIN });
    assert.equal(again.diffs.filter((d) => d.kind === "ledger_metadata_malformed").length, 1);
  });
});

describe("phase3 audit2 R4 dashboard invalid inputs", () => {
  it("R4: negative/float/NaN processor costs and NaN cash refused, never ok with broken chain", () => {
    row("fee1", "FEE", null, "__PLATFORM__", 100, 100, "fee:1", { role: "fee" });
    for (const bad of [-1, 1.5, NaN, "abc", Infinity]) {
      const dash = economyDashboard(db, { actor: ADMIN, processorCostsCents: bad });
      assert.equal(dash.ok, false, `processorCostsCents=${bad}`);
      assert.equal(dash.error, "invalid_processorCostsCents");
      assert.equal(dash.chain, undefined, "no basis claimed for an uncomputed figure");
    }
    for (const bad of [-5, 2.5, NaN]) {
      const dash = economyDashboard(db, { actor: ADMIN, processorCostsCents: 0, segregatedCashCents: bad });
      assert.equal(dash.ok, false, `segregatedCashCents=${bad}`);
      assert.equal(dash.error, "invalid_segregatedCashCents");
    }
    const badOther = economyDashboard(db, { actor: ADMIN, processorCostsCents: 0, concordBorneRefundsCents: -1 });
    assert.equal(badOther.ok, false);
    // Controls: null costs = honest null chain; valid costs compute.
    const unknown = economyDashboard(db, { actor: ADMIN, processorCostsCents: null });
    assert.equal(unknown.ok, true);
    assert.equal(unknown.chain.distributableCents, null);
    const known = economyDashboard(db, { actor: ADMIN, processorCostsCents: 100, segregatedCashCents: 500 });
    assert.equal(known.ok, true);
    assert.equal(known.chain.contributionCents, 9900);
    assert.equal(known.chain.cashCents, 500);
  });

  describe("R4 route", () => {
    let server, base, rdb;
    before(async () => {
      rdb = freshDb();
      const app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        const u = req.headers["x-test-user"];
        if (u) req.user = { id: String(u), role: String(req.headers["x-test-role"] || "member") };
        next();
      });
      registerEconomyRoutes(app, rdb, { structuredLog: () => {} });
      await new Promise((r) => { server = app.listen(0, "127.0.0.1", r); });
      base = `http://127.0.0.1:${server.address().port}`;
    });
    after(async () => {
      if (server) await new Promise((r) => server.close(r));
      rdb?.close();
    });
    it("R4: GET dashboard ?processorCostsCents=abc refused honest error", async () => {
      const res = await fetch(`${base}/api/economy/admin/dashboard?processorCostsCents=abc`, {
        headers: { "x-test-user": "admin1", "x-test-role": "admin" },
      });
      const body = await res.json();
      assert.equal(body.ok, false, JSON.stringify(body));
      assert.equal(body.error, "invalid_processorCostsCents");
      const okRes = await fetch(`${base}/api/economy/admin/dashboard?processorCostsCents=100`, {
        headers: { "x-test-user": "admin1", "x-test-role": "admin" },
      });
      assert.equal((await okRes.json()).ok, true);
    });
  });
});
