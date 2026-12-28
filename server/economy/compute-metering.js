// economy/compute-metering.js
// Phase 4-3 — compute/API metering for orgs/commercial agents.
// Governing: doc 16 §2.3 — routing 5% of routed usage bill, provider
// cost at cost, BYOK 0%, caps + visible metering + authorization
// before billable usage, individuals never charged for compute.
//
// Invariants:
//  - No authorization, no billable usage (refused before any write).
//  - Cap is explicit, positive, and enforced whole: over-cap usage
//    refuses, never partially bills or silently exceeds.
//  - Provider cost passes at cost (named basis, no markup); Concord's
//    only take is the 5% routing fee. BYOK bills 0 and records the
//    provider cost as org-paid-external, never Concord revenue.
//  - Usage rows are immutable + idempotent by key, traceable to
//    org/authorization/agent/provider/model; invoicing marks rows
//    with the invoice id so usage can never double-invoice.
//  - Legacy CC api-billing fee shares are labelled as what they are:
//    an internal record-only split, NOT the org routing rate and NOT
//    settlement allocation (Audit 1 A9 note in api-billing-constants).

import { randomUUID } from "crypto";
import { ECONOMIC_POLICY, POLICY_VERSION } from "./policy-registry.js";
import { API_CONSTANTS } from "../lib/api-billing-constants.js";
import {
  requireOrgAccess, insertInvoice, ensureCommercialTables,
  containsTaxIdValue, scrubTaxIdValue,
} from "./commercial-invoicing.js";

const uid = (p) => `${p}_` + randomUUID().replace(/-/g, "").slice(0, 16);
const nowISO = () => new Date().toISOString().replace("T", " ").replace("Z", "");
const fail = (error, extra = {}) => ({ ok: false, error, ...extra });

export const ROUTING_POLICY = ECONOMIC_POLICY.routing;

export const API_BILLING_SHARE_LABELS = Object.freeze({
  basis: "legacy_cc_api_billing_internal_split_not_org_routing_rate",
  treasury: Object.freeze({ share: API_CONSTANTS.TREASURY_SHARE, label: "treasury (legacy record-only split)" }),
  infra: Object.freeze({ share: API_CONSTANTS.INFRA_SHARE, label: "infra (legacy record-only split)" }),
  payroll: Object.freeze({ share: API_CONSTANTS.PAYROLL_SHARE, label: "payroll (legacy record-only split)" }),
  ops: Object.freeze({ share: API_CONSTANTS.OPS_SHARE, label: "ops (legacy record-only split)" }),
  orgRoutingRate: ROUTING_POLICY.orgAgentRate,
  byokRate: ROUTING_POLICY.byokRate,
  individualRate: ROUTING_POLICY.individualRate,
  settlementAllocation: "staged_on_distributable_fee_profit_policy_registry",
});

