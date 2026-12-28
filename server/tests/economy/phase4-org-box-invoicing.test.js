// Phase 4-1 pin: org/workspace accounts + Concord Box invoicing.
// Governing doc 16 §2.2/§I: $500 install + $1,000 personalized node
// (hardware customer-owned, excluded/pass-through named), $500
// appointment <=4h scoped, optional $200/mo maintenance (2h/mo, bank
// <=4h, <=2 active requests), 50/50 milestones, 90-day defect
// warranty, quote->invoice->pay(test fixture)->reconcile->export SMB
// both modes. No Concord subscription; individuals free; money OFF.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up573 } from "../../migrations/573_commercial_invoicing.js";
import {
  BOX_CATALOG, createOrgAccount, addOrgMember, createBoxQuote,
  createQuote, acceptQuote, createInvoiceFromQuote, getInvoice,
  recordInvoicePayment, reverseInvoicePayment, reconcileInvoice,
  exportOrgRecords, createMaintenanceAgreement, openServiceRequest,
  completeServiceRequest, rolloverMaintenanceMonth, checkWarranty,
} from "../../economy/commercial-invoicing.js";

let db;
beforeEach(() => { db = new Database(":memory:"); up573(db); });
afterEach(() => db.close());

function org(mode = "concord_direct") {
  const r = createOrgAccount(db, { ownerUserId: "owner1", name: "Acme Trades", kind: "business", billingMode: mode });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.org;
}

