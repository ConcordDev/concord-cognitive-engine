// economy/enterprise-billing.js
// Phase 4-2 — enterprise billing shapes.
// Governing: doc 16 §2.2 (department/enterprise, schools private
// cluster + maintenance; tiers local-first/hybrid/private compute;
// no data-locality claim beyond verified sovereignty map), §I (two
// modes, independent Stripe genuinely independent), audit 17 Phase 4
// (independent-Stripe records import/reconciliation, Stripe Tax
// evaluation, jurisdiction/exemption register).
//
// Shapes only: Stripe Billing/Invoicing/Tax objects are described,
// never sent. No keys are read, configured=false is the honest state,
// livemode requests refuse. Tax is never computed here and no tax
// form is ever issued from a record (§J/§K); the register holds
// jurisdiction/exemption-certificate references, never tax IDs.

import { randomUUID } from "crypto";
import { ECONOMIC_POLICY, POLICY_VERSION, marketplaceFeeCents } from "./policy-registry.js";
import {
  BILLING_MODES, requireOrgAccess, insertInvoice, ensureCommercialTables,
  containsTaxIdValue, scrubTaxIdValue,
} from "./commercial-invoicing.js";

const uid = (p) => `${p}_` + randomUUID().replace(/-/g, "").slice(0, 16);
const nowISO = () => new Date().toISOString().replace("T", " ").replace("Z", "");
const fail = (error, extra = {}) => ({ ok: false, error, ...extra });
const isCents = (n) => Number.isSafeInteger(n) && n >= 0;
// Audit 2 Q5: contract amounts/term bounded so totals stay exact
// safe integers (cluster/maintenance each <= $100M, term <= 10y,
// contract total <= $10B — far above ruled Box/enterprise shapes).
const MAX_CONTRACT_AMOUNT_CENTS = 10_000_000_000;
const MAX_CONTRACT_TERM_MONTHS = 120;
const MAX_CONTRACT_TOTAL_CENTS = 1_000_000_000_000;

export const ENTERPRISE_SEGMENTS = ECONOMIC_POLICY.commercial.enterprise.segments;
export const ENTERPRISE_TIERS = ECONOMIC_POLICY.commercial.enterprise.tiers;

/**
 * Direct-charges investigation, encoded as a shape (§I): the
 * independent-Stripe mode must be genuinely independent — business
 * retains the Stripe relationship, funds control, and customer
 * relationship; Concord takes no application fee in business-OS
 * mode (6% is marketplace-discovery only). Counsel/accounting items
 * stay named open; this shape is not a determination.
 */
export const DIRECT_CHARGES_INVESTIGATION = Object.freeze({
  mode: "independent_stripe",
  chargeType: "direct",
  merchantOfRecord: "business",
  fundsControl: "business",
  stripeRelationshipOwner: "business",
  customerRelationshipOwner: "business",
  concordApplicationFee: "none_business_os_mode",
  marketplaceFeeApplies: "only_when_discovered_through_marketplace_mode",
  status: "investigation_shape_counsel_pending",
  openQuestions: Object.freeze([
    "Connect account type (Standard vs Express) that preserves business-owned Stripe relationship",
    "Dispute/refund liability allocation under direct charges",
    "1099-K reporting party confirmation per arrangement (responsibility map, counsel)",
    "Sales-tax facilitator vs business-registration position per jurisdiction",
    "Payout timing/fees borne by business at actual processing cost, disclosed",
  ]),
});

