// Phase 4 Audit 2 repass pins Q1-Q5. Each pin fails at 5b38300e7
// (plain subscription/hardware relabels, tax-ID shapes + unswept
// fields + legacy export, unpaid standalone maintenance term +
// renewal blocked, compute omission/routing replay, external
// missing-currency default + uncapped enterprise amounts).
// Money OFF throughout; test-fixture shapes only.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up573 } from "../../migrations/573_commercial_invoicing.js";
import { up as up574 } from "../../migrations/574_enterprise_billing.js";
import { up as up575 } from "../../migrations/575_compute_metering.js";
import {
  createOrgAccount, createQuote, createBoxQuote, acceptQuote,
  createInvoiceFromQuote, recordInvoicePayment, getInvoice,
  createMaintenanceAgreement, openServiceRequest,
  completeServiceRequest, rolloverMaintenanceMonth, exportOrgRecords,
} from "../../economy/commercial-invoicing.js";
import {
  createEnterpriseContract, invoiceEnterpriseContract, registerJurisdiction,
  registerExemption, listTaxRegister, importExternalStripeRecords,
  reconcileExternalStripe, buildStripeBillingShape,
} from "../../economy/enterprise-billing.js";
import {
  authorizeCompute, recordComputeUsage, computeMeter, invoiceComputeUsage,
} from "../../economy/compute-metering.js";

let db;
beforeEach(() => { db = new Database(":memory:"); up573(db); up574(db); up575(db); });
afterEach(() => db.close());

function org(mode = "concord_direct", name = "Acme") {
  const r = createOrgAccount(db, { ownerUserId: "owner1", name, kind: "business", billingMode: mode });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.org;
}

// Paid maintenance scope: manual maintenance-agreement quote, accepted,
// both milestones invoiced + paid with the test fixture. Term/start are
// derived from this paid scope, never caller-chosen free.
let paySeq = 0;
function paidMaintenanceQuote(o, months) {
  const q = createQuote(db, { orgId: o.id, actorId: "owner1", kind: "manual", lines: [
    { kind: "service", description: `Maintenance service agreement x${months} month(s)`,
      amountCents: 20000 * months, months },
  ] });
  assert.equal(q.ok, true, JSON.stringify(q));
  acceptQuote(db, { quoteId: q.quote.id, actorId: "owner1" });
  for (const milestone of [1, 2]) {
    const inv = createInvoiceFromQuote(db, { quoteId: q.quote.id, actorId: "owner1", milestone }).invoice;
    const pay = recordInvoicePayment(db, { invoiceId: inv.id, actorId: "owner1",
      amountCents: inv.totalCents, method: "stripe_test_fixture",
      externalRef: `pi_test_maint_${++paySeq}`, testFixture: true });
    assert.equal(pay.ok, true, JSON.stringify(pay));
  }
  return q.quote;
}
function spend(agreementId, title, minutes, now) {
  const r = openServiceRequest(db, { agreementId, actorId: "owner1", title, now });
  assert.equal(r.ok, true, JSON.stringify(r));
  return completeServiceRequest(db, { requestId: r.request.id, actorId: "owner1", minutesUsed: minutes, now });
}

