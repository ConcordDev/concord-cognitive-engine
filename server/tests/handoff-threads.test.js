// Threads: one piece of work from the design to the books, one press at a
// time, each with a way back. Run as a person and as an agent, through the
// same actions (docs/PRODUCT_CONNECTIONS_PLAN.md).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import registerTrades from "../domains/trades.js";
import registerCalendar from "../domains/calendar.js";
import registerAccounting from "../domains/accounting.js";
import registerHandoff from "../domains/handoff.js";
import { checkBuild, editBuild, saveBuild } from "../lib/conkay/build/index.js";
import { executeToolCall } from "../lib/chat-agent.js";
import { STEPS } from "../lib/handoff/steps.js";
import { momentOf, wallAt } from "../lib/handoff/records.js";
import { askFirst } from "../lib/ask-first.js";
import { hydrateLensState, serializeLensState } from "../lib/lens-state-persistence.js";
import { up as migrate518 } from "../migrations/518_conkay_builds.js";

const arm = { design: { id: "arm", name: "Wall arm" },
  nodes: [
    { id: "ARM", kind: "Assembly", name: "arm", props: { frameModel: { nodes: [{ id: "A", x: 0, y: 0, z: 0 }, { id: "B", x: "500 mm", y: 0, z: 0 }], members: [{ id: "M", i: "A", j: "B", part: "BAR" }],
      supports: [{ node: "A", fix: ["x", "y", "z", "rx", "ry", "rz"] }], loadCases: [{ id: "tip", nodal: [{ node: "B", F: [0, 0, "-100 N"] }] }], factorOfSafety: { value: 1.5, basis: "the person" } } } },
    { id: "BAR", kind: "Part", name: "bar", material: "steel-a36", position: { x: "250 mm", y: 0, z: 0 }, geometry: { shape: "box", length: "500 mm", width: "30 mm", height: "10 mm" } }],
  edges: [{ from: "ARM", to: "BAR", type: "CONTAINS" }] };

const actions = new Map();
for (const register of [registerTrades, registerCalendar, registerAccounting, registerHandoff]) register((d, n, h) => actions.set(`${d}.${n}`, h));
const TZ = "America/Chicago", NOW = { tz: TZ, today: "2027-03-01" };

async function shop({ design = false } = {}) {
  globalThis._concordSTATE = {};
  globalThis.__concordLensActions = actions;
  const db = new Database(":memory:"); migrate518(db);
  const ctx = (userId) => ({ db, userId, actor: { userId, id: userId } });
  const as = (userId) => async (name, params = {}) => actions.get(name)(ctx(userId), { data: {} }, name.startsWith("handoff.") ? { ...NOW, ...params } : params);
  const run = as("ana");
  const must = async (...a) => { const r = await run(...a); assert.equal(r.ok, true, JSON.stringify(r)); return r.result; };
  let buildId = null;
  if (design) {
    const ran = await checkBuild(arm, { text: "in mm", settle: false });
    buildId = saveBuild(db, { userId: "ana", brief: "an arm", answers: [], result: { ok: true, summary: "an arm", ir: arm, plan: { questions: [], assumptions: [], sources: [] }, report: ran.report } });
  }
  const kay = (domain, action, params) => executeToolCall(ctx("ana"), async () => ({ ok: false, error: "macro not found" }), actions, { tool: "run_lens_action", params: { domain, action, approval: true, params } });
  return { db, ctx, as, run, must, buildId, kay };
}
const quoteLines = [{ desc: "Labour", qty: 3, unitPrice: 95 }, { desc: "Disposal", qty: 1, unitPrice: 60 }];
async function job(must, { taxRate = 8.25, lineItems = quoteLines } = {}) {
  const customerId = (await must("trades.customer-upsert", { name: "Lee Henderson" })).customer.id;
  const { quote } = await must("trades.quotes-create", { customerId, title: "Replace water heater", lineItems, taxRate });
  return (await must("trades.quotes-accept", { id: quote.id })).job;
}
const kinds = (thread) => thread.nodes.map((n) => n.ref.split(":")[0]);
const take = (must, ref) => (step, input) => must("handoff.confirm", { ref, step, input });

