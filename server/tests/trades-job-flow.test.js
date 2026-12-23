// A quoted job from the site to the invoice: a measurement proposes a design
// change, the change becomes a change order, and the finished job is billed
// once. Run once as a person and once as an agent, through the same actions.
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import registerTradesActions from "../domains/trades.js";
import { checkBuild, saveBuild, editBuild, loadBuild } from "../lib/conkay/build/index.js";
import { executeToolCall } from "../lib/chat-agent.js";
import { classifyLensActionRisk } from "../lib/mcp-hermes-identity.js";
import { up as migrate518 } from "../migrations/518_conkay_builds.js";

const arm = { design: { id: "arm", name: "wall arm" },
  nodes: [
    { id: "ARM", kind: "Assembly", name: "arm", props: { frameModel: { nodes: [{ id: "A", x: 0, y: 0, z: 0 }, { id: "B", x: "500 mm", y: 0, z: 0 }], members: [{ id: "M", i: "A", j: "B", part: "BAR" }],
      supports: [{ node: "A", fix: ["x", "y", "z", "rx", "ry", "rz"] }], loadCases: [{ id: "tip", nodal: [{ node: "B", F: [0, 0, "-100 N"] }] }], factorOfSafety: { value: 1.5, basis: "the person" } } } },
    { id: "BAR", kind: "Part", name: "bar", material: "steel-a36", position: { x: "250 mm", y: 0, z: 0 }, geometry: { shape: "box", length: "500 mm", width: "30 mm", height: "10 mm" } }],
  edges: [{ from: "ARM", to: "BAR", type: "CONTAINS" }] };

const actions = new Map();
registerTradesActions((d, n, h) => actions.set(`${d}.${n}`, h));

async function quotedJob(ir = arm, partPrice = null) {
  globalThis._concordSTATE = {};
  const db = new Database(":memory:"); migrate518(db);
  const ran = await checkBuild(ir, { text: "in mm", settle: false });
  const buildId = saveBuild(db, { userId: "ana", brief: "in mm", answers: [], result: { ok: true, summary: "an arm", ir, plan: { questions: [], assumptions: [], sources: [] }, report: ran.report } });
  const ctx = (userId) => ({ db, userId, actor: { userId, id: userId } });
  const as = (userId) => async (name, params = {}) => actions.get(`trades.${name}`)(ctx(userId), { data: {} }, params);
  const run = as("ana");
  const customerId = (await run("customer-upsert", { name: "Sam" })).result.customer.id;
  const { quote } = (await run("quote-from-design", { buildId, customerId, taxRate: 10 })).result;
  const lineItems = quote.lineItems.map(({ desc, qty, unitPrice }) => ({ desc, qty, unitPrice: desc === "Labour" ? 100 : partPrice ?? unitPrice }));
  await run("quotes-update", { id: quote.id, customerId, title: "Arm", lineItems, taxRate: 10 });
  const { job } = (await run("quotes-accept", { id: quote.id })).result;
  const width = (await run("site-measure", { jobId: job.id })).result.dimensions.find((d) => d.what === "width");
  return { db, buildId, run, as, ctx, job, quote, width };
}
const finish = (run, job) => run("job-update-status", { id: job.id, status: "completed" });
const priced = (o, labour) => o.lineItems.map(({ desc, qty, unitPrice, credit }) => ({ desc, qty, unitPrice: desc === "Labour for this change" ? labour : unitPrice, credit }));

test("a measurement is solved and shown first, and changes nothing until it is applied", async () => {
  const { db, buildId, run, job, width } = await quotedJob();
  const { change } = (await run("site-measure", { jobId: job.id, dimension: width.id, value: 40, unit: "mm" })).result;
  assert.deepEqual([change.from, change.to, change.status], ["30 mm", "40 mm", "proposed"]);
  assert.ok(change.headline);
  const now = () => loadBuild(db, buildId, "ana").plan.ir.nodes[1].geometry.width;
  assert.equal(now(), "30 mm");
  const again = (await run("site-measure", { jobId: job.id, dimension: width.id, value: "40 mm" })).result;
  assert.equal(again.existing, true);
  assert.equal(again.change.id, change.id);
  const applied = (await run("site-change-apply", { jobId: job.id, changeId: change.id })).result;
  assert.equal(now(), "40 mm");
  assert.match(applied.changeOrder.reason, /40 mm, not 30 mm/);
  assert.equal((await run("site-change-apply", { jobId: job.id, changeId: change.id })).result.existing, true);
});

test("a measurement that matches says so; one that can't be read is refused; other units work", async () => {
  const { run, job, width } = await quotedJob();
  const at = (p) => run("site-measure", { jobId: job.id, dimension: width.id, ...p });
  assert.equal((await at({ value: "3 cm" })).result.matches, true);
  assert.equal((await at({ value: "40" })).error, "unit_required");
  assert.equal((await at({ value: "40 kg" })).error, "invalid_value");
  assert.equal((await at({ value: "-40 mm" })).ok, false);
  assert.equal((await run("site-measure", { jobId: job.id, dimension: "nope", value: "4 cm" })).error, "unknown_dimension");
  assert.equal((await at({ value: "1.5 in" })).result.change.to, "1.5 in");
});

