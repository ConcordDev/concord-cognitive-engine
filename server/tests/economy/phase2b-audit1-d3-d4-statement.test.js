// tests/economy/phase2b-audit1-d3-d4-statement.test.js
// Phase 2b Audit 1 D3 + D4 pins.
// D3: creative-rail royalties (refId creative:<purchaseId>,
// sourceTxId <purchaseId>) must link to the sale in statement
// lines/CSV and books; period lines and totals share one basis.
// D4: refunds given/received appear as lines + totals in statement
// and CSV (royalties_cents column too); net payable is reduced by
// refunds given; escrow hold returns are not sale refunds.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up002 } from "../../migrations/002_economy_tables.js";
import { up as up567 } from "../../migrations/567_ledger_refund_type.js";
import { up as up564 } from "../../migrations/564_royalty_engine.js";
import { settleTransaction } from "../../economy/transaction-engine.js";
import { creatorStatement, statementToCsv } from "../../economy/creator-statements.js";
import { projectLedgerEvents } from "../../economy/books-projection.js";

let db, prev, prevMarketplace;
beforeEach(() => {
  prev = process.env.CONCORD_MONEY_LIVE;
  prevMarketplace = process.env.CONCORD_MARKETPLACE_LIVE;
  process.env.CONCORD_MONEY_LIVE = "1";
  process.env.CONCORD_MARKETPLACE_LIVE = "1";
  db = new Database(":memory:");
  up002(db); up567(db); up564(db);
  db.prepare(`INSERT INTO economy_ledger
    (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
    VALUES ('seed1','TOKEN_PURCHASE',NULL,'buyer',1000,0,1000,'complete','{}',datetime('now'),'seed:buyer')`).run();
});
afterEach(() => {
  db.close();
  if (prev === undefined) delete process.env.CONCORD_MONEY_LIVE;
  else process.env.CONCORD_MONEY_LIVE = prev;
  if (prevMarketplace === undefined) delete process.env.CONCORD_MARKETPLACE_LIVE;
  else process.env.CONCORD_MARKETPLACE_LIVE = prevMarketplace;
});

