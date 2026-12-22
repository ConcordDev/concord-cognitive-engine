// §6-flagged fixer-authored gate for FIX-welding-011 (B6).
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerWeldingActions from "../domains/welding.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}, artifact) {
  const fn = ACTIONS.get(`welding.${name}`);
  if (!fn) throw new Error(`welding.${name} not registered`);
  return fn(ctx, artifact || { id: null, data: {}, meta: {} }, params);
}

before(() => { registerWeldingActions(register); });
beforeEach(() => { globalThis._concordSTATE = {}; });

const ctxA = { actor: { userId: "welder_a" }, userId: "welder_a" };

function seedInvoice() {
  const e = call("estimate-create", ctxA, { title: "Line job", lineItems: [{ description: "Labor", quantity: 2, unitPrice: 100, kind: "labor" }, { description: "Steel", quantity: 1, unitPrice: 200, kind: "material" }] });
  const conv = call("estimate-to-job", ctxA, { estimateId: e.result.estimate.id });
  return call("invoice-from-job", ctxA, { jobId: conv.result.job.id }).result.invoice;
}

describe("welding-011 — invoice line editing recomputes totals", () => {
  it("editing lines updates subtotal, amount and balance", () => {
    const inv = seedInvoice();
    assert.equal(inv.amount, 400);
    const r = call("invoice-update", ctxA, { invoiceId: inv.id, lineItems: [{ description: "Labor", quantity: 3, unitPrice: 100, kind: "labor" }, { description: "Steel", quantity: 1, unitPrice: 200, kind: "material" }] });
    assert.equal(r.ok, true);
    assert.equal(r.result.invoice.subtotal, 500);
    assert.equal(r.result.invoice.amount, 500);
    assert.equal(r.result.invoice.balance, 500);
    assert.equal(r.result.invoice.lineItems[0].quantity, 3);
  });

  it("line edit after a partial payment keeps amountPaid and re-derives balance and status", () => {
    const inv = seedInvoice();
    call("invoice-payment", ctxA, { invoiceId: inv.id, amount: 100, method: "card" });
    const r = call("invoice-update", ctxA, { invoiceId: inv.id, lineItems: [{ description: "Labor", quantity: 1, unitPrice: 100, kind: "labor" }] });
    assert.equal(r.ok, true);
    assert.equal(r.result.invoice.amount, 100);
    assert.equal(r.result.invoice.amountPaid, 100);
    assert.equal(r.result.invoice.balance, 0);
    assert.equal(r.result.invoice.status, "paid");
  });

  it("a paid invoice refuses line edits", () => {
    const inv = seedInvoice();
    call("invoice-payment", ctxA, { invoiceId: inv.id, amount: 400, method: "card" });
    const r = call("invoice-update", ctxA, { invoiceId: inv.id, lineItems: [{ description: "Labor", quantity: 1, unitPrice: 100, kind: "labor" }] });
    assert.equal(r.ok, false);
  });
});
