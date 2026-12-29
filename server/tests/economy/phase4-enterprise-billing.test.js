// Phase 4-2 pin: enterprise billing shapes. Governing doc 16 §2.2/§I
// + audit 17 Phase 4: department/enterprise/school cluster+maintenance
// contract invoicing, tiers local/hybrid/private named, Stripe
// Billing/Invoicing/Tax shapes test-mode only not-configured honest,
// merchant-of-record/direct-vs-destination explicit per mode,
// independent-Stripe business retains relationship/funds (direct
// charges investigation encoded as shape + external records
// import/reconciliation), jurisdiction/exemption register, Stripe
// Tax evaluation shape. No live keys, no tax computed, no form issued.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up573 } from "../../migrations/573_commercial_invoicing.js";
import { up as up574 } from "../../migrations/574_enterprise_billing.js";
import { createOrgAccount, createQuote, acceptQuote, createInvoiceFromQuote } from "../../economy/commercial-invoicing.js";
import {
  ENTERPRISE_TIERS, DIRECT_CHARGES_INVESTIGATION,
  createEnterpriseContract, invoiceEnterpriseContract,
  buildStripeBillingShape, registerJurisdiction, registerExemption,
  listTaxRegister, evaluateStripeTax,
  importExternalStripeRecords, reconcileExternalStripe,
} from "../../economy/enterprise-billing.js";

let db;
beforeEach(() => { db = new Database(":memory:"); up573(db); up574(db); });
afterEach(() => db.close());

function org(kind = "school", mode = "concord_direct") {
  const r = createOrgAccount(db, { ownerUserId: "owner1", name: "District", kind, billingMode: mode });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.org;
}