export function ensureComputeTables(db) {
  ensureCommercialTables(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS compute_authorizations (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL,
      routing_mode TEXT NOT NULL CHECK(routing_mode IN ('concord_routed','byok')),
      cap_cents INTEGER NOT NULL, provider TEXT,
      status TEXT NOT NULL DEFAULT 'active'
        CHECK(status IN ('active','revoked')),
      authorized_by TEXT NOT NULL, policy_version TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      revoked_at TEXT);
    CREATE TABLE IF NOT EXISTS compute_usage_records (
      id TEXT PRIMARY KEY, org_id TEXT NOT NULL,
      authorization_id TEXT NOT NULL, agent_id TEXT,
      provider TEXT NOT NULL, model TEXT NOT NULL,
      units INTEGER, unit_kind TEXT,
      provider_cost_cents INTEGER NOT NULL,
      routing_fee_cents INTEGER NOT NULL, total_cents INTEGER NOT NULL,
      routing_mode TEXT NOT NULL, idempotency_key TEXT NOT NULL,
      invoice_id TEXT, recorded_by TEXT NOT NULL,
      policy_version TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (org_id, idempotency_key));
    CREATE TRIGGER IF NOT EXISTS trg_compute_usage_immutable_update
      BEFORE UPDATE ON compute_usage_records
      WHEN OLD.invoice_id IS NOT NULL OR NEW.invoice_id IS NULL
        OR NEW.provider_cost_cents != OLD.provider_cost_cents
        OR NEW.routing_fee_cents != OLD.routing_fee_cents
        OR NEW.total_cents != OLD.total_cents
      BEGIN SELECT RAISE(ABORT, 'compute_usage_records is immutable except first invoice marking'); END;
    CREATE TRIGGER IF NOT EXISTS trg_compute_usage_immutable_delete
      BEFORE DELETE ON compute_usage_records
      BEGIN SELECT RAISE(ABORT, 'compute_usage_records is immutable'); END;
  `);
}

function shapeAuthorization(row) {
  return {
    id: row.id, orgId: row.org_id, routingMode: row.routing_mode,
    routingRate: row.routing_mode === "byok" ? ROUTING_POLICY.byokRate : ROUTING_POLICY.orgAgentRate,
    capCents: row.cap_cents, provider: scrubTaxIdValue(row.provider), status: row.status,
    authorizedBy: row.authorized_by, policyVersion: row.policy_version,
    createdAt: row.created_at, revokedAt: row.revoked_at,
  };
}

export function authorizeCompute(db, { orgId, actorId, capCents, routingMode, provider = null } = {}) {
  ensureComputeTables(db);
  if (!orgId) {
    return fail("individuals_never_charged_for_compute", {
      individualRate: ROUTING_POLICY.individualRate,
      message: "Compute billing is org/commercial only; individuals are never charged (§2.3).",
    });
  }
  const access = requireOrgAccess(db, orgId, actorId, { write: true });
  if (access.error) return access.error;
  if (containsTaxIdValue(provider)) return fail("tax_id_not_accepted_here");
  if (!["concord_routed", "byok"].includes(routingMode)) return fail("invalid_routing_mode");
  if (!Number.isInteger(capCents) || capCents <= 0) {
    return fail("explicit_positive_cap_required", {
      message: "Authorization before billable usage requires a visible cap.",
    });
  }
  const id = uid("cau");
  // A new authorization supersedes any active one explicitly, so
  // billable usage always runs under exactly one visible cap; the
  // meter still shows cumulative authorized-vs-used across all.
  db.transaction(() => {
    db.prepare(`UPDATE compute_authorizations
      SET status = 'revoked', revoked_at = ?
      WHERE org_id = ? AND status = 'active'`).run(nowISO(), orgId);
    db.prepare(`INSERT INTO compute_authorizations
    (id, org_id, routing_mode, cap_cents, provider, status, authorized_by,
     policy_version, created_at) VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)`)
      .run(id, orgId, routingMode, capCents, provider, actorId, POLICY_VERSION, nowISO());
  })();
  return { ok: true, authorization: shapeAuthorization(db.prepare("SELECT * FROM compute_authorizations WHERE id = ?").get(id)) };
}

export function revokeComputeAuthorization(db, { authorizationId, actorId } = {}) {
  ensureComputeTables(db);
  const row = db.prepare("SELECT * FROM compute_authorizations WHERE id = ?").get(authorizationId);
  if (!row) return fail("authorization_not_found");
  const access = requireOrgAccess(db, row.org_id, actorId, { write: true });
  if (access.error) return access.error;
  if (row.status === "revoked") return { ok: true, idempotent: true, authorization: shapeAuthorization(row) };
  db.prepare("UPDATE compute_authorizations SET status = 'revoked', revoked_at = ? WHERE id = ?")
    .run(nowISO(), authorizationId);
  return { ok: true, authorization: shapeAuthorization(db.prepare("SELECT * FROM compute_authorizations WHERE id = ?").get(authorizationId)) };
}

function activeAuthorization(db, orgId) {
  return db.prepare(`SELECT * FROM compute_authorizations
    WHERE org_id = ? AND status = 'active' ORDER BY created_at DESC, rowid DESC LIMIT 1`)
    .get(orgId) || null;
}

function shapeUsage(row) {
  return {
    id: row.id, orgId: row.org_id, authorizationId: row.authorization_id,
    agentId: scrubTaxIdValue(row.agent_id), provider: scrubTaxIdValue(row.provider),
    model: scrubTaxIdValue(row.model),
    units: row.units, unitKind: scrubTaxIdValue(row.unit_kind),
    providerCostCents: row.provider_cost_cents,
    providerCostBasis: "at_cost_no_markup",
    providerPaidBy: row.routing_mode === "byok" ? "org_directly_to_provider" : "concord_routed_at_cost",
    routingFeeCents: row.routing_fee_cents,
    routingRate: row.routing_mode === "byok" ? ROUTING_POLICY.byokRate : ROUTING_POLICY.orgAgentRate,
    totalCents: row.total_cents, routingMode: row.routing_mode,
    idempotencyKey: scrubTaxIdValue(row.idempotency_key), invoiceId: row.invoice_id,
    recordedBy: row.recorded_by, policyVersion: row.policy_version,
    createdAt: row.created_at,
  };
}

export function recordComputeUsage(db, {
  orgId, actorId, agentId = null, provider, model, units = null,
  unitKind = null, providerCostCents, idempotencyKey, routingMode = null,
} = {}) {
  ensureComputeTables(db);
  if (!orgId) return fail("individuals_never_charged_for_compute", { individualRate: 0 });
  const access = requireOrgAccess(db, orgId, actorId, { write: true });
  if (access.error) return access.error;
  if (containsTaxIdValue([provider, model, agentId, unitKind, idempotencyKey])) {
    return fail("tax_id_not_accepted_here");
  }
  if (!idempotencyKey) return fail("idempotency_key_required");
  const dup = db.prepare(`SELECT * FROM compute_usage_records
    WHERE org_id = ? AND idempotency_key = ?`).get(orgId, idempotencyKey);
  if (dup) {
    // Same key + exact same payload is idempotent; same key + any
    // difference is a named conflict, never a silent original (the
    // meter must not under-bill on a key collision). Audit 2 Q4:
    // omission is a difference (present vs omitted agentId/units/
    // unitKind/provider/model/cost), and replay under a different
    // routing mode (re-authorized BYOK vs concord-routed, or an
    // explicit routingMode) conflicts instead of returning the
    // original routed usage.
    const differing = [];
    const norm = (v) => (v === undefined ? null : v);
    if (dup.provider !== norm(provider)) differing.push("provider");
    if (dup.model !== norm(model)) differing.push("model");
    if (dup.provider_cost_cents !== norm(providerCostCents)) differing.push("providerCostCents");
    if (dup.agent_id !== norm(agentId)) differing.push("agentId");
    if (dup.units !== norm(units)) differing.push("units");
    if (dup.unit_kind !== norm(unitKind)) differing.push("unitKind");
    const replayMode = routingMode ?? activeAuthorization(db, orgId)?.routing_mode ?? null;
    if (replayMode != null && dup.routing_mode !== replayMode) differing.push("routingMode");
    if (differing.length) {
      return fail("compute_idempotency_conflict", {
        idempotencyKey, usageId: dup.id, differingFields: differing,
      });
    }
    return { ok: true, idempotent: true, usage: shapeUsage(dup) };
  }
  if (!provider || !model) return fail("provider_and_model_required");
  if (!Number.isSafeInteger(providerCostCents) || providerCostCents < 0) {
    return fail("provider_cost_must_be_integer_cents");
  }
  if (units != null && (!Number.isSafeInteger(units) || units < 0)) {
    return fail("units_must_be_nonnegative_integer");
  }
  const auth = activeAuthorization(db, orgId);
  if (!auth) {
    return fail("compute_not_authorized", {
      message: "Authorization (with cap) is required before billable usage.",
    });
  }
  if (routingMode != null && routingMode !== auth.routing_mode) {
    return fail("routing_mode_mismatch", {
      routingMode, authorizedRoutingMode: auth.routing_mode,
    });
  }
  const byok = auth.routing_mode === "byok";
  const routingFeeCents = byok ? 0 : Math.round(providerCostCents * ROUTING_POLICY.orgAgentRate);
  const totalCents = byok ? 0 : providerCostCents + routingFeeCents;
  const used = db.prepare(`SELECT COALESCE(SUM(total_cents), 0) AS s
    FROM compute_usage_records WHERE authorization_id = ?`).get(auth.id).s;
  if (used + totalCents > auth.cap_cents) {
    return fail("compute_cap_exceeded", {
      capCents: auth.cap_cents, usedCents: used,
      remainingCapCents: auth.cap_cents - used, attemptedTotalCents: totalCents,
    });
  }
  const id = uid("use");
  db.prepare(`INSERT INTO compute_usage_records
    (id, org_id, authorization_id, agent_id, provider, model, units, unit_kind,
     provider_cost_cents, routing_fee_cents, total_cents, routing_mode,
     idempotency_key, recorded_by, policy_version, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, orgId, auth.id, agentId, provider, model, units, unitKind,
      providerCostCents, routingFeeCents, totalCents, auth.routing_mode,
      idempotencyKey, actorId, POLICY_VERSION, nowISO());
  return { ok: true, usage: shapeUsage(db.prepare("SELECT * FROM compute_usage_records WHERE id = ?").get(id)) };
}

