// Phase 4 Audit 4 repass pins S1-S2. Each pin fails at 88da778a1
// (plain access/seat/pricing/hardware relabels + verb-led
// access/SaaS abuse accepted; colon/tab/newline-grouped and
// non-Latin-digit tax-ID shapes accepted + legacy unscrubbed),
// except the legit-direction controls, which pass before and after.
// Money OFF throughout; test-fixture shapes only.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up573 } from "../../migrations/573_commercial_invoicing.js";
import { up as up574 } from "../../migrations/574_enterprise_billing.js";
import { up as up575 } from "../../migrations/575_compute_metering.js";
import {
  createOrgAccount, createQuote, createBoxQuote, exportOrgRecords,
  getInvoice, containsTaxIdValue, scrubTaxIdValue,
} from "../../economy/commercial-invoicing.js";
import {
  createEnterpriseContract, invoiceEnterpriseContract, registerJurisdiction,
  registerExemption, listTaxRegister, reconcileExternalStripe,
  buildStripeBillingShape, importExternalStripeRecords,
} from "../../economy/enterprise-billing.js";
import { authorizeCompute, computeMeter, recordComputeUsage } from "../../economy/compute-metering.js";

let db;
beforeEach(() => { db = new Database(":memory:"); up573(db); up574(db); up575(db); });
afterEach(() => db.close());

function org(mode = "concord_direct", name = "Acme") {
  const r = createOrgAccount(db, { ownerUserId: "owner1", name, kind: "business", billingMode: mode });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.org;
}