describe("phase4-2 enterprise billing shapes", () => {
  it("tiers named local/hybrid/private; contract cluster+maintenance invoiced", () => {
    assert.deepEqual([...ENTERPRISE_TIERS], ["local_first", "hybrid", "private_compute"]);
    const o = org("school");
    const c = createEnterpriseContract(db, {
      orgId: o.id, actorId: "owner1", segment: "school", tier: "private_compute",
      clusterCents: 1200000, maintenanceMonthlyCents: 20000, termMonths: 12,
    });
    assert.equal(c.ok, true, JSON.stringify(c));
    assert.equal(c.contract.tier, "private_compute");
    assert.equal(c.contract.totalCents, 1200000 + 20000 * 12);
    assert.equal(c.contract.isConcordSubscription, false);
    assert.equal(c.contract.dataLocalityClaim, "none_beyond_verified_sovereignty_map");
    const inv = invoiceEnterpriseContract(db, { contractId: c.contract.id, actorId: "owner1", periodLabel: "2027-01" });
    assert.equal(inv.ok, true, JSON.stringify(inv));
    assert.equal(inv.invoice.kind, "enterprise");
    assert.equal(inv.invoice.totalCents, 1200000 + 20000);
    assert.equal(inv.invoice.merchantOfRecord, "concord");
    // Same period twice refused.
    assert.equal(invoiceEnterpriseContract(db, { contractId: c.contract.id, actorId: "owner1", periodLabel: "2027-01" }).error,
      "contract_period_already_invoiced");
    const inv2 = invoiceEnterpriseContract(db, { contractId: c.contract.id, actorId: "owner1", periodLabel: "2027-02" });
    assert.equal(inv2.invoice.totalCents, 20000);
  });

  it("segment/tier validation; department + enterprise segments", () => {
    const o = org("department");
    assert.equal(createEnterpriseContract(db, { orgId: o.id, actorId: "owner1", segment: "bogus", tier: "hybrid", clusterCents: 1, maintenanceMonthlyCents: 0, termMonths: 1 }).ok, false);
    assert.equal(createEnterpriseContract(db, { orgId: o.id, actorId: "owner1", segment: "department", tier: "cloud", clusterCents: 1, maintenanceMonthlyCents: 0, termMonths: 1 }).ok, false);
    assert.equal(createEnterpriseContract(db, { orgId: o.id, actorId: "owner1", segment: "enterprise", tier: "local_first", clusterCents: 0, maintenanceMonthlyCents: 20000, termMonths: 6 }).ok, true);
    assert.equal(createEnterpriseContract(db, { orgId: o.id, actorId: "stranger", segment: "enterprise", tier: "hybrid", clusterCents: 1, maintenanceMonthlyCents: 0, termMonths: 1 }).error, "org_access_denied");
  });

  it("Stripe Billing/Invoicing/Tax shape: test-mode only, not-configured honest, MoR per mode", () => {
    const o = org("enterprise", "concord_direct");
    const shape = buildStripeBillingShape(db, { orgId: o.id, actorId: "owner1", amountCents: 50000, description: "cluster" });
    assert.equal(shape.ok, true, JSON.stringify(shape));
    assert.equal(shape.shape.configured, false);
    assert.equal(shape.shape.status, "not_configured");
    assert.equal(shape.shape.testModeOnly, true);
    assert.equal(shape.shape.livemode, false);
    assert.equal(shape.shape.merchantOfRecord, "concord");
    assert.equal(shape.shape.chargeType, "direct");
    assert.equal(shape.shape.objects.invoice.automatic_tax.enabled, false);
    assert.equal(shape.shape.objects.invoice.collection_method, "send_invoice");
    assert.ok(shape.shape.objects.customer);
    assert.ok(!JSON.stringify(shape.shape).includes("sk_live"));
    assert.ok(!JSON.stringify(shape.shape).includes("sk_test"));
    // Live mode request refused outright in Phase 4.
    assert.equal(buildStripeBillingShape(db, { orgId: o.id, actorId: "owner1", amountCents: 1, livemode: true }).error,
      "live_stripe_not_authorized");
    const indep = org("business", "independent_stripe");
    const s2 = buildStripeBillingShape(db, { orgId: indep.id, actorId: "owner1", amountCents: 50000 });
    assert.equal(s2.shape.merchantOfRecord, "business");
    assert.equal(s2.shape.chargeType, "direct");
    assert.equal(s2.shape.fundsControl, "business");
    assert.equal(s2.shape.applicationFeeCents, 0);
    const mkt = org("business", "marketplace_connect");
    const s3 = buildStripeBillingShape(db, { orgId: mkt.id, actorId: "owner1", amountCents: 10000 });
    assert.equal(s3.shape.chargeType, "destination");
    assert.equal(s3.shape.applicationFeeCents, 600); // 6% marketplace only
  });

  it("direct charges investigation encoded: business retains relationship/funds, open items named", () => {
    assert.equal(DIRECT_CHARGES_INVESTIGATION.mode, "independent_stripe");
    assert.equal(DIRECT_CHARGES_INVESTIGATION.chargeType, "direct");
    assert.equal(DIRECT_CHARGES_INVESTIGATION.merchantOfRecord, "business");
    assert.equal(DIRECT_CHARGES_INVESTIGATION.fundsControl, "business");
    assert.equal(DIRECT_CHARGES_INVESTIGATION.stripeRelationshipOwner, "business");
    assert.equal(DIRECT_CHARGES_INVESTIGATION.concordApplicationFee, "none_business_os_mode");
    assert.equal(DIRECT_CHARGES_INVESTIGATION.status, "investigation_shape_counsel_pending");
    assert.ok(DIRECT_CHARGES_INVESTIGATION.openQuestions.length >= 3);
  });

  it("jurisdiction/exemption register: no tax IDs stored, certificate ref only", () => {
    const o = org("business", "independent_stripe");
    const j = registerJurisdiction(db, { orgId: o.id, actorId: "owner1", jurisdiction: "US-NY", registrationStatus: "registered", nexusBasis: "physical_presence" });
    assert.equal(j.ok, true, JSON.stringify(j));
    const e = registerExemption(db, { orgId: o.id, actorId: "owner1", jurisdiction: "US-NY", certificateRef: "cert_ref_1", status: "on_file", expiresAt: "2027-12-31" });
    assert.equal(e.ok, true, JSON.stringify(e));
    const withTaxId = registerExemption(db, { orgId: o.id, actorId: "owner1", jurisdiction: "US-NY", certificateRef: "x", taxId: "12-3456789" });
    assert.equal(withTaxId.ok, false);
    assert.equal(withTaxId.error, "tax_id_not_accepted_here");
    const reg = listTaxRegister(db, { orgId: o.id, actorId: "owner1" });
    assert.equal(reg.register.jurisdictions.length, 1);
    assert.equal(reg.register.exemptions.length, 1);
    assert.ok(!JSON.stringify(reg).includes("3456789"));
    assert.equal(registerJurisdiction(db, { orgId: o.id, actorId: "owner1", jurisdiction: "US-NY", registrationStatus: "bogus" }).ok, false);
  });

  it("Stripe Tax evaluation shape: not configured, no rate computed, decision pending", () => {
    const o = org("business", "independent_stripe");
    registerJurisdiction(db, { orgId: o.id, actorId: "owner1", jurisdiction: "US-NY", registrationStatus: "registered", nexusBasis: "physical_presence" });
    const ev = evaluateStripeTax(db, { orgId: o.id, actorId: "owner1" });
    assert.equal(ev.ok, true, JSON.stringify(ev));
    assert.equal(ev.evaluation.status, "not_configured");
    assert.equal(ev.evaluation.automaticTaxEnabled, false);
    assert.equal(ev.evaluation.decision, "pending_evaluation");
    assert.equal(ev.evaluation.taxComputedCents, null);
    assert.deepEqual(ev.evaluation.jurisdictionsConsidered, ["US-NY"]);
    assert.ok(ev.evaluation.requirements.length >= 3);
  });

  it("external Stripe import idempotent + reconciliation diffs named (independent mode)", () => {
    const o = org("business", "independent_stripe");
    const q = createQuote(db, { orgId: o.id, actorId: "owner1", kind: "manual",
      lines: [{ kind: "service", description: "job", amountCents: 10000 }] }).quote;
    acceptQuote(db, { quoteId: q.id, actorId: "owner1" });
    const inv = createInvoiceFromQuote(db, { quoteId: q.id, actorId: "owner1", milestone: 1 }).invoice;
    assert.equal(inv.totalCents, 5000);
    const records = [
      { externalId: "ch_ext_1", type: "charge", amountCents: 5000, currency: "USD", invoiceId: inv.id },
      { externalId: "ch_ext_2", type: "charge", amountCents: 777, currency: "USD" },
    ];
    const imp = importExternalStripeRecords(db, { orgId: o.id, actorId: "owner1", records });
    assert.equal(imp.ok, true, JSON.stringify(imp));
    assert.equal(imp.imported, 2);
    const again = importExternalStripeRecords(db, { orgId: o.id, actorId: "owner1", records });
    assert.equal(again.imported, 0);
    assert.equal(again.duplicates, 2);
    const rec = reconcileExternalStripe(db, { orgId: o.id, actorId: "owner1" });
    assert.equal(rec.ok, true, JSON.stringify(rec));
    assert.equal(rec.reconciliation.matched.length, 1);
    assert.equal(rec.reconciliation.unmatchedExternal.length, 1);
    assert.equal(rec.reconciliation.unmatchedExternal[0].externalId, "ch_ext_2");
    assert.equal(rec.reconciliation.fundsControl, "business");
    assert.equal(rec.reconciliation.concordHoldsFunds, false);
    // Import into concord_direct org refused: external records belong to business's own Stripe.
    const direct = org("business", "concord_direct");
    assert.equal(importExternalStripeRecords(db, { orgId: direct.id, actorId: "owner1", records }).error,
      "external_import_requires_independent_stripe");
    // Malformed record refused whole batch, nothing half-imported.
    const bad = importExternalStripeRecords(db, { orgId: o.id, actorId: "owner1",
      records: [{ externalId: "ch_ext_3", type: "charge", amountCents: 1.5, currency: "USD" }] });
    assert.equal(bad.ok, false);
    const rec2 = reconcileExternalStripe(db, { orgId: o.id, actorId: "owner1" });
    assert.equal(rec2.reconciliation.externalTotalCents, 5777);
  });

  it("amount mismatch named in reconciliation, never silently matched", () => {
    const o = org("business", "independent_stripe");
    const q = createQuote(db, { orgId: o.id, actorId: "owner1", kind: "manual",
      lines: [{ kind: "service", description: "job", amountCents: 10000 }] }).quote;
    acceptQuote(db, { quoteId: q.id, actorId: "owner1" });
    const inv = createInvoiceFromQuote(db, { quoteId: q.id, actorId: "owner1", milestone: 1 }).invoice;
    importExternalStripeRecords(db, { orgId: o.id, actorId: "owner1",
      records: [{ externalId: "ch_mm", type: "charge", amountCents: 4999, currency: "USD", invoiceId: inv.id }] });
    const rec = reconcileExternalStripe(db, { orgId: o.id, actorId: "owner1" });
    assert.equal(rec.reconciliation.matched.length, 0);
    assert.equal(rec.reconciliation.amountMismatches.length, 1);
    assert.equal(rec.reconciliation.amountMismatches[0].diffCents, -1);
  });
});
