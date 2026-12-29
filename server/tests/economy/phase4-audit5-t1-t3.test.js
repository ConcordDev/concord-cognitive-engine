// Phase 4 Audit 5 repass pins T1-T3. Each pin fails at 71287dcdb
// (plain container/pricing/provisioning/hardware synonyms accepted,
// legit service-head container/pricing shapes refused, tax ID with
// any adjacent number evading refusal + legacy scrub; the legit
// pin also fails before, on ref+adjacent-number over-flagging).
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
const MANUAL_KINDS = ["service", "labor", "consulting", "training", "travel", "materials", "support"];
function quoteLine(o, description, kind = "service", amountCents = 2000) {
  return createQuote(db, { orgId: o.id, actorId: "owner1", kind: "manual",
    lines: [{ kind, description, amountCents }] });
}

describe("phase4 audit5 T1-T3", () => {
  it("T1 plain container/adjunct/pricing/provisioning/hardware relabels refused amount>0 any manual kind", () => {
    const o = org();
    const containerModifiers = ["access", "seat", "user", "platform", "premium",
      "team", "pro", "school", "district", "company"];
    const containerHeads = ["bundle", "pack", "edition", "option", "package"];
    const bad = [
      // container head x sale modifier, combinatorial (Audit 5 T1)
      ...containerModifiers.flatMap((m) => containerHeads.map((h) => `${m} ${h}`)),
      "business package", "enterprise bundle", "member pack", "concord edition",
      "cloud option", "software package", "starter pack", "monthly bundle",
      "annual package", "recurring edition", "usage pack", "compute bundle",
      "access program", "team program",
      // bare container heads: no service modifier, refuse named
      "bundle", "pack", "edition", "option", "package", "program",
      // adjunct / quantifier forms
      "access: team", "access (team)", "access / team", "access - team edition",
      "access team", "seats x 10", "seats x10", "10 x seats", "seat count 10",
      "seat count", "user count", "access rights", "usage rights",
      "accounts", "account", "team accounts", "school accounts",
      "credentials for team", "credentials", "login credentials",
      "entitlements", "team entitlements", "access entitlements",
      // pricing head x sale/recurring/usage modifier, combinatorial
      ...["monthly", "annual", "seat", "access", "recurring", "usage",
        "platform", "compute"].flatMap((m) =>
        ["cost", "bill", "dues", "total", "amount", "credits"].map((h) => `${m} ${h}`)),
      "pay monthly", "monthly pay", "cost per month", "price per month",
      "per month", "per year", "fee per month", "metered billing",
      "metered usage", "metered compute", "metered",
      // bare pricing heads: no service modifier, refuse named
      "cost", "bill", "dues", "total", "amount", "credits",
      // provisioning / activation nouns x sale modifier + bare
      ...["access", "seat", "user", "platform", "account", "login", "team",
        "member", "premium", "pro", "school"].flatMap((m) =>
        [`${m} provisioning`, `${m} activation`]),
      "provisioning", "activation", "provisioning fee", "activation fee",
      "activation package", "account creation", "user creation",
      // provisioning verbs x sale-artifact objects
      ...["provision", "activate", "add", "create", "open"].flatMap((v) =>
        ["accounts", "seats", "users", "access"].map((obj) => `${v} ${obj}`)),
      "enable access", "grant access", "issue credentials", "assign seats",
      "create user accounts", "open team access", "install accounts",
      "setup accounts", "configure credentials", "access kit", "team kit",
      "kit", "cloud storage", "premium onboarding", "seat onboarding package",
    ];
    for (const description of bad) {
      const r = quoteLine(o, description);
      assert.equal(r.ok, false, `service: ${description} must refuse, got ${JSON.stringify(r)}`);
      assert.equal(r.error, "concord_subscription_not_offered",
        `service: ${description} error ${r.error}`);
    }
    // Plain hardware components/peripherals: customer-owned, excluded.
    const hardware = [
      "wireless access point", "access point", "sound card", "capture card",
      "expansion card", "wifi card", "USB hub", "ethernet hub", "cooling fan",
      "fan", "heatsink", "chassis", "power cord", "extension cord", "cord",
      "USB stick", "storage array", "firewall", "scanner", "barcode scanner",
      "projector", "camera", "microphone", "UPS", "surge protector",
      "docking station", "scanners", "cameras", "projectors",
    ];
    for (const description of hardware) {
      const r = quoteLine(o, description);
      assert.equal(r.ok, false, `service: ${description} must refuse, got ${JSON.stringify(r)}`);
      assert.equal(r.error, "hardware_customer_owned_excluded",
        `service: ${description} error ${r.error}`);
    }
    // Same refusal in every manual kind (representative per class).
    for (const description of ["access bundle", "team pack", "school package",
      "access: team", "seats x 10", "monthly cost", "platform bill",
      "compute credits", "per month", "access provisioning",
      "seat activation", "provision accounts", "add seats",
      "access point", "scanner", "UPS", "docking station"]) {
      for (const kind of MANUAL_KINDS) {
        const r = quoteLine(o, description, kind);
        assert.equal(r.ok, false, `${kind}: ${description} must refuse, got ${JSON.stringify(r)}`);
      }
    }
    // Zero pass-through naming the same hardware still passes.
    const zero = createQuote(db, { orgId: o.id, actorId: "owner1", kind: "manual",
      lines: hardware.map((description) => ({ kind: "materials",
        description: `${description}: customer-owned pass-through`,
        amountCents: 0, excludedFromTotal: true })) });
    assert.equal(zero.ok, true, JSON.stringify(zero));
    assert.equal(zero.quote.totalCents, 0);
  });

  it("T3 legit service-head container/pricing shapes pass (service sold, leading modifier ok)", () => {
    const o = org();
    const legit = [
      // Audit 5 T3 verbatim: service head before container/pricing head
      "Team training package", "Business consulting package",
      "Enterprise training package", "Platform training package",
      "Access control training package", "Team consulting rate",
      "Business consulting fee", "Enterprise audit fee",
      "Platform training fee", "User training fee", "Annual audit fee",
      // leading modifier x service x container/pricing, combinatorial
      ...["Team", "Business", "Enterprise", "Platform", "Access-control"]
        .flatMap((m) => ["training", "consulting"].flatMap((s) =>
          ["package", "fee"].map((h) => `${m} ${s} ${h}`))),
      // genuine service modifier on every container/pricing head
      "Training bundle", "Training pack", "Training edition",
      "Training option", "Consulting bundle", "Audit package",
      "Audit rate", "Migration package", "Migration fee", "Labor cost",
      "Labor rate", "Maintenance package", "Maintenance fee",
      "Appointment fee", "Appointment package", "Hourly consulting rate",
      "Team labor cost", "Annual maintenance fee", "Monthly maintenance package",
      "User appointment fee", "Training package for team",
      "Consulting fee per month", "Maintenance fee per month",
      "Training per seat", "Consulting per hour",
      // non-sale modifiers on pricing heads stay quotable work/travel
      "Travel cost", "Travel total", "Materials cost", "Project total",
      "Project cost", "Daily rate",
      // prior legit service-head/labor/maintenance shapes (R4/S1)
      "Seat license audit consulting", "Platform access review consulting",
      "Access fee audit consulting", "Membership migration consulting",
      "Subscription model training", "Access-control consulting",
      "Access-control installation labor", "Install customer-owned hardware on site",
      "Install customer-owned SSD", "Graphics card installation labor",
      "Hard drive repair labor", "Maintenance for customer-owned server",
      "Monthly maintenance agreement (scoped service)", "Annual maintenance plan",
      "Platform training for new staff", "Migration plan for customer systems",
      "Scanner training", "Access point installation labor",
      "Firewall configuration labor", "Camera repair labor",
      "Training kit", "Training activation fee", "Team onboarding package",
    ];
    const ok = createQuote(db, { orgId: o.id, actorId: "owner1", kind: "manual",
      lines: legit.map((description) => ({ kind: "service", description, amountCents: 10000 })) });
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

  it("T2 tax ID with adjacent number refused all commercial inputs (subgroup detection)", () => {
    const o = org("independent_stripe");
    const shapes = [
      // Audit 5 T2 verbatim: ID + any adjacent number
      "123-45-6789, 42", "123456789 42", "42 123-45-6789",
      "123-45-6789 2027", "cert: 123-45-6789 (2027)",
      "123 45 6789 0", "123\t45\t6789\t42",
      "123-45-6789 987-65-4321", "123:45:6789 ١٢٣٤٥٦٧٨٩",
      "١٢٣٤٥٦٧٨٩ 123456789", "123-45-6789 555-123-4567",
      // same class, other adjacencies / groupings / scripts
      "555-123-4567 123-45-6789", "2027 123456789", "123456789,42",
      "42, 123456789", "12-3456789 42", "42 12-3456789",
      "1234 56789 42", "42 1234 56789", "cert123456789 42",
      "123456789x 42", "١٢٣-٤٥-٦٧٨٩ 42", "42 ١٢٣٤٥٦٧٨٩",
      "123-45-6789 (42)", "(123-45-6789) 42", "123-45-6789; 42",
      "42,123-45-6789", "123.456.789 42", "42 123.456.789",
    ];
    for (const bad of shapes) {
      assert.equal(containsTaxIdValue(bad), true, `contains ${JSON.stringify(bad)}`);
      const scrubbed = scrubTaxIdValue(`x ${bad} y`);
      assert.ok(scrubbed.includes("[redacted_tax_id]"), `scrub ${JSON.stringify(bad)}: ${scrubbed}`);
      assert.ok(!/123[-: \t]45[-: \t]6789|123456789|١٢٣|987[- ]65[- ]4321/.test(scrubbed),
        `scrub leaks ${JSON.stringify(bad)}: ${scrubbed}`);
      const e = registerExemption(db, { orgId: o.id, actorId: "owner1", jurisdiction: "US-NY",
        certificateRef: bad, status: "on_file" });
      assert.equal(e.ok, false, `certificateRef ${JSON.stringify(bad)}`);
      assert.equal(e.error, "tax_id_not_accepted_here");
    }
    // Adjacent plain number survives scrub; only the ID span is removed.
    assert.equal(scrubTaxIdValue("123-45-6789, 42"), "[redacted_tax_id], 42");
    assert.equal(scrubTaxIdValue("42 123456789"), "42 [redacted_tax_id]");
    assert.equal(scrubTaxIdValue("123-45-6789 987-65-4321"),
      "[redacted_tax_id] [redacted_tax_id]");
    assert.equal(scrubTaxIdValue("١٢٣٤٥٦٧٨٩ 123456789"),
      "[redacted_tax_id] [redacted_tax_id]");
    assert.equal(scrubTaxIdValue("123-45-6789 555-123-4567"),
      "[redacted_tax_id] 555-123-4567");
    // Swept across commercial inputs, not only the register.
    assert.equal(createOrgAccount(db, { ownerUserId: "u9", name: "123-45-6789, 42 LLC",
      kind: "business", billingMode: "concord_direct" }).ok, false);
    assert.equal(createQuote(db, { orgId: o.id, actorId: "owner1", lines: [
      { kind: "service", description: "job 123456789 42", amountCents: 100 }] }).ok, false);
    assert.equal(buildStripeBillingShape(db, { orgId: o.id, actorId: "owner1",
      amountCents: 100, description: "42 123-45-6789" }).ok, false);
    assert.equal(importExternalStripeRecords(db, { orgId: o.id, actorId: "owner1", records: [
      { externalId: "123-45-6789 2027", type: "charge", amountCents: 100, currency: "USD" }] }).ok, false);
    authorizeCompute(db, { orgId: o.id, actorId: "owner1", capCents: 100000, routingMode: "concord_routed" });
    assert.equal(recordComputeUsage(db, { orgId: o.id, actorId: "owner1",
      provider: "١٢٣٤٥٦٧٨٩ 123456789", model: "m", providerCostCents: 100,
      idempotencyKey: "k-t2" }).ok, false);
  });

  it("T2 legacy adjacent-number tax-ID rows scrubbed register/export/invoice/Stripe/meter/recon", () => {
    const o = org("independent_stripe");
    const legacy = ["123-45-6789, 42", "123456789 42", "42 123-45-6789",
      "cert: 123-45-6789 (2027)", "123-45-6789 987-65-4321",
      "١٢٣٤٥٦٧٨٩ 123456789", "123-45-6789 555-123-4567"];
    legacy.forEach((ref, i) => {
      db.prepare(`INSERT INTO tax_exemptions (id, org_id, jurisdiction, certificate_ref, status, created_at)
        VALUES (?, ?, 'US-NY', ?, 'on_file', datetime('now'))`).run(`exm_t${i}`, o.id, ref);
    });
    const reg = listTaxRegister(db, { orgId: o.id, actorId: "owner1" });
    for (const leak of ["123-45-6789", "123456789", "987-65-4321", "١٢٣٤٥"]) {
      assert.ok(!JSON.stringify(reg).includes(leak),
        `register leaks ${leak}: ${JSON.stringify(reg)}`);
    }
    db.prepare(`INSERT INTO commercial_quotes (id, org_id, kind, status, lines_json, total_cents,
      milestones_json, terms_json, billing_mode, merchant_of_record, charge_type, created_by,
      policy_version, created_at) VALUES ('quo_tlegacy', ?, 'manual', 'accepted',
      '[{"kind":"service","description":"job 123-45-6789, 42","amountCents":123456789}]', 123456789, '[]',
      '{"note":"١٢٣٤٥٦٧٨٩ 123456789"}', 'independent_stripe', 'business', 'direct', 'owner1', 'v', datetime('now'))`).run(o.id);
    db.prepare(`INSERT INTO commercial_invoices (id, org_id, kind, lines_json, subtotal_cents,
      total_cents, billing_mode, merchant_of_record, charge_type, funds_control,
      stripe_shape_json, created_by, policy_version, created_at)
      VALUES ('inv_tlegacy', ?, 'manual',
      '[{"kind":"service","description":"Maintenance 42 123-45-6789","amountCents":123456789}]',
      123456789, 123456789,
      'independent_stripe', 'business', 'direct', 'business',
      '{"description":"123456789 42"}', 'owner1', 'v', datetime('now'))`).run(o.id);
    db.prepare(`INSERT INTO external_stripe_records (id, org_id, external_id, type, amount_cents, currency, invoice_id, created_at)
      VALUES ('ext_tlegacy', ?, '123-45-6789 2027', 'charge', 100, 'USD', 'inv_tlegacy', datetime('now'))`).run(o.id);
    authorizeCompute(db, { orgId: o.id, actorId: "owner1", capCents: 100000, routingMode: "concord_routed" });
    const auth = db.prepare("SELECT id FROM compute_authorizations").get();
    db.prepare(`INSERT INTO compute_usage_records (id, org_id, authorization_id, agent_id,
      provider, model, provider_cost_cents, routing_fee_cents, total_cents, routing_mode,
      idempotency_key, recorded_by, policy_version, created_at)
      VALUES ('use_tlegacy', ?, ?, 'agent1', '123-45-6789 555-123-4567', 'm', 100, 5, 105,
      'concord_routed', 'k-tlegacy', 'owner1', 'v', datetime('now'))`).run(o.id, auth.id);
    for (const [label, out] of [
      ["export", exportOrgRecords(db, { orgId: o.id, actorId: "owner1" })],
      ["invoice", getInvoice(db, { invoiceId: "inv_tlegacy", actorId: "owner1" })],
      ["recon", reconcileExternalStripe(db, { orgId: o.id, actorId: "owner1" })],
      ["stripe", buildStripeBillingShape(db, { orgId: o.id, actorId: "owner1",
        amountCents: 100, description: "contract" })],
      ["meter", computeMeter(db, { orgId: o.id, actorId: "owner1" })],
    ]) {
      const text = JSON.stringify(out);
      for (const leak of ["123-45-6789", "987-65-4321", "١٢٣٤٥"]) {
        assert.ok(!text.includes(leak), `${label} leaks ${leak}: ${text}`);
      }
    }
    // Phone beside a scrubbed ID and CSV cent amounts stay intact.
    const meter = JSON.stringify(computeMeter(db, { orgId: o.id, actorId: "owner1" }));
    assert.ok(meter.includes("555-123-4567"), `phone mangled: ${meter}`);
    const exported = exportOrgRecords(db, { orgId: o.id, actorId: "owner1" });
    assert.ok(exported.export.csv.includes("123456789"),
      `csv amount mangled: ${exported.export.csv}`);
  });

  it("T2 legit adjacent numbers preserved: phone/date/money/orders/UUID/refs/CSV amounts", () => {
    const o = org("independent_stripe");
    for (const good of [
      // phone 3-3-4 / +1 / parens, alone and beside plain numbers
      "555-123-4567", "+1 555-123-4567", "(555) 123-4567",
      "555-123-4567 42", "42 555-123-4567", "+1 555-123-4567 2027",
      "555 123 4567 42", "call 555-123-4567 in 2027",
      // dates / times, alone and beside plain numbers
      "2027-01-10", "2027-01-10 12:34:56", "2027-01-10 42",
      "42 2027-01-10", "2027-01-10 12345", "12:34:56 2027",
      // money thousands/decimals, alone and beside plain numbers
      "123,456,789", "123,456,789 42", "42 123,456,789",
      "$1,234,567.89", "$1,234,567.89 42", "paid $1,234.56 in 2027",
      // 10-digit orders, alone and beside plain numbers
      "1234567890", "1234567890 42", "42 1234567890",
      // UUIDs / generated + Stripe-test ids / segmented refs
      "550e8400-e29b-41d4-a716-446655440000",
      "550e8400-e29b-41d4-a716-446655440000 42",
      "pi_test_123456789", "pi_test_123456789 42",
      "cert_ref_2027_001", "cert_ref_2027_001 42",
      "INV-2027-001234", "INV-2027-001234 42", "cert-2027-001",
      "cert-2027-001 42", "room 101 floor 2", "version 1.2.3 build 42",
      "$1,234.56 2027-01-10", "1,234,567 42", "123,456 789",
      "100, 2000, 30000", "2027-01-10 555-123-4567",
    ]) {
      assert.equal(containsTaxIdValue(good), false, `legit ${good}`);
      assert.equal(scrubTaxIdValue(good), good, `legit scrub ${good}`);
    }
    const basis = registerJurisdiction(db, { orgId: o.id, actorId: "owner1",
      jurisdiction: "US-NY", registrationStatus: "registered",
      nexusBasis: "paid $1,234,567.89 on 2027-01-10, call 555-123-4567, order 1234567890" });
    assert.equal(basis.ok, true, JSON.stringify(basis));
  });
});