describe("phase4 audit4 S1-S2", () => {
  it("S1 plain access/seat/pricing/hardware relabels + verb-led access/SaaS refused any manual kind", () => {
    const o = org();
    const bad = [
      // access as the thing sold, plainest forms (Audit 4 verbatim)
      "access for the team", "access to platform", "access to Concord",
      "access for users", "team access", "platform access",
      // verb-led abuse with an access/SaaS/platform object
      "install access", "configure access", "install platform access",
      "setup access", "deploy SaaS", "implement platform access",
      "install subscription", "configure SaaS plan", "deploy platform",
      "implement Concord access", "configure seats", "install user accounts",
      "access setup", "platform access installation", "SaaS deployment",
      // bare seat/user/member/plan/tier nouns
      "10 seats", "seats", "users", "members", "plan", "premium", "pro",
      "10 users", "premium tier", "pro tier", "seat package",
      // pricing/payment synonyms
      "seat-based pricing", "user-based pricing", "monthly rate",
      "annual rate", "monthly price", "monthly payment",
      "recurring payment", "software monthly", "usage billing",
      "usage-based billing", "platform usage fee", "per-seat pricing",
      "monthly software", "recurring billing",
      // plain hardware component nouns
      "graphics card", "SSD", "hard drive", "RAM", "memory module",
      "power supply", "network switch", "cables and adapters",
      "Surface Pro", "SSDs", "network cables", "memory",
    ];
    for (const description of bad) {
      for (const kind of ["service", "labor", "consulting", "training", "materials", "support"]) {
        const r = createQuote(db, { orgId: o.id, actorId: "owner1", kind: "manual",
          lines: [{ kind, description, amountCents: 2000 }] });
        assert.equal(r.ok, false, `${kind}: ${description} must refuse, got ${JSON.stringify(r)}`);
      }
    }
    // Zero pass-through naming hardware still passes.
    const zero = createQuote(db, { orgId: o.id, actorId: "owner1", kind: "manual", lines: [
      { kind: "materials", description: "SSD, graphics card and Surface Pro: customer-owned pass-through",
        amountCents: 0, excludedFromTotal: true },
    ] });
    assert.equal(zero.ok, true, JSON.stringify(zero));
  });

  it("S1 legit service-head/labor/maintenance shapes still pass (head noun, not modifier)", () => {
    const o = org();
    const legit = [
      { kind: "consulting", description: "Seat license audit consulting", amountCents: 10000 },
      { kind: "consulting", description: "Platform access review consulting", amountCents: 10000 },
      { kind: "consulting", description: "Access fee audit consulting", amountCents: 10000 },
      { kind: "consulting", description: "Membership migration consulting", amountCents: 10000 },
      { kind: "training", description: "Subscription model training", amountCents: 10000 },
      { kind: "consulting", description: "Access-control consulting", amountCents: 10000 },
      { kind: "labor", description: "Access-control installation labor", amountCents: 10000 },
      { kind: "labor", description: "Install customer-owned hardware on site", amountCents: 10000 },
      { kind: "labor", description: "Install customer-owned SSD", amountCents: 10000 },
      { kind: "labor", description: "Configure customer-owned server, on-site labor", amountCents: 10000 },
      { kind: "labor", description: "Graphics card installation labor", amountCents: 10000 },
      { kind: "labor", description: "Hard drive repair labor", amountCents: 10000 },
      { kind: "service", description: "Maintenance for customer-owned server", amountCents: 20000 },
      { kind: "service", description: "Monthly maintenance agreement (scoped service)", amountCents: 20000 },
      { kind: "service", description: "Annual maintenance plan", amountCents: 240000 },
      { kind: "training", description: "Platform training for new staff", amountCents: 10000 },
      { kind: "consulting", description: "Migration plan for customer systems", amountCents: 10000 },
      { kind: "service", description: "Appointment: configure the node with the customer", amountCents: 50000 },
      { kind: "service", description: "Free onboarding", amountCents: 0 },
      { kind: "materials", description: "Hardware: customer-owned, excluded pass-through",
        amountCents: 0, excludedFromTotal: true },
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

  it("S2 any-separator + unicode-digit tax-ID shapes refused all commercial inputs; legit pass", () => {
    const o = org("independent_stripe");
    const shapes = [
      // any non-alphanumeric separator run between digit groups
      "123:45:6789", "123\t45\t6789", "123\n45\n6789", "123;45;6789",
      "123|45|6789", "123+45+6789", "123\\45\\6789", "123~45~6789",
      "123=45=6789", "123#45#6789", "123*45*6789", "[123] 45 6789",
      "123 : 45 : 6789", "(123)45-6789", "123--45--6789",
      // unicode decimal digits folded before exactly-9 detection
      "١٢٣٤٥٦٧٨٩", "١٢٣-٤٥-٦٧٨٩", "१२३४५६७८९", "१२३-४५-६७८९",
      "１２３４５６７８９", "১২৩৪৫৬৭৮৯", "๑๒๓๔๕๖๗๘๙",
      "123-٤٥-6789", "cert١٢٣٤٥٦٧٨٩",
    ];
    for (const bad of shapes) {
      assert.equal(containsTaxIdValue(bad), true, `contains ${JSON.stringify(bad)}`);
      assert.ok(!scrubTaxIdValue(`x ${bad} y`).includes(bad), `scrub ${JSON.stringify(bad)}`);
      const e = registerExemption(db, { orgId: o.id, actorId: "owner1", jurisdiction: "US-NY",
        certificateRef: bad, status: "on_file" });
      assert.equal(e.ok, false, `certificateRef ${JSON.stringify(bad)}`);
      assert.equal(e.error, "tax_id_not_accepted_here");
    }
    // Swept across commercial inputs, not only the register.
    assert.equal(createOrgAccount(db, { ownerUserId: "u9", name: "123:45:6789 LLC",
      kind: "business", billingMode: "concord_direct" }).ok, false);
    assert.equal(createOrgAccount(db, { ownerUserId: "u9", name: "١٢٣٤٥٦٧٨٩ LLC",
      kind: "business", billingMode: "concord_direct" }).ok, false);
    assert.equal(createQuote(db, { orgId: o.id, actorId: "owner1", lines: [
      { kind: "service", description: "job 123\t45\t6789", amountCents: 100 }] }).ok, false);
    assert.equal(buildStripeBillingShape(db, { orgId: o.id, actorId: "owner1",
      amountCents: 100, description: "123;45;6789" }).ok, false);
    assert.equal(importExternalStripeRecords(db, { orgId: o.id, actorId: "owner1", records: [
      { externalId: "123|45|6789", type: "charge", amountCents: 100, currency: "USD" }] }).ok, false);
    authorizeCompute(db, { orgId: o.id, actorId: "owner1", capCents: 100000, routingMode: "concord_routed" });
    assert.equal(recordComputeUsage(db, { orgId: o.id, actorId: "owner1",
      provider: "١٢٣٤٥٦٧٨٩", model: "m", providerCostCents: 100,
      idempotencyKey: "k-s2" }).ok, false);
    // Legit refs/dates/phone/money/UUID/10-digit pass unflagged.
    for (const good of ["cert_ref_2027_001", "INV-2027-001234", "cert-2027-001",
      "pi_test_123456789", "1234567890", "2027-01-10", "555-123-4567",
      "+1 555-123-4567", "(555) 123-4567", "123,456,789",
      "550e8400-e29b-41d4-a716-446655440000", "12:34:56"]) {
      assert.equal(containsTaxIdValue(good), false, `legit ${good}`);
    }
    const basis = registerJurisdiction(db, { orgId: o.id, actorId: "owner1",
      jurisdiction: "US-NY", registrationStatus: "registered",
      nexusBasis: "paid $1,234,567.89 on 2027-01-10, call 555-123-4567" });
    assert.equal(basis.ok, true, JSON.stringify(basis));
  });

  it("S2 legacy separator/unicode-digit rows scrubbed register/export/invoice/Stripe/meter/recon; CSV amounts intact", () => {
    const o = org("independent_stripe");
    const legacy = ["123:45:6789", "123\t45\t6789", "123;45;6789",
      "١٢٣٤٥٦٧٨٩", "१२३-४५-६७८९", "[123] 45 6789"];
    legacy.forEach((ref, i) => {
      db.prepare(`INSERT INTO tax_exemptions (id, org_id, jurisdiction, certificate_ref, status, created_at)
        VALUES (?, ?, 'US-NY', ?, 'on_file', datetime('now'))`).run(`exm_s${i}`, o.id, ref);
    });
    const reg = listTaxRegister(db, { orgId: o.id, actorId: "owner1" });
    for (const leak of legacy) {
      assert.ok(!JSON.stringify(reg).includes(leak),
        `register leaks ${JSON.stringify(leak)}: ${JSON.stringify(reg)}`);
    }
    db.prepare(`INSERT INTO commercial_quotes (id, org_id, kind, status, lines_json, total_cents,
      milestones_json, terms_json, billing_mode, merchant_of_record, charge_type, created_by,
      policy_version, created_at) VALUES ('quo_slegacy', ?, 'manual', 'accepted',
      '[{"kind":"service","description":"job 123:45:6789","amountCents":123456789}]', 123456789, '[]',
      '{"note":"١٢٣٤٥٦٧٨٩"}', 'independent_stripe', 'business', 'direct', 'owner1', 'v', datetime('now'))`).run(o.id);
    db.prepare(`INSERT INTO commercial_invoices (id, org_id, kind, lines_json, subtotal_cents,
      total_cents, billing_mode, merchant_of_record, charge_type, funds_control,
      stripe_shape_json, created_by, policy_version, created_at)
      VALUES ('inv_slegacy', ?, 'manual',
      '[{"kind":"service","description":"Maintenance 123;45;6789","amountCents":123456789}]',
      123456789, 123456789,
      'independent_stripe', 'business', 'direct', 'business',
      '{"description":"१२३४५६७८९"}', 'owner1', 'v', datetime('now'))`).run(o.id);
    db.prepare(`INSERT INTO external_stripe_records (id, org_id, external_id, type, amount_cents, currency, invoice_id, created_at)
      VALUES ('ext_slegacy', ?, '123|45|6789', 'charge', 100, 'USD', 'inv_slegacy', datetime('now'))`).run(o.id);
    authorizeCompute(db, { orgId: o.id, actorId: "owner1", capCents: 100000, routingMode: "concord_routed" });
    const auth = db.prepare("SELECT id FROM compute_authorizations").get();
    db.prepare(`INSERT INTO compute_usage_records (id, org_id, authorization_id, agent_id,
      provider, model, provider_cost_cents, routing_fee_cents, total_cents, routing_mode,
      idempotency_key, recorded_by, policy_version, created_at)
      VALUES ('use_slegacy', ?, ?, 'agent1', '123:45:6789', 'm', 100, 5, 105,
      'concord_routed', 'k-slegacy', 'owner1', 'v', datetime('now'))`).run(o.id, auth.id);
    for (const [label, out] of [
      ["export", exportOrgRecords(db, { orgId: o.id, actorId: "owner1" })],
      ["invoice", getInvoice(db, { invoiceId: "inv_slegacy", actorId: "owner1" })],
      ["recon", reconcileExternalStripe(db, { orgId: o.id, actorId: "owner1" })],
      ["stripe", buildStripeBillingShape(db, { orgId: o.id, actorId: "owner1",
        amountCents: 100, description: "contract" })],
      ["meter", computeMeter(db, { orgId: o.id, actorId: "owner1" })],
    ]) {
      const text = JSON.stringify(out);
      for (const leak of ["123:45", "123;45", "123|45", "١٢٣٤٥", "१२३४५"]) {
        assert.ok(!text.includes(leak), `${label} leaks ${leak}: ${text}`);
      }
    }
    // Export CSV cent amounts are numeric fields, never scrub-mangled.
    const exported = exportOrgRecords(db, { orgId: o.id, actorId: "owner1" });
    assert.ok(exported.export.csv.includes("123456789"),
      `csv amount mangled: ${exported.export.csv}`);
  });
});
