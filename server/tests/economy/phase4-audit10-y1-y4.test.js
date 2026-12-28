// Phase 4 Audit 10 repass pins Y1-Y4 + repair container services.
// Y1: tier/audience modifiers (gold/silver/platinum/elite/
// ultimate/unlimited/family/individual/personal/corporate) on a
// container/access head before trailing "services" refuse through
// repeated tails; subject readings pass. Y2: period cadences
// annually/biweekly/fortnightly/bimonthly/semiannual(ly) and
// per-quarter/annum/fortnight tails refuse as appendages, while
// cadence subject readings and per-quarter/annum pricing of the
// service itself pass. Y3: increase/increment/uplift/extra(s)/
// more/allotment/headroom/throughput/concurrency/instance(s)/
// workspace(s) join the shared sale-artifact set (adjunct/
// conjunction/verb-object); subject readings pass. Y4: zero-
// width/format characters inside a sale word do not evade.
// Small: repair package/bundle/plan services passes. Pins fail
// at 95cc076ed. Money OFF; fixtures only.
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

const TIER_AUDIENCE = ["gold", "silver", "platinum", "elite",
  "ultimate", "unlimited", "family", "individual", "personal",
  "corporate"];
const CADENCES = ["annually", "biweekly", "fortnightly",
  "bimonthly", "semiannually", "semiannual"];
const SYNONYMS = ["increase", "increment", "uplift", "extra",
  "extras", "more", "allotment", "headroom", "throughput",
  "concurrency", "instance", "instances", "workspace",
  "workspaces"];