describe("phase4 audit2 Q1-Q5", () => {
  it("Q1 plain subscription/hardware relabels refused in any manual kind; legit labor/maintenance passes", () => {
    const o = org();
    const badDescriptions = [
      "Concord membership", "monthly access fee", "platform access monthly",
      "Concord access plan", "per-seat monthly licence", "seat license billed monthly",
      "annual platform plan", "auto-renewing access", "SaaS plan for Concord",
      "recurring access charge", "monthly service plan", "membership",
      "access", "per user monthly fee", "annual licence fee", "platform fee",
      "hardware", "server", "GPU node", "workstation", "Mac mini",
      "laptop for the office", "Dell PowerEdge R750", "computer", "equipment",
    ];
    for (const description of badDescriptions) {
      for (const kind of ["service", "labor", "support", "materials"]) {
        const r = createQuote(db, { orgId: o.id, actorId: "owner1", kind: "manual",
          lines: [{ kind, description, amountCents: 2000 }] });
        assert.equal(r.ok, false, `${kind}: ${description} must refuse, got ${JSON.stringify(r)}`);
      }
    }
    // Legit scoped labor/service descriptions still pass.
    const legit = [
      { kind: "labor", description: "Install customer-owned hardware on site", amountCents: 10000 },
      { kind: "labor", description: "Hardware installation labor", amountCents: 10000 },
      { kind: "labor", description: "Configure customer-owned server, on-site labor", amountCents: 10000 },
      { kind: "service", description: "Maintenance service agreement x2 month(s)", amountCents: 40000 },
      { kind: "service", description: "Monthly maintenance agreement (scoped service)", amountCents: 20000 },
      { kind: "service", description: "Appointment: configure the node with the customer", amountCents: 50000 },
      { kind: "consulting", description: "Access control migration consulting", amountCents: 10000 },
      { kind: "consulting", description: "SaaS migration consulting for customer systems", amountCents: 10000 },
      { kind: "training", description: "Platform training for new staff", amountCents: 10000 },
      { kind: "service", description: "Free onboarding", amountCents: 0 },
      { kind: "materials", description: "Hardware: customer-owned, excluded pass-through", amountCents: 0, excludedFromTotal: true },
    ];
    const ok = createQuote(db, { orgId: o.id, actorId: "owner1", kind: "manual", lines: legit });
    assert.equal(ok.ok, true, JSON.stringify(ok));
    // Box ruled lines still pass through their own flow ($500 + $1,000).
    const box = createBoxQuote(db, { orgId: o.id, actorId: "owner1",
      includeInstall: true, includeNode: true, maintenanceMonths: 2,
      appointments: [{ scope: "install hardware with customer", minutes: 120 }] });
    assert.equal(box.ok, true, JSON.stringify(box));
    assert.equal(box.quote.totalCents, 50000 + 100000 + 50000 + 40000);
  });

  it("Q2 tax-ID shapes refused in register + all commercial string fields; legit prefixed refs pass", () => {
    const o = org("independent_stripe");
    const shapes = [
      "123456789", "123.45.6789", "123/45/6789", "123-45 6789", "12 345 6789",
      "123 456789", "SSN123456789", "cert 123456789", "12-3456789",
      "123-45-6789", "EIN 12-3456789", "tin:123456789",
    ];
    for (const bad of shapes) {
      const e = registerExemption(db, { orgId: o.id, actorId: "owner1", jurisdiction: "US-NY",
        certificateRef: bad, status: "on_file" });
      assert.equal(e.ok, false, `certificateRef ${bad}`);
      assert.equal(e.error, "tax_id_not_accepted_here");
      const j = registerJurisdiction(db, { orgId: o.id, actorId: "owner1", jurisdiction: "US-NY",
        registrationStatus: "registered", nexusBasis: bad });
      assert.equal(j.ok, false, `nexusBasis ${bad}`);
    }
    // Legit prefixed/segmented references are not bare tax IDs.
    for (const good of ["cert_ref_2027_001", "INV-2027-001234", "cert-2027-001"]) {
      assert.equal(registerExemption(db, { orgId: o.id, actorId: "owner1", jurisdiction: "US-NY",
        certificateRef: good, status: "on_file" }).ok, true, good);
    }
    // Unswept fields from Audit 2 Q2.
    assert.equal(createOrgAccount(db, { ownerUserId: "u9", name: "EIN 12-3456789 LLC",
      kind: "business", billingMode: "concord_direct" }).ok, false);
    const box = createBoxQuote(db, { orgId: o.id, actorId: "owner1", maintenanceMonths: 1 }).quote;
    const accepted = acceptQuote(db, { quoteId: box.id, actorId: "owner1", installDate: "2027-01-10" });
    const agrId = accepted.maintenanceAgreement.id;
    assert.equal(openServiceRequest(db, { agreementId: agrId, actorId: "owner1",
      title: "SSN 123-45-6789", now: "2027-01-15" }).ok, false);
    const contract = createEnterpriseContract(db, { orgId: o.id, actorId: "owner1",
      segment: "enterprise", tier: "hybrid", clusterCents: 1000,
      maintenanceMonthlyCents: 20000, termMonths: 2 }).contract;
    assert.equal(invoiceEnterpriseContract(db, { contractId: contract.id, actorId: "owner1",
      periodLabel: "EIN 12-3456789" }).ok, false);
    assert.equal(buildStripeBillingShape(db, { orgId: o.id, actorId: "owner1",
      amountCents: 100, description: "for 123456789" }).ok, false);
    authorizeCompute(db, { orgId: o.id, actorId: "owner1", capCents: 100000,
      routingMode: "concord_routed", provider: "EIN 12-3456789" });
    assert.equal(db.prepare("SELECT COUNT(*) c FROM compute_authorizations").get().c, 0);
    authorizeCompute(db, { orgId: o.id, actorId: "owner1", capCents: 100000, routingMode: "concord_routed" });
    for (const badUsage of [
      { provider: "12-3456789", model: "m", idempotencyKey: "k-a" },
      { provider: "p", model: "123-45-6789", idempotencyKey: "k-b" },
      { provider: "p", model: "m", agentId: "123456789", idempotencyKey: "k-c" },
      { provider: "p", model: "m", idempotencyKey: "EIN 12-3456789" },
    ]) {
      const r = recordComputeUsage(db, { orgId: o.id, actorId: "owner1",
        providerCostCents: 100, ...badUsage });
      assert.equal(r.ok, false, JSON.stringify(badUsage));
      assert.equal(r.error, "tax_id_not_accepted_here");
    }
    assert.equal(invoiceComputeUsage(db, { orgId: o.id, actorId: "owner1",
      periodLabel: "SSN 123-45-6789" }).ok, false);
    assert.equal(importExternalStripeRecords(db, { orgId: o.id, actorId: "owner1", records: [
      { externalId: "12-3456789", type: "charge", amountCents: 100, currency: "USD" }] }).ok, false);
    assert.equal(createQuote(db, { orgId: o.id, actorId: "owner1", lines: [
      { kind: "service", description: "job", amountCents: 100, note: "EIN 12-3456789" }] }).ok, false);
  });

  it("Q2 legacy tax-ID rows scrubbed on register read, export, invoice, Stripe shape, recon, meter", () => {
    const o = org("independent_stripe");
    db.prepare(`INSERT INTO tax_exemptions (id, org_id, jurisdiction, certificate_ref, status, created_at)
      VALUES ('exm_l1', ?, 'US-NY', '123456789', 'on_file', datetime('now')),
             ('exm_l2', ?, 'US-NY', '123.45.6789', 'on_file', datetime('now')),
             ('exm_l3', ?, 'US-NY', 'SSN123456789', 'on_file', datetime('now'))`).run(o.id, o.id, o.id);
    const reg = listTaxRegister(db, { orgId: o.id, actorId: "owner1" });
    assert.ok(!JSON.stringify(reg).includes("123456789"), JSON.stringify(reg));
    assert.ok(!JSON.stringify(reg).includes("123.45.6789"), JSON.stringify(reg));
    // Legacy quote/invoice/org/payment rows carrying a tax ID.
    db.prepare("UPDATE commercial_orgs SET name = 'EIN 12-3456789 LLC' WHERE id = ?").run(o.id);
    db.prepare(`INSERT INTO commercial_quotes (id, org_id, kind, status, lines_json, total_cents,
      milestones_json, terms_json, billing_mode, merchant_of_record, charge_type, created_by,
      policy_version, created_at) VALUES ('quo_legacy', ?, 'manual', 'accepted',
      '[{"kind":"service","description":"job EIN 12-3456789","amountCents":100}]', 100, '[]',
      '{"note":"ssn 123-45-6789"}', 'independent_stripe', 'business', 'direct', 'owner1', 'v', datetime('now'))`).run(o.id);
    db.prepare(`INSERT INTO commercial_invoices (id, org_id, kind, lines_json, subtotal_cents,
      total_cents, billing_mode, merchant_of_record, charge_type, funds_control,
      stripe_shape_json, created_by, policy_version, created_at)
      VALUES ('inv_legacy', ?, 'manual',
      '[{"kind":"service","description":"Maintenance EIN 12-3456789","amountCents":100}]', 100, 100,
      'independent_stripe', 'business', 'direct', 'business',
      '{"description":"EIN 12-3456789"}', 'owner1', 'v', datetime('now'))`).run(o.id);
    db.prepare(`INSERT INTO external_stripe_records (id, org_id, external_id, type, amount_cents, currency, invoice_id, created_at)
      VALUES ('ext_legacy', ?, '12-3456789', 'charge', 100, 'USD', 'inv_legacy', datetime('now'))`).run(o.id);
    const exp = exportOrgRecords(db, { orgId: o.id, actorId: "owner1" });
    assert.ok(!JSON.stringify(exp).includes("3456789"), JSON.stringify(exp));
    const inv = getInvoice(db, { invoiceId: "inv_legacy", actorId: "owner1" });
    assert.ok(!JSON.stringify(inv).includes("3456789"), JSON.stringify(inv));
    const rec = reconcileExternalStripe(db, { orgId: o.id, actorId: "owner1" });
    assert.ok(!JSON.stringify(rec).includes("3456789"), JSON.stringify(rec));
    const shape = buildStripeBillingShape(db, { orgId: o.id, actorId: "owner1",
      amountCents: 100, description: "contract" });
    assert.ok(!JSON.stringify(shape).includes("3456789"), JSON.stringify(shape));
  });

  it("Q3 unpaid standalone cannot consume; paid current period can; future pre-roll spend refused", () => {
    const o = org();
    // Caller-chosen 36-month term, no quote/invoice/payment: refused.
    const unpaid = createMaintenanceAgreement(db, { orgId: o.id, actorId: "owner1",
      termMonths: 36, startPeriod: "2027-01", now: "2027-01-15" });
    assert.equal(unpaid.ok, false, JSON.stringify(unpaid));
    assert.equal(unpaid.error, "maintenance_paid_scope_required");
    assert.equal(db.prepare("SELECT COUNT(*) c FROM commercial_service_agreements").get().c, 0);
    // Accepted but unpaid maintenance quote is not paid scope.
    const q = createQuote(db, { orgId: o.id, actorId: "owner1", lines: [
      { kind: "service", description: "Maintenance service agreement x2 month(s)",
        amountCents: 40000, months: 2 }] }).quote;
    acceptQuote(db, { quoteId: q.id, actorId: "owner1" });
    const acceptedOnly = createMaintenanceAgreement(db, { orgId: o.id, actorId: "owner1",
      quoteId: q.id, startPeriod: "2027-01", now: "2027-01-15" });
    assert.equal(acceptedOnly.ok, false, JSON.stringify(acceptedOnly));
    // Paid scope: term derived from paid quote (caller term ignored/refused if mismatched).
    const paid = paidMaintenanceQuote(o, 2);
    const ag = createMaintenanceAgreement(db, { orgId: o.id, actorId: "owner1",
      quoteId: paid.id, startPeriod: "2027-01", now: "2027-01-15" });
    assert.equal(ag.ok, true, JSON.stringify(ag));
    assert.equal(ag.agreement.termMonths, 2);
    assert.equal(ag.agreement.endPeriod, "2027-02");
    const id = ag.agreement.id;
    assert.equal(spend(id, "jan work", 120, "2027-01-15").agreement.availableMinutes, 0);
    // Sequential pre-roll into a future period cannot unlock minutes today.
    const preRoll = rolloverMaintenanceMonth(db, { agreementId: id, actorId: "owner1",
      periodLabel: "2027-02", now: "2027-01-15" });
    assert.equal(preRoll.ok, false, JSON.stringify(preRoll));
    assert.equal(preRoll.error, "rollover_period_in_future");
    // Once February arrives, rollover + spend work; beyond term refuses.
    const feb = rolloverMaintenanceMonth(db, { agreementId: id, actorId: "owner1",
      periodLabel: "2027-02", now: "2027-02-01" });
    assert.equal(feb.ok, true, JSON.stringify(feb));
    assert.equal(spend(id, "feb work", 120, "2027-02-01").agreement.availableMinutes, 0);
    assert.equal(rolloverMaintenanceMonth(db, { agreementId: id, actorId: "owner1",
      periodLabel: "2027-03", now: "2027-03-01" }).error, "maintenance_term_exhausted");
  });

  it("Q3 renewal after exhaustion works (paid scope); Box agreement clock-bound as before", () => {
    const o = org();
    const paid1 = paidMaintenanceQuote(o, 1);
    const ag1 = createMaintenanceAgreement(db, { orgId: o.id, actorId: "owner1",
      quoteId: paid1.id, startPeriod: "2027-01", now: "2027-01-15" }).agreement;
    const done = spend(ag1.id, "jan", 120, "2027-01-15");
    assert.equal(done.agreement.availableMinutes, 0);
    assert.equal(done.agreement.status, "exhausted");
    // Renewal is not blocked forever by the exhausted agreement.
    const paid2 = paidMaintenanceQuote(o, 1);
    const ag2 = createMaintenanceAgreement(db, { orgId: o.id, actorId: "owner1",
      quoteId: paid2.id, startPeriod: "2027-02", now: "2027-02-01" });
    assert.equal(ag2.ok, true, JSON.stringify(ag2));
    assert.notEqual(ag2.agreement.id, ag1.id);
    assert.equal(spend(ag2.agreement.id, "feb", 60, "2027-02-01").agreement.availableMinutes, 60);
    // Box maintenance tied to accepted Box quote, same clock binding.
    // Audit 3 R3: accepted-unpaid is not spendable (paidMonths 0);
    // paying both milestones unlocks the contracted term.
    const o2 = org();
    const box = createBoxQuote(db, { orgId: o2.id, actorId: "owner1", maintenanceMonths: 2 }).quote;
    const accepted = acceptQuote(db, { quoteId: box.id, actorId: "owner1", installDate: "2027-01-10" });
    const bag = accepted.maintenanceAgreement;
    assert.equal(bag.termMonths, 2);
    assert.equal(bag.paidMonths, 0);
    assert.equal(openServiceRequest(db, { agreementId: bag.id, actorId: "owner1",
      title: "unpaid", now: "2027-01-15" }).ok, false);
    for (const milestone of [1, 2]) {
      const inv = createInvoiceFromQuote(db, { quoteId: box.id, actorId: "owner1", milestone }).invoice;
      recordInvoicePayment(db, { invoiceId: inv.id, actorId: "owner1", amountCents: inv.totalCents,
        method: "stripe_test_fixture", externalRef: `pi_test_boxmaint_${milestone}`, testFixture: true });
    }
    assert.equal(spend(bag.id, "box jan", 120, "2027-01-15").agreement.availableMinutes, 0);
    assert.equal(rolloverMaintenanceMonth(db, { agreementId: bag.id, actorId: "owner1",
      periodLabel: "2027-02", now: "2027-01-15" }).ok, false);
    assert.equal(rolloverMaintenanceMonth(db, { agreementId: bag.id, actorId: "owner1",
      periodLabel: "2027-02", now: "2027-02-01" }).ok, true);
  });

  it("Q4 compute omission and routing-mode replay conflict; exact replay idempotent", () => {
    const o = org();
    authorizeCompute(db, { orgId: o.id, actorId: "owner1", capCents: 1000000, routingMode: "concord_routed" });
    const base = { orgId: o.id, actorId: "owner1", agentId: "agent1", provider: "p", model: "m",
      units: 10, unitKind: "tokens", providerCostCents: 1000, idempotencyKey: "k1" };
    assert.equal(recordComputeUsage(db, base).ok, true);
    const exact = recordComputeUsage(db, base);
    assert.equal(exact.ok, true);
    assert.equal(exact.idempotent, true);
    for (const omitted of ["agentId", "units", "unitKind", "provider", "model", "providerCostCents"]) {
      const replay = { ...base };
      delete replay[omitted];
      const r = recordComputeUsage(db, replay);
      assert.equal(r.ok, false, `omitted ${omitted}: ${JSON.stringify(r)}`);
      assert.equal(r.error, "compute_idempotency_conflict");
      assert.ok(r.differingFields.includes(omitted), JSON.stringify(r));
    }
    // Re-authorizing as BYOK changes routing mode: same key/payload conflicts.
    authorizeCompute(db, { orgId: o.id, actorId: "owner1", capCents: 1000000, routingMode: "byok" });
    const routed = recordComputeUsage(db, base);
    assert.equal(routed.ok, false, JSON.stringify(routed));
    assert.equal(routed.error, "compute_idempotency_conflict");
    assert.ok(routed.differingFields.includes("routingMode"), JSON.stringify(routed));
    assert.equal(computeMeter(db, { orgId: o.id, actorId: "owner1" }).meter.usageCount, 1);
  });

  it("Q5 external missing currency refused (never assumed USD); enterprise amounts capped safe", () => {
    const o = org("independent_stripe");
    const missing = importExternalStripeRecords(db, { orgId: o.id, actorId: "owner1", records: [
      { externalId: "ch_nocur", type: "charge", amountCents: 100 }] });
    assert.equal(missing.ok, false, JSON.stringify(missing));
    assert.equal(db.prepare("SELECT COUNT(*) c FROM external_stripe_records").get().c, 0);
    const huge = createEnterpriseContract(db, { orgId: o.id, actorId: "owner1",
      segment: "enterprise", tier: "hybrid", clusterCents: 9007199254740991,
      maintenanceMonthlyCents: 9007199254740991, termMonths: 1000000 });
    assert.equal(huge.ok, false, JSON.stringify(huge));
    for (const bad of [
      { clusterCents: 100000000000, maintenanceMonthlyCents: 0, termMonths: 1 },
      { clusterCents: 0, maintenanceMonthlyCents: 100000000000, termMonths: 1 },
      { clusterCents: 0, maintenanceMonthlyCents: 20000, termMonths: 1000000 },
      { clusterCents: 1.5, maintenanceMonthlyCents: 0, termMonths: 1 },
    ]) {
      assert.equal(createEnterpriseContract(db, { orgId: o.id, actorId: "owner1",
        segment: "school", tier: "private_compute", ...bad }).ok, false, JSON.stringify(bad));
    }
    // Legit enterprise contract still invoices cluster + maintenance.
    const c = createEnterpriseContract(db, { orgId: o.id, actorId: "owner1",
      segment: "school", tier: "private_compute", clusterCents: 5000000,
      maintenanceMonthlyCents: 20000, termMonths: 12 });
    assert.equal(c.ok, true, JSON.stringify(c));
    assert.equal(c.contract.totalCents, 5000000 + 240000);
    assert.ok(Number.isSafeInteger(c.contract.totalCents));
    const inv = invoiceEnterpriseContract(db, { contractId: c.contract.id, actorId: "owner1", periodLabel: "2027-01" });
    assert.equal(inv.ok, true, JSON.stringify(inv));
    assert.equal(inv.invoice.totalCents, 5020000);
  });
});
