// Phase 4 Audit 11 repass pins Z1-Z4 + per-night/semester pricing.
// Structural default-deny, not synonym lists: Z1 a container/
// access head before trailing "services" passes only when the
// modifier chain carries genuine service/subject structure, so
// any unknown tier/audience/plain modifier refuses; Z2 an
// adjunct/conjunction/verb-object cadence tail (adverb, period
// noun, per-<noun>) with no service structure refuses, while
// cadence subject readings and per-period pricing of the
// service itself pass; Z3 an appended adjunct/conjunction/
// verb-object/container noun must carry service structure or
// refuse generically, subject readings pass; Z4 invisible
// non-Cf characters are stripped and Cyrillic/Greek homoglyphs
// folded only inside a mixed Latin word, legit non-Latin and
// accented lines unchanged. Pins fail at 25a1521dc. Money OFF;
// fixtures only.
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

const TIER_AUDIENCE = ["bronze", "diamond", "vip", "prime",
  "deluxe", "luxury", "essential", "max", "student", "senior",
  "youth", "household", "solo", "duo", "group", "couple",
  "kids", "adult"];
const CADENCES = ["semimonthly", "semiweekly", "triweekly",
  "nightly", "biennially", "biennial", "triennially",
  "semester", "decade"];
const SYNONYMS = ["surplus", "overflow", "volume", "pool",
  "limit", "limits", "ceiling", "threshold", "additional",
  "further", "scaling", "scale", "tenant", "tenants", "node",
  "nodes", "environment", "environments", "headcount"];