describe("a thread, pressed by a person", () => {
  it("runs from the design to the paid books, and every record on it shows the same line", async () => {
    const { must, run, buildId } = await shop({ design: true });
    const from = `conkay.design:${buildId}`;
    let { thread } = await must("handoff.thread", { ref: from });
    assert.deepEqual([kinds(thread), thread.next], [["conkay.design"], "quote-design"]);

    const drafted = await must("handoff.run", { ref: from, step: "quote-design", input: { customerName: "Sam Ortiz" } });
    thread = drafted.thread;
    assert.equal(thread.who, "Sam Ortiz");
    const yes = thread.steps.find((s) => s.id === "say-yes");
    assert.deepEqual([yes.ready, yes.why], [false, "Set a price for Labour first."]);
    assert.equal((await run("handoff.confirm", { ref: drafted.made, step: "say-yes" })).error, "in_the_way");

    const quote = globalThis._concordSTATE.tradesLens.quotes.get("ana")[0];
    await must("trades.quotes-update", { id: quote.id, customerId: quote.customerId, title: "Wall arm", taxRate: 10, lineItems: quote.lineItems.map(({ desc, qty, unitPrice }) => ({ desc, qty, unitPrice: desc === "Labour" ? 100 : unitPrice || 5 })) });
    const go = take(must, drafted.made);
    const jobRef = (await go("say-yes")).made;
    ({ thread } = await go("book-job", { date: "2027-03-09", hour: 13, hours: 3 }));
    const booking = globalThis._concordSTATE.calendarLens.events.get("ana")[0];
    assert.deepEqual([booking.start, booking.end, booking.tz], ["2027-03-09T19:00:00.000Z", "2027-03-09T22:00:00.000Z", TZ]);
    assert.equal(globalThis._concordSTATE.tradesLens.jobs.get("ana").get(jobRef.split(":")[1]).scheduledFor, "2027-03-09T13:00");
    assert.equal(thread.next, null, "the visit is next week: nothing to suggest");
    assert.ok(thread.steps.some((s) => s.id === "finish-job"), "though it can still be marked done early");

    await go("finish-job");
    const bill = await go("bill-job", { dueDate: "2027-03-30" });
    await go("keep-books");
    const invoice = globalThis._concordSTATE.tradesLens.invoices.get("ana")[0], booked = globalThis._concordSTATE.accountingLens.invoices.get("ana")[0];
    assert.deepEqual([booked.total, booked.tax, booked.customerName], [invoice.total, invoice.tax, "Sam Ortiz"]);
    ({ thread } = await go("get-paid", { amount: invoice.total, method: "check" }));
    assert.deepEqual([invoice.status, booked.status], ["paid", "paid"]);
    assert.deepEqual([thread.steps.filter((s) => !s.send), thread.disagree, thread.next], [[], [], null]);

    const all = ["conkay.design", "trades.quote", "trades.job", "calendar.event", "trades.invoice", "accounting.invoice"];
    for (const ref of [from, drafted.made, jobRef, bill.made, `calendar.event:${booking.id}`, `accounting.invoice:${booked.id}`]) {
      assert.deepEqual(kinds((await must("handoff.thread", { ref })).thread), all, ref);
    }
    assert.equal((await must("handoff.motion")).count, 0, "finished work leaves the list");
  });

  it("books sales tax as tax and folds a credit into one line, to the cent", async () => {
    const { must } = await shop();
    const j = await job(must, { taxRate: 8.875, lineItems: [{ desc: "Labour", qty: 1.25, unitPrice: 33.33 }, { desc: "Parts", qty: 3, unitPrice: 7.77 }] });
    const order = (await must("trades.change-order-create", { jobId: j.id, desc: "No disposal after all", amount: -10 })).changeOrder;
    await must("trades.change-order-approve", { jobId: j.id, changeOrderId: order.id });
    const go = take(must, `trades.job:${j.id}`);
    await go("finish-job"); await go("bill-job"); await go("keep-books");
    const invoice = globalThis._concordSTATE.tradesLens.invoices.get("ana")[0], booked = globalThis._concordSTATE.accountingLens.invoices.get("ana")[0];
    assert.equal(booked.total, invoice.total);
    assert.equal(booked.lines.length, 1);
    const entry = globalThis._concordSTATE.accountingLens.journal.get("ana").find((e) => e.id === booked.journalEntryId);
    const credited = (id) => entry.lines.filter((l) => l.accountId === id).reduce((n, l) => n + l.credit, 0);
    assert.equal(credited("acct_2100"), invoice.tax);
    assert.equal(Math.round((credited("acct_4000") + credited("acct_2100")) * 100) / 100, invoice.total);
  });

  it("pressing twice at once makes one of each", async () => {
    const { must, run } = await shop();
    const ref = `trades.job:${(await job(must)).id}`;
    const twice = async (step, input) => { const r = await Promise.all([1, 2].map(() => run("handoff.confirm", { ref, step, input }))); assert.deepEqual(r.map((x) => x.ok), [true, false]); assert.equal(r[1].error, "not_now"); assert.ok(r[1].thread); };
    await twice("book-job", { date: "2027-03-02" });
    await must("handoff.run", { ref, step: "finish-job" });
    await twice("bill-job"); await twice("keep-books");
    const S = globalThis._concordSTATE;
    assert.deepEqual([S.calendarLens.events, S.tradesLens.invoices, S.accountingLens.invoices].map((m) => m.get("ana").length), [1, 1, 1]);
  });

  it("goes back one step at a time and leaves no trace of the job's date or bill", async () => {
    const { must, run } = await shop();
    const j = await job(must), ref = `trades.job:${j.id}`, go = take(must, ref);
    const booked = await go("book-job", { date: "2027-03-02", hour: 8 }), done = await go("finish-job"), billed = await go("bill-job"), kept = await go("keep-books");
    assert.equal((await run("handoff.undo", { id: billed.undo })).error, "undo_later_first");
    assert.equal((await run("trades.invoice-withdraw", { id: billed.made.split(":")[1] })).error, "in_books");
    assert.equal(kept.thread.undo.id, kept.undo);
    const back = await must("handoff.undo", { id: kept.undo });
    assert.equal(back.thread.undo.id, billed.undo, "then the one before it");
    assert.equal((await run("handoff.undo", { id: done.undo })).error, "undo_later_first");
    assert.equal((await run("handoff.undo", { id: kept.undo })).error, "not_found");
    await must("handoff.undo", { id: billed.undo }); await must("handoff.undo", { id: done.undo });
    const { thread } = await must("handoff.undo", { id: booked.undo });
    const now = globalThis._concordSTATE.tradesLens.jobs.get("ana").get(j.id);
    assert.deepEqual([now.scheduledFor, now.scheduledSlot, now.status, now.invoiceId], [null, undefined, "unassigned", undefined]);
    assert.deepEqual(kinds(thread), ["trades.quote", "trades.job"]);
    assert.equal(globalThis._concordSTATE.accountingLens.journal.get("ana").length, 2, "the books keep the entry and its reversal");
  });

  it("a paid invoice stays on the record", async () => {
    const { must, run } = await shop();
    const ref = `trades.job:${(await job(must)).id}`, go = take(must, ref);
    await go("finish-job"); const billed = await go("bill-job"); await go("get-paid", { amount: 50 });
    const no = await run("handoff.undo", { id: billed.undo });
    assert.deepEqual([no.error, /payment on it/.test(no.message)], ["invoice_paid", true]);
    const { thread } = await go("keep-books");
    assert.equal(globalThis._concordSTATE.accountingLens.invoices.get("ana")[0].amountPaid, 50, "the part already paid goes in with it");
    assert.deepEqual(thread.disagree, []);
  });

  it("bills a job that never had a quote for the amount given, once", async () => {
    const { must, run } = await shop();
    const customerId = (await must("trades.customer-upsert", { name: "Kim" })).customer.id;
    const { job: j } = await must("trades.job-create", { customerId, customerName: "Kim", description: "Clear a drain" });
    const ref = `trades.job:${j.id}`;
    await must("handoff.run", { ref, step: "finish-job" });
    assert.equal((await run("handoff.confirm", { ref, step: "bill-job" })).error, "amount_needed");
    const { thread } = await must("handoff.confirm", { ref, step: "bill-job", input: { amount: 180 } });
    assert.equal(thread.nodes.at(-1).amount, 180);
    assert.equal(globalThis._concordSTATE.tradesLens.jobs.get("ana").get(j.id).status, "invoiced");
  });
});

