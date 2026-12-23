// The chain the Blueprint Table walks for work with no ConKay design: a quote
// becomes one job, extra work is agreed on site, and the job becomes one
// invoice that adds up. With a design, see trades-job-flow.test.js.
import { before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import registerActions from "../domains/trades.js";
import { checkBuild, saveBuild, editBuild, loadBuild } from "../lib/conkay/build/index.js";
import { blueprintOf } from "../lib/conkay/build/blueprint.js";
import { listParameters } from "../lib/conkay/build/edit.js";
import { up as migrate518 } from "../migrations/518_conkay_builds.js";

const ACTIONS = new Map();
const call = (name, ctx, params = {}) => ACTIONS.get(`trades.${name}`)(ctx, { id: null, data: {}, meta: {} }, params);
const ctx = { actor: { userId: "u" }, userId: "u" };

before(() => { registerActions((domain, name, fn) => ACTIONS.set(`${domain}.${name}`, fn)); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});

function acceptedJob(accept = (id) => call("quotes-accept", ctx, { id })) {
  const cust = call("customer-upsert", ctx, { name: "Rivera" }).result.customer;
  const quote = call("quotes-create", ctx, {
    customerId: cust.id, title: "Kitchen refresh", taxRate: 8,
    lineItems: [{ desc: "Tiles", qty: 1, unitPrice: 840, source: "Marketplace" }, { desc: "Lights", qty: 2, unitPrice: 210, source: "Supplier list" }],
  }).result.quote;
  call("quotes-send", ctx, { id: quote.id });
  return { quote, job: accept(quote.id).result.job };
}
const finish = (job) => call("job-update-status", ctx, { id: job.id, status: "completed" });

describe("quote to job to invoice", () => {
  it("accepting makes one job with the quoted total, however the customer said yes", () => {
    for (const accept of [undefined, (id) => call("portal-quote-respond", ctx, { id, decision: "accept" })]) {
      globalThis._concordSTATE = { dtus: new Map() };
      const { quote, job } = acceptedJob(accept);
      assert.deepEqual([job.quoteId, job.quotedTotal], [quote.id, 1360.8]);
      assert.equal(call("quotes-accept", ctx, { id: quote.id }).ok, false);
      assert.equal(call("job-list", ctx).result.jobs.length, 1);
    }
  });

  it("editing a draft keeps where each line came from", () => {
    const cust = call("customer-upsert", ctx, { name: "Rivera" }).result.customer;
    const { quote } = call("quotes-create", ctx, { customerId: cust.id, title: "T", lineItems: [{ desc: "Tiles", qty: 1, unitPrice: 8, source: "Marketplace" }] }).result;
    const edited = call("quotes-update", ctx, { id: quote.id, customerId: cust.id, title: "T", lineItems: [{ desc: "Tiles", qty: 3, unitPrice: 8 }] }).result.quote;
    assert.equal(edited.lineItems[0].source, "Marketplace");
  });

  it("extra work waits for the customer, then joins the invoice at the same tax, once", async () => {
    const { job } = acceptedJob();
    const extra = (await call("change-order-create", ctx, { jobId: job.id, desc: "Extra outlet", amount: 120 })).result.changeOrder;
    assert.deepEqual([extra.number, extra.status, extra.total], [1, "draft", 129.6]);
    finish(job);
    assert.equal((await call("invoice-from-job", ctx, { jobId: job.id })).error, "change_waiting");
    await call("change-order-approve", ctx, { jobId: job.id, changeOrderId: extra.id });
    const { invoice } = (await call("invoice-from-job", ctx, { jobId: job.id })).result;
    assert.deepEqual([invoice.subtotal, invoice.tax, invoice.total, invoice.customerName], [1380, 110.4, 1490.4, "Rivera"]);
    const again = (await call("invoice-from-job", ctx, { jobId: job.id })).result;
    assert.deepEqual([again.invoice.id, again.existing], [invoice.id, true]);
    assert.equal(call("invoices-list", ctx).result.invoices.length, 1);
    assert.equal((await call("change-order-create", ctx, { jobId: job.id, desc: "Late", amount: 5 })).error, "already_invoiced");
  });

  it("work taken off is credited, and a declined change is not billed", async () => {
    const { job } = acceptedJob();
    const less = (await call("change-order-create", ctx, { jobId: job.id, desc: "Fewer lights", amount: -210 })).result.changeOrder;
    const no = (await call("change-order-create", ctx, { jobId: job.id, desc: "Paint", amount: 300 })).result.changeOrder;
    assert.deepEqual([less.number, no.number, less.subtotal], [1, 2, -210]);
    await call("change-order-approve", ctx, { jobId: job.id, changeOrderId: less.id });
    await call("change-order-decline", ctx, { jobId: job.id, changeOrderId: no.id });
    finish(job);
    assert.equal((await call("invoice-from-job", ctx, { jobId: job.id })).result.invoice.subtotal, 1050);
  });

  it("refuses a change with no words or no amount, a job with no quote, and somebody else's job", async () => {
    const { job } = acceptedJob();
    const add = async (p, c = ctx) => (await call("change-order-create", c, { jobId: job.id, desc: "x", amount: 5, ...p })).error;
    assert.equal(await add({ desc: " " }), "desc_required");
    for (const amount of [0, "abc", undefined, 1e12, 0.001]) assert.equal(await add({ amount }), "amount_required");
    assert.equal(await add({}, { actor: { userId: "eve" }, userId: "eve" }), "job_not_found");
    const cust = call("customer-upsert", ctx, { name: "X" }).result.customer;
    const loose = call("job-create", ctx, { customerId: cust.id, description: "Fix" }).result.job;
    assert.equal(await add({ jobId: loose.id }), "no_quote");
    finish(loose);
    assert.equal((await call("invoice-from-job", ctx, { jobId: loose.id })).error, "no_quote");
  });
});

describe("the blueprint of a quoted design", () => {
  const plate = { design: { id: "p", name: "plate pair" }, edges: [], nodes: ["A", "B"].map((id, i) => ({ id, kind: "Part", name: `plate ${id}`, material: "steel-a36", position: { x: `${i * 300} mm`, y: 0, z: 0 }, geometry: { shape: "box", length: "200 mm", width: "100 mm", height: `${10 + i * 10} mm` } })) };

  it("draws the real parts, pins each quoted line, and says when the design moved on", async () => {
    const db = new Database(":memory:"); migrate518(db);
    const ran = await checkBuild(plate, { text: "in mm", settle: false });
    const buildId = saveBuild(db, { userId: "u", brief: "in mm", answers: [], result: { ok: true, summary: "", ir: plate, plan: { questions: [], assumptions: [], sources: [] }, report: ran.report } });
    const c = { ...ctx, db };
    const customerId = call("customer-upsert", c, { name: "Sam" }).result.customer.id;
    const { quote } = (await call("quote-from-design", c, { buildId, customerId })).result;
    const { drawing } = call("quote-drawing", c, { quoteId: quote.id }).result;
    assert.equal(drawing.changed, false);
    assert.equal((drawing.path.match(/M/g) || []).length, 24); // two boxes, twelve edges each, no face diagonals
    assert.equal(Math.max(drawing.width, drawing.height), 1000);
    assert.equal(drawing.pins.length, 2); // Labour has no place on the drawing
    for (const pin of drawing.pins) {
      assert.ok(quote.lineItems.some((l) => l.desc === pin.desc));
      for (const [x, y] of pin.at) assert.ok(x > 0 && x < drawing.width && y > 0 && y < drawing.height);
    }
    const length = listParameters(loadBuild(db, buildId, "u").plan.ir).find((p) => p.label === "length");
    await editBuild(db, { id: buildId, userId: "u", edits: [{ id: length.id, value: "250 mm" }], settle: false });
    assert.equal(call("quote-drawing", c, { quoteId: quote.id }).result.drawing.changed, true);
    assert.equal(call("quote-drawing", { ...c, userId: "eve", actor: { userId: "eve" } }, { quoteId: quote.id }).ok, false);
  });

  it("has nothing to draw without parts", () => {
    assert.equal(blueprintOf(null), null);
    assert.equal(blueprintOf({ positions: [], indices: [], partRanges: [] }), null);
  });
});
