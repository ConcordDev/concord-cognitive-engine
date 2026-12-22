// The first connection between two products: a ConKay design becomes a Trades
// quote, the accepted quote becomes one job, and a later design change is
// shown and never written into the quote.
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import registerTradesActions from "../domains/trades.js";
import { checkBuild, saveBuild, editBuild, loadBuild } from "../lib/conkay/build/index.js";
import { listParameters } from "../lib/conkay/build/edit.js";
import { up as migrate518 } from "../migrations/518_conkay_builds.js";

const arm = (load) => ({ design: { id: "arm", name: "wall arm" },
  nodes: [
    { id: "ARM", kind: "Assembly", name: "arm", props: { frameModel: { nodes: [{ id: "A", x: 0, y: 0, z: 0 }, { id: "B", x: "500 mm", y: 0, z: 0 }], members: [{ id: "M", i: "A", j: "B", part: "BAR" }],
      supports: [{ node: "A", fix: ["x", "y", "z", "rx", "ry", "rz"] }], loadCases: [{ id: "tip", nodal: [{ node: "B", F: [0, 0, load] }] }], factorOfSafety: { value: 1.5, basis: "the person" } } } },
    { id: "BAR", kind: "Part", name: "bar", material: "steel-a36", position: { x: "250 mm", y: 0, z: 0 }, geometry: { shape: "box", length: "500 mm", width: "30 mm", height: "10 mm" } }],
  edges: [{ from: "ARM", to: "BAR", type: "CONTAINS" }] });

const actions = new Map();
registerTradesActions((d, n, h) => actions.set(n, h));

async function setup(load = "-100 N") {
  globalThis._concordSTATE = {};
  const db = new Database(":memory:"); migrate518(db);
  const ir = arm(load), ran = await checkBuild(ir, { text: "in mm", settle: false });
  assert.ok(ran.ok, JSON.stringify(ran.errors));
  const buildId = saveBuild(db, { userId: "ana", brief: "in mm", answers: [], result: { ok: true, summary: "an arm", ir, plan: { questions: [], assumptions: [], sources: [] }, report: ran.report } });
  const as = (userId) => (name, params = {}) => actions.get(name)({ db, userId, actor: { userId } }, { data: {} }, params);
  const run = as("ana");
  const customerId = (await run("customer-upsert", { name: "Sam" })).result.customer.id;
  return { db, buildId, run, as, customerId };
}
const price = (q, labour) => q.lineItems.map(({ desc, qty, unitPrice }) => ({ desc, qty, unitPrice: desc === "Labour" ? labour : unitPrice }));

test("a design becomes a draft with its real material cost, and labour left to the tradesperson", async () => {
  const { buildId, run, customerId } = await setup();
  const { quote, toPrice } = (await run("quote-from-design", { buildId, customerId, taxRate: 10 })).result;
  assert.equal(quote.status, "draft");
  const bar = quote.lineItems[0];
  assert.match(bar.desc, /^bar \(cut to length/);
  assert.ok(bar.unitPrice > 0);
  assert.equal(quote.total, Math.round(bar.unitPrice * bar.qty * 110) / 100);
  assert.deepEqual(toPrice, ["Labour"]);
  const again = (await run("quote-from-design", { buildId, customerId })).result;
  assert.equal(again.existing, true);
  assert.equal(again.quote.id, quote.id);
  assert.equal((await run("quotes-list")).result.quotes.length, 1);
});

test("it can't go out until every line has a price, even after an edit that drops the mark", async () => {
  const { buildId, run, customerId } = await setup();
  const { quote } = (await run("quote-from-design", { buildId, customerId })).result;
  assert.equal((await run("quotes-send", { id: quote.id })).error, "needs_price");
  await run("quotes-update", { id: quote.id, customerId, title: "Arm", lineItems: price(quote, 0) });
  assert.equal((await run("quotes-send", { id: quote.id })).error, "needs_price");
  assert.equal((await run("quotes-accept", { id: quote.id })).error, "needs_price");
  assert.equal((await run("portal-quote-respond", { id: quote.id, decision: "accept" })).error, "needs_price");
  await run("quotes-update", { id: quote.id, customerId, title: "Arm", lineItems: price(quote, 120) });
  assert.equal((await run("quotes-send", { id: quote.id })).ok, true);
});

for (const how of ["quotes-accept", "portal-quote-respond"]) {
  test(`${how}: one job, linked to the quote, with the build sheet`, async () => {
    const { buildId, run, customerId } = await setup();
    const { quote } = (await run("quote-from-design", { buildId, customerId })).result;
    await run("quotes-update", { id: quote.id, customerId, title: "Arm", lineItems: price(quote, 120) });
    await run("quotes-send", { id: quote.id });
    const { job } = (await run(how, { id: quote.id, decision: "accept" })).result;
    assert.equal((await run(how, { id: quote.id, decision: "accept" })).ok, false);
    const { jobs } = (await run("job-list")).result;
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].quoteId, quote.id);
    assert.equal(jobs[0].customerName, "Sam");
    const sheet = (await run("job-build-sheet", { jobId: job.id })).result;
    assert.equal(sheet.design.id, buildId);
    assert.equal(sheet.stock[0].buy, 1);
    assert.equal(sheet.steps.length, 1);
  });
}

test("a design changed after quoting is shown and the quote stays as it was", async () => {
  const { db, buildId, run, customerId } = await setup();
  const { quote } = (await run("quote-from-design", { buildId, customerId })).result;
  const before = JSON.stringify(quote);
  assert.equal((await run("quote-design-diff", { quoteId: quote.id })).result.changed, false);
  const length = listParameters(loadBuild(db, buildId, "ana").plan.ir).find((p) => /width/i.test(p.id));
  const ed = await editBuild(db, { id: buildId, userId: "ana", edits: [{ id: length.id, value: "60 mm" }], settle: false });
  assert.ok(ed.ok, JSON.stringify(ed));
  const diff = (await run("quote-design-diff", { quoteId: quote.id })).result;
  assert.equal(diff.changed, true);
  assert.equal(diff.added.length, 1);
  assert.equal(diff.removed.length, 1);
  assert.ok(Math.abs(diff.materialUsd.to / diff.materialUsd.from - 2) < 0.02, "twice the width, twice the steel");
  assert.equal(JSON.stringify((await run("quotes-list")).result.quotes[0]), before);
  assert.equal((await run("quote-from-design", { buildId, customerId })).result.designChanged, true);
});

test("a design that fails its checks carries that to the quote and the job", async () => {
  const { buildId, run, customerId } = await setup("-9000 N");
  const { quote } = (await run("quote-from-design", { buildId, customerId })).result;
  assert.equal(quote.design.ready, false);
  assert.ok(quote.description.includes(quote.design.headline));
  await run("quotes-update", { id: quote.id, customerId, title: "Arm", lineItems: price(quote, 50) });
  const { job } = (await run("quotes-accept", { id: quote.id })).result;
  assert.equal(job.design.ready, false);
  assert.ok((await run("job-build-sheet", { jobId: job.id })).result.test.none);
});

test("only your own design, and only for your own customer", async () => {
  const { buildId, as, run, customerId } = await setup();
  const bob = as("bob");
  const theirs = (await bob("customer-upsert", { name: "Lee" })).result.customer.id;
  assert.equal((await bob("quote-from-design", { buildId, customerId: theirs })).error, "design_not_found");
  assert.equal((await bob("quote-from-design", { buildId, customerId })).error, "customer_required");
  assert.equal((await run("quote-from-design", { buildId, customerId: "" })).error, "customer_required");
});
