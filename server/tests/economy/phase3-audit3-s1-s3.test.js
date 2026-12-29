// Phase 3 Audit 3 repass pins — S1 (bounded allocation fail-closed
// while legacy untagged allocation rows exist; all-time counts them),
// S2 (duplicate tax issuance refused across forms, correction exempt
// incl. form-changing), S3 (dashboard allocation attribution for
// contained periods + partial overlap named, allocation replay
// already/cumulative correct).
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up002 } from "../../migrations/002_economy_tables.js";
import { up as up567 } from "../../migrations/567_ledger_refund_type.js";
import { up as up569 } from "../../migrations/569_treasury_ops_status_history.js";
import { up as up570 } from "../../migrations/570_recon_fraud_velocity.js";
import { up as up571 } from "../../migrations/571_tax_center.js";
import { getBalance } from "../../economy/balances.js";
import { allocateDistributable } from "../../economy/treasury-ops.js";
import { economyDashboard } from "../../economy/recon-worker.js";
import { generateTaxDocument, listTaxDocuments } from "../../economy/tax-center.js";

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
    .run(id, type, from, to, amount, net, JSON.stringify(meta), ref);
}
function feeRow(id, amount, created) {
  row(id, "FEE", null, "__PLATFORM__", amount, amount, `fee:${id}`, { role: "fee" }, `'${created}'`);
}
function legacyAlloc(id, sourceTxId, amount, created) {
  db.prepare(`INSERT INTO fee_distributions
    (id, source_tx_id, total_fee, reserves_amount, operating_amount, payroll_amount, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(id, sourceTxId, amount, amount / 2, amount / 4, amount / 4, created);
}
const allocCount = () => db.prepare("SELECT COUNT(*) AS c FROM fee_distributions").get().c;
beforeEach(() => {
  prevMoney = process.env.CONCORD_MONEY_LIVE;
  delete process.env.CONCORD_MONEY_LIVE;
  db = new Database(":memory:");
  up002(db); up567(db); up569(db); up570(db); up571(db);
  db.exec(`CREATE TABLE IF NOT EXISTS fee_distributions (
    id TEXT PRIMARY KEY, source_tx_id TEXT, total_fee REAL,
    reserves_amount REAL, operating_amount REAL, payroll_amount REAL, created_at TEXT)`);
});
afterEach(() => {
  db.close();
  if (prevMoney === undefined) delete process.env.CONCORD_MONEY_LIVE;
  else process.env.CONCORD_MONEY_LIVE = prevMoney;
});

describe("phase3 audit3 S1 legacy untagged allocation fail-closed", () => {
  it("S1: bounded June allocation refused while legacy untagged row exists; all-time counts it", () => {
    feeRow("june", 100, "2026-06-15 00:00:00");
    feeRow("july", 100, "2026-07-15 00:00:00");
    // Pre-R1 untagged allocation $100 recorded 2026-06-20; its period
    // was never recorded and the platform is drained to July's $100.
    legacyAlloc("fd_legacy", "alloc:legacy", 100, "2026-06-20 00:00:00");
    row("legacy_drain", "TRANSFER", "__PLATFORM__", "__TREASURY__", 100, 100,
      "alloc:legacy", { role: "debit" }, "'2026-06-20 00:00:00'");
    assert.equal(getBalance(db, "__PLATFORM__").balance, 100);
    const bounded = allocateDistributable(db, {
      actor: ADMIN, sourceTxId: "alloc:june-new",
      from: "2026-06-01", to: "2026-07-01", processorCostsCents: 0, segregatedCashCents: 0,
    });
    assert.equal(bounded.ok, false, "bounded cap cannot be proven while a legacy untagged row exists");
    assert.equal(bounded.error, "allocation_legacy_untagged_allocations_exist");
    assert.equal(bounded.legacyUntaggedAllocationCount, 1);
    assert.equal(bounded.legacyUntaggedAllocatedCents, 10000);
    assert.equal(getBalance(db, "__PLATFORM__").balance, 100, "July profit not drained");
    assert.equal(allocCount(), 1, "no new allocation row");
    // All-time is the sanctioned route and counts the legacy row:
    // distributable $200 - legacy $100 = $100 remainder, same source
    // id (the refused bounded attempt did not burn it).
    const allTime = allocateDistributable(db, {
      actor: ADMIN, sourceTxId: "alloc:june-new", processorCostsCents: 0, segregatedCashCents: 0,
    });
    assert.equal(allTime.ok, true, JSON.stringify(allTime));
    assert.equal(allTime.alreadyAllocatedCents, 10000);
    assert.equal(allTime.distribution.distributableFeeProfit, 100);
    assert.equal(allTime.cumulativeAllocatedCents, 20000);
    assert.equal(getBalance(db, "__PLATFORM__").balance, 0);
  });

  it("S1: half-bounded periods also fail closed; tagged replay stays idempotent", () => {
    feeRow("june", 100, "2026-06-15 00:00:00");
    const june = { from: "2026-06-01", to: "2026-07-01", processorCostsCents: 0, segregatedCashCents: 0 };
    assert.equal(allocateDistributable(db, { actor: ADMIN, sourceTxId: "alloc:june", ...june }).ok, true);
    legacyAlloc("fd_legacy", "alloc:legacy", 10, "2026-05-20 00:00:00");
    for (const [label, period] of [
      ["from-only", { from: "2026-07-01" }],
      ["to-only", { to: "2026-08-01" }],
      ["bounded", { from: "2026-07-01", to: "2026-08-01" }],
    ]) {
      const r = allocateDistributable(db, {
        actor: ADMIN, sourceTxId: `alloc:${label}`, ...period,
        processorCostsCents: 0, segregatedCashCents: 0,
      });
      assert.equal(r.ok, false, label);
      assert.equal(r.error, "allocation_legacy_untagged_allocations_exist", label);
    }
    assert.equal(allocCount(), 2, "refusals wrote nothing");
    // Replay of the recorded tagged allocation moves no money and
    // stays an idempotent no-op even with a legacy row present.
    const replay = allocateDistributable(db, { actor: ADMIN, sourceTxId: "alloc:june", ...june });
    assert.equal(replay.ok, true, JSON.stringify(replay));
    assert.equal(replay.idempotent, true);
    assert.equal(allocCount(), 2);
  });
});

describe("phase3 audit3 S2 duplicate tax issuance across forms", () => {
  it("S2: same row under 1099-MISC after 1099-NEC refused; form-changing correction exempt", () => {
    const year = new Date().getUTCFullYear();
    row("credit1", "MARKETPLACE_PURCHASE", null, "seller", 94, 94, "sale:1", { role: "credit" });
    row("credit2", "ROYALTY_PAYOUT", "__PLATFORM__", "seller", 10, 10, "roy:1", { role: "royalty" });
    const nec = generateTaxDocument(db, {
      ownerId: "seller", taxYear: year, formType: "1099-NEC",
      ledgerTxIds: ["credit1"], obligation: OBLIGATION,
    });
    assert.equal(nec.ok, true, JSON.stringify(nec));
    assert.equal(nec.document.totals.totalCents, 9400);
    const misc = generateTaxDocument(db, {
      ownerId: "seller", taxYear: year, formType: "1099-MISC",
      ledgerTxIds: ["credit1"], obligation: OBLIGATION,
    });
    assert.equal(misc.ok, false, "one row must not land on both forms");
    assert.equal(misc.error, "duplicate_tax_document_for_ledger_rows");
    assert.equal(misc.existingDocumentId, nec.document.id);
    assert.equal(misc.existingFormType, "1099-NEC");
    assert.deepEqual(misc.overlappingLedgerTxIds, ["credit1"]);
    assert.equal(listTaxDocuments(db, "seller").length, 1);
    // Control: a non-overlapping row still issues under the other form.
    const miscOther = generateTaxDocument(db, {
      ownerId: "seller", taxYear: year, formType: "1099-MISC",
      ledgerTxIds: ["credit2"], obligation: OBLIGATION,
    });
    assert.equal(miscOther.ok, true, JSON.stringify(miscOther));
    // Sanctioned path: correcting the live NEC document into a MISC
    // over the same row is exempt, and marks the original corrected.
    const corr = generateTaxDocument(db, {
      ownerId: "seller", taxYear: year, formType: "1099-MISC",
      ledgerTxIds: ["credit1"], obligation: OBLIGATION,
      correctsDocumentId: nec.document.id, correctionReason: "wrong form",
    });
    assert.equal(corr.ok, true, JSON.stringify(corr));
    const docs = listTaxDocuments(db, "seller");
    assert.equal(docs.find((d) => d.id === nec.document.id).status, "corrected");
    // The live MISC correction now blocks a fresh NEC over the row.
    const necAgain = generateTaxDocument(db, {
      ownerId: "seller", taxYear: year, formType: "1099-NEC",
      ledgerTxIds: ["credit1"], obligation: OBLIGATION,
    });
    assert.equal(necAgain.ok, false);
    assert.equal(necAgain.error, "duplicate_tax_document_for_ledger_rows");
    assert.equal(necAgain.existingDocumentId, corr.document.id);
    assert.equal(necAgain.existingFormType, "1099-MISC");
  });
});

describe("phase3 audit3 S3 dashboard attribution + replay fields", () => {
  it("S3: contained allocation periods attribute; partial overlap named, not silent zero", () => {
    feeRow("june", 100, "2026-06-15 00:00:00");
    feeRow("july", 100, "2026-07-15 00:00:00");
    assert.equal(allocateDistributable(db, {
      actor: ADMIN, sourceTxId: "alloc:june",
      from: "2026-06-01", to: "2026-07-01", processorCostsCents: 0, segregatedCashCents: 0,
    }).ok, true);
    assert.equal(allocateDistributable(db, {
      actor: ADMIN, sourceTxId: "alloc:july",
      from: "2026-07-01", to: "2026-08-01", processorCostsCents: 0, segregatedCashCents: 0,
    }).ok, true);
    const both = economyDashboard(db, {
      actor: ADMIN, processorCostsCents: 0, from: "2026-06-01", to: "2026-08-01",
    });
    assert.equal(both.chain.distributableCents, 20000);
    assert.equal(both.chain.allocationCents, 20000, "both contained allocations attribute");
    assert.equal(both.chain.allocationPartialOverlapCents, 0);
    const june = economyDashboard(db, {
      actor: ADMIN, processorCostsCents: 0, from: "2026-06-01", to: "2026-07-01",
    });
    assert.equal(june.chain.allocationCents, 10000, "exact period still attributes");
    assert.equal(june.chain.allocationPartialOverlapCents, 0, "adjacent July is not an overlap");
    // Partial: June allocation straddles the dashboard start; July is
    // contained. June is named as partial, never silently zeroed.
    const partial = economyDashboard(db, {
      actor: ADMIN, processorCostsCents: 0, from: "2026-06-15", to: "2026-08-01",
    });
    assert.equal(partial.chain.allocationCents, 10000, "contained July only");
    assert.equal(partial.chain.allocationPartialOverlapCents, 10000);
    assert.equal(partial.chain.allocationPartialOverlapCount, 1);
    assert.match(partial.chain.allocationBasis, /partial/);
    const straddle = economyDashboard(db, {
      actor: ADMIN, processorCostsCents: 0, from: "2026-05-01", to: "2026-06-15",
    });
    assert.equal(straddle.chain.allocationCents, 0);
    assert.equal(straddle.chain.allocationPartialOverlapCents, 10000,
      "zero counted allocation still names the partial overlap");
    const allTime = economyDashboard(db, { actor: ADMIN, processorCostsCents: 0 });
    assert.equal(allTime.chain.allocationCents, 20000);
    assert.equal(allTime.chain.allocationPartialOverlapCents, 0);
  });

  it("S3: replay already/cumulative reflect the whole period, not just the recorded row", () => {
    feeRow("a", 60, "2026-06-10 00:00:00");
    const june = { from: "2026-06-01", to: "2026-07-01", processorCostsCents: 0, segregatedCashCents: 0 };
    const first = allocateDistributable(db, { actor: ADMIN, sourceTxId: "alloc:j1", ...june });
    assert.equal(first.ok, true, JSON.stringify(first));
    feeRow("b", 40, "2026-06-20 00:00:00");
    const remainder = allocateDistributable(db, { actor: ADMIN, sourceTxId: "alloc:j2", ...june });
    assert.equal(remainder.ok, true, JSON.stringify(remainder));
    assert.equal(remainder.alreadyAllocatedCents, 6000);
    assert.equal(remainder.cumulativeAllocatedCents, 10000);
    const replayFirst = allocateDistributable(db, { actor: ADMIN, sourceTxId: "alloc:j1", ...june });
    assert.equal(replayFirst.ok, true, JSON.stringify(replayFirst));
    assert.equal(replayFirst.idempotent, true);
    assert.equal(replayFirst.alreadyAllocatedCents, 4000,
      "other recorded allocations for the period, not 0");
    assert.equal(replayFirst.cumulativeAllocatedCents, 10000,
      "true period cumulative, not the recorded $60 alone");
    assert.equal(replayFirst.unallocatedRemainderCents, 0);
    const replayRemainder = allocateDistributable(db, { actor: ADMIN, sourceTxId: "alloc:j2", ...june });
    assert.equal(replayRemainder.alreadyAllocatedCents, 6000);
    assert.equal(replayRemainder.cumulativeAllocatedCents, 10000);
    assert.equal(replayRemainder.unallocatedRemainderCents, 0);
    assert.equal(allocCount(), 2, "replays wrote nothing");
  });
});
