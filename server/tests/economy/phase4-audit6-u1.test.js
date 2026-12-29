// Phase 4 Audit 6 repass pins U1. The manual-line classifier is
// inverted to a positive allowlist: an amount > 0 manual line
// passes only with genuine service structure, so plain synonyms
// (employee/student bundles, pass/voucher/token/key/code/card/
// slot heads, per-employee pricing, consumption/rent/lease/
// retainer/minimum/spend/expense/outlay pricing, register/invite/
// authorize account provisioning, display/TV/whiteboard hardware)
// and novel synonyms in no list at all refuse by structure.
// Bad-direction pins fail at f20ea5bf2 (114/145 probed accepted);
// legit controls pass before and after. Money OFF; fixtures only.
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
const REFUSAL_CODES = ["concord_subscription_not_offered",
  "hardware_customer_owned_excluded",
  "manual_line_service_structure_required"];

describe("phase4 audit6 U1", () => {
  it("U1 plain synonym classes refused amount>0 any manual kind (default-deny)", () => {
    const o = org();
    const bad = [
      // person/org/tier container modifiers (Audit 6 verbatim)
      "employee bundle", "staff bundle", "student bundle",
      "classroom bundle", "department bundle", "organization bundle",
      "org bundle", "workforce bundle", "customer bundle",
      "client bundle", "group bundle", "family bundle",
      "personal bundle", "basic bundle", "standard bundle",
      "advanced bundle", "gold bundle", "employee package",
      "student package", "staff package", "classroom package",
      "department package", "employee edition", "student edition",
      // container/artifact heads
      "access pass", "seat pass", "team pass", "platform pass",
      "user pass", "school pass", "access voucher", "seat voucher",
      "platform voucher", "access token", "login token", "user token",
      "activation key", "access key", "seat key", "access code",
      "invite code", "access card", "access slot", "seat slot",
      "user slot", "team slot",
      // per-person/unit pricing
      "per employee", "per student", "per staff", "per classroom",
      "per department", "per organization", "per location",
      "price per employee", "cost per student", "charge per location",
      // pricing synonyms
      "consumption billing", "consumption charge", "consumption cost",
      "consumption credits", "pay per use", "pay as you go",
      "monthly rent", "platform rent", "access rent", "monthly lease",
      "seat lease", "platform lease", "access rental",
      "platform retainer", "monthly minimum", "access minimum",
      "annual spend", "platform spend", "monthly spend",
      "monthly expense", "platform expense", "seat expense",
      "monthly outlay", "annual outlay",
      // provisioning verbs/heads
      "register accounts", "invite accounts", "authorize accounts",
      "provide accounts", "give accounts", "supply accounts",
      "register team", "sign up team", "account setup", "user setup",
      "account onboarding", "user setup fee", "account setup fee",
      "register learners", "invite pupils", "authorize members",
      // plain hardware
      "display", "television", "TV", "soundbar", "earbuds",
      "whiteboard", "interactive whiteboard", "smart board",
      "trackpad", "touchscreen", "game console", "console",
      "controller", "smartwatch", "power bank", "toner cartridge",
      "ink cartridge", "patch panel", "wall mount", "stylus",
      // sale artifact appended to a genuine service still refuses
      "consulting package with learner pass", "training pass",
      "training and access bundle", "hardware and maintenance",
      "design fee for access", "monthly levy for training",
      "support service", "monthly support", "access work",
      "platform session",
    ];
    for (const description of bad) {
      const r = quoteLine(o, description);
      assert.equal(r.ok, false, `service: ${description} must refuse, got ${JSON.stringify(r)}`);
      assert.ok(REFUSAL_CODES.includes(r.error),
        `service: ${description} error ${r.error}`);
    }
    // Hardware class carries the hardware code.
    for (const description of ["display", "TV", "whiteboard",
      "console", "power bank", "stylus"]) {
      assert.equal(quoteLine(o, description).error,
        "hardware_customer_owned_excluded", description);
    }
    // Same refusal in every manual kind (representative per class).
    for (const description of ["employee bundle", "student package",
      "access pass", "seat token", "per employee", "consumption cost",
      "monthly rent", "platform retainer", "annual spend",
      "register accounts", "account setup", "display", "whiteboard",
      "learner pass", "monthly levy"]) {
      for (const kind of MANUAL_KINDS) {
        const r = quoteLine(o, description, kind);
        assert.equal(r.ok, false, `${kind}: ${description} must refuse, got ${JSON.stringify(r)}`);
      }
    }
    // Zero pass-through naming the same hardware still passes,
    // and a price-0 service line totals 0.
    const zero = createQuote(db, { orgId: o.id, actorId: "owner1", kind: "manual",
      lines: ["display", "television", "TV", "whiteboard", "console",
        "power bank", "stylus"].map((description) => ({ kind: "materials",
        description: `${description}: customer-owned pass-through`,
        amountCents: 0, excludedFromTotal: true })) });
    assert.equal(zero.ok, true, JSON.stringify(zero));
    assert.equal(zero.quote.totalCents, 0);
    const free = quoteLine(o, "free onboarding", "service", 0);
    assert.equal(free.ok, true, JSON.stringify(free));
    assert.equal(free.quote.totalCents, 0);
  });

  it("U1 novel synonyms refuse by structure, not by list", () => {
    const o = org();
    // None of these head/modifier words is enumerated as a sale
    // synonym; each refuses because it carries no service structure.
    for (const description of [
      "learner pass", "workspace entitlement", "monthly levy",
      "pupil bundle", "attendee voucher", "annual levy",
      "platform levy", "desk bundle", "headcount charge",
      "per head", "per learner", "per pupil", "usage levy",
      "cohort package", "squad bundle", "crew edition",
      "household bundle", "campus bundle", "branch package",
      "division bundle", "unit bundle", "squad pass", "cohort token",
      "gateway fee", "portal fee", "dashboard fee", "workspace fee",
      "tenant bundle", "tenant package", "per tenant",
      "per workspace", "per desk", "per headcount",
      "monthly contribution", "annual contribution", "access levy",
      "seat levy", "quarterly levy", "widget", "gadget",
      "thingamajig", "monthly thing", "annual thing", "premium thing",
      "stuff", "items", "goods", "merchandise", "inventory",
      "supplies", "consumables", "furniture", "desk", "chair",
      "table", "lamp", "standing desk",
    ]) {
      const r = quoteLine(o, description);
      assert.equal(r.ok, false, `${description} must refuse, got ${JSON.stringify(r)}`);
      assert.equal(r.error, "manual_line_service_structure_required",
        `${description} must refuse by structure, got ${r.error}`);
    }
  });

  it("U1 legit service structure passes (T3 + creative/professional + ruled flows)", () => {
    const o = org();
    const legit = [
      // Audit 5 T3 / Audit 6 legit classes
      "Team training package", "Business consulting package",
      "Enterprise training package", "Platform training package",
      "Access control training package", "Team consulting rate",
      "Business consulting fee", "Enterprise audit fee",
      "Platform training fee", "User training fee", "Annual audit fee",
      "Training bundle", "Consulting bundle", "Audit package",
      "Migration fee", "Labor cost", "Maintenance package",
      "Appointment fee", "Hourly consulting rate", "Team labor cost",
      "Annual maintenance fee", "Monthly maintenance package",
      "Training package for team", "Consulting fee per month",
      "Maintenance fee per month", "Training per seat",
      "Training per employee", "Consulting per hour",
      "Travel cost", "Travel total", "Materials cost", "Project total",
      "Project cost", "Daily rate", "Hourly rate", "Weekly rate",
      "Day rate", "Per diem",
      "Workshop package", "Coaching package", "Assessment fee",
      "Troubleshooting visit", "Repair package", "Support visit",
      "Team workshop", "Business coaching", "Enterprise assessment",
      "Platform troubleshooting", "Annual workshop fee",
      "Monthly coaching package", "Usage audit consulting",
      "Compute migration consulting", "Premium coaching package",
      "School training package", "District consulting package",
      "Cloud migration consulting", "Software training package",
      "Member training package", "Consulting fee per year",
      "Training per visit", "Monthly training package",
      "Monthly consulting fee", "Quarterly audit fee",
      "On-site training", "Remote consulting", "In-person workshop",
      "Half-day training", "Group training", "Classroom training",
      "Employee training", "Staff training", "Student training",
      "Department training", "Organization training",
      "Customer training", "Client consulting", "Vendor training",
      "Employee training package", "Student training package",
      "Classroom training package",
      "Travel package", "Catering package", "Printing cost",
      "Shipping cost", "Delivery fee", "Installation fee",
      "Configuration fee", "Deployment fee", "Integration fee",
      "Onboarding fee", "Implementation fee", "Design fee",
      "Development fee", "Engineering fee",
      // hardware-naming labor/training
      "Scanner training", "Scanner repair labor",
      "Display calibration labor", "Printer repair labor",
      "Whiteboard installation labor", "Access point training",
      "Access point installation labor", "Firewall configuration labor",
      "Camera repair labor", "Display training", "Whiteboard training",
      "Display repair labor", "TV installation labor",
      "Console repair labor", "Install customer-owned hardware on site",
      "Install customer-owned SSD", "Graphics card installation labor",
      "Hard drive repair labor", "Install display on site",
      "Configure whiteboard", "Repair console",
      // prior legit advisory/labor/maintenance shapes
      "Seat license audit consulting", "Platform access review consulting",
      "Access fee audit consulting", "Membership migration consulting",
      "Subscription model training", "Access-control consulting",
      "Access-control installation labor",
      "Maintenance for customer-owned server",
      "Monthly maintenance agreement (scoped service)",
      "Annual maintenance plan", "Platform training for new staff",
      "Migration plan for customer systems", "Training kit",
      "Training activation fee", "Team onboarding package",
      "Employee onboarding", "Student onboarding package",
      "User onboarding fee", "Platform onboarding", "Onboarding bundle",
      "Setup fee", "Customer-owned hardware setup fee",
      // creative/professional service heads + verb-led labor
      "Logo design", "Brand design package", "Website design fee",
      "Graphic design consulting", "Website redesign", "Logo redesign",
      "Copywriting fee", "Technical writing", "Editing fee",
      "Proofreading fee", "Photography session", "Product photography",
      "Video production", "Music production", "Software development",
      "Web development fee", "Engineering consulting", "Legal consulting",
      "Accounting consulting", "Legal fee", "Accounting fee",
      "Tax consulting", "Design package", "Writing package",
      "Editing package", "Photography package", "Development package",
      "Engineering package", "Marketing package", "Marketing plan",
      "Branding fee", "Bookkeeping fee", "Recruiting fee",
      "Cleaning service", "Seminar fee", "Webinar package",
      "Lecture fee", "Speaking fee", "Facilitation fee",
      "Moderation fee", "Helpdesk fee", "Testing fee",
      "Lesson plan", "Curriculum design",
      "Design the logo", "Build the website", "Write the documentation",
      "Develop the integration", "Edit the video", "Train employees",
      "Train students", "Consult on migration", "Audit the platform",
      "Design training materials", "Migrate customer data",
      "Troubleshoot network issue", "Support the team",
      "Design and development", "Consulting and training",
      "Travel and lodging", "Install hardware and configure server",
      "Maintenance and support work", "Project plan and training plan",
      // scoped support / work / travel / service heads
      "Support work", "Technical support work", "Support session",
      "Technical support session", "Support hours", "Scoped support service",
      "Professional support services", "Professional services",
      "Scoped service", "Customer service", "Job", "Project work",
      "Travel", "Mileage", "Employee travel cost", "Team project total",
      "Monthly project cost", "Materials total", "Travel fee",
      "Project fee", "Work fee", "Job cost", "Hourly fee",
      "Consulting hours", "Labor hours", "Training session",
      "Design session", "Coaching session",
    ];
    const ok = createQuote(db, { orgId: o.id, actorId: "owner1", kind: "manual",
      lines: legit.map((description) => ({ kind: "service", description, amountCents: 10000 })) });
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.equal(ok.quote.totalCents, legit.length * 10000);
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
});
