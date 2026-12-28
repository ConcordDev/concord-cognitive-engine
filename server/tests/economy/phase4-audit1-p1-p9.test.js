// Phase 4 Audit 1 repass pins P1-P9. Each pin fails at 2d0e2b7f5
// (route body-spread impersonation, unbounded maintenance rollover,
// enterprise term ignored with cluster, false external reconciliation,
// tax IDs in register values, manual-quote relabel, milestone tax
// loss, compute idempotency conflict silent, warranty date garbage).
// Money OFF throughout; test-fixture shapes only.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up573 } from "../../migrations/573_commercial_invoicing.js";
import { up as up574 } from "../../migrations/574_enterprise_billing.js";
import { up as up575 } from "../../migrations/575_compute_metering.js";
import {
  createOrgAccount, createQuote, createBoxQuote, acceptQuote,
  createInvoiceFromQuote, recordInvoicePayment, createMaintenanceAgreement, openServiceRequest,
  completeServiceRequest, rolloverMaintenanceMonth, checkWarranty,
} from "../../economy/commercial-invoicing.js";
import {
  createEnterpriseContract, invoiceEnterpriseContract, registerJurisdiction,
  registerExemption, listTaxRegister, importExternalStripeRecords,
  reconcileExternalStripe,
} from "../../economy/enterprise-billing.js";
import {
  authorizeCompute, recordComputeUsage, computeMeter,
} from "../../economy/compute-metering.js";
import { registerEconomyRoutes } from "../../economy/routes.js";

let db;
beforeEach(() => { db = new Database(":memory:"); up573(db); up574(db); up575(db); });
afterEach(() => db.close());

function org(mode = "concord_direct") {
  const r = createOrgAccount(db, { ownerUserId: "owner1", name: "Acme", kind: "business", billingMode: mode });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.org;
}

