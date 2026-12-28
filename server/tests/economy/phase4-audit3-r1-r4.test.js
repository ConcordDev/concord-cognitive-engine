// Phase 4 Audit 3 repass pins R1-R4. Each pin fails at eea3b99c2
// (plain plural/hyphen/plan/access/hardware relabels + labor
// carve-out abuse, unicode/underscore/label-glued tax-ID shapes +
// legacy scrub, maintenance honesty edges, consulting false
// positives). Money OFF throughout; test-fixture shapes only.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up573 } from "../../migrations/573_commercial_invoicing.js";
import { up as up574 } from "../../migrations/574_enterprise_billing.js";
import { up as up575 } from "../../migrations/575_compute_metering.js";
import {
  createOrgAccount, createQuote, createBoxQuote, acceptQuote,
  createInvoiceFromQuote, recordInvoicePayment, reverseInvoicePayment,
  getInvoice, createMaintenanceAgreement, openServiceRequest,
  completeServiceRequest, rolloverMaintenanceMonth, exportOrgRecords,
  containsTaxIdValue,
} from "../../economy/commercial-invoicing.js";
import {
  createEnterpriseContract, invoiceEnterpriseContract, registerJurisdiction,
  registerExemption, listTaxRegister, reconcileExternalStripe,
  buildStripeBillingShape,
} from "../../economy/enterprise-billing.js";
import { authorizeCompute, computeMeter } from "../../economy/compute-metering.js";

let db;
beforeEach(() => { db = new Database(":memory:"); up573(db); up574(db); up575(db); });
afterEach(() => db.close());

function org(mode = "concord_direct", name = "Acme") {
  const r = createOrgAccount(db, { ownerUserId: "owner1", name, kind: "business", billingMode: mode });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.org;
}
let paySeq = 0;
function payInvoice(invoice) {
  const pay = recordInvoicePayment(db, { invoiceId: invoice.id, actorId: "owner1",
    amountCents: invoice.totalCents, method: "stripe_test_fixture",
    externalRef: `pi_test_r3_${++paySeq}`, testFixture: true });
  assert.equal(pay.ok, true, JSON.stringify(pay));
  return pay;
}
function maintenanceQuote(o, months, { payMilestones = [1, 2] } = {}) {
  const q = createQuote(db, { orgId: o.id, actorId: "owner1", kind: "manual", lines: [
    { kind: "service", description: `Maintenance service agreement x${months} month(s)`,
      amountCents: 20000 * months, months },
  ] });
  assert.equal(q.ok, true, JSON.stringify(q));
  acceptQuote(db, { quoteId: q.quote.id, actorId: "owner1" });
  const invoices = {};
  for (const milestone of [1, 2]) {
    invoices[milestone] = createInvoiceFromQuote(db,
      { quoteId: q.quote.id, actorId: "owner1", milestone }).invoice;
    if (payMilestones.includes(milestone)) payInvoice(invoices[milestone]);
  }
  return { quote: q.quote, invoices };
}
function spend(agreementId, title, minutes, now) {
  const r = openServiceRequest(db, { agreementId, actorId: "owner1", title, now });
  assert.equal(r.ok, true, JSON.stringify(r));
  return completeServiceRequest(db,
    { requestId: r.request.id, actorId: "owner1", minutesUsed: minutes, now });
}

