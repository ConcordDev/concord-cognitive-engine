// Phase 4 Audit 12 repass pins AA1+AA2. AA1: a known
// sale-artifact noun as head before trailing "services"
// (through repeated tails and support/management/maintenance/
// renewal intermediates) refuses whatever modifier precedes
// it, unless a genuine service head intervenes or the
// artifact stands alone as the subject of that head
// ("membership management services", "membership onboarding
// services", "workspace design services"). AA2: per-<noun>
// pricing of the service itself passes generically for any
// plain unit noun, while an appended per-<noun> tail
// ("design + per lesson", "design fee for per lesson")
// still refuses. Pins fail at 083a2ad80. Money OFF.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up573 } from "../../migrations/573_commercial_invoicing.js";
import { up as up574 } from "../../migrations/574_enterprise_billing.js";
import { up as up575 } from "../../migrations/575_compute_metering.js";
import {
  createOrgAccount, createQuote, createBoxQuote,
} from "../../economy/commercial-invoicing.js";
import {
  createEnterpriseContract, invoiceEnterpriseContract,
} from "../../economy/enterprise-billing.js";

let db;
beforeEach(() => { db = new Database(":memory:"); up573(db); up574(db); up575(db); });
afterEach(() => db.close());

function org() {
  const r = createOrgAccount(db, { ownerUserId: "owner1", name: "Acme",
    kind: "business", billingMode: "concord_direct" });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.org;
}
const MANUAL_KINDS = ["service", "labor", "consulting", "training",
  "travel", "materials", "support"];
function quoteLine(o, description, kind = "service", amountCents = 2000) {
  return createQuote(db, { orgId: o.id, actorId: "owner1", kind: "manual",
    lines: [{ kind, description, amountCents }] });
}
const REFUSAL_CODES = ["concord_subscription_not_offered",
  "hardware_customer_owned_excluded",
  "manual_line_service_structure_required"];
function assertRefused(o, descriptions, kinds = ["service"]) {
  for (const description of descriptions) {
    for (const kind of kinds) {
      const r = quoteLine(o, description, kind);
      assert.equal(r.ok, false,
        `${kind}: ${description} must refuse, got ${JSON.stringify(r)}`);
      assert.ok(REFUSAL_CODES.includes(r.error),
        `${kind}: ${description} error ${r.error}`);
    }
  }
}
function assertAccepted(o, descriptions) {
  const r = createQuote(db, { orgId: o.id, actorId: "owner1", kind: "manual",
    lines: descriptions.map((description) => ({ kind: "service",
      description, amountCents: 10000 })) });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.quote.totalCents, descriptions.length * 10000);
}

const ARTIFACTS = ["membership", "subscription", "license",
  "licence", "seat", "user", "cloud", "quota", "storage",
  "workspace", "instance", "upgrade", "expansion", "key",
  "entitlement", "addon"];
const MODIFIERS = ["bronze", "student", "emerald", "veteran"];
const UNITS = ["lesson", "class", "trip", "mile", "load",
  "shift", "season", "term", "project", "job", "room",
  "acre", "pound", "item", "unit", "person", "guest",
  "vehicle", "property", "site", "event", "appointment",
  "delivery", "pickup", "install", "repair"];

describe("phase4 audit12 AA1-AA2", () => {
  it("AA1 modifier + sale-artifact head + services refuses regardless of modifier", () => {
    const o = org();
    assertRefused(o, [
      "emerald membership services",
      "emerald subscription services",
      "emerald membership renewal services",
      "bronze subscription renewal services",
    ], MANUAL_KINDS);
    for (const modifier of MODIFIERS) {
      for (const artifact of ARTIFACTS) {
        assertRefused(o, [`${modifier} ${artifact} services`]);
      }
    }
    // Novel modifiers and a data subject refuse by the same
    // structure; hard modifiers keep refusing.
    assertRefused(o, [
      "sapphire membership services", "retiree seat services",
      "emerald data membership services",
      "gold membership services", "family subscription services",
      "membership services", "subscription services",
      "emerald membership fee", "emerald membership",
    ]);
  });

  it("AA1 repeated tails and weak intermediates refuse; genuine heads pass", () => {
    const o = org();
    assertRefused(o, [
      "emerald membership services services",
      "emerald membership support services",
      "emerald subscription management services",
      "emerald membership maintenance services",
      "emerald membership renewal services",
      "membership renewal services",
      "subscription renewal services",
      "license renewal services",
    ], MANUAL_KINDS);
    for (const modifier of MODIFIERS) {
      for (const artifact of ARTIFACTS) {
        assertRefused(o, [
          `${modifier} ${artifact} services services`,
          `${modifier} ${artifact} support services`,
          `${modifier} ${artifact} management services`,
          `${modifier} ${artifact} renewal services`,
        ]);
      }
    }
    // Subject readings pass: the artifact alone as subject of
    // a genuine/professional head, genuine heads intervening,
    // and managed-service qualifiers.
    assertAccepted(o, [
      "membership management services",
      "subscription management services",
      "license management services",
      "seat management services",
      "quota management services",
      "membership onboarding services",
      "workspace design services",
      "tenant onboarding services",
      "data services",
      "workspace management services",
      "instance management services",
      "cloud architecture services",
      "managed cloud services",
      "cloud managed services",
      "market expansion services",
      "expansion planning services",
      "upgrade consulting services",
      "membership consulting services",
      "seat audit services",
      "quota analysis services",
      "technical support services",
      "membership technical support services",
    ]);
  });

  it("AA2 per-unit pricing of the service itself passes generically", () => {
    const o = org();
    for (const unit of UNITS) {
      assertAccepted(o, [`cleaning fee per ${unit}`]);
    }
    // Novel unit nouns pass by the same structure.
    assertAccepted(o, [
      "cleaning fee per gizmo", "cleaning fee per widget",
      "tutoring fee per lesson", "tutoring services per lesson",
      "consulting fee per season", "consulting fee per term",
      "landscaping fee per season",
      "landscaping services per season",
      "delivery services per trip", "hauling services per load",
      "consulting services per shift",
      "cleaning per room", "tutoring per lesson",
      "design fee per room", "cleaning services per trip",
      "cleaning fee per square foot",
      "support services per incident",
      "project management fee per project",
      "training package per class",
      "consulting fee per night", "consulting fee per semester",
      "consulting fee per month", "training fee per seat",
    ]);
  });

  it("AA2 appended per-unit tails still refuse; ruled flows intact", () => {
    const o = org();
    assertRefused(o, [
      "design + per lesson", "design + per season",
      "design fee for per lesson", "design fee for per season",
      "design and per lesson", "training + per lesson",
      "onboarding + per lesson",
    ], MANUAL_KINDS);
    for (const unit of UNITS) {
      assertRefused(o, [
        `design + per ${unit}`, `design fee for per ${unit}`,
      ]);
    }
    // A sale-artifact unit is not service pricing.
    assertRefused(o, [
      "cleaning fee per quota", "consulting fee per membership",
      "design fee per cloud", "fee per lesson",
      "services per lesson",
    ]);
    const free = quoteLine(o, "bronze plan services", "service", 0);
    assert.equal(free.ok, true, JSON.stringify(free));
    assert.equal(free.quote.totalCents, 0);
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
});
