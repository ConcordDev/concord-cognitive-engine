import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerActions from "../domains/trades.js";
const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`trades.${name}`);
  if (!fn) throw new Error(`trades.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}
before(() => { registerActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});
const ctx = { actor: { userId: "u" }, userId: "u" };
function seedQuote() {
  const cust = call("customer-upsert", ctx, { name: "Rivera" }).result.customer;
  const q = call("quotes-create", ctx, {
    customerId: cust.id, title: "Kitchen refresh", taxRate: 8,
    lineItems: [
      { desc: "Tiles", qty: 1, unitPrice: 840, source: "Marketplace" },
      { desc: "Lights", qty: 2, unitPrice: 210, source: "Supplier list" },
    ],
  }).result.quote;
  return { cust, q };
}
describe("trades blueprint chain quote→job→invoice", () => {
  it("accepting a quote creates exactly one linked job with lines and estimate", () => {
    const { q } = seedQuote();
    call("quotes-send", ctx, { id: q.id });
    const acc = call("quotes-accept", ctx, { id: q.id });
    assert.equal(acc.ok, true);
    assert.ok(acc.result.job, "accept returns the created job");
    assert.equal(acc.result.job.quoteId, q.id);
    assert.equal(acc.result.job.estimateTotal, q.total);
    assert.equal(acc.result.job.lineItems.length, 2);
    assert.equal(call("job-list", ctx).result.jobs.length, 1);
    // double accept refused, still one job
    assert.equal(call("quotes-accept", ctx, { id: q.id }).ok, false);
    assert.equal(call("job-list", ctx).result.jobs.length, 1);
  });
  it("portal accept also creates the job", () => {
    const { q } = seedQuote();
    call("quotes-send", ctx, { id: q.id });
    const r = call("portal-quote-respond", ctx, { id: q.id, decision: "accept" });
    assert.equal(r.ok, true);
    assert.ok(r.result.job);
    assert.equal(call("job-list", ctx).result.jobs.length, 1);
  });
  it("invoice-from-job carries quote lines, tax, approved change orders; idempotent", () => {
    const { q } = seedQuote();
    call("quotes-send", ctx, { id: q.id });
    const job = call("quotes-accept", ctx, { id: q.id }).result.job;
    const co = call("change-order-create", ctx, { jobId: job.id, desc: "Extra outlet", amount: 120 }).result.changeOrder;
    // pending CO excluded
    let inv = call("invoices-from-job", ctx, { jobId: job.id });
    assert.equal(inv.ok, true);
    assert.equal(inv.result.invoice.total, q.total);
    assert.equal(inv.result.invoice.taxRate, 8);
    assert.equal(inv.result.invoice.customerName, "Rivera");
    assert.equal(inv.result.invoice.jobId, job.id);
    // idempotent second call returns same invoice
    const again = call("invoices-from-job", ctx, { jobId: job.id });
    assert.equal(again.result.invoice.id, inv.result.invoice.id);
    assert.equal(call("invoices-list", ctx).result.invoices.length, 1);
    void co;
  });
  it("approved change order approved before invoicing is included", () => {
    const { q } = seedQuote();
    call("quotes-send", ctx, { id: q.id });
    const job = call("quotes-accept", ctx, { id: q.id }).result.job;
    const co = call("change-order-create", ctx, { jobId: job.id, desc: "Extra outlet", amount: 120 }).result.changeOrder;
    assert.equal(call("change-order-approve", ctx, { id: co.id }).ok, true);
    const inv = call("invoices-from-job", ctx, { jobId: job.id }).result.invoice;
    // subtotal 1260+120=1380, tax 8% = 110.40, total 1490.40
    assert.equal(inv.subtotal, 1380);
    assert.equal(inv.total, 1490.4);
    assert.equal(call("change-order-list", ctx, { jobId: job.id }).result.changeOrders.length, 1);
  });
  it("invoice-from-job refuses unknown job and job with no lines", () => {
    assert.equal(call("invoices-from-job", ctx, { jobId: "nope" }).ok, false);
    const cust = call("customer-upsert", ctx, { name: "X" }).result.customer;
    const job = call("job-create", ctx, { customerId: cust.id, description: "Fix" }).result.job;
    assert.equal(call("invoices-from-job", ctx, { jobId: job.id }).ok, false);
  });
});

describe("ConKay↔Trades handoffs (PRODUCT_CONNECTIONS_PLAN)", () => {
  function fakeDb(ir, revision = 3) {
    return { prepare: (sql) => ({ get: () => sql.includes("conkay_designs")
      ? { id: "d1", owner_id: "u", name: "Bracket", revision, ir_json: JSON.stringify(ir) } : undefined,
      all: () => [] }) };
  }
  const ir = { nodes: [
    { id: "P1", kind: "Part", props: { name: "Plate", qty: 2, unitPrice: 40 } },
    { id: "P2", kind: "Part", props: { name: "Bolt set", qty: 4 } },
  ], meta: { verdict: "NOT CHECKED" } };
  it("quote-from-design: link, blank unknown price, labour/markup blank, warning travels, idempotent", () => {
    const cust = call("customer-upsert", ctx, { name: "Rivera" }).result.customer;
    const ctxDb = { ...ctx, db: fakeDb(ir) };
    const r = call("quote-from-design", ctxDb, { designId: "d1", customerId: cust.id });
    assert.equal(r.ok, true, JSON.stringify(r));
    const q = r.result.quote;
    assert.deepEqual(q.sourceLink, { product: "conkay", id: "d1", version: 3 });
    const bolt = q.lineItems.find(l => l.desc.includes("Bolt"));
    assert.equal(bolt.unitPrice, null); assert.equal(bolt.priceKnown, false);
    assert.ok(q.lineItems.some(l => /Labour/.test(l.desc) && l.unitPrice === null));
    assert.ok(q.warnings.some(w => /not checked/i.test(w)));
    const again = call("quote-from-design", ctxDb, { designId: "d1", customerId: cust.id });
    assert.equal(again.result.quote.id, q.id);
    assert.equal(call("quotes-list", ctx).result.quotes.length, 1);
  });
  it("failed design carries failure, never quoted as passed", () => {
    const cust = call("customer-upsert", ctx, { name: "Rivera" }).result.customer;
    const ctxDb = { ...ctx, db: fakeDb({ ...ir, meta: { verdict: "FAIL" } }) };
    const q = call("quote-from-design", ctxDb, { designId: "d1", customerId: cust.id }).result.quote;
    assert.ok(q.warnings.some(w => /FAIL/.test(w)));
    assert.notEqual(q.designVerdict, "PASS");
  });
  it("whole chain: design→quote→accept→job linked→build sheet→measure→diff change order→invoice", () => {
    const cust = call("customer-upsert", ctx, { name: "Rivera" }).result.customer;
    const ctxDb = { ...ctx, db: fakeDb(ir) };
    const q = call("quote-from-design", ctxDb, { designId: "d1", customerId: cust.id }).result.quote;
    call("quotes-send", ctx, { id: q.id });
    const job = call("quotes-accept", ctx, { id: q.id }).result.job;
    assert.deepEqual(job.sourceLink, { product: "conkay", id: "d1", version: 3 });
    assert.ok(job.warnings.some(w => /not checked/i.test(w)));
    const sheet = call("job-build-sheet", ctx, { jobId: job.id }).result;
    assert.ok(sheet.cutList.length >= 2); assert.ok(sheet.buildOrder.length >= 1);
    assert.equal(sheet.sourceLink.id, "d1");
    const m = call("site-measure", ctx, { jobId: job.id, dimension: "plate width", value: 118, unit: "mm" }).result;
    assert.equal(m.proposal.status, "proposed");
    // design changed to v4 with more plates: accepted quote not rewritten
    const ir2 = { nodes: [{ id: "P1", kind: "Part", props: { name: "Plate", qty: 3, unitPrice: 40 } }], meta: { verdict: "NOT CHECKED" } };
    const diff = call("quote-design-diff", { ...ctx, db: fakeDb(ir2, 4) }, { quoteId: q.id }).result;
    assert.equal(diff.changedSince, true);
    assert.ok(diff.changeOrder, "sent/accepted change becomes change order");
    assert.equal(call("quotes-list", ctx).result.quotes[0].total, q.total);
    const inv = call("invoice-from-job", ctx, { jobId: job.id }).result.invoice;
    assert.ok(inv.warnings.some(w => /not checked/i.test(w)));
  });
});