describe("when two apps stop agreeing", () => {
  it("says a moved booking or job is out of step, and settles it either way, with a way back", async () => {
    const { must } = await shop();
    const ref = `trades.job:${(await job(must)).id}`, go = take(must, ref);
    await go("book-job", { date: "2027-03-13", hour: 9, hours: 2 });
    const event = globalThis._concordSTATE.calendarLens.events.get("ana")[0], j = [...globalThis._concordSTATE.tradesLens.jobs.get("ana").values()][0];
    await must("trades.schedule-set", { jobId: j.id, date: "2027-03-15", slot: 14 }); // the clocks change on the 14th
    let { thread } = await must("handoff.thread", { ref });
    assert.equal(thread.disagree[0].says, "The job says Mon, Mar 15, 2 PM. Your calendar says Sat, Mar 13, 9 AM.");
    assert.equal(thread.next, "calendar-follows-job");
    assert.equal((await must("handoff.motion")).threads[0].disagrees, true);
    const moved = await go("calendar-follows-job");
    assert.deepEqual([event.start, event.end], ["2027-03-15T19:00:00.000Z", "2027-03-15T21:00:00.000Z"]);
    assert.deepEqual(moved.thread.disagree, []);
    ({ thread } = await must("handoff.undo", { id: moved.undo }));
    assert.equal(thread.disagree.length, 1);
    await go("job-follows-calendar");
    assert.equal(j.scheduledFor, "2027-03-13T09:00");
    // Half past can't be a Trades slot, so only the calendar can follow.
    await must("calendar.events-update", { id: event.id, start: "2027-03-13T16:30:00.000Z", end: "2027-03-13T17:30:00.000Z" });
    assert.deepEqual((await must("handoff.thread", { ref })).thread.disagree[0].fixes, ["calendar-follows-job"]);
  });

  it("offers to catch the books up with money taken in Trades, and only points at money the books have alone", async () => {
    const { must } = await shop();
    const ref = `trades.job:${(await job(must)).id}`, go = take(must, ref);
    await go("finish-job"); await go("bill-job"); await go("keep-books");
    const invoice = globalThis._concordSTATE.tradesLens.invoices.get("ana")[0], booked = globalThis._concordSTATE.accountingLens.invoices.get("ana")[0];
    await must("trades.invoices-record-payment", { id: invoice.id, amount: 100 });
    let { thread } = await must("handoff.thread", { ref });
    assert.deepEqual([thread.next, thread.disagree[0].says], ["books-catch-up", "$100.00 was paid in Trades. Your books show nothing received."]);
    ({ thread } = await go("books-catch-up"));
    assert.deepEqual([booked.amountPaid, thread.disagree], [100, []]);
    await must("accounting.invoice-mark-paid", { id: booked.id });
    ({ thread } = await must("handoff.thread", { ref }));
    assert.deepEqual([thread.disagree[0].fixes, /^Your books show \$/.test(thread.disagree[0].says)], [[], true]);
  });

  it("says the design moved on after the customer agreed, and drafts the change for them", async () => {
    const { db, must, buildId } = await shop({ design: true });
    const customerId = (await must("trades.customer-upsert", { name: "Sam" })).customer.id;
    const { quote } = await must("trades.quote-from-design", { buildId, customerId });
    await must("trades.quotes-update", { id: quote.id, customerId, title: "Arm", lineItems: quote.lineItems.map(({ desc, qty, unitPrice }) => ({ desc, qty, unitPrice: unitPrice || 40 })) });
    const ref = `trades.job:${(await must("trades.quotes-accept", { id: quote.id })).job.id}`;
    await editBuild(db, { id: buildId, userId: "ana", edits: [{ id: "BAR:geometry.width", value: "60 mm" }], settle: false });
    const { thread } = await must("handoff.thread", { ref });
    assert.deepEqual([thread.disagree[0].id, thread.next], ["design", "change-order"]);
    const { said, thread: after } = await must("handoff.run", { ref, step: "change-order" });
    assert.match(said, /waiting for the customer/);
    assert.ok(!after.steps.some((s) => s.id === "change-order"), "one draft at a time");
  });
});