describe("phase4 audit1 P1-P9", () => {
  it("P1 route-level: body actorId/orgId/invoiceId never override server identity (all commercial routes)", () => {
    const o = org("independent_stripe");
    const q = createBoxQuote(db, { orgId: o.id, actorId: "owner1", includeInstall: true }).quote;
    acceptQuote(db, { quoteId: q.id, actorId: "owner1" });
    const inv = createInvoiceFromQuote(db, { quoteId: q.id, actorId: "owner1", milestone: 1 }).invoice;
    authorizeCompute(db, { orgId: o.id, actorId: "owner1", capCents: 100000, routingMode: "concord_routed" });
    const routes = new Map();
    const capture = (method) => (path, ...handlers) => routes.set(`${method} ${path}`, handlers);
    const app = { get: capture("GET"), post: capture("POST"), put: capture("PUT"),
      patch: capture("PATCH"), delete: capture("DELETE"), use: () => {} };
    registerEconomyRoutes(app, db, { structuredLog: () => {} });
    const call = (method, path, { params = {}, body = {}, user = "attacker" } = {}) => {
      const handlers = routes.get(`${method} ${path}`);
      assert.ok(handlers, `route ${method} ${path} registered`);
      const req = { params, body, query: {}, headers: {}, user: { id: user } };
      const res = { code: 200, body: null,
        status(c) { this.code = c; return this; }, json(o2) { this.body = o2; return this; } };
      let i = 0;
      const next = () => { const h = handlers[i++]; if (h) h(req, res, next); };
      next();
      return res.body;
    };
    const imp = { actorId: "owner1", orgId: o.id };
    const attempts = [
      ["POST", "/api/economy/commercial/orgs/:orgId/box-quotes",
        { params: { orgId: o.id }, body: { ...imp, includeInstall: true } }],
      ["POST", "/api/economy/commercial/orgs/:orgId/quotes",
        { params: { orgId: o.id }, body: { ...imp, lines: [{ kind: "service", description: "job", amountCents: 100 }] } }],
      ["POST", "/api/economy/commercial/invoices/:invoiceId/payments",
        { params: { invoiceId: inv.id }, body: { ...imp, invoiceId: inv.id, amountCents: inv.totalCents,
          method: "stripe_test_fixture", externalRef: "pi_test_impersonate", testFixture: true } }],
      ["POST", "/api/economy/commercial/orgs/:orgId/enterprise-contracts",
        { params: { orgId: o.id }, body: { ...imp, segment: "enterprise", tier: "hybrid",
          clusterCents: 100, maintenanceMonthlyCents: 100, termMonths: 2 } }],
      ["POST", "/api/economy/commercial/orgs/:orgId/stripe-billing-shape",
        { params: { orgId: o.id }, body: { ...imp, amountCents: 100 } }],
      ["POST", "/api/economy/commercial/orgs/:orgId/tax-register/jurisdictions",
        { params: { orgId: o.id }, body: { ...imp, jurisdiction: "US-NY", registrationStatus: "registered" } }],
      ["POST", "/api/economy/commercial/orgs/:orgId/tax-register/exemptions",
        { params: { orgId: o.id }, body: { ...imp, jurisdiction: "US-NY", certificateRef: "cert_x", status: "on_file" } }],
      ["POST", "/api/economy/commercial/orgs/:orgId/compute/authorize",
        { params: { orgId: o.id }, body: { ...imp, capCents: 999999, routingMode: "concord_routed" } }],
      ["POST", "/api/economy/commercial/orgs/:orgId/compute/usage",
        { params: { orgId: o.id }, body: { ...imp, provider: "p", model: "m", providerCostCents: 100, idempotencyKey: "imp-1" } }],
      ["POST", "/api/economy/commercial/orgs/:orgId/maintenance",
        { params: { orgId: o.id }, body: { ...imp, termMonths: 12, startPeriod: "2027-01" } }],
    ];
    for (const [method, path, opts] of attempts) {
      const r = call(method, path, opts);
      assert.equal(r.ok, false, `${path} impersonation must refuse, got ${JSON.stringify(r)}`);
    }
    // Nothing was created/recorded by the attacker.
    assert.equal(db.prepare("SELECT COUNT(*) c FROM commercial_payments").get().c, 0);
    assert.equal(db.prepare("SELECT COUNT(*) c FROM compute_usage_records").get().c, 0);
    assert.equal(db.prepare("SELECT COUNT(*) c FROM compute_authorizations WHERE cap_cents = 999999").get().c, 0);
    assert.equal(db.prepare("SELECT COUNT(*) c FROM enterprise_contracts").get().c, 0);
    // Server identity also wins for the real owner: body actorId is ignored.
    const own = call("POST", "/api/economy/commercial/orgs/:orgId/box-quotes",
      { params: { orgId: o.id }, body: { actorId: "attacker", orgId: "org_fake", includeInstall: true }, user: "owner1" });
    assert.equal(own.ok, true, JSON.stringify(own));
    assert.equal(own.quote.createdBy, "owner1");
    assert.equal(own.quote.orgId, o.id);
  });

  it("P2 maintenance rollover period-bound: one per period, sequential, term/end enforced, caps hold", () => {
    // Audit 2 Q3: term binds to paid scope; clock advances per period.
    let seq = 0;
    const paidQuote = (o, months) => {
      const q = createQuote(db, { orgId: o.id, actorId: "owner1", lines: [
        { kind: "service", description: `Maintenance service agreement x${months} month(s)`,
          amountCents: 20000 * months, months }] }).quote;
      acceptQuote(db, { quoteId: q.id, actorId: "owner1" });
      for (const milestone of [1, 2]) {
        const inv = createInvoiceFromQuote(db, { quoteId: q.id, actorId: "owner1", milestone }).invoice;
        recordInvoicePayment(db, { invoiceId: inv.id, actorId: "owner1", amountCents: inv.totalCents,
          method: "stripe_test_fixture", externalRef: `pi_test_p2_${++seq}`, testFixture: true });
      }
      return q;
    };
    const o = org();
    const ag = createMaintenanceAgreement(db, { orgId: o.id, actorId: "owner1",
      quoteId: paidQuote(o, 2).id, startPeriod: "2027-01", now: "2027-01-15" });
    assert.equal(ag.ok, true, JSON.stringify(ag));
    assert.equal(ag.agreement.termMonths, 2);
    assert.equal(ag.agreement.startPeriod, "2027-01");
    assert.equal(ag.agreement.endPeriod, "2027-02");
    assert.equal(ag.agreement.currentPeriod, "2027-01");
    const id = ag.agreement.id;
    const spendAll = (title, now) => {
      const r = openServiceRequest(db, { agreementId: id, actorId: "owner1", title, now });
      assert.equal(r.ok, true, JSON.stringify(r));
      return completeServiceRequest(db, { requestId: r.request.id, actorId: "owner1", minutesUsed: 120, now });
    };
    assert.equal(spendAll("jan", "2027-01-15").agreement.availableMinutes, 0);
    // Same-period and skipped-period rollovers refuse, minutes unchanged.
    assert.equal(rolloverMaintenanceMonth(db, { agreementId: id, actorId: "owner1", periodLabel: "2027-01", now: "2027-01-15" }).ok, false);
    assert.equal(rolloverMaintenanceMonth(db, { agreementId: id, actorId: "owner1", periodLabel: "2027-03", now: "2027-01-15" }).ok, false);
    assert.equal(rolloverMaintenanceMonth(db, { agreementId: id, actorId: "owner1", now: "2027-01-15" }).ok, false);
    const feb = rolloverMaintenanceMonth(db, { agreementId: id, actorId: "owner1", periodLabel: "2027-02", now: "2027-02-01" });
    assert.equal(feb.ok, true, JSON.stringify(feb));
    assert.equal(feb.agreement.availableMinutes, 120);
    assert.equal(feb.agreement.currentPeriod, "2027-02");
    assert.equal(spendAll("feb", "2027-02-01").agreement.availableMinutes, 0);
    // Double rollover in one period and beyond term both refuse: no refill.
    assert.equal(rolloverMaintenanceMonth(db, { agreementId: id, actorId: "owner1", periodLabel: "2027-02", now: "2027-02-01" }).ok, false);
    const beyond = rolloverMaintenanceMonth(db, { agreementId: id, actorId: "owner1", periodLabel: "2027-03", now: "2027-03-01" });
    assert.equal(beyond.ok, false);
    assert.equal(beyond.error, "maintenance_term_exhausted");
    // Unpaid standalone refuses; paid one-month term cannot roll over.
    assert.equal(createMaintenanceAgreement(db, { orgId: o.id, actorId: "owner1", termMonths: 12 }).ok, false);
    const o2 = org();
    const solo = createMaintenanceAgreement(db, { orgId: o2.id, actorId: "owner1",
      quoteId: paidQuote(o2, 1).id, startPeriod: "2027-01", now: "2027-01-15" });
    assert.equal(solo.agreement.termMonths, 1);
    assert.equal(rolloverMaintenanceMonth(db, { agreementId: solo.agreement.id, actorId: "owner1", periodLabel: "2027-02", now: "2027-02-01" }).ok, false);
    assert.equal(createMaintenanceAgreement(db, { orgId: o.id, actorId: "owner1", termMonths: 0 }).ok, false);
    assert.equal(createMaintenanceAgreement(db, { orgId: o.id, actorId: "owner1", termMonths: 2, startPeriod: "2027-13" }).ok, false);
  });

  it("P3 enterprise term enforced with cluster>0: periods capped at term, total cap holds", () => {
    const o = org("concord_direct");
    const c = createEnterpriseContract(db, { orgId: o.id, actorId: "owner1", segment: "enterprise",
      tier: "hybrid", clusterCents: 100000, maintenanceMonthlyCents: 20000, termMonths: 2 }).contract;
    assert.equal(c.totalCents, 140000);
    const i1 = invoiceEnterpriseContract(db, { contractId: c.id, actorId: "owner1", periodLabel: "2026-01" });
    assert.equal(i1.invoice.totalCents, 120000);
    const i2 = invoiceEnterpriseContract(db, { contractId: c.id, actorId: "owner1", periodLabel: "2026-02" });
    assert.equal(i2.invoice.totalCents, 20000);
    for (const p of ["2026-03", "2026-04"]) {
      const r = invoiceEnterpriseContract(db, { contractId: c.id, actorId: "owner1", periodLabel: p });
      assert.equal(r.ok, false, p);
      assert.equal(r.error, "contract_term_exhausted");
    }
    const sum = db.prepare("SELECT COALESCE(SUM(total_cents),0) s FROM commercial_invoices WHERE org_id = ?").get(o.id).s;
    assert.equal(sum, 140000);
  });

  it("P4 external recon honest: currency/type/consumption/duplicate-conflict/unmatched status", () => {
    const o = org("independent_stripe");
    const q = createQuote(db, { orgId: o.id, actorId: "owner1",
      lines: [{ kind: "service", description: "job", amountCents: 5000 }] }).quote;
    acceptQuote(db, { quoteId: q.id, actorId: "owner1" });
    const inv = createInvoiceFromQuote(db, { quoteId: q.id, actorId: "owner1", milestone: 1 }).invoice;
    assert.equal(inv.totalCents, 2500);
    // Invoice with no external record is not "reconciled".
    let rec = reconcileExternalStripe(db, { orgId: o.id, actorId: "owner1" }).reconciliation;
    assert.notEqual(rec.status, "reconciled");
    assert.equal(rec.invoicesWithoutExternal.length, 1);
    // EUR charge + USD refund against a USD 2500 invoice: neither matches.
    const imp = importExternalStripeRecords(db, { orgId: o.id, actorId: "owner1", records: [
      { externalId: "ch_eur", type: "charge", amountCents: 2500, currency: "EUR", invoiceId: inv.id },
      { externalId: "re_usd", type: "refund", amountCents: 2500, currency: "USD", invoiceId: inv.id },
    ] });
    assert.equal(imp.ok, true, JSON.stringify(imp));
    rec = reconcileExternalStripe(db, { orgId: o.id, actorId: "owner1" }).reconciliation;
    assert.notEqual(rec.status, "reconciled");
    assert.equal(rec.matched.length, 0);
    assert.equal(rec.currencyMismatches.length, 1);
    assert.equal(rec.typeMismatches.length, 1);
    assert.equal(rec.invoicesWithoutExternal.length, 1);
    // Duplicate externalId with a different amount is a named conflict, whole batch refused.
    const conflict = importExternalStripeRecords(db, { orgId: o.id, actorId: "owner1", records: [
      { externalId: "ch_eur", type: "charge", amountCents: 9999, currency: "EUR", invoiceId: inv.id },
      { externalId: "ch_new", type: "charge", amountCents: 1, currency: "USD" },
    ] });
    assert.equal(conflict.ok, false);
    assert.equal(conflict.error, "external_ref_conflict");
    assert.equal(db.prepare("SELECT COUNT(*) c FROM external_stripe_records WHERE external_id = 'ch_new'").get().c, 0);
    // Identical duplicate stays idempotent.
    const dup = importExternalStripeRecords(db, { orgId: o.id, actorId: "owner1", records: [
      { externalId: "ch_eur", type: "charge", amountCents: 2500, currency: "EUR", invoiceId: inv.id }] });
    assert.equal(dup.ok, true);
    assert.equal(dup.duplicates, 1);
    // Consumption: two correct USD charges, one invoice -> one match, one named duplicate.
    importExternalStripeRecords(db, { orgId: o.id, actorId: "owner1", records: [
      { externalId: "ch_a", type: "charge", amountCents: 2500, currency: "USD", invoiceId: inv.id },
      { externalId: "ch_b", type: "charge", amountCents: 2500, currency: "USD", invoiceId: inv.id },
    ] });
    rec = reconcileExternalStripe(db, { orgId: o.id, actorId: "owner1" }).reconciliation;
    assert.equal(rec.matched.length, 1);
    assert.equal(rec.duplicateInvoiceMatches.length, 1);
    assert.equal(rec.matchedTotalCents, 2500);
    assert.notEqual(rec.status, "reconciled");
  });

  it("P4b external recon clean case reconciles; amount mismatch named, status open", () => {
    const o = org("independent_stripe");
    const q = createQuote(db, { orgId: o.id, actorId: "owner1",
      lines: [{ kind: "service", description: "job", amountCents: 5000 }] }).quote;
    acceptQuote(db, { quoteId: q.id, actorId: "owner1" });
    const inv = createInvoiceFromQuote(db, { quoteId: q.id, actorId: "owner1", milestone: 1 }).invoice;
    importExternalStripeRecords(db, { orgId: o.id, actorId: "owner1", records: [
      { externalId: "ch_ok", type: "charge", amountCents: 2500, currency: "USD", invoiceId: inv.id }] });
    const rec = reconcileExternalStripe(db, { orgId: o.id, actorId: "owner1" }).reconciliation;
    assert.equal(rec.status, "reconciled", JSON.stringify(rec));
    assert.equal(rec.matchedTotalCents, 2500);
  });

  it("P5 tax ID values refused in register fields and quote free text; legacy rows scrubbed on read", () => {
    const o = org("independent_stripe");
    for (const bad of ["EIN 12-3456789", "12-3456789", "owner SSN 123-45-6789", "123 45 6789", "tin: 123456789"]) {
      const e = registerExemption(db, { orgId: o.id, actorId: "owner1", jurisdiction: "US-NY",
        certificateRef: bad, status: "on_file" });
      assert.equal(e.ok, false, bad);
      assert.equal(e.error, "tax_id_not_accepted_here");
      const j = registerJurisdiction(db, { orgId: o.id, actorId: "owner1", jurisdiction: "US-NY",
        registrationStatus: "registered", nexusBasis: bad });
      assert.equal(j.ok, false, bad);
    }
    assert.equal(registerJurisdiction(db, { orgId: o.id, actorId: "owner1", jurisdiction: "123-45-6789",
      registrationStatus: "registered" }).ok, false);
    // Legit certificate reference still works.
    assert.equal(registerExemption(db, { orgId: o.id, actorId: "owner1", jurisdiction: "US-NY",
      certificateRef: "cert_ref_2027_001", status: "on_file" }).ok, true);
    // Free-text sweep: quote line / terms carrying a tax ID refuse.
    assert.equal(createQuote(db, { orgId: o.id, actorId: "owner1",
      lines: [{ kind: "service", description: "job for EIN 12-3456789", amountCents: 100 }] }).ok, false);
    assert.equal(createQuote(db, { orgId: o.id, actorId: "owner1",
      lines: [{ kind: "service", description: "job", amountCents: 100 }],
      terms: { note: "ssn 123-45-6789" } }).ok, false);
    // Legacy row inserted directly is scrubbed on read, never returned.
    db.prepare(`INSERT INTO tax_exemptions (id, org_id, jurisdiction, certificate_ref, status, created_at)
      VALUES ('exm_legacy', ?, 'US-NY', 'EIN 12-3456789', 'on_file', datetime('now'))`).run(o.id);
    const reg = listTaxRegister(db, { orgId: o.id, actorId: "owner1" });
    assert.ok(!JSON.stringify(reg).includes("3456789"), JSON.stringify(reg));
  });

  it("P6 manual quote relabel refused: subscription/hardware by kind or description; legit service passes", () => {
    const o = org();
    const bad = [
      [{ kind: "service", description: "Concord platform subscription monthly", amountCents: 2000 }],
      [{ kind: "service", description: "monthly platform fee", amountCents: 2000 }],
      [{ kind: "membership", description: "membership monthly", amountCents: 2000 }],
      [{ kind: "platform_fee", description: "platform", amountCents: 2000 }],
      [{ kind: "hardware", description: "Server hardware sold by Concord", amountCents: 500000 }],
      [{ kind: "service", description: "Server hardware sold by Concord", amountCents: 500000 }],
      [{ kind: "equipment", description: "equipment sale", amountCents: 500000 }],
      [{ kind: "bogus_kind", description: "whatever", amountCents: 100 }],
      [{ kind: "box_maintenance", description: "maintenance", amountCents: 20000 }],
    ];
    for (const lines of bad) {
      const r = createQuote(db, { orgId: o.id, actorId: "owner1", kind: "manual", lines });
      assert.equal(r.ok, false, JSON.stringify(lines));
    }
    // Quote kind relabel refused too.
    assert.equal(createQuote(db, { orgId: o.id, actorId: "owner1", kind: "box",
      lines: [{ kind: "service", description: "job", amountCents: 100 }] }).ok, false);
    // Legit: labor installing customer-owned hardware; free line.
    const ok = createQuote(db, { orgId: o.id, actorId: "owner1", kind: "manual", lines: [
      { kind: "labor", description: "Install customer-owned hardware on site", amountCents: 10000 },
      { kind: "service", description: "free onboarding", amountCents: 0 },
    ] });
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.equal(ok.quote.totalCents, 10000);
  });

  it("P7 milestone invoices preserve tax amount + basis, split sums to quote tax", () => {
    const o = org();
    const q = createQuote(db, { orgId: o.id, actorId: "owner1",
      lines: [{ kind: "service", description: "job", amountCents: 10000 }],
      taxCents: 1000, taxBasis: "US-NY registered, stated by caller" }).quote;
    assert.equal(q.totalCents, 11000);
    acceptQuote(db, { quoteId: q.id, actorId: "owner1" });
    const i1 = createInvoiceFromQuote(db, { quoteId: q.id, actorId: "owner1", milestone: 1 }).invoice;
    const i2 = createInvoiceFromQuote(db, { quoteId: q.id, actorId: "owner1", milestone: 2 }).invoice;
    for (const inv of [i1, i2]) {
      assert.equal(inv.totalCents, 5500);
      assert.equal(inv.taxCents, 500);
      assert.equal(inv.subtotalCents, 5000);
      assert.equal(inv.taxBasis, "US-NY registered, stated by caller");
    }
    assert.equal(i1.taxCents + i2.taxCents, 1000);
    // Odd tax: largest-remainder split still sums exactly, subtotal+tax=total.
    const q2 = createQuote(db, { orgId: o.id, actorId: "owner1",
      lines: [{ kind: "service", description: "job2", amountCents: 10001 }],
      taxCents: 999, taxBasis: "stated" }).quote;
    acceptQuote(db, { quoteId: q2.id, actorId: "owner1" });
    const a = createInvoiceFromQuote(db, { quoteId: q2.id, actorId: "owner1", milestone: 2 }).invoice;
    const b = createInvoiceFromQuote(db, { quoteId: q2.id, actorId: "owner1", milestone: 1 }).invoice;
    assert.equal(a.taxCents + b.taxCents, 999);
    assert.equal(a.subtotalCents + a.taxCents, a.totalCents);
    assert.equal(b.subtotalCents + b.taxCents, b.totalCents);
    assert.equal(a.totalCents + b.totalCents, 11000);
  });

  it("P8 compute idempotency payload mismatch is a named conflict; same payload idempotent", () => {
    const o = org();
    authorizeCompute(db, { orgId: o.id, actorId: "owner1", capCents: 1000000, routingMode: "concord_routed" });
    const u = recordComputeUsage(db, { orgId: o.id, actorId: "owner1", provider: "p", model: "m",
      providerCostCents: 1000, idempotencyKey: "k1" });
    assert.equal(u.ok, true, JSON.stringify(u));
    const same = recordComputeUsage(db, { orgId: o.id, actorId: "owner1", provider: "p", model: "m",
      providerCostCents: 1000, idempotencyKey: "k1" });
    assert.equal(same.ok, true);
    assert.equal(same.idempotent, true);
    for (const diff of [
      { provider: "p", model: "m", providerCostCents: 999999 },
      { provider: "other", model: "m", providerCostCents: 1000 },
      { provider: "p", model: "other", providerCostCents: 1000 },
    ]) {
      const r = recordComputeUsage(db, { orgId: o.id, actorId: "owner1", ...diff, idempotencyKey: "k1" });
      assert.equal(r.ok, false, JSON.stringify(diff));
      assert.equal(r.error, "compute_idempotency_conflict");
    }
    assert.equal(computeMeter(db, { orgId: o.id, actorId: "owner1" }).meter.usageCount, 1);
  });

  it("P9 warranty: install<=claim<=install+90, garbage/impossible dates refused", () => {
    const o = org();
    const q = createBoxQuote(db, { orgId: o.id, actorId: "owner1", includeInstall: true }).quote;
    acceptQuote(db, { quoteId: q.id, actorId: "owner1", installDate: "2026-01-01" });
    const claim = (claimDate) => checkWarranty(db, { quoteId: q.id, actorId: "owner1", claimDate, defect: true });
    assert.equal(claim("2020-01-01").covered, false);
    assert.equal(claim("2025-12-31").covered, false);
    assert.equal(claim("2026-01-01").covered, true);
    assert.equal(claim("2026-04-01").covered, true); // install + 90 days
    assert.equal(claim("2026-04-02").covered, false);
    for (const bad of ["0000-99-99", "2026-02-30", "not-a-date", "2026-1-1", "", null]) {
      const r = claim(bad);
      assert.equal(r.ok, false, String(bad));
      assert.equal(r.error, "invalid_claim_date");
    }
    // Impossible install date refused at accept, not rolled over.
    const q2 = createBoxQuote(db, { orgId: o.id, actorId: "owner1", includeInstall: true }).quote;
    assert.equal(acceptQuote(db, { quoteId: q2.id, actorId: "owner1", installDate: "2026-02-30" }).ok, false);
  });
});
