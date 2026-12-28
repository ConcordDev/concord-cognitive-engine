// Phase 4-3 pin: compute/API metering. Governing doc 16 §2.3:
// org/commercial agent routing 5% of routed usage bill, provider at
// cost, BYOK 0%, individuals never charged, caps + visible metering +
// authorization before billable usage, usage traceable, invoice
// integration with 4-1/4-2, legacy api-billing shares labelled.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up573 } from "../../migrations/573_commercial_invoicing.js";
import { up as up575 } from "../../migrations/575_compute_metering.js";
import { createOrgAccount } from "../../economy/commercial-invoicing.js";
import {
  API_BILLING_SHARE_LABELS, authorizeCompute, revokeComputeAuthorization,
  recordComputeUsage, computeMeter, invoiceComputeUsage,
} from "../../economy/compute-metering.js";

let db;
beforeEach(() => { db = new Database(":memory:"); up573(db); up575(db); });
afterEach(() => db.close());

function org(mode = "concord_direct") {
  const r = createOrgAccount(db, { ownerUserId: "owner1", name: "Agent Co", kind: "business", billingMode: mode });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.org;
}

describe("phase4-3 compute/API metering", () => {
  it("authorization before billable: usage without authorization refused, nothing recorded", () => {
    const o = org();
    const r = recordComputeUsage(db, { orgId: o.id, actorId: "owner1", provider: "p", model: "m", providerCostCents: 1000, idempotencyKey: "k1" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "compute_not_authorized");
    const meter = computeMeter(db, { orgId: o.id, actorId: "owner1" });
    assert.equal(meter.meter.usageCount, 0);
    assert.equal(meter.meter.billableTotalCents, 0);
  });

  it("individuals never charged: no org, no authorization, rate 0 named", () => {
    const r = authorizeCompute(db, { orgId: null, actorId: "someone", capCents: 10000, routingMode: "concord_routed" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "individuals_never_charged_for_compute");
    const meter = computeMeter(db, { orgId: null, actorId: "someone" });
    assert.equal(meter.ok, true);
    assert.equal(meter.meter.individualRate, 0);
    assert.equal(meter.meter.billableTotalCents, 0);
  });

  it("routed usage: provider at cost + 5% routing, traceable, idempotent", () => {
    const o = org();
    const auth = authorizeCompute(db, { orgId: o.id, actorId: "owner1", capCents: 100000, routingMode: "concord_routed", provider: "provider-x" });
    assert.equal(auth.ok, true, JSON.stringify(auth));
    assert.equal(auth.authorization.routingRate, 0.05);
    const u = recordComputeUsage(db, { orgId: o.id, actorId: "owner1", agentId: "agent-1",
      provider: "provider-x", model: "model-a", units: 1200, unitKind: "tokens",
      providerCostCents: 10000, idempotencyKey: "use-1" });
    assert.equal(u.ok, true, JSON.stringify(u));
    assert.equal(u.usage.providerCostCents, 10000);
    assert.equal(u.usage.providerCostBasis, "at_cost_no_markup");
    assert.equal(u.usage.routingFeeCents, 500);
    assert.equal(u.usage.totalCents, 10500);
    assert.equal(u.usage.authorizationId, auth.authorization.id);
    // Exact replay is idempotent (Audit 2 Q4: omission conflicts).
    const dup = recordComputeUsage(db, { orgId: o.id, actorId: "owner1", agentId: "agent-1",
      provider: "provider-x", model: "model-a", units: 1200, unitKind: "tokens",
      providerCostCents: 10000, idempotencyKey: "use-1" });
    assert.equal(dup.ok, true);
    assert.equal(dup.idempotent, true);
    const meter = computeMeter(db, { orgId: o.id, actorId: "owner1" });
    assert.equal(meter.meter.usageCount, 1);
    assert.equal(meter.meter.providerCostCents, 10000);
    assert.equal(meter.meter.routingFeeCents, 500);
    assert.equal(meter.meter.billableTotalCents, 10500);
    assert.equal(meter.meter.capCents, 100000);
    assert.equal(meter.meter.remainingCapCents, 100000 - 10500);
    assert.equal(meter.meter.visible, true);
  });

  it("cap enforced before billable: over-cap usage refused whole, meter unchanged", () => {
    const o = org();
    authorizeCompute(db, { orgId: o.id, actorId: "owner1", capCents: 10500, routingMode: "concord_routed" });
    assert.equal(recordComputeUsage(db, { orgId: o.id, actorId: "owner1", provider: "p", model: "m", providerCostCents: 10000, idempotencyKey: "a" }).ok, true);
    const over = recordComputeUsage(db, { orgId: o.id, actorId: "owner1", provider: "p", model: "m", providerCostCents: 100, idempotencyKey: "b" });
    assert.equal(over.ok, false);
    assert.equal(over.error, "compute_cap_exceeded");
    assert.equal(computeMeter(db, { orgId: o.id, actorId: "owner1" }).meter.billableTotalCents, 10500);
    // Cap itself must be explicit and positive.
    assert.equal(authorizeCompute(db, { orgId: o.id, actorId: "owner1", capCents: 0, routingMode: "concord_routed" }).ok, false);
    assert.equal(authorizeCompute(db, { orgId: o.id, actorId: "owner1", routingMode: "concord_routed" }).ok, false);
  });

  it("BYOK 0%: provider cost recorded as external, Concord bills nothing", () => {
    const o = org();
    const auth = authorizeCompute(db, { orgId: o.id, actorId: "owner1", capCents: 100000, routingMode: "byok" });
    assert.equal(auth.authorization.routingRate, 0);
    const u = recordComputeUsage(db, { orgId: o.id, actorId: "owner1", provider: "own-key-provider",
      model: "m", providerCostCents: 10000, idempotencyKey: "byok-1" });
    assert.equal(u.ok, true, JSON.stringify(u));
    assert.equal(u.usage.routingFeeCents, 0);
    assert.equal(u.usage.totalCents, 0);
    assert.equal(u.usage.providerPaidBy, "org_directly_to_provider");
    const meter = computeMeter(db, { orgId: o.id, actorId: "owner1" });
    assert.equal(meter.meter.billableTotalCents, 0);
    assert.equal(meter.meter.byokExternalCostCents, 10000);
  });

  it("revoked authorization stops billable usage", () => {
    const o = org();
    const auth = authorizeCompute(db, { orgId: o.id, actorId: "owner1", capCents: 100000, routingMode: "concord_routed" }).authorization;
    assert.equal(revokeComputeAuthorization(db, { authorizationId: auth.id, actorId: "owner1" }).ok, true);
    const r = recordComputeUsage(db, { orgId: o.id, actorId: "owner1", provider: "p", model: "m", providerCostCents: 100, idempotencyKey: "x" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "compute_not_authorized");
  });

  it("invoice integration: usage -> 4-1 invoice lines provider-at-cost + 5% routing, no double invoice", () => {
    const o = org();
    authorizeCompute(db, { orgId: o.id, actorId: "owner1", capCents: 100000, routingMode: "concord_routed" });
    recordComputeUsage(db, { orgId: o.id, actorId: "owner1", provider: "p", model: "m", providerCostCents: 10000, idempotencyKey: "i1" });
    recordComputeUsage(db, { orgId: o.id, actorId: "owner1", provider: "p", model: "m", providerCostCents: 2000, idempotencyKey: "i2" });
    const inv = invoiceComputeUsage(db, { orgId: o.id, actorId: "owner1", periodLabel: "2027-01" });
    assert.equal(inv.ok, true, JSON.stringify(inv));
    assert.equal(inv.invoice.kind, "compute");
    assert.equal(inv.invoice.totalCents, 12600);
    const cost = inv.invoice.lines.find((l) => l.kind === "compute_provider_cost");
    const fee = inv.invoice.lines.find((l) => l.kind === "compute_routing_fee");
    assert.equal(cost.amountCents, 12000);
    assert.equal(fee.amountCents, 600);
    // Second invoice with nothing new refused; usage marked invoiced traceably.
    assert.equal(invoiceComputeUsage(db, { orgId: o.id, actorId: "owner1", periodLabel: "2027-02" }).error,
      "no_uninvoiced_usage");
    const meter = computeMeter(db, { orgId: o.id, actorId: "owner1" });
    assert.equal(meter.meter.uninvoicedCents, 0);
    assert.equal(meter.meter.invoicedCents, 12600);
  });

  it("legacy api-billing shares labelled, not the org routing rate", () => {
    assert.equal(API_BILLING_SHARE_LABELS.treasury.share, 0.75);
    assert.equal(API_BILLING_SHARE_LABELS.infra.share, 0.10);
    assert.equal(API_BILLING_SHARE_LABELS.payroll.share, 0.10);
    assert.equal(API_BILLING_SHARE_LABELS.ops.share, 0.05);
    assert.equal(API_BILLING_SHARE_LABELS.basis, "legacy_cc_api_billing_internal_split_not_org_routing_rate");
    assert.equal(API_BILLING_SHARE_LABELS.orgRoutingRate, 0.05);
    assert.equal(API_BILLING_SHARE_LABELS.individualRate, 0);
  });

  it("non-member cannot authorize/record/meter; malformed cost refused", () => {
    const o = org();
    assert.equal(authorizeCompute(db, { orgId: o.id, actorId: "stranger", capCents: 100, routingMode: "concord_routed" }).error, "org_access_denied");
    authorizeCompute(db, { orgId: o.id, actorId: "owner1", capCents: 100000, routingMode: "concord_routed" });
    assert.equal(recordComputeUsage(db, { orgId: o.id, actorId: "owner1", provider: "p", model: "m", providerCostCents: 10.5, idempotencyKey: "bad" }).ok, false);
    assert.equal(recordComputeUsage(db, { orgId: o.id, actorId: "owner1", provider: "p", model: "m", providerCostCents: -5, idempotencyKey: "bad2" }).ok, false);
    assert.equal(computeMeter(db, { orgId: o.id, actorId: "stranger" }).ok, false);
  });
});