export function computeMeter(db, { orgId, actorId } = {}) {
  ensureComputeTables(db);
  if (!orgId) {
    return {
      ok: true,
      meter: {
        orgId: null, visible: true, individualRate: ROUTING_POLICY.individualRate,
        billableTotalCents: 0, usageCount: 0,
        note: "Individuals are never charged for compute.",
      },
    };
  }
  const access = requireOrgAccess(db, orgId, actorId);
  if (access.error) return access.error;
  const agg = db.prepare(`SELECT COUNT(*) AS c,
      COALESCE(SUM(provider_cost_cents), 0) AS cost,
      COALESCE(SUM(routing_fee_cents), 0) AS fee,
      COALESCE(SUM(total_cents), 0) AS total,
      COALESCE(SUM(CASE WHEN routing_mode = 'byok' THEN provider_cost_cents ELSE 0 END), 0) AS byok_cost,
      COALESCE(SUM(CASE WHEN invoice_id IS NULL THEN total_cents ELSE 0 END), 0) AS uninvoiced,
      COALESCE(SUM(CASE WHEN invoice_id IS NOT NULL THEN total_cents ELSE 0 END), 0) AS invoiced
    FROM compute_usage_records WHERE org_id = ?`).get(orgId);
  const auth = activeAuthorization(db, orgId);
  const authUsed = auth ? db.prepare(`SELECT COALESCE(SUM(total_cents), 0) AS s
    FROM compute_usage_records WHERE authorization_id = ?`).get(auth.id).s : 0;
  const authAgg = db.prepare(`SELECT COUNT(*) AS c,
      COALESCE(SUM(cap_cents), 0) AS cap_total,
      COALESCE(SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END), 0) AS active_c
    FROM compute_authorizations WHERE org_id = ?`).get(orgId);
  const usage = db.prepare(`SELECT * FROM compute_usage_records
    WHERE org_id = ? ORDER BY created_at, rowid`).all(orgId).map(shapeUsage);
  return {
    ok: true,
    meter: {
      orgId, visible: true,
      authorization: auth ? shapeAuthorization(auth) : null,
      capCents: auth?.cap_cents ?? null,
      remainingCapCents: auth ? auth.cap_cents - authUsed : null,
      authorizationCount: authAgg.c,
      activeAuthorizationCount: authAgg.active_c,
      cumulativeAuthorizedCapCents: authAgg.cap_total,
      cumulativeUsedCents: agg.total,
      usageCount: agg.c,
      providerCostCents: agg.cost - agg.byok_cost,
      byokExternalCostCents: agg.byok_cost,
      routingFeeCents: agg.fee,
      billableTotalCents: agg.total,
      uninvoicedCents: agg.uninvoiced, invoicedCents: agg.invoiced,
      routingRate: ROUTING_POLICY.orgAgentRate,
      byokRate: ROUTING_POLICY.byokRate,
      individualRate: ROUTING_POLICY.individualRate,
      usage,
    },
  };
}