test("a measurement taken against an older design is not applied to a newer one", async () => {
  const { db, buildId, run, job, width } = await quotedJob();
  const { change } = (await run("site-measure", { jobId: job.id, dimension: width.id, value: "40 mm" })).result;
  await editBuild(db, { id: buildId, userId: "ana", edits: [{ id: "BAR:geometry.height", value: "12 mm" }], settle: false });
  assert.equal((await run("site-change-apply", { jobId: job.id, changeId: change.id })).error, "design_changed");
});

test("the change order charges the new part, credits the old one, and the invoice adds up", async () => {
  const { run, job, quote, width } = await quotedJob();
  const { change } = (await run("site-measure", { jobId: job.id, dimension: width.id, value: "60 mm" })).result;
  const order = (await run("site-change-apply", { jobId: job.id, changeId: change.id })).result.changeOrder;
  const [more, less] = order.lineItems;
  assert.equal(less.credit, true);
  assert.equal(less.unitPrice, quote.lineItems[0].unitPrice, "credited at what the customer was quoted");
  const ids = { jobId: job.id, changeOrderId: order.id };
  assert.equal((await run("change-order-approve", ids)).error, "needs_price");
  await finish(run, job);
  assert.equal((await run("invoice-from-job", { jobId: job.id })).error, "change_waiting");
  await run("change-order-update", { ...ids, lineItems: priced(order, 20) });
  const ok = (await run("change-order-approve", ids)).result.changeOrder;
  assert.equal(ok.subtotal, Math.round((more.unitPrice - less.unitPrice + 20) * 100) / 100);
  const { invoice } = (await run("invoice-from-job", { jobId: job.id })).result;
  const agreedQuote = (await run("quotes-list")).result.quotes[0];
  assert.ok(Math.abs(invoice.total - (agreedQuote.total + ok.total)) < 0.011);
  assert.equal(invoice.taxRate, 10);
  const sheet = (await run("job-build-sheet", { jobId: job.id })).result;
  assert.equal(sheet.design.version, ok.design.version, "the build sheet is the agreed design");
  assert.equal((await run("invoice-from-job", { jobId: job.id })).result.existing, true);
  assert.equal((await run("invoices-list")).result.invoices.length, 1);
  assert.equal((await run("job-list")).result.jobs[0].status, "invoiced");
  assert.equal((await run("change-order-from-design", { jobId: job.id })).error, "already_invoiced");
});

test("a declined change is not billed, and labour can be left free", async () => {
  const { run, job, width } = await quotedJob();
  const measured = async (value) => {
    const { change } = (await run("site-measure", { jobId: job.id, dimension: width.id, value })).result;
    return (await run("site-change-apply", { jobId: job.id, changeId: change.id })).result.changeOrder;
  };
  const first = await measured("60 mm");
  await run("change-order-decline", { jobId: job.id, changeOrderId: first.id });
  const second = await measured("50 mm");
  assert.equal(second.number, 2);
  const lines = priced(second, 0).map((l) => (l.desc === "Labour for this change" ? { ...l, noCharge: true } : l));
  await run("change-order-update", { jobId: job.id, changeOrderId: second.id, lineItems: lines });
  assert.equal((await run("change-order-approve", { jobId: job.id, changeOrderId: second.id })).ok, true);
  await finish(run, job);
  const { invoice } = (await run("invoice-from-job", { jobId: job.id })).result;
  assert.equal(invoice.lineItems.some((l) => l.description.startsWith("Change 1")), false);
  assert.equal(invoice.lineItems.filter((l) => l.description.startsWith("Change 2")).length, 3);
});

test("putting the design back clears the change order", async () => {
  const { db, buildId, run, job, width } = await quotedJob();
  const set = (value) => editBuild(db, { id: buildId, userId: "ana", edits: [{ id: width.id, value }] });
  await set("60 mm");
  assert.equal((await run("change-order-from-design", { jobId: job.id })).result.changed, true);
  await set("30 mm");
  assert.equal((await run("change-order-from-design", { jobId: job.id })).result.changed, false);
  await finish(run, job);
  assert.equal((await run("invoice-from-job", { jobId: job.id })).ok, true);
});

test("unfinished and cancelled jobs aren't invoiced, and logged hours are shown and not charged", async () => {
  const { run, job } = await quotedJob();
  assert.equal((await run("invoice-from-job", { jobId: job.id })).error, "job_not_finished");
  await run("job-update-status", { id: job.id, status: "cancelled" });
  assert.equal((await run("invoice-from-job", { jobId: job.id })).error, "job_not_finished");
  await run("timesheets-clock-in", { technicianId: "t1", jobId: job.id });
  await finish(run, job);
  const { invoice, stillClockedIn } = (await run("invoice-from-job", { jobId: job.id, dueDate: "2027-01-31" })).result;
  assert.equal(stillClockedIn, true);
  assert.equal(invoice.total, (await run("quotes-list")).result.quotes[0].total);
  assert.equal(invoice.dueDate, "2027-01-31");
});