describe("a thread, worked by an agent", () => {
  it("finds the job, does what it may, and leaves the money to the person on a card in plain words", async () => {
    const { must, kay } = await shop();
    await job(must);
    const out = (r) => { assert.equal(r.ok, true, JSON.stringify(r)); return r.result.result; };
    const { found } = out(await kay("handoff", "find", { text: "the Henderson job" }));
    assert.equal(found.length, 1);
    const ref = found[0].ref;
    out(await kay("handoff", "run", { ref, step: "book-job", input: { date: "2027-03-01", hour: 10 }, ...NOW }));
    out(await kay("handoff", "run", { ref, step: "finish-job", ...NOW }));
    const no = await kay("handoff", "run", { ref, step: "bill-job", ...NOW });
    assert.equal(no.ok, false);
    assert.equal(globalThis._concordSTATE.tradesLens.invoices?.get("ana")?.length || 0, 0);
    const asked = await kay("handoff", "confirm", { ref, step: "bill-job", ...NOW });
    assert.equal(asked.reason, "approval_required");
    assert.equal(asked.artifact.title, "Bill it");
    assert.equal(asked.artifact.about, "Replace water heater, Lee Henderson. Makes the invoice for $373.46: the quote. Nothing is sent and no money moves.");
    assert.equal(globalThis._concordSTATE.tradesLens.invoices?.get("ana")?.length || 0, 0);
    // The card runs exactly what it shows, as the person.
    const { thread } = await must(`${asked.artifact.domain}.${asked.artifact.action}`, asked.artifact.input);
    assert.equal(kinds(thread).at(-1), "trades.invoice");
  });

  it("wraps up a job on one press: finished, billed and in the books, each undone on its own", async () => {
    const { must, kay } = await shop();
    const ref = `trades.job:${(await job(must)).id}`;
    const { does } = await must("handoff.preview", { ref, step: "wrap-up" });
    assert.deepEqual(does.map((d) => d.text), ["Marks JOB-00001 completed", "Makes the invoice for $373.46: the quote", "Puts that invoice in your books, with any sales tax set aside", "Nothing is sent and no money moves"]);
    const asked = await kay("handoff", "confirm", { ref, step: "wrap-up" });
    assert.deepEqual([asked.reason, asked.artifact.title], ["approval_required", "Finish this job"]);
    let { thread, said, stopped } = await must("handoff.confirm", asked.artifact.input);
    assert.deepEqual([kinds(thread).slice(-2), stopped], [["trades.invoice", "accounting.invoice"], undefined]);
    assert.equal(said, "Work done. It's ready to bill. INV-00001 is made for $373.46. $373.46 is in your books.");
    for (let i = 0; i < 3; i++) ({ thread } = await must("handoff.undo", { id: thread.undo.id }));
    assert.deepEqual([kinds(thread), thread.undo], [["trades.quote", "trades.job"], null]);
  });

  it("a wrap-up that can't finish keeps what was done and says what stopped it", async () => {
    const { must } = await shop();
    await must("accounting.book-settings-set", { currency: "EUR" });
    const ref = `trades.job:${(await job(must)).id}`;
    const r = await must("handoff.confirm", { ref, step: "wrap-up" });
    assert.equal(r.said, "Work done. It's ready to bill. INV-00001 is made for $373.46.");
    assert.match(r.stopped.message, /^Your books are in EUR/);
    assert.equal(kinds(r.thread).at(-1), "trades.invoice");
  });

  it("books in the person's own time zone, and asks for one it was never told", async () => {
    const { must, kay } = await shop();
    const ref = `trades.job:${(await job(must)).id}`, input = { date: "2027-03-02", hour: 9 };
    const lost = await kay("handoff", "run", { ref, step: "book-job", input });
    assert.match(JSON.stringify(lost), /zone_needed/);
    await must("handoff.thread", { ref }); // the person opens it in their browser, in Chicago
    const { thread } = (await kay("handoff", "run", { ref, step: "book-job", input })).result.result;
    assert.equal(globalThis._concordSTATE.calendarLens.events.get("ana")[0].start, "2027-03-02T15:00:00.000Z");
    assert.equal(thread.undo.by, "agent");
  });

  it("every step that bills, records money or answers for a customer is the person's to press", () => {
    assert.deepEqual(STEPS.filter((s) => s.ask).map((s) => s.id), ["say-yes", "bill-job", "wrap-up", "keep-books", "books-catch-up", "get-paid"]);
    assert.ok(askFirst("handoff", "confirm") && askFirst("handoff", "undo"));
  });
});