describe("phase4-1 org + Box invoicing", () => {
  it("org accounts: modes explicit MoR/charge type; individual refused (free always)", () => {
    const direct = org("concord_direct");
    assert.equal(direct.merchantOfRecord, "concord");
    assert.equal(direct.chargeType, "direct");
    const indep = org("independent_stripe");
    assert.equal(indep.merchantOfRecord, "business");
    assert.equal(indep.chargeType, "direct");
    assert.equal(indep.fundsControl, "business");
    const mkt = org("marketplace_connect");
    assert.equal(mkt.chargeType, "destination");
    const ind = createOrgAccount(db, { ownerUserId: "u2", name: "Me", kind: "individual", billingMode: "concord_direct" });
    assert.equal(ind.ok, false);
    assert.equal(ind.error, "individual_free_no_billing_account");
    assert.equal(createOrgAccount(db, { ownerUserId: "u2", name: "X", kind: "business", billingMode: "bogus" }).ok, false);
  });

  it("Box catalog ruled figures; quote total install+node, hardware excluded named", () => {
    assert.equal(BOX_CATALOG.installCents, 50000);
    assert.equal(BOX_CATALOG.personalizedNodeCents, 100000);
    assert.equal(BOX_CATALOG.appointmentCents, 50000);
    assert.equal(BOX_CATALOG.maintenanceMonthlyCents, 20000);
    const o = org();
    const q = createBoxQuote(db, { orgId: o.id, actorId: "owner1", includeInstall: true, includeNode: true });
    assert.equal(q.ok, true, JSON.stringify(q));
    assert.equal(q.quote.totalCents, 150000);
    const hw = q.quote.lines.find((l) => l.kind === "hardware_pass_through");
    assert.ok(hw, "hardware line named");
    assert.equal(hw.amountCents, 0);
    assert.equal(hw.excludedFromTotal, true);
    assert.equal(hw.owner, "customer");
    assert.deepEqual(q.quote.milestones.map((m) => m.amountCents), [75000, 75000]);
    assert.equal(q.quote.terms.warrantyDays, 90);
    assert.equal(q.quote.terms.concordSubscription, false);
  });

  it("appointment <=4h scoped; over-scope and unscoped refused, custom dev quoted separately", () => {
    const o = org();
    const ok = createBoxQuote(db, { orgId: o.id, actorId: "owner1", appointments: [{ scope: "migrate job board", minutes: 240 }] });
    assert.equal(ok.ok, true);
    assert.equal(ok.quote.totalCents, 50000);
    const over = createBoxQuote(db, { orgId: o.id, actorId: "owner1", appointments: [{ scope: "big build", minutes: 241 }] });
    assert.equal(over.ok, false);
    assert.equal(over.error, "appointment_over_scope_quote_separately");
    const unscoped = createBoxQuote(db, { orgId: o.id, actorId: "owner1", appointments: [{ minutes: 60 }] });
    assert.equal(unscoped.ok, false);
  });

  it("no Concord subscription line can be quoted; price-0 line valid", () => {
    const o = org();
    const sub = createQuote(db, { orgId: o.id, actorId: "owner1", kind: "manual",
      lines: [{ kind: "concord_subscription", description: "platform monthly", amountCents: 4900 }] });
    assert.equal(sub.ok, false);
    assert.equal(sub.error, "concord_subscription_not_offered");
    const free = createQuote(db, { orgId: o.id, actorId: "owner1", kind: "manual",
      lines: [{ kind: "service", description: "free onboarding", amountCents: 0 }] });
    assert.equal(free.ok, true);
    assert.equal(free.quote.totalCents, 0);
    const neg = createQuote(db, { orgId: o.id, actorId: "owner1", kind: "manual",
      lines: [{ kind: "service", description: "x", amountCents: -1 }] });
    assert.equal(neg.ok, false);
    const frac = createQuote(db, { orgId: o.id, actorId: "owner1", kind: "manual",
      lines: [{ kind: "service", description: "x", amountCents: 10.5 }] });
    assert.equal(frac.ok, false);
  });

  it("quote->accept->milestone invoices 50/50->test-fixture pay->reconcile->export", () => {
    const o = org();
    const q = createBoxQuote(db, { orgId: o.id, actorId: "owner1", includeInstall: true, includeNode: true, maintenanceMonths: 1 }).quote;
    assert.equal(q.totalCents, 170000);
    // Invoice before acceptance refused.
    assert.equal(createInvoiceFromQuote(db, { quoteId: q.id, actorId: "owner1", milestone: 1 }).ok, false);
    const acc = acceptQuote(db, { quoteId: q.id, actorId: "owner1", installDate: "2026-12-26" });
    assert.equal(acc.ok, true, JSON.stringify(acc));
    assert.equal(acc.quote.status, "accepted");
    assert.ok(acc.maintenanceAgreement, "maintenance agreement created");
    const inv1 = createInvoiceFromQuote(db, { quoteId: q.id, actorId: "owner1", milestone: 1 });
    assert.equal(inv1.ok, true, JSON.stringify(inv1));
    assert.equal(inv1.invoice.totalCents, 85000);
    assert.equal(inv1.invoice.merchantOfRecord, "concord");
    // Duplicate milestone invoice refused (idempotent by quote+milestone).
    assert.equal(createInvoiceFromQuote(db, { quoteId: q.id, actorId: "owner1", milestone: 1 }).error, "milestone_already_invoiced");
    // Real payment while money OFF refused; test fixture shape accepted.
    const live = recordInvoicePayment(db, { invoiceId: inv1.invoice.id, actorId: "owner1", amountCents: 85000, method: "stripe", externalRef: "pi_live_123" });
    assert.equal(live.ok, false);
    assert.equal(live.error, "money_off");
    // Even with the money gate on, Phase 4 wires no live payment path.
    const liveOn = recordInvoicePayment(db, { invoiceId: inv1.invoice.id, actorId: "owner1", amountCents: 85000, method: "stripe", externalRef: "pi_live_456" }, { CONCORD_MONEY_LIVE: "1" });
    assert.equal(liveOn.ok, false);
    assert.equal(liveOn.error, "live_payment_not_wired_phase4");
    const pay = recordInvoicePayment(db, { invoiceId: inv1.invoice.id, actorId: "owner1", amountCents: 85000,
      method: "stripe_test_fixture", externalRef: "pi_test_fixture1", testFixture: true });
    assert.equal(pay.ok, true, JSON.stringify(pay));
    assert.equal(pay.invoice.status, "paid");
    assert.equal(pay.invoice.amountPaidCents, 85000);
    // Duplicate external ref idempotent, no double count.
    const dup = recordInvoicePayment(db, { invoiceId: inv1.invoice.id, actorId: "owner1", amountCents: 85000,
      method: "stripe_test_fixture", externalRef: "pi_test_fixture1", testFixture: true });
    assert.equal(dup.ok, true);
    assert.equal(dup.idempotent, true);
    assert.equal(getInvoice(db, { invoiceId: inv1.invoice.id, actorId: "owner1" }).invoice.amountPaidCents, 85000);
    const rec = reconcileInvoice(db, { invoiceId: inv1.invoice.id, actorId: "owner1" });
    assert.equal(rec.ok, true);
    assert.equal(rec.reconciliation.diffCents, 0);
    assert.equal(rec.reconciliation.status, "reconciled");
    const exp = exportOrgRecords(db, { orgId: o.id, actorId: "owner1" });
    assert.equal(exp.ok, true);
    assert.equal(exp.export.billingMode, "concord_direct");
    assert.equal(exp.export.invoices.length, 1);
    assert.ok(exp.export.csv.includes("85000"));
    assert.ok(!JSON.stringify(exp.export).includes("taxId"));
  });

  it("overpayment refused; reversal is compensating entry, original preserved", () => {
    const o = org();
    const q = createBoxQuote(db, { orgId: o.id, actorId: "owner1", appointments: [{ scope: "setup", minutes: 120 }] }).quote;
    acceptQuote(db, { quoteId: q.id, actorId: "owner1" });
    const inv = createInvoiceFromQuote(db, { quoteId: q.id, actorId: "owner1", milestone: 1 }).invoice;
    assert.equal(inv.totalCents, 25000);
    const over = recordInvoicePayment(db, { invoiceId: inv.id, actorId: "owner1", amountCents: 25001,
      method: "stripe_test_fixture", externalRef: "pi_test_over", testFixture: true });
    assert.equal(over.ok, false);
    assert.equal(over.error, "payment_exceeds_invoice_total");
    const pay = recordInvoicePayment(db, { invoiceId: inv.id, actorId: "owner1", amountCents: 25000,
      method: "stripe_test_fixture", externalRef: "pi_test_a", testFixture: true });
    const rev = reverseInvoicePayment(db, { paymentId: pay.payment.id, actorId: "owner1", reason: "fixture_refund" });
    assert.equal(rev.ok, true, JSON.stringify(rev));
    assert.equal(rev.invoice.amountPaidCents, 0);
    assert.equal(rev.invoice.status, "open");
    const rows = db.prepare("SELECT kind, amount_cents FROM commercial_payments ORDER BY created_at, rowid").all();
    assert.deepEqual(rows.map((r) => r.kind), ["payment", "reversal"]);
    // Double reversal refused.
    assert.equal(reverseInvoicePayment(db, { paymentId: pay.payment.id, actorId: "owner1", reason: "again" }).ok, false);
  });

  it("maintenance: $200/mo, 2h/mo bank<=4h, <=2 active requests, minutes enforced", () => {
    // Audit 2 Q3: agreement binds to a paid maintenance quote; the
    // clock advances period by period (no same-day pre-roll).
    const o = org();
    const q = createQuote(db, { orgId: o.id, actorId: "owner1", lines: [
      { kind: "service", description: "Maintenance service agreement x6 month(s)",
        amountCents: 120000, months: 6 }] }).quote;
    acceptQuote(db, { quoteId: q.id, actorId: "owner1" });
    for (const milestone of [1, 2]) {
      const inv = createInvoiceFromQuote(db, { quoteId: q.id, actorId: "owner1", milestone }).invoice;
      recordInvoicePayment(db, { invoiceId: inv.id, actorId: "owner1", amountCents: inv.totalCents,
        method: "stripe_test_fixture", externalRef: `pi_test_maint6_${milestone}`, testFixture: true });
    }
    const ag = createMaintenanceAgreement(db, { orgId: o.id, actorId: "owner1",
      quoteId: q.id, startPeriod: "2027-01", now: "2027-01-15" });
    assert.equal(ag.ok, true, JSON.stringify(ag));
    assert.equal(ag.agreement.monthlyCents, 20000);
    assert.equal(ag.agreement.includedMinutesPerMonth, 120);
    assert.equal(ag.agreement.bankCapMinutes, 240);
    assert.equal(ag.agreement.maxActiveRequests, 2);
    assert.equal(ag.agreement.isConcordSubscription, false);
    const r1 = openServiceRequest(db, { agreementId: ag.agreement.id, actorId: "owner1", title: "fix sync", now: "2027-01-15" });
    const r2 = openServiceRequest(db, { agreementId: ag.agreement.id, actorId: "owner1", title: "add field", now: "2027-01-15" });
    assert.equal(r1.ok && r2.ok, true);
    const r3 = openServiceRequest(db, { agreementId: ag.agreement.id, actorId: "owner1", title: "third", now: "2027-01-15" });
    assert.equal(r3.ok, false);
    assert.equal(r3.error, "maintenance_active_request_cap");
    const done = completeServiceRequest(db, { requestId: r1.request.id, actorId: "owner1", minutesUsed: 90, now: "2027-01-15" });
    assert.equal(done.ok, true);
    assert.equal(done.agreement.availableMinutes, 30);
    // Rollover banks unused + new month, capped at 4h total; period-bound
    // (Audit 1 P2) and clock-bound (Audit 2 Q3): one sequential elapsed
    // period per rollover, inside the paid term.
    const roll = rolloverMaintenanceMonth(db, { agreementId: ag.agreement.id, actorId: "owner1", periodLabel: "2027-02", now: "2027-02-01" });
    assert.equal(roll.agreement.availableMinutes, 150);
    const roll2 = rolloverMaintenanceMonth(db, { agreementId: ag.agreement.id, actorId: "owner1", periodLabel: "2027-03", now: "2027-03-01" });
    assert.equal(roll2.agreement.availableMinutes, 240);
    const roll3 = rolloverMaintenanceMonth(db, { agreementId: ag.agreement.id, actorId: "owner1", periodLabel: "2027-04", now: "2027-04-01" });
    assert.equal(roll3.agreement.availableMinutes, 240);
    assert.equal(rolloverMaintenanceMonth(db, { agreementId: ag.agreement.id, actorId: "owner1", periodLabel: "2027-04", now: "2027-04-01" }).ok, false);
    // Minutes beyond bank refused, request stays active.
    const tooMuch = completeServiceRequest(db, { requestId: r2.request.id, actorId: "owner1", minutesUsed: 241, now: "2027-04-01" });
    assert.equal(tooMuch.ok, false);
  });

  it("90-day defect warranty window named; outside refused as quote-separately", () => {
    const o = org();
    const q = createBoxQuote(db, { orgId: o.id, actorId: "owner1", includeInstall: true }).quote;
    acceptQuote(db, { quoteId: q.id, actorId: "owner1", installDate: "2026-12-26" });
    const inside = checkWarranty(db, { quoteId: q.id, actorId: "owner1", claimDate: "2027-03-26", defect: true });
    assert.equal(inside.ok, true);
    assert.equal(inside.covered, true);
    assert.equal(inside.warrantyUntil, "2027-03-26");
    const outside = checkWarranty(db, { quoteId: q.id, actorId: "owner1", claimDate: "2027-03-27", defect: true });
    assert.equal(outside.covered, false);
    const notDefect = checkWarranty(db, { quoteId: q.id, actorId: "owner1", claimDate: "2027-01-10", defect: false });
    assert.equal(notDefect.covered, false);
  });

  it("membership enforced: non-member cannot quote/invoice/export; member can", () => {
    const o = org();
    const denied = createBoxQuote(db, { orgId: o.id, actorId: "stranger", includeInstall: true });
    assert.equal(denied.ok, false);
    assert.equal(denied.error, "org_access_denied");
    assert.equal(exportOrgRecords(db, { orgId: o.id, actorId: "stranger" }).ok, false);
    assert.equal(addOrgMember(db, { orgId: o.id, actorId: "stranger", userId: "x", role: "admin" }).ok, false);
    assert.equal(addOrgMember(db, { orgId: o.id, actorId: "owner1", userId: "bookkeeper", role: "viewer" }).ok, true);
    assert.equal(exportOrgRecords(db, { orgId: o.id, actorId: "bookkeeper" }).ok, true);
    // Viewer cannot create quotes.
    assert.equal(createBoxQuote(db, { orgId: o.id, actorId: "bookkeeper", includeInstall: true }).ok, false);
  });

  it("independent-Stripe SMB export shape: business MoR/funds, Concord never owns relationship", () => {
    const o = org("independent_stripe");
    const q = createQuote(db, { orgId: o.id, actorId: "owner1", kind: "manual",
      lines: [{ kind: "service", description: "job", amountCents: 10000 }] }).quote;
    acceptQuote(db, { quoteId: q.id, actorId: "owner1" });
    const inv = createInvoiceFromQuote(db, { quoteId: q.id, actorId: "owner1", milestone: 1 }).invoice;
    assert.equal(inv.merchantOfRecord, "business");
    assert.equal(inv.chargeType, "direct");
    assert.equal(inv.fundsControl, "business");
    const exp = exportOrgRecords(db, { orgId: o.id, actorId: "owner1" });
    assert.equal(exp.export.customerRelationshipOwner, "business");
    assert.equal(exp.export.concordOwnsCustomerRelationship, false);
  });
});