test("nobody else can measure, change or bill the job", async () => {
  const { as, job, width } = await quotedJob();
  const bob = as("bob");
  for (const [name, p] of [["site-measure", { dimension: width.id, value: "40 mm" }], ["change-order-from-design", {}], ["invoice-from-job", {}]]) {
    assert.equal((await bob(name, { jobId: job.id, ...p })).error, "job_not_found");
  }
});

test("an agent does the same steps, and only the person can agree to a change or bill", async () => {
  const { run, ctx, job, width } = await quotedJob();
  const kay = (action, params) => executeToolCall(ctx("ana"), async () => ({ ok: false, error: "macro not found" }), actions, { tool: "run_lens_action", params: { domain: "trades", action, approval: true, params } });
  const { change } = (await kay("site-measure", { jobId: job.id, dimension: width.id, value: "60 mm" })).result.result;
  const order = (await kay("site-change-apply", { jobId: job.id, changeId: change.id })).result.result.changeOrder;
  await kay("change-order-update", { jobId: job.id, changeOrderId: order.id, lineItems: priced(order, 20) });
  const asked = await kay("change-order-approve", { jobId: job.id, changeOrderId: order.id });
  assert.equal(asked.ok, false);
  assert.equal(asked.reason, "approval_required");
  assert.equal(asked.artifact.kind, "approval");
  assert.match(asked.artifact.about, /Change order 1, Arm, Sam: \$\d/);
  assert.equal((await run("job-list")).result.jobs[0].changeOrders[0].status, "draft");
  // the person presses the card: the same action, as themselves
  assert.equal((await run(asked.artifact.action, asked.artifact.input)).ok, true);
  await finish(run, job);
  const bill = await kay("invoice-from-job", { jobId: job.id });
  assert.equal(bill.artifact.title, "Invoice this job");
  assert.equal((await run("invoices-list")).result.invoices.length, 0);
  assert.equal((await run(bill.artifact.action, bill.artifact.input)).result.invoice.number, "INV-00001");
});

test("drafting stays free of approval; sending, agreeing and billing do not", () => {
  for (const a of ["quote-from-design", "site-measure", "change-order-from-design", "job-build-sheet"]) assert.notEqual(classifyLensActionRisk("trades", a), "high", a);
  for (const a of ["quotes-send", "quotes-accept", "change-order-approve", "invoice-from-job", "notifications-send", "payments-mark-paid"]) assert.equal(classifyLensActionRisk("trades", a), "high", a);
});

test("one of two alike parts changes: only that one is on the change order, at the quoted price, and a second change credits the first", async () => {
  const pair = structuredClone(arm);
  pair.nodes[0].props.frameModel.nodes.push({ id: "C", x: "1000 mm", y: 0, z: 0 });
  pair.nodes[0].props.frameModel.members.push({ id: "N", i: "B", j: "C", part: "BAR2" });
  pair.nodes.push({ ...structuredClone(arm.nodes[1]), id: "BAR2", name: "bar two", position: { x: "750 mm", y: 0, z: 0 } });
  pair.edges.push({ from: "ARM", to: "BAR2", type: "CONTAINS" });
  const { run, job, quote } = await quotedJob(pair, 40);
  const bars = quote.lineItems.find((l) => /^bar, bar two \(/.test(l.desc));
  assert.equal(bars?.qty, 2);
  const width = (await run("site-measure", { jobId: job.id })).result.dimensions.find((d) => d.what === "width" && d.part === "bar two");
  const measure = async (value) => {
    const { change } = (await run("site-measure", { jobId: job.id, dimension: width.id, value })).result;
    return (await run("site-change-apply", { jobId: job.id, changeId: change.id })).result.changeOrder;
  };
  const one = await measure("40 mm");
  assert.deepEqual(one.lineItems.map((l) => [l.desc.split(" (")[0], l.qty, !!l.credit]), [["bar two", 1, false], ["Less: bar two", 1, true], ["Labour for this change", 1, false]]);
  assert.equal(one.lineItems[1].unitPrice, 40);
  await run("change-order-update", { jobId: job.id, changeOrderId: one.id, lineItems: one.lineItems.map((l, i) => ({ ...l, unitPrice: [55, 40, 10][i] })) });
  assert.equal((await run("change-order-approve", { jobId: job.id, changeOrderId: one.id })).ok, true);
  const two = await measure("50 mm");
  assert.deepEqual(two.lineItems.filter((l) => l.credit).map((l) => [l.qty, l.unitPrice]), [[1, 55]]);
});