export function invoiceComputeUsage(db, { orgId, actorId, periodLabel } = {}) {
  ensureComputeTables(db);
  const access = requireOrgAccess(db, orgId, actorId, { write: true });
  if (access.error) return access.error;
  if (containsTaxIdValue(periodLabel)) return fail("tax_id_not_accepted_here");
  const rows = db.prepare(`SELECT * FROM compute_usage_records
    WHERE org_id = ? AND invoice_id IS NULL AND total_cents > 0
    ORDER BY created_at, rowid`).all(orgId);
  if (rows.length === 0) return fail("no_uninvoiced_usage");
  const costCents = rows.reduce((s, r) => s + r.provider_cost_cents, 0);
  const feeCents = rows.reduce((s, r) => s + r.routing_fee_cents, 0);
  const lines = [
    {
      kind: "compute_provider_cost",
      description: `Routed provider usage at cost${periodLabel ? ` (${periodLabel})` : ""}, ${rows.length} usage record(s)`,
      amountCents: costCents,
    },
    {
      kind: "compute_routing_fee",
      description: `Concord routing charge (${ROUTING_POLICY.orgAgentRate * 100}% of routed usage bill, policy registry)`,
      amountCents: feeCents,
    },
  ];
  let invoice;
  db.transaction(() => {
    invoice = insertInvoice(db, { org: access.org, actorId, kind: "compute", lines });
    const mark = db.prepare("UPDATE compute_usage_records SET invoice_id = ? WHERE id = ?");
    for (const r of rows) mark.run(invoice.id, r.id);
  })();
  return { ok: true, invoice, usageRecordIds: rows.map((r) => r.id) };
}