export function ensureEnterpriseTables(db) {
  ensureCommercialTables(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS enterprise_contracts (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL, segment TEXT NOT NULL,
      tier TEXT NOT NULL, cluster_cents INTEGER NOT NULL,
      maintenance_monthly_cents INTEGER NOT NULL,
      term_months INTEGER NOT NULL, total_cents INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      is_concord_subscription INTEGER NOT NULL DEFAULT 0,
      policy_version TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS enterprise_contract_invoices (
      contract_id TEXT NOT NULL, period_label TEXT NOT NULL,
      invoice_id TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (contract_id, period_label));
    CREATE TABLE IF NOT EXISTS sales_tax_jurisdictions (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL, jurisdiction TEXT NOT NULL,
      registration_status TEXT NOT NULL, nexus_basis TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (org_id, jurisdiction));
    CREATE TABLE IF NOT EXISTS tax_exemptions (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL, jurisdiction TEXT NOT NULL,
      certificate_ref TEXT NOT NULL, status TEXT NOT NULL,
      expires_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS external_stripe_records (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL, external_id TEXT NOT NULL,
      type TEXT NOT NULL, amount_cents INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'USD', invoice_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (org_id, external_id));
    CREATE TRIGGER IF NOT EXISTS trg_external_stripe_immutable_update
      BEFORE UPDATE ON external_stripe_records
      BEGIN SELECT RAISE(ABORT, 'external_stripe_records is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS trg_external_stripe_immutable_delete
      BEFORE DELETE ON external_stripe_records
      BEGIN SELECT RAISE(ABORT, 'external_stripe_records is immutable'); END;
  `);
}

function shapeContract(row) {
  return {
    id: row.id, orgId: row.org_id, segment: row.segment, tier: row.tier,
    clusterCents: row.cluster_cents,
    maintenanceMonthlyCents: row.maintenance_monthly_cents,
    termMonths: row.term_months, totalCents: row.total_cents,
    status: row.status, isConcordSubscription: row.is_concord_subscription === 1,
    dataLocalityClaim: "none_beyond_verified_sovereignty_map",
    policyVersion: row.policy_version, createdAt: row.created_at,
  };
}

export function createEnterpriseContract(db, {
  orgId, actorId, segment, tier, clusterCents, maintenanceMonthlyCents, termMonths,
} = {}) {
  ensureEnterpriseTables(db);
  const access = requireOrgAccess(db, orgId, actorId, { write: true });
  if (access.error) return access.error;
  if (!ENTERPRISE_SEGMENTS.includes(segment)) return fail("invalid_segment", { segments: ENTERPRISE_SEGMENTS });
  if (!ENTERPRISE_TIERS.includes(tier)) return fail("invalid_tier", { tiers: ENTERPRISE_TIERS });
  if (!isCents(clusterCents) || !isCents(maintenanceMonthlyCents)) return fail("amounts_must_be_integer_cents");
  if (clusterCents > MAX_CONTRACT_AMOUNT_CENTS
      || maintenanceMonthlyCents > MAX_CONTRACT_AMOUNT_CENTS) {
    return fail("contract_amount_exceeds_maximum", { maxAmountCents: MAX_CONTRACT_AMOUNT_CENTS });
  }
  if (!Number.isInteger(termMonths) || termMonths <= 0
      || termMonths > MAX_CONTRACT_TERM_MONTHS) {
    return fail("invalid_term_months", { maxTermMonths: MAX_CONTRACT_TERM_MONTHS });
  }
  const totalCents = clusterCents + maintenanceMonthlyCents * termMonths;
  if (!Number.isSafeInteger(totalCents) || totalCents > MAX_CONTRACT_TOTAL_CENTS) {
    return fail("contract_total_exceeds_maximum", { maxTotalCents: MAX_CONTRACT_TOTAL_CENTS });
  }
  const id = uid("ent");
  db.prepare(`INSERT INTO enterprise_contracts
    (id, org_id, segment, tier, cluster_cents, maintenance_monthly_cents,
     term_months, total_cents, is_concord_subscription, policy_version, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`)
    .run(id, orgId, segment, tier, clusterCents, maintenanceMonthlyCents,
      termMonths, totalCents, POLICY_VERSION, nowISO());
  return { ok: true, contract: shapeContract(db.prepare("SELECT * FROM enterprise_contracts WHERE id = ?").get(id)) };
}

export function invoiceEnterpriseContract(db, { contractId, actorId, periodLabel } = {}) {
  ensureEnterpriseTables(db);
  const contract = db.prepare("SELECT * FROM enterprise_contracts WHERE id = ?").get(contractId);
  if (!contract) return fail("contract_not_found");
  const access = requireOrgAccess(db, contract.org_id, actorId, { write: true });
  if (access.error) return access.error;
  if (!periodLabel || typeof periodLabel !== "string") return fail("period_label_required");
  if (containsTaxIdValue(periodLabel)) return fail("tax_id_not_accepted_here");
  const existing = db.prepare(`SELECT invoice_id FROM enterprise_contract_invoices
    WHERE contract_id = ? AND period_label = ?`).get(contractId, periodLabel);
  if (existing) return fail("contract_period_already_invoiced", { invoiceId: existing.invoice_id });
  const priorCount = db.prepare(
    "SELECT COUNT(*) AS c FROM enterprise_contract_invoices WHERE contract_id = ?").get(contractId).c;
  // Term caps period count regardless of cluster (cluster rides the
  // first period); total invoiced can never exceed contract total.
  if (priorCount >= contract.term_months) {
    return fail("contract_term_exhausted", {
      termMonths: contract.term_months, periodsInvoiced: priorCount,
      totalCents: contract.total_cents,
    });
  }
  const invoicedCents = db.prepare(`SELECT COALESCE(SUM(i.total_cents), 0) AS s
    FROM enterprise_contract_invoices e
    JOIN commercial_invoices i ON i.id = e.invoice_id
    WHERE e.contract_id = ?`).get(contractId).s;
  const periodCents = (priorCount === 0 ? contract.cluster_cents : 0)
    + contract.maintenance_monthly_cents;
  if (invoicedCents + periodCents > contract.total_cents) {
    return fail("contract_total_exceeded", {
      totalCents: contract.total_cents, invoicedCents, periodCents,
    });
  }
  const lines = [];
  if (priorCount === 0 && contract.cluster_cents > 0) {
    lines.push({
      kind: "enterprise_cluster",
      description: `${contract.segment} ${contract.tier} cluster setup`,
      amountCents: contract.cluster_cents,
    });
  }
  if (contract.maintenance_monthly_cents > 0) {
    lines.push({
      kind: "enterprise_maintenance",
      description: `Maintenance service ${periodLabel} (contract service, not a Concord platform subscription)`,
      amountCents: contract.maintenance_monthly_cents,
    });
  }
  if (lines.length === 0) return fail("nothing_to_invoice_for_period");
  let invoice;
  db.transaction(() => {
    invoice = insertInvoice(db, {
      org: access.org, actorId, kind: "enterprise", lines,
      stripeShape: stripeShapeFor(access.org, lines.reduce((s, l) => s + l.amountCents, 0),
        `${contract.segment} contract ${periodLabel}`),
    });
    db.prepare(`INSERT INTO enterprise_contract_invoices
      (contract_id, period_label, invoice_id, created_at) VALUES (?, ?, ?, ?)`)
      .run(contractId, periodLabel, invoice.id, nowISO());
  })();
  return { ok: true, invoice, contract: shapeContract(contract) };
}

function stripeShapeFor(org, amountCents, description) {
  const mode = BILLING_MODES[org.billingMode];
  const applicationFeeCents = org.billingMode === "marketplace_connect"
    ? marketplaceFeeCents(amountCents) : 0;
  return {
    configured: false,
    status: "not_configured",
    testModeOnly: true,
    livemode: false,
    billingMode: org.billingMode,
    merchantOfRecord: mode.merchantOfRecord,
    chargeType: mode.chargeType,
    fundsControl: mode.fundsControl,
    customerRelationshipOwner: mode.customerRelationshipOwner,
    stripeRelationshipOwner: mode.stripeRelationshipOwner,
    applicationFeeCents,
    objects: {
      customer: { object: "customer", description: scrubTaxIdValue(org.name), metadata: { org_id: org.id } },
      invoice: {
        object: "invoice", collection_method: "send_invoice", currency: "usd",
        description: scrubTaxIdValue(description || null),
        automatic_tax: { enabled: false, reason: "stripe_tax_not_configured_evaluation_pending" },
        lines: [{ amount: amountCents, currency: "usd", description: scrubTaxIdValue(description || null) }],
      },
      // Maintenance/contract service billing shape only — never a
      // Concord platform subscription (§I).
      billing: {
        object: "billing_shape", kind: "service_contract",
        isConcordPlatformSubscription: false,
      },
      tax: { object: "tax_shape", automaticTaxEnabled: false, status: "not_configured" },
    },
    note: "Shape only, nothing sent to Stripe; no keys read; money OFF.",
    policyVersion: POLICY_VERSION,
  };
}

export function buildStripeBillingShape(db, { orgId, actorId, amountCents, description, livemode } = {}) {
  ensureEnterpriseTables(db);
  if (livemode === true) {
    return fail("live_stripe_not_authorized", {
      message: "Phase 4 is test-mode shapes only; live Stripe needs the owner activation ruling + keys by operator.",
    });
  }
  const access = requireOrgAccess(db, orgId, actorId);
  if (access.error) return access.error;
  if (containsTaxIdValue(description)) return fail("tax_id_not_accepted_here");
  if (!isCents(amountCents) || amountCents > MAX_CONTRACT_TOTAL_CENTS) {
    return fail("amount_must_be_integer_cents");
  }
  return { ok: true, shape: stripeShapeFor(access.org, amountCents, description) };
}

const REGISTRATION_STATUSES = ["registered", "not_registered", "registration_pending", "exempt"];
const EXEMPTION_STATUSES = ["on_file", "expired", "pending", "revoked"];

function rejectTaxId(input) {
  for (const key of Object.keys(input || {})) {
    if (/tax_?id|ssn|tin|ein/i.test(key) && input[key] != null) return true;
    // Value shapes too (Audit 1 P5): a tax ID carried inside
    // certificateRef/nexusBasis/jurisdiction is still a tax ID.
    if (typeof input[key] === "string" && containsTaxIdValue(input[key])) return true;
  }
  return false;
}

export function registerJurisdiction(db, input = {}) {
  ensureEnterpriseTables(db);
  if (rejectTaxId(input)) return fail("tax_id_not_accepted_here");
  const { orgId, actorId, jurisdiction, registrationStatus, nexusBasis } = input;
  const access = requireOrgAccess(db, orgId, actorId, { write: true });
  if (access.error) return access.error;
  if (!jurisdiction) return fail("jurisdiction_required");
  if (!REGISTRATION_STATUSES.includes(registrationStatus)) {
    return fail("invalid_registration_status", { statuses: REGISTRATION_STATUSES });
  }
  const id = uid("jur");
  db.prepare(`INSERT INTO sales_tax_jurisdictions
    (id, org_id, jurisdiction, registration_status, nexus_basis, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(org_id, jurisdiction) DO UPDATE SET
      registration_status = excluded.registration_status,
      nexus_basis = excluded.nexus_basis`)
    .run(id, orgId, jurisdiction, registrationStatus, nexusBasis || null, nowISO());
  const row = db.prepare("SELECT * FROM sales_tax_jurisdictions WHERE org_id = ? AND jurisdiction = ?")
    .get(orgId, jurisdiction);
  return { ok: true, jurisdiction: shapeJurisdiction(row) };
}

function shapeJurisdiction(row) {
  return {
    id: row.id, orgId: row.org_id, jurisdiction: scrubTaxIdValue(row.jurisdiction),
    registrationStatus: row.registration_status,
    nexusBasis: scrubTaxIdValue(row.nexus_basis),
    createdAt: row.created_at,
  };
}

export function registerExemption(db, input = {}) {
  ensureEnterpriseTables(db);
  if (rejectTaxId(input)) {
    return fail("tax_id_not_accepted_here", {
      message: "Exemption register holds certificate references only; tax IDs stay in the isolated encrypted store (§K.4).",
    });
  }
  const { orgId, actorId, jurisdiction, certificateRef, status, expiresAt } = input;
  const access = requireOrgAccess(db, orgId, actorId, { write: true });
  if (access.error) return access.error;
  if (!jurisdiction || !certificateRef) return fail("jurisdiction_and_certificate_ref_required");
  if (!EXEMPTION_STATUSES.includes(status)) return fail("invalid_exemption_status", { statuses: EXEMPTION_STATUSES });
  const id = uid("exm");
  db.prepare(`INSERT INTO tax_exemptions
    (id, org_id, jurisdiction, certificate_ref, status, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(id, orgId, jurisdiction, certificateRef, status, expiresAt || null, nowISO());
  const row = db.prepare("SELECT * FROM tax_exemptions WHERE id = ?").get(id);
  return {
    ok: true,
    exemption: {
      id: row.id, orgId: row.org_id, jurisdiction: scrubTaxIdValue(row.jurisdiction),
      certificateRef: scrubTaxIdValue(row.certificate_ref), status: row.status,
      expiresAt: row.expires_at, createdAt: row.created_at,
    },
  };
}

export function listTaxRegister(db, { orgId, actorId } = {}) {
  ensureEnterpriseTables(db);
  const access = requireOrgAccess(db, orgId, actorId);
  if (access.error) return access.error;
  const jurisdictions = db.prepare("SELECT * FROM sales_tax_jurisdictions WHERE org_id = ? ORDER BY jurisdiction")
    .all(orgId).map(shapeJurisdiction);
  const exemptions = db.prepare("SELECT * FROM tax_exemptions WHERE org_id = ? ORDER BY created_at, rowid")
    .all(orgId).map((row) => ({
      id: row.id, orgId: row.org_id, jurisdiction: scrubTaxIdValue(row.jurisdiction),
      certificateRef: scrubTaxIdValue(row.certificate_ref), status: row.status,
      expiresAt: row.expires_at, createdAt: row.created_at,
    }));
  return { ok: true, register: { jurisdictions, exemptions, taxIdsHeld: false } };
}

export function evaluateStripeTax(db, { orgId, actorId } = {}) {
  ensureEnterpriseTables(db);
  const access = requireOrgAccess(db, orgId, actorId);
  if (access.error) return access.error;
  const jurisdictions = db.prepare(
    "SELECT jurisdiction FROM sales_tax_jurisdictions WHERE org_id = ? ORDER BY jurisdiction")
    .all(orgId).map((r) => scrubTaxIdValue(r.jurisdiction));
  return {
    ok: true,
    evaluation: {
      status: "not_configured",
      automaticTaxEnabled: false,
      decision: "pending_evaluation",
      taxComputedCents: null,
      jurisdictionsConsidered: jurisdictions,
      billingMode: access.org.billingMode,
      merchantOfRecord: access.org.merchantOfRecord,
      requirements: [
        "Stripe Tax account activation + origin address by operator (no keys in Phase 4)",
        "Jurisdiction registrations recorded in register before enabling collection",
        "Product tax codes assigned per line kind",
        "Exemption certificate handling verified against register",
        "Marketplace-facilitator determination (counsel) for marketplace mode",
      ],
      note: "Evaluation shape only; hardcoded rates are never authoritative (audit 17 §4).",
    },
  };
}

const EXTERNAL_TYPES = ["charge", "invoice", "payout", "refund", "dispute"];
// Only a charge/invoice record can match an invoice as payment;
// refund/dispute/payout records are named, never matched as payment.
const EXTERNAL_PAYMENT_TYPES = ["charge", "invoice"];

export function importExternalStripeRecords(db, { orgId, actorId, records } = {}) {
  ensureEnterpriseTables(db);
  const access = requireOrgAccess(db, orgId, actorId, { write: true });
  if (access.error) return access.error;
  if (access.org.billingMode !== "independent_stripe") {
    return fail("external_import_requires_independent_stripe", {
      billingMode: access.org.billingMode,
      message: "External Stripe records are the business's own Stripe activity (§I mode 2).",
    });
  }
  if (!Array.isArray(records) || records.length === 0) return fail("records_required");
  const normalized = [];
  for (const r of records) {
    if (containsTaxIdValue(r?.externalId) || containsTaxIdValue(r?.invoiceId)) {
      return fail("tax_id_not_accepted_here", { externalId: null });
    }
    // Currency is never assumed: a record without one cannot
    // reconcile on an invented USD (Audit 2 Q5).
    if (typeof r?.currency !== "string" || !r.currency) {
      return fail("currency_required", { externalId: r?.externalId || null });
    }
    const currency = r.currency.toUpperCase();
    if (!r?.externalId || !EXTERNAL_TYPES.includes(r.type)
        || !Number.isSafeInteger(r.amountCents) || r.amountCents < 0
        || r.amountCents > MAX_CONTRACT_TOTAL_CENTS
        || !/^[A-Z]{3}$/.test(currency)) {
      return fail("invalid_external_record", { externalId: r?.externalId || null });
    }
    normalized.push({
      externalId: r.externalId, type: r.type, amountCents: r.amountCents,
      currency, invoiceId: r.invoiceId || null,
    });
  }
  // Duplicate externalId: identical replay is idempotent; any field
  // difference is a named conflict and the whole batch refuses
  // before any write (never silently counted as a duplicate).
  const seen = new Map();
  for (const r of normalized) {
    const prior = seen.get(r.externalId)
      || db.prepare(`SELECT external_id, type, amount_cents, currency, invoice_id
          FROM external_stripe_records WHERE org_id = ? AND external_id = ?`)
        .get(orgId, r.externalId);
    if (prior) {
      const priorShape = prior.externalId ? prior : {
        externalId: prior.external_id, type: prior.type,
        amountCents: prior.amount_cents, currency: prior.currency,
        invoiceId: prior.invoice_id,
      };
      const differing = ["type", "amountCents", "currency", "invoiceId"]
        .filter((f) => priorShape[f] !== r[f]);
      if (differing.length) {
        return fail("external_ref_conflict", { externalId: r.externalId, differingFields: differing });
      }
    }
    seen.set(r.externalId, r);
  }
  let imported = 0, duplicates = 0;
  db.transaction(() => {
    for (const r of normalized) {
      const res = db.prepare(`INSERT OR IGNORE INTO external_stripe_records
        (id, org_id, external_id, type, amount_cents, currency, invoice_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(uid("ext"), orgId, r.externalId, r.type, r.amountCents,
          r.currency, r.invoiceId, nowISO());
      if (res.changes === 1) imported++; else duplicates++;
    }
  })();
  return {
    ok: true, imported, duplicates,
    fundsControl: "business", concordHoldsFunds: false,
    note: "Records import for reconciliation only; funds stay in the business's Stripe.",
  };
}

export function reconcileExternalStripe(db, { orgId, actorId } = {}) {
  ensureEnterpriseTables(db);
  const access = requireOrgAccess(db, orgId, actorId);
  if (access.error) return access.error;
  const external = db.prepare("SELECT * FROM external_stripe_records WHERE org_id = ? ORDER BY created_at, rowid")
    .all(orgId);
  const invoices = db.prepare("SELECT * FROM commercial_invoices WHERE org_id = ?").all(orgId);
  const invoiceById = new Map(invoices.map((i) => [i.id, i]));
  const matched = [], unmatchedExternal = [], amountMismatches = [];
  const currencyMismatches = [], typeMismatches = [], duplicateInvoiceMatches = [];
  const matchedInvoiceIds = new Set();
  for (const r of external) {
    const shape = {
      externalId: scrubTaxIdValue(r.external_id), type: r.type, amountCents: r.amount_cents,
      currency: r.currency, invoiceId: r.invoice_id,
    };
    const inv = r.invoice_id ? invoiceById.get(r.invoice_id) : null;
    if (!inv) { unmatchedExternal.push(shape); continue; }
    if (!EXTERNAL_PAYMENT_TYPES.includes(r.type)) {
      typeMismatches.push({ ...shape, reason: "non_payment_record_cannot_match_invoice" });
      continue;
    }
    if ((r.currency || "USD") !== (inv.currency || "USD")) {
      currencyMismatches.push({ ...shape, invoiceCurrency: inv.currency || "USD" });
      continue;
    }
    if (r.amount_cents !== inv.total_cents) {
      amountMismatches.push({
        ...shape, invoiceTotalCents: inv.total_cents,
        diffCents: r.amount_cents - inv.total_cents,
      });
      continue;
    }
    // One invoice is consumed by exactly one matching record.
    if (matchedInvoiceIds.has(inv.id)) {
      duplicateInvoiceMatches.push({ ...shape, reason: "invoice_already_matched" });
      continue;
    }
    matched.push(shape); matchedInvoiceIds.add(inv.id);
  }
  const invoicesWithoutExternal = invoices
    .filter((i) => !matchedInvoiceIds.has(i.id))
    .map((i) => ({ invoiceId: i.id, totalCents: i.total_cents, kind: i.kind }));
  const openDiffs = unmatchedExternal.length + amountMismatches.length
    + currencyMismatches.length + typeMismatches.length
    + duplicateInvoiceMatches.length + invoicesWithoutExternal.length;
  return {
    ok: true,
    reconciliation: {
      orgId, billingMode: access.org.billingMode,
      merchantOfRecord: access.org.merchantOfRecord,
      fundsControl: access.org.fundsControl,
      concordHoldsFunds: access.org.fundsControl === "concord",
      externalTotalCents: external.reduce((s, r) => s + r.amount_cents, 0),
      matchedTotalCents: matched.reduce((s, r) => s + r.amountCents, 0),
      matched, unmatchedExternal, amountMismatches, currencyMismatches,
      typeMismatches, duplicateInvoiceMatches, invoicesWithoutExternal,
      // "reconciled" only when every record and invoice is accounted
      // for; invoices without external records are an open diff.
      status: openDiffs === 0 ? "reconciled" : "open_diffs_named",
    },
  };
}
