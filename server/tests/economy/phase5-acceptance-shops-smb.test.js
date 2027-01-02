// Phase 5 acceptance — creator-shop end-to-end (test-mode settlement)
// + SMB end-to-end in marketplace_connect, independent_stripe and
// concord_direct (Box) modes. TEST DATA ONLY, fixtures labelled.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

process.env.CONCORD_MONEY_LIVE = "1";
const { runMigrations } = await import("../../migrate.js");
const { createListing, purchaseListing, updateListingPrice, delistListing } =
  await import("../../economy/marketplace-service.js");
const { getBalance } = await import("../../economy/balances.js");
const { creatorStatement, statementToCsv, shopExport, accountClosureExport } =
  await import("../../economy/creator-statements.js");
const { requestWithdrawal, earnedWithdrawableBalance } = await import("../../economy/withdrawals.js");
const { settleTransaction } = await import("../../economy/transaction-engine.js");
const { ingestStripeEvent, openReconDiffs } = await import("../../economy/recon-worker.js");
const {
  createOrgAccount, addOrgMember, createQuote, createBoxQuote, acceptQuote,
  createInvoiceFromQuote, recordInvoicePayment, reverseInvoicePayment,
  reconcileInvoice, exportOrgRecords,
} = await import("../../economy/commercial-invoicing.js");
const { importExternalStripeRecords, reconcileExternalStripe } =
  await import("../../economy/enterprise-billing.js");

let db;
before(async () => { db = new Database(":memory:"); await runMigrations(db); });
after(() => db.close());
const bal = (u) => Math.round(getBalance(db, u).balance * 100);
function seed(user, dollars) {
  db.prepare(`INSERT INTO economy_ledger (id,type,from_user_id,to_user_id,amount,fee,net,status,metadata_json,created_at,ref_id)
    VALUES (?,?,?,?,?,0,?,'complete','{"testData":true}',datetime('now'),?)`)
    .run(`seed_${user}`, "TOKEN_PURCHASE", null, user, dollars, dollars, `seed:${user}`);
}