describe("phase4 audit10 Y1-Y4", () => {
  it("Y1 tier/audience container + services refuse, subject readings pass", () => {
    const o = org();
    // Audit 10 verbatim classes, every manual kind for
    // representatives.
    assertRefused(o, [
      "gold plan services", "silver tier services",
      "platinum package services", "elite bundle services",
      "ultimate access services", "unlimited plan services",
      "family plan services", "individual plan services",
      "personal plan services", "corporate plan services",
    ], MANUAL_KINDS);
    // Every tier/audience modifier on every container/access
    // head, repeated services tails included.
    for (const modifier of TIER_AUDIENCE) {
      assertRefused(o, [
        `${modifier} plan services`,
        `${modifier} tier services`,
        `${modifier} package services`,
        `${modifier} bundle services`,
        `${modifier} access services`,
        `${modifier} plan services services`,
        `${modifier} package services services`,
      ]);
    }
    assertRefused(o, [
      "gold plan support services", "unlimited plan management services",
      "family plan maintenance services",
      "corporate access support services",
      "unlimited data plan services",
      "gold premium plan services",
    ]);
    // Subject readings pass (Audit 10 list verbatim + kin).
    assertAccepted(o, [
      "family planning services", "personal training package services",
      "corporate training package services",
      "individual coaching package services",
      "gold mining consulting services", "silver recovery services",
      "platinum wedding package services",
      "elite athlete training services", "unlimited design services",
      "family photography package services", "personal chef services",
      "corporate event package services",
      "family meal plan services", "corporate retreat package services",
      "personal website package services",
      "family support services", "corporate management services",
      "gold mining package services",
    ]);
  });

  it("Y2 period cadence tails refuse, cadence/pricing readings pass", () => {
    const o = org();
    // Audit 10 verbatim classes, every manual kind for
    // representatives.
    assertRefused(o, [
      "design + annually", "design + biweekly",
      "design + fortnightly", "design + bimonthly",
      "design + semiannually", "design + semiannual",
      "design and annually", "design fee for annually",
      "design fee for biweekly", "design annually",
      "create annually", "manage biweekly",
      "onboarding + annually", "onboarding for annually",
      "design + per quarter", "design + per annum",
      "design + per fortnight",
    ], MANUAL_KINDS);
    for (const cadence of CADENCES) {
      assertRefused(o, [
        `design + ${cadence}`, `design and ${cadence}`,
        `design fee for ${cadence}`, `design ${cadence}`,
        `create ${cadence}`, `manage ${cadence}`,
        `training + ${cadence}`, `onboarding + ${cadence}`,
        `onboarding for ${cadence}`, `travel + ${cadence}`,
        `design logo for ${cadence}`,
        `${cadence} plan services`,
      ]);
    }
    assertRefused(o, [
      "design and per quarter", "design and per annum",
      "design fee for per quarter", "design fee for per annum",
      "design fee for quarter", "design + quarter",
      "design + annum", "design + fortnight",
      "create quarter", "manage annum",
      "onboarding + per quarter", "training plan + annually",
    ]);
    // Cadence subject readings and per-period pricing of the
    // service itself pass (Audit 10 list + kin).
    assertAccepted(o, [
      "biweekly cleaning services", "fortnightly cleaning services",
      "design + biweekly training", "annual review services",
      "consulting fee per quarter", "consulting fee per annum",
      "consulting fee per fortnight", "consulting per quarter",
      "training fee per quarter", "project management per annum",
      "semiannual review services", "biweekly training",
      "annually scheduled cleaning services",
      "semiannual maintenance", "biweekly maintenance services",
      "consulting annually", "training biweekly",
    ]);
  });

  it("Y3 more/capacity synonym appendages refuse, subject readings pass", () => {
    const o = org();
    // Audit 10 verbatim classes, every manual kind for
    // representatives.
    assertRefused(o, [
      "design fee for extras", "design fee for more",
      "design fee for increase", "design fee for uplift",
      "design fee for allotment", "design fee for headroom",
      "design fee for throughput", "design fee for concurrency",
      "design fee for instance", "design fee for workspace",
      "design and more", "create workspace",
    ], MANUAL_KINDS);
    // Every synonym in adjunct/conjunction/verb-object position.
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
        `design ${synonym}`, `onboarding for ${synonym}`,
        `onboarding and ${synonym}`,
      ]);
    }
    assertRefused(o, [
      "more plan services", "extra package services",
      "workspace plan services", "instance bundle services",
      "increase package services", "throughput plan services",
    ]);
    // Subject readings pass (Audit 10 list verbatim + kin).
    assertAccepted(o, [
      "workspace design services", "throughput analysis",
      "concurrency testing services", "headroom analysis",
      "allotment planning services", "instance management services",
      "increase planning services", "uplift analysis",
      "extra cleaning services", "more training services",
      "workspace onboarding services",
      "design fee for workspace design",
      "workspace management services", "increment planning services",
      "concurrency analysis", "throughput testing services",
      "analyze throughput", "audit concurrency",
      "design fee for extra cleaning",
      "design and workspace design",
      ...SYNONYMS.map((s) => `consulting fee for ${s} training`),
    ]);
  });

  it("Y4 zero-width/format characters inside a sale word do not evade", () => {
    const o = org();
    // Audit 10 verbatim classes, every manual kind for
    // representatives.
    assertRefused(o, [
      "design fee for qu\u200bota",
      "design fee for q\u200buota",
      "design fee for up\u200bgrade",
      "gold\u200b plan services",
    ], MANUAL_KINDS);
    // Zero-width joiner/non-joiner, word joiner, BOM, soft
    // hyphen, bidi/format marks inside sale words and heads.
    assertRefused(o, [
      "design fee for quo\u200cta",
      "design fee for quot\u200da",
      "design fee for \ufeffquota",
      "design fee for up\u2060grade",
      "design fee for up\u00adgrade",
      "gold plan ser\u200bvices",
      "design fee for work\u200bspace",
      "design + annual\u200bly",
      "unlim\u200bited plan services",
      "design fee for sea\u202ats",
      "design fee for pre\u2063mium",
      "create work\ufe0fspace",
    ]);
    // Legit lines are unchanged by format stripping.
    assertAccepted(o, [
      "workspace design services", "consulting fee per quarter",
      "family planning services", "repair package services",
      "co\u200boperative training services",
      "well\u00adness coaching services",
    ]);
  });

  it("small repair container services passes; price-0 and ruled flows intact", () => {
    const o = org();
    assertAccepted(o, [
      "repair package services", "repair bundle services",
      "repair plan services", "repair services", "repair package",
      "appliance repair package services",
      "roof repair package services",
      "repair package services services",
      "cleaning package services", "installation package services",
      "inspection package services", "training package services",
      "consulting package services", "coaching package services",
      "tutoring package services", "counseling package services",
      "therapy package services", "legal package services",
    ]);
    // The named design/support container residual still refuses,
    // and an appended artifact still refuses through repair.
    assertRefused(o, [
      "design package services", "support package services",
      "repair package for quota", "repair and quota",
      "repair package services and quota",
    ], MANUAL_KINDS);
    const free = quoteLine(o, "repair package services", "service", 0);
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