// Exact creative purchaseArtifact shape pre-fix: refId
// creative:<purchaseId>, royalty sourceTxId = <purchaseId>,
// metadata.purchaseId = <purchaseId>.
function creativeSale(purchaseId = "cap1") {
  const r = settleTransaction(db, {
    type: "marketplace", payerId: "buyer", payeeId: "seller", amount: 100,
    refId: `creative:${purchaseId}`,
    royaltyRecipients: [{ recipientId: "aria", contentId: "dtu0", generation: 0 }],
    royaltyRole: "creative_royalty_cascade",
    royaltyRefId: `creative_royalty:${purchaseId}`,
    sourceTxId: purchaseId, contentId: "art1",
    metadata: { artifactId: "art1", purchaseId },
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r;
}

describe("phase2b audit1 D3: creative royalty linkage statement/books", () => {
  it("statement line + CSV royalties link by purchaseId; lines sum to totals", () => {
    creativeSale();
    const st = creatorStatement(db, "seller", {});
    assert.equal(st.totals.royaltiesPaidCents, 2016);
    assert.equal(st.totals.sellerProceedsCents, 7584);
    assert.equal(st.lines.length, 1);
    assert.equal(st.lines[0].royaltiesCents, 2016, "line royalties must link");
    assert.equal(st.lines[0].netProceedsCents, 7584);
    assert.equal(
      st.lines.reduce((s, l) => s + l.netProceedsCents, 0),
      st.totals.sellerProceedsCents);
    const csv = statementToCsv(st);
    assert.match(csv, /royalties_cents/);
    assert.match(csv, /,2016,7584,/);
  });

  it("books sale entry carries 6410 royalty expense for creative shape", () => {
    creativeSale();
    const { entries } = projectLedgerEvents(db, "seller", {});
    const sale = entries.find((e) => e.kind === "sale");
    assert.ok(sale, JSON.stringify(entries));
    const byCode = Object.fromEntries(sale.lines.map((l) => [l.accountCode, l]));
    assert.equal(byCode["6410"]?.debitCents, 2016);
    assert.equal(byCode["1020"].debitCents, 7584);
    assert.equal(byCode["4000"].creditCents, 10000);
  });

  it("period basis: sale in period, allocation dated out — line and total agree", () => {
    creativeSale();
    // Allocation timestamp outside the statement period; the sale
    // (and its royalty expense) belongs to the sale's period.
    db.prepare("UPDATE royalty_allocations SET created_at = '2020-01-01 00:00:00'").run();
    const st = creatorStatement(db, "seller", { from: "2026-01-01", to: "2999-01-01" });
    assert.equal(st.lines.length, 1);
    assert.equal(st.lines[0].royaltiesCents, 2016);
    assert.equal(st.totals.royaltiesPaidCents, 2016);
    assert.equal(st.totals.sellerProceedsCents, 7584);
    assert.equal(st.lines[0].netProceedsCents, st.totals.sellerProceedsCents);
    // Allocation-date activity stated separately, honestly.
    assert.equal(st.totals.royaltiesAllocatedInPeriodCents, 0);
  });
});

describe("phase2b audit1 D4: statement refunds", () => {
  it("sale then $94 refund: refund line+total, net payable reduced, CSV carries both", () => {
    creativeSale();
    // Seller funds the refund from balance (proceeds were 75.84).
    db.prepare(`INSERT INTO economy_ledger
      (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
      VALUES ('seed2','TOKEN_PURCHASE',NULL,'seller',100,0,100,'complete','{}',datetime('now'),'seed:seller')`).run();
    const refund = settleTransaction(db, {
      type: "refund", payerId: "seller", payeeId: "buyer", amount: 94,
      refId: "refund:cap1", originalRefId: "creative:cap1",
    });
    assert.equal(refund.ok, true, JSON.stringify(refund));

    const st = creatorStatement(db, "seller", {});
    assert.equal(st.totals.grossSalesCents, 10000);
    assert.equal(st.totals.sellerProceedsCents, 7584);
    assert.equal(st.totals.refundsGivenCents, 9400);
    assert.equal(st.totals.refundsReceivedCents, 0);
    assert.equal(st.netPayableCents, 7584 - 9400);
    assert.equal(st.refundLines.length, 1);
    assert.equal(st.refundLines[0].direction, "given");
    assert.equal(st.refundLines[0].amountCents, 9400);
    assert.equal(st.refundLines[0].counterpartyId, "buyer");

    const csv = statementToCsv(st);
    assert.match(csv, /refund_given/);
    assert.match(csv, /refunds_given_cents,9400/);
    assert.match(csv, new RegExp(`net_payable_cents,${7584 - 9400}`));

    // Buyer side: refund received stated, not blended into payable.
    const buyer = creatorStatement(db, "buyer", {});
    assert.equal(buyer.totals.refundsReceivedCents, 9400);
    assert.equal(buyer.refundLines[0].direction, "received");
    assert.equal(buyer.netPayableCents, 0);
  });

  it("escrow hold return is not a sale refund", () => {
    const hold = settleTransaction(db, {
      type: "marketplace", phase: "hold", payerId: "buyer", amount: 50,
      refId: "auction_hold:auc9:bid1", metadata: { rail: "auction" },
    });
    assert.equal(hold.ok, true, JSON.stringify(hold));
    const back = settleTransaction(db, {
      type: "marketplace", phase: "hold_refund", payeeId: "buyer", amount: 50,
      refId: "auction_hold_refund:auc9:bid2", metadata: { rail: "auction" },
    });
    assert.equal(back.ok, true, JSON.stringify(back));
    const st = creatorStatement(db, "buyer", {});
    assert.equal(st.totals.refundsReceivedCents, 0);
    assert.equal(st.refundLines.length, 0);
  });
});
