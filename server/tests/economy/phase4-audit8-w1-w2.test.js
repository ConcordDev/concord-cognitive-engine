// Phase 4 Audit 8 repass pins W1+W2. W1: plain sale artifacts
// upgrade/add-on/top-up/quota/allowance/capacity appended to a
// service word via adjunct/conjunction/verb-object (incl. "+"
// period tails) refuse in every manual kind, while the subject
// readings pass (upgrade consulting, quota analysis, capacity
// planning). W2: a trailing "services" token does not evade the
// sale-modifier guard of the support/management/maintenance/
// professional head before it (premium/cloud/monthly support
// services, premium management/maintenance services refuse),
// while legit technical/managed/support/advisory services and
// subject-modifier services pass. Pins fail at d9cff2c61.
// Money OFF; fixtures only.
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

const ARTIFACTS = ["upgrade", "add-on", "top-up", "quota",
  "allowance", "capacity"];

describe("phase4 audit8 W1+W2", () => {
  it("W1 adjunct + conjunction artifacts refuse, subject adjuncts pass", () => {
    const o = org();
    // Audit 8 verbatim adjunct/conjunction classes, every kind.
    assertRefused(o, [
      "design fee for upgrade", "design fee for top-up",
      "training package for add-on", "consulting fee for quota",
      "design fee for allowance", "design fee for capacity",
      "consulting package with upgrade",
      "consulting package with add-on",
      "consulting package with quota",
      "consulting package with allowance",
      "consulting package with capacity",
      "design and upgrade", "design and add-on",
      "design and quota", "design and allowance",
      "design + upgrade", "design + add-on", "design + quota",
      "design + allowance", "design + capacity",
      "design + monthly", "design + annual", "design + recurring",
    ], MANUAL_KINDS);
    // Same artifact set across every adjunct/tail guard shape,
    // plurals included.
    for (const artifact of ARTIFACTS) {
      assertRefused(o, [
        `design fee for ${artifact}`,
        `training package for ${artifact}`,
        `consulting fee for ${artifact}`,
        `consulting package with ${artifact}`,
        `design and ${artifact}`,
        `training and ${artifact}`,
        `design + ${artifact}`,
        `project management fee for ${artifact}`,
        `technical support fee for ${artifact}`,
        `managed services and ${artifact}`,
      ]);
    }
    assertRefused(o, [
      "design fee for upgrades", "design fee for add-ons",
      "design fee for top-ups", "design fee for quotas",
      "design fee for allowances", "design fee for capacities",
      "build + monthly", "create + annual", "manage + recurring",
      "design + yearly", "design + quarterly",
    ]);
    // Subject readings pass: the artifact modifying a genuine
    // service is the subject of that service.
    assertAccepted(o, [
      "upgrade consulting", "quota analysis", "allowance audit",
      "capacity planning", "add-on design", "top-up consulting",
      "design fee for upgrade consulting",
      "training for capacity planning",
      "design fee for capacity planning",
      "consulting fee for quota analysis",
      "training package for add-on design",
      "design and upgrade consulting",
      "design + monthly training",
      "quota management", "capacity management",
      "upgrade management",
      ...ARTIFACTS.map((a) => `consulting fee for ${a} training`),
      ...ARTIFACTS.map((a) => `design and ${a} training`),
    ]);
  });

  it("W1 verb-object artifacts refuse, verb subject objects pass", () => {
    const o = org();
    // Audit 8 verbatim verb-object classes, every manual kind.
    assertRefused(o, [
      "create upgrade", "build upgrade", "manage upgrade",
      "deliver upgrade", "install upgrade", "deploy upgrade",
      "configure upgrade", "support upgrade", "design upgrade",
      "create add-on", "build quota", "manage allowance",
      "create top-up", "design capacity",
    ], MANUAL_KINDS);
    // Artifact object head across creation/provisioning/
    // management/delivery/support/design verbs.
    for (const verb of ["create", "build", "manage", "deliver",
      "install", "deploy", "configure", "support", "design",
      "onboard", "ship", "code", "develop", "process", "prepare",
      "administer", "coordinate", "maintain", "facilitate"]) {
      assertRefused(o, ARTIFACTS.map((a) => `${verb} ${a}`));
    }
    assertRefused(o, [
      "create add-ons", "build quotas", "design upgrades",
      "manage capacity monthly", "deliver quota to customer",
      "build website and quota", "design logo and upgrade",
    ]);
    // Subject readings keep passing: artifact as modifier of a
    // work noun, examination verbs taking it as their subject.
    assertAccepted(o, [
      "manage capacity planning", "build quota analysis",
      "create add-on design", "design upgrade consulting",
      "analyze quota", "audit capacity", "review allowance",
      "design software", "manage cloud", "support the platform",
      "ship laptops", "deliver training for seats",
    ]);
  });

  it("W2 sale modifiers before trailing services refuse", () => {
    const o = org();
    // Audit 8 verbatim trailing-services classes, every kind.
    assertRefused(o, [
      "premium support services", "pro support services",
      "seat support services", "subscription support services",
      "cloud support services", "hosting support services",
      "usage support services", "renewal support services",
      "monthly support services", "recurring support services",
      "annual support services", "premium management services",
      "premium maintenance services",
    ], MANUAL_KINDS);
    // The sale-modifier guard applies through the trailing
    // services token for support/management/maintenance/
    // professional heads, fee/package tails included.
    assertRefused(o, [
      "access support services", "platform support services",
      "login support services", "compute support services",
      "bandwidth support services", "egress support services",
      "overage support services", "storage support services",
      "true-up support services", "saas support services",
      "license support services", "billing support services",
      "membership support services", "quarterly support services",
      "yearly support services",
      "pro management services", "monthly management services",
      "recurring management services", "pro maintenance services",
      "hosting maintenance services",
      "premium analysis services", "monthly analysis services",
      "account creation services", "user creation services",
      "seat creation services",
      "premium support services fee",
      "premium support services package",
      "cloud support services fee",
      "premium management services package",
      "premium maintenance services fee",
    ]);
    // Legit services in the same shapes pass.
    assertAccepted(o, [
      "technical support services", "managed support services",
      "support services", "advisory services",
      "managed IT services", "managed backup services",
      "managed security services", "managed network services",
      "professional services", "consulting services",
      "training services",
    ]);
  });

  it("W2 legit + subject services pass; ruled flows intact", () => {
    const o = org();
    // Representative sale shapes refuse in every manual kind.
    assertRefused(o, [
      "premium support services", "cloud support services",
      "monthly support services", "premium management services",
    ], MANUAL_KINDS);
    assertAccepted(o, [
      // Audit 8 legit classes + subject-modifier services.
      "technical services", "managed services", "support services",
      "advisory services", "managed IT services",
      "managed backup services", "managed security services",
      "managed network services", "professional services",
      "consulting services", "training services",
      "technical support services", "managed support services",
      "software support services", "cloud consulting services",
      "managed cloud services", "cloud managed services",
      "project management services", "seat management services",
      "subscription management services",
      "cloud architecture services", "usage analysis services",
      "content creation services", "management services",
      "maintenance services", "monthly maintenance services",
      "annual maintenance services",
      "premium technical support services",
      "monthly technical support services",
      "cloud technical support services",
      "janitorial services", "security services",
      "quality control services", "tax filing services",
      "search engine optimization services",
    ]);
    // Price-0 + zero pass-through still pass; Box/enterprise
    // ruled flows unchanged through their own paths.
    const free = quoteLine(o, "technical support services", "service", 0);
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
