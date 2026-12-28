// Phase 4 Audit 7 repass pins V1+V2. V1: adjunct/conjunction/
// verb-object plain sale artifacts (cloud/software/premium/pro/
// usage/compute/login/renewal/bandwidth/egress/overage/true-up/
// seat) appended to a service word refuse in every manual kind,
// while the same word as the subject of the work passes
// (design/build software, manage/support cloud, hosting/seat
// consulting package, ship laptops). V2: plain in-scope
// professional services (maintenance/support/services with an
// in-scope modifier; management/administration/documentation/
// assurance/processing/preparation/analysis/architecture/
// response/success heads with a subject modifier) pass, while
// sale shapes wearing those heads (managed access, support
// plan, management fee for seats, cloud services, premium
// support) refuse. Pins fail at 81969a798. Money OFF; fixtures.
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

const ARTIFACTS = ["cloud", "software", "premium", "pro", "usage",
  "compute", "login", "renewal", "bandwidth", "egress", "overage",
  "true-up", "seat", "seats", "access", "hosting", "storage",
  "monthly", "recurring"];

describe("phase4 audit7 V1+V2", () => {
  it("V1 adjunct + conjunction sale artifacts refuse, subject adjuncts pass", () => {
    const o = org();
    // Audit 7 verbatim adjunct/conjunction classes.
    assertRefused(o, [
      "design fee for cloud", "design fee for software",
      "training fee for cloud storage", "consulting fee for premium",
      "consulting fee for pro", "design package for usage",
      "design package for compute", "training package for recurring",
      "consulting package for monthly", "design fee for login",
      "design fee for renewal", "consulting fee for bandwidth",
      "training fee for egress", "design fee for overage",
      "consulting fee for true-up", "design fee for access",
      "consulting package with learner pass",
      "design and cloud", "design and software", "training and cloud",
      "consulting and premium", "design and usage", "build and cloud",
      "training and access bundle",
    ], MANUAL_KINDS);
    // Same artifact set across every adjunct/tail guard shape.
    for (const artifact of ARTIFACTS) {
      assertRefused(o, [
        `design fee for ${artifact}`,
        `training package for ${artifact}`,
        `consulting fee for ${artifact}`,
        `design and ${artifact}`,
        `training and ${artifact}`,
        `project management and ${artifact}`,
        `technical support and ${artifact}`,
        `managed services and ${artifact}`,
      ]);
    }
    // The artifact as subject modifier of a genuine service in
    // the adjunct/tail passes; audience adjuncts pass.
    assertAccepted(o, [
      ...ARTIFACTS.map((a) => `consulting fee for ${a} training`),
      ...ARTIFACTS.map((a) => `design and ${a} training`),
      "design fee for team", "training package for team",
      "design fee for cloud training",
      "design fee for software development",
      "training fee for recurring sessions",
      "design fee for usage analysis",
      "consulting fee per month", "training per seat",
      "design and development", "consulting and training",
      "build website and cloud training",
    ]);
  });

  it("V1 verb-object sale artifacts refuse, verb subject objects pass", () => {
    const o = org();
    // Audit 7 verbatim verb-object classes, every manual kind.
    assertRefused(o, [
      "create premium", "build premium", "design premium",
      "create pro", "design pro", "create usage", "manage usage",
      "create compute", "create login", "create renewal",
      "design renewal", "create bandwidth", "design egress",
      "create overage", "manage overage", "create true-up",
      "build seats", "manage seats", "deliver seats",
      "support seats", "design seats", "create seats",
    ], MANUAL_KINDS);
    // Artifact object head across creation/provisioning/
    // management/delivery/support/design verbs.
    const verbArtifacts = ["premium", "pro", "usage", "compute",
      "login", "renewal", "bandwidth", "egress", "overage",
      "true-up", "seat", "seats", "access"];
    for (const verb of ["create", "build", "design", "manage",
      "deliver", "support", "install", "configure", "deploy",
      "onboard", "ship", "code", "develop", "process", "prepare",
      "administer", "coordinate", "maintain", "facilitate"]) {
      assertRefused(o, verbArtifacts.map((a) => `${verb} ${a}`));
    }
    assertRefused(o, [
      "deliver seats to customer", "build premium seats",
      "manage seats monthly", "support and cloud",
      "maintenance fee for cloud",
    ]);
    // Subject readings keep passing: cloud/software/platform as
    // the work's subject, artifact as modifier of a work noun,
    // examination verbs taking the artifact as their subject,
    // hardware movement labor, subject-modifier packages.
    assertAccepted(o, [
      "design software", "build software", "manage cloud",
      "support cloud", "design cloud", "build cloud",
      "manage software", "support software", "create software",
      "create cloud", "deliver software", "support the platform",
      "design the platform", "manage the platform",
      "hosting consulting package", "seat consulting package",
      "subscription consulting package", "premium consulting package",
      "pro consulting package", "hosting design package",
      "seat design package", "hosting training package",
      "cloud onboarding fee", "software onboarding fee",
      "compute session", "usage project total", "recurring work fee",
      "ship laptops", "deliver display", "monthly assessment",
      "setup charge", "design the logo", "build the website",
      "support the team", "design access-control layout",
      "audit platform access", "train employees",
      "cloud migration consulting", "software training package",
      "usage audit consulting", "compute migration consulting",
      "design premium logo", "build premium website",
      "create login page", "manage usage reports",
      "support login issues", "analyze usage", "audit seats",
      "review renewal", "troubleshoot login", "write renewal",
      "deliver training for seats",
    ]);
  });

  it("V2 plain in-scope professional services pass", () => {
    const o = org();
    assertAccepted(o, [
      // Audit 7 V2 verbatim classes.
      "Preventive maintenance", "Corrective maintenance",
      "HVAC maintenance", "Network maintenance", "Server maintenance",
      "Platform maintenance", "Technical support", "IT support",
      "Desktop support", "Network support", "Customer support",
      "User support", "Help desk support", "On-call support",
      "Managed services", "Managed IT services", "Support services",
      "Advisory services", "Project management", "Program management",
      "Change management", "Vendor management", "Risk management",
      "Incident management", "Problem management", "Release management",
      "Configuration management", "Asset management", "User management",
      "Account management", "Systems administration",
      "Database administration", "Network administration",
      "Technical documentation", "Quality assurance",
      "Feasibility study", "Content creation", "Content strategy",
      "Social media management", "Payroll processing",
      "Tax preparation", "Data entry", "Data analysis",
      "Business analysis", "Requirements analysis",
      "Process improvement", "Workflow automation",
      "Solution architecture", "Cloud architecture",
      "Incident response", "Customer success", "License management",
      "Subscription management", "Seat management",
      // Wider reasonable SMB descriptions + pricing shapes.
      "Contract management", "Inventory management",
      "Facilities management", "Identity management",
      "Access management", "Patch management", "Device management",
      "Endpoint management", "Database management",
      "Network management", "Cloud management", "Platform management",
      "Software management", "Usage management", "Renewal management",
      "Operations management", "Quality management",
      "Compliance management", "Financial management",
      "Content management", "Document management",
      "User administration", "Account administration",
      "Software documentation", "User documentation",
      "API documentation", "Information assurance",
      "Invoice processing", "Order processing", "Data processing",
      "Audit preparation", "Market analysis", "Financial analysis",
      "Risk analysis", "Usage analysis", "Software architecture",
      "System architecture", "Data architecture",
      "Network architecture", "Emergency response",
      "Security response", "Client success", "Media creation",
      "Website creation", "Marketing strategy", "Business strategy",
      "Process automation", "Test automation", "Quality improvement",
      "Market study", "Legal advice", "Tax advice",
      "System monitoring", "Network monitoring",
      "Application support", "Software support", "Cloud support",
      "Platform support", "Product support", "Employee support",
      "Field support", "Remote support", "Dedicated support",
      "Professional support", "Managed support",
      "Monthly technical support", "Annual customer support",
      "Technical support monthly", "Monthly project management",
      "Annual quality assurance", "Recurring data analysis",
      "Project management per month", "Technical support per hour",
      "Managed services per month", "Monthly preventive maintenance",
      "HVAC maintenance fee", "Network maintenance package",
      "Technical support fee", "Technical support package",
      "Project management fee", "Project management plan",
      "Incident response plan", "Quality assurance fee",
      "Payroll processing fee", "Tax preparation fee",
      "Data analysis fee", "Incident response fee",
      "Customer success fee", "Customer success package",
      "Managed services fee", "Managed services package",
      "Support services package", "Advisory services fee",
      "Technical support services", "Managed support services",
      "IT consulting services", "Cloud consulting services",
      "Managed cloud services", "Cloud managed services",
      "Software support services", "Janitorial services",
      "Security services", "Logistics services", "Payroll services",
      "Tax services", "HR services", "Financial services",
      "Project management services", "Quality assurance services",
      "Incident response services", "Customer success services",
      "Managed service", "Advisory service", "Business services",
      "Data services", "IT services", "Help desk", "Systems admin",
      "Database admin", "Network admin", "Administer systems",
      "Process payroll", "Prepare tax returns",
      "Respond to incidents", "Coordinate vendors",
      "Document the process", "Facilitate workshops",
      "Maintenance and support work", "Project management and training",
      "Technical support and training", "Managed services and training",
    ]);
  });

  it("V2 sale shapes wearing professional heads refuse; ruled flows intact", () => {
    const o = org();
    assertRefused(o, [
      "managed access", "managed seat", "managed premium",
      "managed cloud", "managed software", "managed platform",
      "managed hosting", "managed subscription",
      "support plan", "technical support plan", "annual support plan",
      "recurring support plan", "support agreement",
      "technical support agreement", "support subscription",
      "support access", "support seat", "support premium",
      "support hosting", "support package", "support fee",
      "support service", "monthly support", "annual support",
      "recurring support", "premium support", "pro support",
      "seat support", "access support", "hosting support",
      "subscription support",
      "services plan", "managed services plan",
      "support services plan", "managed services agreement",
      "support services agreement", "cloud services",
      "software services", "platform services", "premium services",
      "pro services", "seat services", "access services",
      "hosting services", "subscription services", "usage services",
      "compute services", "login services", "renewal services",
      "bandwidth services", "monthly services", "recurring services",
      "management fee for seats", "management package for cloud",
      "administration fee for login", "documentation fee for renewal",
      "assurance package for usage", "processing fee for compute",
      "preparation package for bandwidth", "analysis fee for egress",
      "architecture package for overage", "response fee for true-up",
      "success package for seats", "project management fee for seats",
      "technical support fee for cloud",
      "managed services fee for seats",
      "quality assurance package for usage",
      "data analysis fee for login",
      "incident response fee for renewal",
      "customer success package for bandwidth",
      "cloud architecture for premium", "incident response for login",
      "managed services for seats", "support package for premium",
      "design fee for premium support",
      "management plan", "management agreement",
      "management subscription", "management access",
      "management seat", "management premium", "management cloud",
      "management fee", "administration fee", "documentation fee",
      "success fee", "response fee", "premium management",
      "pro management", "monthly management", "recurring management",
      "account creation", "user creation", "seat creation",
      "access creation", "login creation", "subscription creation",
      "license creation",
    ], MANUAL_KINDS.slice(0, 1));
    // Representative sale shapes refuse in every manual kind.
    assertRefused(o, [
      "managed access", "support plan", "management fee for seats",
      "cloud services", "premium support", "support service",
    ], MANUAL_KINDS);
    // Price-0 + zero pass-through still pass; Box/enterprise
    // ruled flows unchanged through their own paths.
    const free = quoteLine(o, "technical support", "service", 0);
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