describe("whose thread it is", () => {
  it("someone else's record, a made-up one and no account at all get nothing", async () => {
    const { must, as, run } = await shop();
    const ref = `trades.job:${(await job(must)).id}`, bo = as("bo");
    const { undo } = await must("handoff.run", { ref, step: "book-job", input: { date: "2027-03-02" } });
    for (const [name, p] of [["thread", { ref }], ["preview", { ref, step: "finish-job" }], ["run", { ref, step: "finish-job" }], ["confirm", { ref, step: "finish-job" }], ["undo", { id: undo }], ["mute", { ref, step: "finish-job" }]]) {
      assert.equal((await bo(`handoff.${name}`, p)).error, "not_found", name);
    }
    assert.deepEqual([(await bo("handoff.find", { text: "henderson" })).result.found, (await bo("handoff.motion")).result.count], [[], 0]);
    assert.equal((await run("handoff.thread", { ref: "trades.job:nope" })).error, "not_found");
    assert.equal((await run("handoff.thread", { ref: "users:1" })).error, "ref_needed");
    for (const name of ["find", "motion", "thread", "preview", "run", "confirm", "undo", "mute", "record-line"]) {
      const r = await actions.get(`handoff.${name}`)({ actor: { userId: "anon" } }, null, { ref });
      assert.equal(r.ok, false, name);
    }
  });

  it("one design quoted to two customers is two threads, each pointing at the other", async () => {
    const { must, buildId } = await shop({ design: true });
    const from = `conkay.design:${buildId}`;
    await must("handoff.run", { ref: from, step: "quote-design", input: { customerName: "Sam" } });
    const kim = (await must("trades.customer-upsert", { name: "Kim" })).customer.id;
    const { quote } = await must("trades.quote-from-design", { buildId, customerId: kim });
    const { thread } = await must("handoff.thread", { ref: `trades.quote:${quote.id}` });
    assert.deepEqual([thread.who, kinds(thread), thread.others.map((o) => o.who)], ["Kim", ["conkay.design", "trades.quote"], ["Sam"]]);
    await must("trades.quotes-reject", { id: quote.id });
    assert.equal((await must("handoff.thread", { ref: from })).thread.who, "Sam", "the design shows the one still alive");
  });

  it("a step isn't reported done when the record doesn't show it", async () => {
    const { must, run } = await shop();
    const ref = `trades.job:${(await job(must)).id}`, real = actions.get("trades.job-update-status"), make = actions.get("calendar.events-create");
    actions.set("trades.job-update-status", async () => ({ ok: true, result: {} }));
    actions.set("calendar.events-create", async () => ({ ok: true, result: { event: { id: "evt_imagined" } } }));
    try {
      for (const [step, input] of [["finish-job", {}], ["book-job", { date: "2027-03-02" }]]) {
        const r = await run("handoff.run", { ref, step, input });
        assert.equal(r.error, "not_there", step);
      }
    } finally { actions.set("trades.job-update-status", real); actions.set("calendar.events-create", make); }
    assert.equal((await must("handoff.thread", { ref })).thread.undo, null, "and it isn't in the history");
  });

  it("a suggestion waved away stays away after a restart, and the step can still be taken", async () => {
    const { must } = await shop();
    const ref = `trades.job:${(await job(must)).id}`;
    assert.equal((await must("handoff.thread", { ref })).thread.next, "book-job");
    assert.equal((await must("handoff.mute", { ref, step: "book-job" })).thread.next, null);
    const saved = JSON.parse(JSON.stringify(serializeLensState(globalThis._concordSTATE)));
    globalThis._concordSTATE = {}; hydrateLensState(globalThis._concordSTATE, saved);
    const { thread } = await must("handoff.thread", { ref });
    assert.equal(thread.next, null);
    assert.ok(thread.steps.some((s) => s.id === "book-job"));
    const { said } = await must("handoff.run", { ref, step: "book-job", input: { date: "2027-03-02" } });
    assert.equal(said, "Booked for Tue, Mar 2, 9 AM.");
  });
});

it("wall clock and moment agree on both sides of a clock change", () => {
  for (const [wall, iso] of [["2027-03-13T09:00", "2027-03-13T15:00:00.000Z"], ["2027-03-14T09:00", "2027-03-14T14:00:00.000Z"], ["2027-11-07T00:00", "2027-11-07T05:00:00.000Z"]]) {
    assert.equal(momentOf(wall, TZ), iso);
    assert.equal(wallAt(iso, TZ), wall);
  }
});