describe("phase4 audit11 Z1-Z4", () => {
  it("Z1 unknown modifier container + services refuses by default, subject structure passes", () => {
    const o = org();
    // Audit 11 verbatim classes, every manual kind for
    // representatives.
    assertRefused(o, [
      "bronze plan services", "diamond package services",
      "vip access services", "student plan services",
      "household package services", "senior plan services services",
      "vip plan support services", "bronze data plan services",
    ], MANUAL_KINDS);
    // Every tier/audience modifier on container/access heads,
    // repeated tails and support intermediates included.
    for (const modifier of TIER_AUDIENCE) {
      assertRefused(o, [
        `${modifier} plan services`,
        `${modifier} package services`,
        `${modifier} bundle services`,
        `${modifier} tier services`,
        `${modifier} access services`,
        `${modifier} plan services services`,
        `${modifier} package services services`,
        `${modifier} plan support services`,
        `${modifier} plan management services`,
        `${modifier} plan maintenance services`,
        `${modifier} data plan services`,
      ]);
    }
    // Novel unknown modifiers refuse by the same structure,
    // not by enumeration.
    assertRefused(o, [
      "sapphire plan services", "opal package services",
      "zircon tier services", "retiree plan services",
      "toddler package services", "freelancer plan services",
      "sapphire plan support services",
      "opal data package services",
    ]);
    // Subject readings pass (Audit 11 list verbatim + pinned
    // legit container subjects).
    assertAccepted(o, [
      "bronze sculpture restoration services",
      "diamond appraisal services",
      "vip event staffing services",
      "student tutoring package services",
      "senior care planning services",
      "household cleaning package services",
      "solo practitioner coaching services",
      "group therapy package services",
      "couple counseling package services",
      "kids party planning package services",
      "luxury wedding package services",
      "deluxe detailing package services",
      "business plan services", "family planning services",
      "meal plan services", "estate plan services",
      "floor plan services", "retirement plan services",
      "training package services", "consulting package services",
      "wedding package services", "gardening package services",
      "roofing package services", "meal package services",
      "website package services", "logo package services",
      "training plan support services",
    ]);
  });

  it("Z2 cadence tails refuse generically, cadence/pricing readings pass", () => {
    const o = org();
    assertRefused(o, [
      "design + semimonthly", "design + nightly",
      "design fee for biennially", "create semimonthly",
      "design and nightly", "onboarding + semimonthly",
      "onboarding for nightly", "manage semimonthly",
      "design semimonthly", "design + per night",
      "design + per semester", "design + per decade",
      "design + per diem",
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
      "design and per night", "design and per semester",
      "design fee for per night", "design fee for per semester",
      "design fee for per decade", "design fee for per diem",
      "design fee for night", "design + night",
      "create semester", "manage decade",
      "onboarding + per night", "training plan + semimonthly",
      // Novel cadence-shaped tails refuse by structure.
      "design + quadweekly", "design and quadweekly",
      "create quadweekly", "design fee for quadweekly",
    ]);
    // Cadence subject readings, scoped cadence, and per-period
    // pricing of the service itself pass.
    assertAccepted(o, [
      "semimonthly payroll services", "nightly cleaning services",
      "biennial inspection services", "design + nightly cleaning",
      "semimonthly consulting services", "nightly support services",
      "consulting semimonthly", "training nightly",
      "consulting nightly", "cleaning nightly",
      "consulting fee per night", "cleaning fee per night",
      "cleaning services per night", "consulting fee per semester",
      "tutoring fee per semester", "consulting per night",
      "tutoring per semester", "consulting fee per quarter",
      "consulting fee per annum", "design + semimonthly training",
      "design fee for nightly cleaning",
    ]);
  });

  it("Z3 appended noun without service structure refuses generically, subject readings pass", () => {
    const o = org();
    assertRefused(o, [
      "design fee for surplus", "design fee for overflow",
      "design fee for scaling", "design fee for tenant",
      "design fee for node", "design fee for environment",
      "design fee for headcount", "design and surplus",
      "create surplus", "design + surplus",
      "overflow package services", "tenant plan services",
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
        `design ${synonym}`, `onboarding for ${synonym}`,
        `onboarding and ${synonym}`,
        `${synonym} package services`,
        `${synonym} plan services`,
      ]);
    }
    // Novel appended nouns refuse by the same structure.
    assertRefused(o, [
      "design fee for buffer", "design and buffer",
      "create buffer", "buffer package services",
      "design fee for slack", "create slack",
      "design + cushion", "cushion plan services",
    ]);
    // Subject readings pass (Audit 11 list verbatim + kin).
    assertAccepted(o, [
      "surplus inventory management services",
      "overflow parking management services",
      "volume analysis services",
      "tenant onboarding services", "tenant management services",
      "node maintenance services", "node management services",
      "environment management services",
      "environmental consulting services",
      "headcount planning services",
      "scaling strategy consulting services",
      "additional training services", "further training services",
      "design fee for tenant onboarding",
      "environment design services", "scaling consulting services",
      "tenant onboarding package services",
      "node maintenance package services",
      "buffer analysis", "reserve planning services",
      "design fee for surplus inventory management",
      "design and tenant onboarding",
    ]);
  });

  it("Z4 invisible non-Cf and homoglyphs inside a sale word do not evade", () => {
    const o = org();
    assertRefused(o, [
      "design fee for qu\u17b4ota",
      "design fee for work\u115fspace",
      "design fee for qu\u2800ota",
      "design fee for qu\u{e0100}ota",
      "design fee for quot\u0430",
      "design fee for qu\u043eta",
      "g\u043eld plan services",
    ], MANUAL_KINDS);
    assertRefused(o, [
      "design fee for work\u1160space",
      "design fee for work\u3164space",
      "design fee for work\uffa0space",
      "design fee for qu\u17b5ota",
      "design fee for up\u{e01ef}grade",
      "bronze\u2800 plan services",
      "design fee for qu\u03bfota",
      "design fee for s\u0435ats",
      "design fee for \u0430ccess",
      // Invisible separator between a leading homoglyph and the
      // ASCII remainder: strip must precede the fold or the
      // homoglyph segment never joins the word.
      "design fee for \u0430\ufe0fccess",
      "design fee for \u0430\u17b4ccess",
      "design fee for \u0430\u{e0100}ccess",
      "br\u043enze plan services",
    ]);
    // Legit lines unchanged: invisible-strip joins the word a
    // human reads, accents fold, and purely non-Latin words
    // (no Latin letter mixed in) are not homoglyph-folded.
    assertAccepted(o, [
      "co\u17b4operative training services",
      "caf\u00e9 catering services",
      "na\u00efve art restoration services",
      "\u043a\u043e\u043d\u0441\u0430\u043b\u0442\u0438\u043d\u0433 consulting services",
      "\u03c3\u03c5\u03bc\u03b2\u03bf\u03c5\u03bb\u03b5\u03c5\u03c4\u03b9\u03ba\u03ae consulting services",
      "workspace design services", "family planning services",
    ]);
  });

  it("small per-night/per-semester pricing passes; price-0 and ruled flows intact", () => {
    const o = org();
    assertAccepted(o, [
      "consulting fee per night", "cleaning fee per night",
      "cleaning services per night", "consulting fee per semester",
      "tutoring fee per semester", "consulting services per night",
      "tutoring services per semester",
      "project management per night",
      "consulting fee per month", "consulting fee per quarter",
    ]);
    // Appended per-period tails still refuse through pricing.
    assertRefused(o, [
      "design + per night", "design + per semester",
      "repair package for quota", "design package services",
      "support package services",
    ], MANUAL_KINDS);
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