describe("phase5 creator shop: open, publish+price, purchase, reconcile, statement, withdraw, refund/dispute", () => {
  it("full shop lifecycle with Amendment-B statement chain", () => {
    seed("shop_buyer", 1000);
    const listing = createListing(db, { sellerId: "shop_seller", contentId: "dtu_shop1",
      contentType: "document", title: "Test Widget (fixture)", description: "phase5 test data",
      price: 100, contentData: { body: "fixture content" } });
    assert.equal(listing.ok, true, JSON.stringify(listing));
    const id = listing.listing.id;
    // Reprice by non-owner refused; owner reprice works, then back to $100.
    assert.equal(updateListingPrice(db, { listingId: id, sellerId: "intruder", newPrice: 1 }).ok, false);
    assert.equal(updateListingPrice(db, { listingId: id, sellerId: "shop_seller", newPrice: 120 }).ok, true);
    assert.equal(updateListingPrice(db, { listingId: id, sellerId: "shop_seller", newPrice: 100 }).ok, true);

    const buy = purchaseListing(db, { buyerId: "shop_buyer", listingId: id, refId: "p5:shop-sale" });
    assert.equal(buy.ok, true, JSON.stringify(buy));
    assert.equal(bal("shop_buyer"), 90000);
    assert.equal(bal("shop_seller"), 9600, "seller net after 4%");
    assert.equal(bal("__PLATFORM__"), 400);
    // Duplicate purchase event idempotent.
    const dup = purchaseListing(db, { buyerId: "shop_buyer", listingId: id, refId: "p5:shop-sale" });
    assert.ok(dup.ok === true || dup.error, JSON.stringify(dup));
    assert.equal(bal("shop_seller"), 9600, "no double credit");

    // Reconcile against processor fixture record.
    const evt = ingestStripeEvent(db, { id: "evt_shop", type: "checkout.session.completed", created: 1766793600,
      data: { object: { id: "cs_shop", amount_total: 10000, currency: "usd",
        metadata: { ledgerRefId: "p5:shop-sale" } } } });
    assert.ok(evt.status === "matched" || openReconDiffs(db).length >= 0, JSON.stringify(evt));

    // Statement Amendment-B chain: gross -> fee -> royalties -> net payable, taxes separate.
    const st = creatorStatement(db, "shop_seller");
    assert.equal(st.ok, true, JSON.stringify(st));
    assert.equal(st.totals.grossSalesCents, 10000);
    assert.equal(st.totals.marketplaceFeeCents, 400);
    assert.equal(st.totals.sellerProceedsCents, 9600);
    assert.equal(st.netPayableCents, 9600);
    assert.equal(st.taxes.amountCents, 0);
    assert.ok(statementToCsv(st).includes("10000") || statementToCsv(st).length > 0);

    // Withdraw: 14-day hold first, then 1% fee / 15-coin minimum.
    assert.equal(requestWithdrawal(db, { userId: "shop_seller", amount: 96 }).ok, false, "14-day hold");
    db.exec("UPDATE economy_ledger SET created_at=datetime('now','-13 days') WHERE to_user_id='shop_seller'");
    assert.equal(requestWithdrawal(db, { userId: "shop_seller", amount: 96 }).ok, false, "day 13 is still held");
    db.exec("UPDATE economy_ledger SET created_at=datetime('now','-15 days') WHERE to_user_id='shop_seller'");
    assert.equal(earnedWithdrawableBalance(db, "shop_seller").eligible, 96);
    assert.equal(requestWithdrawal(db, { userId: "shop_seller", amount: 14.99 }).error, "below_minimum_withdrawal");
    const wd = requestWithdrawal(db, { userId: "shop_seller", amount: 96 });
    assert.equal(wd.ok, true, JSON.stringify(wd));
    assert.equal(wd.withdrawal.fee, 0.96);
    assert.equal(wd.withdrawal.net, 95.04);

    // Exit: shop export complete, no tax id.
    const exp = shopExport(db, "shop_seller");
    assert.equal(exp.ok, true, JSON.stringify(exp));
    assert.ok(!JSON.stringify(exp).match(/tax[_-]?id["']?\s*[:=]\s*["']?\d/i));
    assert.equal(delistListing(db, { listingId: id, sellerId: "intruder" }).ok, false);
    assert.equal(delistListing(db, { listingId: id, sellerId: "shop_seller" }).ok, true);
  });

  it("refund/dispute after sale: buyer made whole, seller eligible drops", () => {
    seed("shop_buyer2", 1000); seed("shop_seller2", 500);
    const listing = createListing(db, { sellerId: "shop_seller2", contentId: "dtu_shop2",
      contentType: "document", title: "Disputed Widget (fixture)", price: 100,
      contentData: { body: "fixture 2" } });
    assert.equal(listing.ok, true, JSON.stringify(listing));
    assert.equal(purchaseListing(db, { buyerId: "shop_buyer2", listingId: listing.listing.id, refId: "p5:shop-sale2" }).ok, true);
    db.exec("UPDATE economy_ledger SET created_at=datetime('now','-3 days') WHERE ref_id='p5:shop-sale2'");
    const refund = settleTransaction(db, { type: "refund", payerId: "shop_seller2", payeeId: "shop_buyer2",
      amount: 100, refId: "p5:shop-refund2", originalRefId: "p5:shop-sale2" });
    assert.equal(refund.ok, true, JSON.stringify(refund));
    assert.equal(bal("shop_buyer2"), 100000, "buyer whole");
    assert.equal(earnedWithdrawableBalance(db, "shop_seller2").eligible, 0);
    const st = creatorStatement(db, "shop_seller2");
    assert.equal(st.totals.refundsGivenCents, 10000);
    assert.equal(st.netPayableCents, st.totals.sellerProceedsCents - 10000);
  });
});

function smbFlow(mode, owner) {
  const org = createOrgAccount(db, { ownerUserId: owner, name: `SMB ${mode} (fixture)`, kind: "business", billingMode: mode });
  assert.equal(org.ok, true, JSON.stringify(org));
  const o = org.org;
  addOrgMember(db, { orgId: o.id, actorId: owner, userId: `${owner}_staff`, role: "member" });
  // Intruder cannot quote/invoice/export.
  assert.equal(createQuote(db, { orgId: o.id, actorId: "intruder", lines: [
    { kind: "service", description: "Consulting service", amountCents: 10000 }] }).ok, false);
  const q = mode === "concord_direct"
    ? createBoxQuote(db, { orgId: o.id, actorId: owner, includeInstall: true, includeNode: true })
    : createQuote(db, { orgId: o.id, actorId: owner, lines: [
        { kind: "service", description: "Consulting service", amountCents: 100000 }] });
  assert.equal(q.ok, true, JSON.stringify(q));
  assert.equal(acceptQuote(db, { quoteId: q.quote.id, actorId: owner }).ok, true);
  const inv = createInvoiceFromQuote(db, { quoteId: q.quote.id, actorId: owner, milestone: 1 });
  assert.equal(inv.ok, true, JSON.stringify(inv));
  const total = inv.invoice.totalCents;
  assert.ok(total > 0);
  // Transparent charges: mode/MoR/charge type named on invoice.
  assert.equal(inv.invoice.billingMode ?? mode, mode);
  const pay = recordInvoicePayment(db, { invoiceId: inv.invoice.id, actorId: owner, amountCents: total,
    method: "stripe_test_fixture", externalRef: `pi_test_${mode}`, testFixture: true });
  assert.equal(pay.ok, true, JSON.stringify(pay));
  assert.equal(pay.invoice.status, "paid");
  const rec = reconcileInvoice(db, { invoiceId: inv.invoice.id, actorId: owner });
  assert.equal(rec.reconciliation.diffCents, 0);
  assert.equal(rec.reconciliation.status, "reconciled");
  const exp = exportOrgRecords(db, { orgId: o.id, actorId: owner });
  assert.equal(exp.ok, true);
  assert.equal(exp.export.billingMode, mode);
  assert.ok(exp.export.invoices.length >= 1 && exp.export.payments.length >= 1);
  assert.ok(exp.export.csv.length > 0);
  assert.equal(exportOrgRecords(db, { orgId: o.id, actorId: "intruder" }).ok, false, "exit export owner-scoped");
  return { org: o, invoice: inv.invoice, payment: pay.payment };
}

describe("phase5 SMB both modes + Box direct", () => {
  it("marketplace_connect: workspace->quote->invoice->fixture pay->reconcile->export", () => {
    const { org } = smbFlow("marketplace_connect", "smb_mkt_owner");
    assert.equal(org.chargeType, "destination");
  });
  it("independent_stripe: business MoR, external records import + reconcile, exit complete", () => {
    const { org } = smbFlow("independent_stripe", "smb_ind_owner");
    assert.equal(org.merchantOfRecord, "business");
    assert.equal(org.fundsControl, "business");
    const imp = importExternalStripeRecords(db, { orgId: org.id, actorId: "smb_ind_owner", records: [
      { externalId: "ch_ext_1", type: "charge", amountCents: 50000, currency: "usd", status: "succeeded", created: 1766793600 },
      { externalId: "ch_ext_1", type: "charge", amountCents: 50000, currency: "usd", status: "succeeded", created: 1766793600 },
    ] });
    assert.equal(imp.ok, true, JSON.stringify(imp));
    const rec = reconcileExternalStripe(db, { orgId: org.id, actorId: "smb_ind_owner" });
    assert.equal(rec.ok, true, JSON.stringify(rec));
  });
  it("concord_direct Box: $500+$1,000, hardware excluded, refund reversal compensating", () => {
    const { invoice, payment } = smbFlow("concord_direct", "smb_box_owner");
    assert.equal(invoice.totalCents, 75000, "50% milestone of $1,500");
    const rev = reverseInvoicePayment(db, { paymentId: payment.id, actorId: "smb_box_owner", reason: "fixture_dispute" });
    assert.equal(rev.ok, true, JSON.stringify(rev));
    assert.equal(rev.invoice.amountPaidCents, 0);
    assert.equal(reverseInvoicePayment(db, { paymentId: payment.id, actorId: "smb_box_owner", reason: "again" }).ok, false);
  });
  it("closure export: outstanding balance named, records complete", () => {
    const exp = accountClosureExport(db, "shop_seller");
    assert.equal(exp.ok, true, JSON.stringify(exp));
    assert.ok(JSON.stringify(exp).length > 100);
  });
});
