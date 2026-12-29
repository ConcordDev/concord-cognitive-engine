// Phase 4 Audit 9 repass pins X1-X4 + backup/recovery. X1: the
// adjunct/conjunction artifact guard applies through the
// onboarding head (and the deliverable-plan/travel fallbacks and
// verb-led for-tails) exactly as through training/design. X2: a
// container/pricing/access head before trailing "services"
// carries its sale-modifier guard, through repeated services/
// work tails, while subject-modifier container services and
// legit technical/managed/support/advisory services pass. X3:
// period tails weekly/daily/hourly, period nouns, and
// per-<period> forms refuse in adjunct/conjunction/"+"/verb-
// object tails; cadence subject readings and per-period pricing
// of the service itself pass. X4: expansion/extension/boost/
// refill/recharge join the shared sale-artifact set (adjunct/
// conjunction/verb-object); subject readings pass. Small:
// backup and recovery (services) passes, appended artifacts
// still refuse. Pins fail at f6d5667b4. Money OFF; fixtures only.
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
const SYNONYMS = ["expansion", "extension", "boost", "refill",
  "recharge"];

describe("phase4 audit9 X1-X4", () => {
  it("X1 onboarding adjunct/conjunction artifacts refuse, scoped onboarding passes", () => {
    const o = org();
    // Audit 9 verbatim onboarding classes, every manual kind.
    assertRefused(o, [
      "onboarding package for upgrade",
      "onboarding package for add-on",
      "onboarding package for top-up",
      "onboarding package for quota",
      "onboarding package for allowance",
      "onboarding package for capacity",
      "onboarding for upgrade", "onboarding for quota",
      "onboarding and upgrade", "onboarding and quota",
    ], MANUAL_KINDS);
    // Same guard through every genuine/provisioning head and
    // fallback shape, plurals and bare tails included.
    for (const artifact of [...ARTIFACTS, ...SYNONYMS]) {
      assertRefused(o, [
        `onboarding package for ${artifact}`,
        `onboarding for ${artifact}`,
        `onboarding and ${artifact}`,
        `onboarding + ${artifact}`,
        `onboarding with ${artifact}`,
        `onboarding ${artifact}`,
        `implementation for ${artifact}`,
        `migration and ${artifact}`,
        `training plan for ${artifact}`,
        `project plan and ${artifact}`,
        `travel for ${artifact}`,
        `travel and ${artifact}`,
        `design logo for ${artifact}`,
        `build website for ${artifact}`,
      ]);
    }
    assertRefused(o, [
      "onboarding package for quotas",
      "onboarding for upgrades", "onboarding and add-ons",
      "training plan quota", "travel quota",
      "mileage for upgrade", "onboarding plan for quota",
      "training plan for cloud", "training plan for bundle",
      "onboarding for cloud", "onboarding for software",
    ]);
    // Scoped/subject onboarding and fallback readings pass.
    assertAccepted(o, [
      "onboarding services", "customer onboarding services",
      "employee onboarding services", "onboarding package services",
      "onboarding for new hires", "onboarding training",
      "onboarding package for new hires", "onboarding and training",
      "employee onboarding", "platform onboarding",
      "onboarding package", "onboarding fee", "onboarding work",
      "onboarding session", "onboarding for capacity planning",
      "onboarding and upgrade consulting",
      "training plan for team", "training plan services",
      "migration plan", "project plan and training plan",
      "travel for team", "deliver training for seats",
      "design logo for software",
      "design logo for capacity planning",
      ...ARTIFACTS.map((a) => `onboarding for ${a} training`),
    ]);
  });

  it("X2 container + trailing services sale shapes refuse, subject container services pass", () => {
    const o = org();
    // Audit 9 verbatim container classes, every manual kind for
    // representatives.
    assertRefused(o, [
      "starter plan services", "seat plan services",
      "cloud plan services", "monthly plan services",
      "credit pack services", "token pack services",
      "premium package services", "enterprise tier services",
      "enterprise access services", "premium bundle services",
      "premium support services services",
      "premium management services services",
      "premium services support", "monthly services support",
      "premium support work services",
    ], MANUAL_KINDS);
    // Sale modifier before trailing services for every container
    // head, repeated tails and fee/package tails included.
    assertRefused(o, [
      "growth plan services", "team plan services",
      "access plan services", "hosting plan services",
      "usage plan services", "annual plan services",
      "recurring plan services", "pro plan services",
      "basic plan services", "standard plan services",
      "enterprise plan services", "business package services",
      "seat pack services", "usage pack services",
      "monthly pack services", "credit bundle services",
      "token bundle services", "seat bundle services",
      "usage bundle services", "monthly bundle services",
      "enterprise bundle services", "enterprise pack services",
      "seat package services", "monthly package services",
      "usage package services", "cloud package services",
      "access package services", "starter package services",
      "enterprise package services",
      "premium tier services", "monthly tier services",
      "cloud tier services", "seat tier services",
      "premium access services", "monthly access services",
      "cloud access services",
      "bundle services", "pack services", "package services",
      "plan services", "tier services", "credit services",
      "token services", "plan plan services",
      "monthly support services services",
      "cloud support services services",
      "premium maintenance services services",
      "premium plan services services",
      "credit pack services services",
      "plan services services", "services services",
      "premium plan services fee", "credit pack services fee",
      "premium package services package",
      "premium plan support services",
      "starter plan maintenance services",
      "premium plan management services",
      "credit pack management services",
      "credit pack support services",
      "premium management support services",
      "monthly support work services", "premium work services",
      "weekly plan services", "hourly package services",
      "upgrade package services", "quota bundle services",
      "expansion package services", "refill pack services",
      "premium edition services", "starter program services",
      "enterprise agreement services", "premium fee services",
      "monthly fee services",
    ]);
    // Subject-modifier container services and legit services in
    // the same shapes pass.
    assertAccepted(o, [
      "business plan services", "floor plan services",
      "marketing plan services", "training plan services",
      "project plan services", "meal plan services",
      "estate plan services", "retirement plan services",
      "training package services", "consulting package services",
      "maintenance package services", "onboarding package services",
      "branding package services", "website package services",
      "photography package services",
      "business plan writing services", "seat plan analysis",
      "credit pack audit", "premium package design",
      "training bundle services", "consulting bundle services",
      "maintenance bundle services", "training pack services",
      "meal pack services", "logo package services",
      "website design package services",
      "enterprise training package services",
      "cloud training package services",
      "premium training package services",
      "technical services", "managed services", "support services",
      "advisory services", "technical support services",
      "managed support services", "software support services",
      "premium consulting services", "monthly consulting services",
      "premium training services", "cloud managed services",
      "seat management services", "cloud architecture services",
      "monthly maintenance services",
      "annual maintenance services",
      "technical support services services",
      "managed services services", "support services services",
      "consulting services services",
      "training package services services",
      "technical services support", "support work services",
      "technical support work services", "technical work services",
      "project management support services",
      "backup plan services", "recovery package services",
    ]);
  });

  it("X3 period tails refuse, cadence subject readings pass", () => {
    const o = org();
    // Audit 9 verbatim period classes, every manual kind for
    // representatives.
    assertRefused(o, [
      "design + weekly", "design + daily", "design + hourly",
      "design + per month", "design + per year",
      "design + per week", "design + per hour",
      "design and weekly", "design fee for weekly",
      "design fee for daily",
    ], MANUAL_KINDS);
    assertRefused(o, [
      "training + weekly", "create + weekly", "manage + daily",
      "design and daily", "design and hourly",
      "design and per month", "training and weekly",
      "design fee for hourly", "design fee for per month",
      "design fee for per week", "design + weekly fee",
      "design + month", "design + year", "design + week",
      "design + day", "design + hour",
      "design weekly", "create weekly",
      "build daily", "manage weekly", "support hourly",
      "onboarding + weekly", "training plan + weekly",
      "travel + weekly", "design logo for weekly",
    ]);
    // Cadence subject readings and per-period pricing of the
    // service itself pass.
    assertAccepted(o, [
      "design + weekly training", "weekly design services",
      "weekly cleaning services", "hourly consulting services",
      "weekly design sessions", "weekly training",
      "daily cleaning services", "hourly rate", "weekly rate",
      "consulting fee per month", "training per seat",
      "consulting per hour", "project management per month",
      "managed services per month", "technical support per hour",
      "weekly maintenance", "onboarding + weekly training",
      "design + monthly training",
    ]);
  });

  it("X4 expansion/extension/boost/refill/recharge appendages refuse, subject readings pass", () => {
    const o = org();
    // Audit 9 verbatim synonym classes, every manual kind for
    // representatives.
    assertRefused(o, [
      "design fee for expansion", "design fee for extension",
      "design fee for boost", "design fee for refill",
      "design fee for recharge",
      "training package for expansion", "design and expansion",
      "design + refill", "create expansion", "create refill",
    ], MANUAL_KINDS);
    for (const synonym of SYNONYMS) {
      assertRefused(o, [
        `design fee for ${synonym}`,
        `training package for ${synonym}`,
        `consulting package with ${synonym}`,
        `design and ${synonym}`,
        `training and ${synonym}`,
        `design + ${synonym}`,
        `create ${synonym}`, `build ${synonym}`,
        `manage ${synonym}`, `deliver ${synonym}`,
        `install ${synonym}`, `support ${synonym}`,
        `design ${synonym}`, `onboard ${synonym}`,
      ]);
    }
    assertRefused(o, [
      "design fee for expansions", "create refills",
      "build website and expansion", "design logo and boost",
    ]);
    // Subject readings pass.
    assertAccepted(o, [
      "expansion planning", "expansion planning services",
      "extension design", "extension design services",
      "business expansion consulting", "market expansion services",
      "home extension design", "browser extension development",
      "capacity expansion planning", "boost analysis",
      "refill audit", "refill station maintenance",
      "recharge station installation", "expansion consulting",
      "extension consulting", "boost consulting",
      "refill consulting", "design fee for expansion planning",
      "design and expansion planning", "build extension design",
      "manage refill station", "analyze expansion",
      "audit refill",
      ...SYNONYMS.map((s) => `consulting fee for ${s} training`),
      ...SYNONYMS.map((s) => `design and ${s} training`),
    ]);
  });

  it("small backup and recovery passes; price-0 and ruled flows intact", () => {
    const o = org();
    assertAccepted(o, [
      "backup and recovery", "backup and recovery services",
      "backup & recovery", "backup & recovery services",
      "backup services", "recovery services",
      "disaster recovery services", "disaster recovery",
      "data backup and recovery services",
      "backup and recovery planning", "backup package",
      "recovery fee",
    ]);
    // An appended artifact still refuses through either head.
    assertRefused(o, [
      "backup and quota", "recovery and upgrade",
      "backup and recovery and quota",
      "backup package for quota", "recovery fee for expansion",
      "backup and weekly",
    ], MANUAL_KINDS);
    const free = quoteLine(o, "backup and recovery services",
      "service", 0);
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