describe("phase4 audit3 R1-R4", () => {
  it("R1 plain plural/hyphen/plan/access/hosting/hardware relabels refused any manual kind", () => {
    const o = org();
    const bad = [
      // plurals / hyphenated (Audit 3 verbatim family)
      "subscriptions", "Subscriptions for the team", "memberships", "MEMBERSHIPS",
      "monthly fees", "access fees", "seat licenses", "platform plans", "user licenses",
      "monthly-access-fee", "access-fee", "seat-license", "platform-access",
      "monthly_access_fee", "access_fee", "seat_license",
      // plain plan/access/hosting/billing words
      "SaaS", "monthly billing", "annual billing", "support plan",
      "annual support plan", "premium plan", "team plan", "pro plan",
      "hosting plan", "cloud access", "hosted access", "login access",
      "licensing fee", "renewal fee", "platform charge", "users monthly",
      "members-only access", "Concord Pro monthly", "hosting",
      "cloud hosting monthly", "service agreement monthly", "support agreement",
      "support agreements", "monthly support", "recurring support plan",
      "per-seat access", "seat access monthly", "member access", "annual access fee",
      // hardware nouns
      "desktop", "PC", "mini PC", "Raspberry Pi", "phone", "iPad", "MacBook",
      "desktops", "laptops", "servers", "new desktop computer", "smartphone",
      // labor carve-out abuse: service word appended to a hardware sale
      "hardware + maintenance", "server maintenance included",
      "laptop with training", "server with appointment",
      "GPU node with maintenance", "new server + on-site install",
      "hardware, customer-owned", "customer-owned hardware",
      "desktop with support visit", "phone plus training",
      "MacBook including maintenance", "training with laptop included",
    ];
    for (const description of bad) {
      for (const kind of ["service", "labor", "consulting", "training", "materials", "support"]) {
        const r = createQuote(db, { orgId: o.id, actorId: "owner1", kind: "manual",
          lines: [{ kind, description, amountCents: 2000 }] });
        assert.equal(r.ok, false, `${kind}: ${description} must refuse, got ${JSON.stringify(r)}`);
      }
    }
  });

  it("R4/R1 legit service-head/labor/maintenance shapes pass (head noun, not modifier)", () => {
    const o = org();
    const legit = [
      // R4 false positives: subscription words are modifiers, service is head
      { kind: "consulting", description: "Membership migration consulting", amountCents: 10000 },
      { kind: "training", description: "Subscription model training", amountCents: 10000 },
      { kind: "consulting", description: "Access fee audit consulting", amountCents: 10000 },
      { kind: "consulting", description: "SaaS migration consulting", amountCents: 10000 },
      { kind: "consulting", description: "Access-control consulting", amountCents: 10000 },
      { kind: "consulting", description: "Accessibility consulting", amountCents: 10000 },
      { kind: "consulting", description: "Remote-access setup labor", amountCents: 10000 },
      { kind: "consulting", description: "Cloud migration consulting", amountCents: 10000 },
      { kind: "consulting", description: "Hosting migration consulting", amountCents: 10000 },
      { kind: "consulting", description: "Billing model audit consulting", amountCents: 10000 },
      // genuine labor structure: verb-led or service head noun
      { kind: "labor", description: "Install customer-owned hardware on site", amountCents: 10000 },
      { kind: "labor", description: "Hardware installation labor", amountCents: 10000 },
      { kind: "labor", description: "Configure customer-owned server, on-site labor", amountCents: 10000 },
      { kind: "labor", description: "Repair customer-owned laptop", amountCents: 10000 },
      { kind: "labor", description: "Server setup labor", amountCents: 10000 },
      { kind: "labor", description: "Workstation setup labor", amountCents: 10000 },
      { kind: "support", description: "Desktop support visit", amountCents: 10000 },
      { kind: "training", description: "Platform training for new staff", amountCents: 10000 },
      { kind: "training", description: "Laptop training", amountCents: 10000 },
      { kind: "training", description: "Phone training for staff", amountCents: 10000 },
      { kind: "service", description: "Appointment: configure the node with the customer", amountCents: 50000 },
      { kind: "service", description: "Appointment setup", amountCents: 50000 },
      // scoped maintenance service (not a subscription)
      { kind: "service", description: "Maintenance service agreement x2 month(s)", amountCents: 40000 },
      { kind: "service", description: "Monthly maintenance agreement (scoped service)", amountCents: 20000 },
      { kind: "service", description: "Annual maintenance plan", amountCents: 240000 },
      { kind: "service", description: "Maintenance visit", amountCents: 20000 },
      { kind: "service", description: "Monthly maintenance fee (scoped service)", amountCents: 20000 },
      { kind: "service", description: "Free onboarding", amountCents: 0 },
      { kind: "materials", description: "Hardware: customer-owned, excluded pass-through",
        amountCents: 0, excludedFromTotal: true },
      { kind: "consulting", description: "Migration plan for customer systems", amountCents: 10000 },
      { kind: "consulting", description: "Project plan and training plan", amountCents: 10000 },
    ];
    const ok = createQuote(db, { orgId: o.id, actorId: "owner1", kind: "manual", lines: legit });
    assert.equal(ok.ok, true, JSON.stringify(ok));
    // Box + enterprise ruled lines unchanged through their own flows.
    const box = createBoxQuote(db, { orgId: o.id, actorId: "owner1",
      includeInstall: true, includeNode: true, maintenanceMonths: 2,
      appointments: [{ scope: "install hardware with customer", minutes: 120 }] });
    assert.equal(box.ok, true, JSON.stringify(box));
    assert.equal(box.quote.totalCents, 50000 + 100000 + 50000 + 40000);
    const c = createEnterpriseContract(db, { orgId: o.id, actorId: "owner1",
      segment: "school", tier: "private_compute", clusterCents: 5000000,
      maintenanceMonthlyCents: 20000, termMonths: 12 });
    assert.equal(c.ok, true, JSON.stringify(c));
    assert.equal(invoiceEnterpriseContract(db,
      { contractId: c.contract.id, actorId: "owner1", periodLabel: "2027-01" }).ok, true);
  });

  it("R2 unicode/underscore/comma/paren/regrouped/glued tax-ID shapes refused; legit refs pass", () => {
    const o = org("independent_stripe");
    const shapes = [
      "123–45–6789", "123—45—6789", "123_45_6789", "123,45,6789",
      "(123) 45-6789", "cert123456789", "x123456789", "123456789x",
      "123.456.789", "1234 56789", "1 2 3 4 5 6 7 8 9",
      "１２３４５６７８９", "１２３－４５－６７８９", "ｃｅｒｔ123456789",
      "123 456 789", "12345 6789", "1-2-3-4-5-6-7-8-9",
      "123_456_789", "SSN123456789", "cert 123456789", "123456789",
    ];
    for (const bad of shapes) {
      assert.equal(containsTaxIdValue(bad), true, `contains ${bad}`);
      const e = registerExemption(db, { orgId: o.id, actorId: "owner1", jurisdiction: "US-NY",
        certificateRef: bad, status: "on_file" });
      assert.equal(e.ok, false, `certificateRef ${bad}`);
      assert.equal(e.error, "tax_id_not_accepted_here");
    }
    // Legit prefixed/segmented refs, dates, phone, 10-digit orders,
    // money/thousands amounts are not 9-digit tax IDs.
    for (const good of ["cert_ref_2027_001", "INV-2027-001234", "cert-2027-001",
      "pi_test_123456789", "1234567890", "2027-01-10", "555-123-4567",
      "(555) 123-4567", "123,456,789"]) {
      assert.equal(containsTaxIdValue(good), false, `legit ${good}`);
      assert.equal(registerExemption(db, { orgId: o.id, actorId: "owner1", jurisdiction: "US-NY",
        certificateRef: good, status: "on_file" }).ok, true, good);
    }
    const basis = registerJurisdiction(db, { orgId: o.id, actorId: "owner1",
      jurisdiction: "US-NY", registrationStatus: "registered",
      nexusBasis: "paid $1,234,567.89 on 2027-01-10, call 555-123-4567" });
    assert.equal(basis.ok, true, JSON.stringify(basis));
    // Swept across commercial inputs, not only the register.
    assert.equal(createQuote(db, { orgId: o.id, actorId: "owner1", lines: [
      { kind: "service", description: "job cert123456789", amountCents: 100 }] }).ok, false);
    assert.equal(createOrgAccount(db, { ownerUserId: "u9", name: "123–45–6789 LLC",
      kind: "business", billingMode: "concord_direct" }).ok, false);
  });

  it("R2 legacy unicode/underscore/glued rows scrubbed on read/export/invoice/Stripe/recon/meter", () => {
    const o = org("independent_stripe");
    db.prepare(`INSERT INTO tax_exemptions (id, org_id, jurisdiction, certificate_ref, status, created_at)
      VALUES ('exm_r1', ?, 'US-NY', '123–45–6789', 'on_file', datetime('now')),
             ('exm_r2', ?, 'US-NY', '123_45_6789', 'on_file', datetime('now')),
             ('exm_r3', ?, 'US-NY', 'cert123456789', 'on_file', datetime('now')),
             ('exm_r4', ?, 'US-NY', '１２３４５６７８９', 'on_file', datetime('now')),
             ('exm_r5', ?, 'US-NY', '1 2 3 4 5 6 7 8 9', 'on_file', datetime('now'))`)
      .run(o.id, o.id, o.id, o.id, o.id);
    const reg = listTaxRegister(db, { orgId: o.id, actorId: "owner1" });
    for (const leak of ["123–45", "123_45", "cert123456789", "１２３", "1 2 3 4"]) {
      assert.ok(!JSON.stringify(reg).includes(leak), `register leaks ${leak}: ${JSON.stringify(reg)}`);
    }
    db.prepare(`INSERT INTO commercial_quotes (id, org_id, kind, status, lines_json, total_cents,
      milestones_json, terms_json, billing_mode, merchant_of_record, charge_type, created_by,
      policy_version, created_at) VALUES ('quo_rlegacy', ?, 'manual', 'accepted',
      '[{"kind":"service","description":"job 123–45–6789","amountCents":100}]', 100, '[]',
      '{"note":"cert123456789"}', 'independent_stripe', 'business', 'direct', 'owner1', 'v', datetime('now'))`).run(o.id);
    db.prepare(`INSERT INTO commercial_invoices (id, org_id, kind, lines_json, subtotal_cents,
      total_cents, billing_mode, merchant_of_record, charge_type, funds_control,
      stripe_shape_json, created_by, policy_version, created_at)
      VALUES ('inv_rlegacy', ?, 'manual',
      '[{"kind":"service","description":"Maintenance 123_45_6789","amountCents":100}]', 100, 100,
      'independent_stripe', 'business', 'direct', 'business',
      '{"description":"123—45—6789"}', 'owner1', 'v', datetime('now'))`).run(o.id);
    db.prepare(`INSERT INTO external_stripe_records (id, org_id, external_id, type, amount_cents, currency, invoice_id, created_at)
      VALUES ('ext_rlegacy', ?, '123_45_6789', 'charge', 100, 'USD', 'inv_rlegacy', datetime('now'))`).run(o.id);
    authorizeCompute(db, { orgId: o.id, actorId: "owner1", capCents: 100000, routingMode: "concord_routed" });
    const auth = db.prepare("SELECT id FROM compute_authorizations").get();
    db.prepare(`INSERT INTO compute_usage_records (id, org_id, authorization_id, agent_id,
      provider, model, provider_cost_cents, routing_fee_cents, total_cents, routing_mode,
      idempotency_key, recorded_by, policy_version, created_at)
      VALUES ('use_rlegacy', ?, ?, 'agent1', '123–45–6789', 'm', 100, 5, 105,
      'concord_routed', 'k-rlegacy', 'owner1', 'v', datetime('now'))`).run(o.id, auth.id);
    for (const [label, out] of [
      ["export", exportOrgRecords(db, { orgId: o.id, actorId: "owner1" })],
      ["invoice", getInvoice(db, { invoiceId: "inv_rlegacy", actorId: "owner1" })],
      ["recon", reconcileExternalStripe(db, { orgId: o.id, actorId: "owner1" })],
      ["stripe", buildStripeBillingShape(db, { orgId: o.id, actorId: "owner1",
        amountCents: 100, description: "contract" })],
      ["meter", computeMeter(db, { orgId: o.id, actorId: "owner1" })],
    ]) {
      const text = JSON.stringify(out);
      for (const leak of ["45–6789", "45—6789", "123_45", "cert123456789"]) {
        assert.ok(!text.includes(leak), `${label} leaks ${leak}: ${text}`);
      }
    }
  });

  it("R3 spend/rollover blocked after payment reversal (net paid rechecked)", () => {
    const o = org();
    const { quote } = maintenanceQuote(o, 1);
    const ag = createMaintenanceAgreement(db, { orgId: o.id, actorId: "owner1",
      quoteId: quote.id, startPeriod: "2027-01", now: "2027-01-15" });
    assert.equal(ag.ok, true, JSON.stringify(ag));
    assert.equal(ag.agreement.paidMonths, 1);
    // Full reversal (chargeback of both milestones): minutes no longer spendable.
    const payments = db.prepare(
      "SELECT id FROM commercial_payments WHERE kind = 'payment' ORDER BY rowid").all();
    for (const p of payments) {
      assert.equal(reverseInvoicePayment(db,
        { paymentId: p.id, actorId: "owner1", reason: "chargeback" }).ok, true);
    }
    const blocked = openServiceRequest(db, { agreementId: ag.agreement.id,
      actorId: "owner1", title: "work", now: "2027-01-15" });
    assert.equal(blocked.ok, false, JSON.stringify(blocked));
    assert.equal(blocked.error, "maintenance_payment_required");
    assert.equal(blocked.paidMonths, 0);
    // Partial reversal: paid 2mo, spend Jan, reverse one milestone
    // (net paid drops to 1mo) -> February rollover cannot unlock.
    const o2 = org();
    const two = maintenanceQuote(o2, 2);
    const ag2 = createMaintenanceAgreement(db, { orgId: o2.id, actorId: "owner1",
      quoteId: two.quote.id, startPeriod: "2027-01", now: "2027-01-15" }).agreement;
    assert.equal(spend(ag2.id, "jan", 120, "2027-01-15").agreement.availableMinutes, 0);
    const second = db.prepare(`SELECT p.id FROM commercial_payments p
      JOIN commercial_invoices i ON i.id = p.invoice_id
      WHERE i.quote_id = ? AND i.milestone = 2 AND p.kind = 'payment'`).get(two.quote.id);
    assert.equal(reverseInvoicePayment(db,
      { paymentId: second.id, actorId: "owner1", reason: "chargeback" }).ok, true);
    const roll = rolloverMaintenanceMonth(db, { agreementId: ag2.id, actorId: "owner1",
      periodLabel: "2027-02", now: "2027-02-01" });
    assert.equal(roll.ok, false, JSON.stringify(roll));
    assert.equal(roll.error, "maintenance_payment_required");
    assert.equal(roll.paidMonths, 1);
  });

  it("R3 Box accepted-unpaid not spendable, paidMonths honest, maintenanceMonths capped", () => {
    const o = org();
    for (const months of [37, 1200, -1, 1.5]) {
      assert.equal(createBoxQuote(db, { orgId: o.id, actorId: "owner1",
        maintenanceMonths: months }).ok, false, `months ${months}`);
    }
    assert.equal(createBoxQuote(db, { orgId: o.id, actorId: "owner1",
      maintenanceMonths: 36 }).ok, true);
    const box = createBoxQuote(db, { orgId: o.id, actorId: "owner1",
      includeInstall: true, includeNode: true, maintenanceMonths: 2 }).quote;
    const accepted = acceptQuote(db, { quoteId: box.id, actorId: "owner1" });
    const bag = accepted.maintenanceAgreement;
    assert.equal(bag.termMonths, 2);
    assert.equal(bag.paidMonths, 0, JSON.stringify(bag));
    const nowPeriod = new Date().toISOString().slice(0, 7);
    const blocked = openServiceRequest(db, { agreementId: bag.id, actorId: "owner1",
      title: "work", now: `${nowPeriod}-15` });
    assert.equal(blocked.ok, false, JSON.stringify(blocked));
    assert.equal(blocked.error, "maintenance_payment_required");
    // Mixed Box quote: first milestone alone does not allocate to
    // maintenance; whole quote paid unlocks both paid months.
    const inv1 = createInvoiceFromQuote(db, { quoteId: box.id, actorId: "owner1", milestone: 1 }).invoice;
    payInvoice(inv1);
    assert.equal(openServiceRequest(db, { agreementId: bag.id, actorId: "owner1",
      title: "work", now: `${nowPeriod}-15` }).ok, false);
    const inv2 = createInvoiceFromQuote(db, { quoteId: box.id, actorId: "owner1", milestone: 2 }).invoice;
    payInvoice(inv2);
    const again = createMaintenanceAgreement(db, { orgId: o.id, actorId: "owner1",
      quoteId: box.id, now: `${nowPeriod}-15` });
    assert.equal(again.ok, true, JSON.stringify(again));
    assert.equal(again.agreement.id, bag.id);
    assert.equal(again.agreement.paidMonths, 2);
    assert.equal(spend(bag.id, "paid work", 120, `${nowPeriod}-15`).agreement.availableMinutes, 0);
  });

  it("R3 paid term derived from paid months: smaller caller term loses no paid month", () => {
    const o = org();
    const { quote } = maintenanceQuote(o, 2);
    const ag = createMaintenanceAgreement(db, { orgId: o.id, actorId: "owner1",
      quoteId: quote.id, termMonths: 1, startPeriod: "2027-01", now: "2027-01-15" });
    assert.equal(ag.ok, true, JSON.stringify(ag));
    assert.equal(ag.agreement.termMonths, 2, JSON.stringify(ag.agreement));
    assert.equal(ag.agreement.endPeriod, "2027-02");
    assert.equal(ag.agreement.paidMonths, 2);
    assert.equal(spend(ag.agreement.id, "jan", 120, "2027-01-15").agreement.availableMinutes, 0);
    assert.equal(rolloverMaintenanceMonth(db, { agreementId: ag.agreement.id,
      actorId: "owner1", periodLabel: "2027-02", now: "2027-02-01" }).ok, true);
    assert.equal(spend(ag.agreement.id, "feb", 120, "2027-02-01").agreement.status, "exhausted");
    // Idempotent return after exhaustion still reports the full paid term.
    const again = createMaintenanceAgreement(db, { orgId: o.id, actorId: "owner1",
      quoteId: quote.id, termMonths: 1, now: "2027-02-01" });
    assert.equal(again.ok, true, JSON.stringify(again));
    assert.equal(again.agreement.id, ag.agreement.id);
    assert.equal(again.agreement.termMonths, 2);
    assert.equal(again.agreement.paidMonths, 2);
    // Half-paid first, remainder paid later: term extends, month not lost.
    const o2 = org();
    const half = maintenanceQuote(o2, 2, { payMilestones: [1] });
    const hag = createMaintenanceAgreement(db, { orgId: o2.id, actorId: "owner1",
      quoteId: half.quote.id, startPeriod: "2027-01", now: "2027-01-15" }).agreement;
    assert.equal(hag.termMonths, 1);
    assert.equal(hag.paidMonths, 1);
    assert.equal(spend(hag.id, "jan", 120, "2027-01-15").agreement.status, "exhausted");
    payInvoice(half.invoices[2]);
    const extended = createMaintenanceAgreement(db, { orgId: o2.id, actorId: "owner1",
      quoteId: half.quote.id, now: "2027-02-01" });
    assert.equal(extended.ok, true, JSON.stringify(extended));
    assert.equal(extended.agreement.id, hag.id);
    assert.equal(extended.agreement.termMonths, 2);
    assert.equal(extended.agreement.paidMonths, 2);
    assert.equal(extended.agreement.status, "active");
    assert.equal(rolloverMaintenanceMonth(db, { agreementId: hag.id, actorId: "owner1",
      periodLabel: "2027-02", now: "2027-02-01" }).ok, true);
    assert.equal(spend(hag.id, "feb", 120, "2027-02-01").agreement.availableMinutes, 0);
  });

  it("R3 backdated install date cannot unlock same-day catch-up (creation anchor)", () => {
    const o = org();
    const box = createBoxQuote(db, { orgId: o.id, actorId: "owner1",
      maintenanceMonths: 12 }).quote;
    const accepted = acceptQuote(db, { quoteId: box.id, actorId: "owner1",
      installDate: "2026-02-10" });
    const bag = accepted.maintenanceAgreement;
    const nowPeriod = new Date().toISOString().slice(0, 7);
    assert.equal(bag.startPeriod, nowPeriod, JSON.stringify(bag));
    assert.equal(bag.currentPeriod, nowPeriod);
    assert.equal(bag.paidMonths, 0);
    for (const milestone of [1, 2]) {
      payInvoice(createInvoiceFromQuote(db,
        { quoteId: box.id, actorId: "owner1", milestone }).invoice);
    }
    // Same day: only the creation period's 120 minutes, no elapsed
    // catch-up rollovers into future periods.
    assert.equal(spend(bag.id, "today", 120, `${nowPeriod}-15`).agreement.availableMinutes, 0);
    const [y, m] = nowPeriod.split("-").map(Number);
    const next = `${y + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}`;
    const roll = rolloverMaintenanceMonth(db, { agreementId: bag.id, actorId: "owner1",
      periodLabel: next, now: `${nowPeriod}-15` });
    assert.equal(roll.ok, false, JSON.stringify(roll));
    assert.equal(roll.error, "rollover_period_in_future");
  });
});
