// Steps already taken on some work, saved as one button and pressed on the
// next, by a person and by their agent (server/lib/handoff/routines.js).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import registerTrades from "../domains/trades.js";
import registerCalendar from "../domains/calendar.js";
import registerAccounting from "../domains/accounting.js";
import registerProjects from "../domains/projects.js";
import registerDocs from "../domains/docs.js";
import registerResearch from "../domains/research.js";
import registerHandoff from "../domains/handoff.js";
import { executeToolCall } from "../lib/chat-agent.js";
import { hydrateLensState, serializeLensState } from "../lib/lens-state-persistence.js";

const actions = new Map();
for (const register of [registerTrades, registerCalendar, registerAccounting, registerProjects, registerDocs, registerResearch, registerHandoff]) register((d, n, h) => actions.set(`${d}.${n}`, h));
const day = (ahead) => new Date(Date.now() + ahead * 86_400_000).toISOString().slice(0, 10);
const NOW = { tz: "America/Chicago", today: day(0) };

function desk() {
  globalThis._concordSTATE = {};
  globalThis.__concordLensActions = actions;
  const ctx = (userId) => ({ db: null, userId, actor: { userId, id: userId } });
  const as = (userId) => async (name, params = {}) => actions.get(name)(ctx(userId), { data: {} }, name.startsWith("handoff.") ? { ...NOW, ...params } : params);
  const run = as("ana");
  const must = async (...a) => { const r = await run(...a); assert.equal(r.ok, true, `${a[0]}: ${JSON.stringify(r)}`); return r.result; };
  const kay = (action, params) => executeToolCall(ctx("ana"), async () => ({ ok: false, error: "macro not found" }), actions, { tool: "run_lens_action", params: { domain: "handoff", action, params: { ...NOW, ...params } } });
  const note = async (title) => `research.note:${(await must("research.note-create", { title, body: "Clay holds water; sand drains." })).note.id}`;
  const job = async (name, description) => {
    const customerId = (await must("trades.customer-upsert", { name })).customer.id;
    const { quote } = await must("trades.quotes-create", { customerId, title: description, lineItems: [{ desc: "Labour", qty: 2, unitPrice: 95 }], taxRate: 0 });
    return `trades.job:${(await must("trades.quotes-accept", { id: quote.id })).job.id}`;
  };
  const step = (ref, id, input) => must("handoff.confirm", { ref, step: id, input });
  const kinds = async (ref) => (await must("handoff.thread", { ref })).thread.nodes.map((n) => n.ref.split(":")[0]).sort();
  return { as, run, must, kay, note, job, step, kinds };
}

/** A research note made into a page and that page into a task, saved as "Write it up". */
async function writeItUp(d) {
  const first = await d.note("Soil by the river");
  const page = await d.step(first, "to-page");
  assert.equal((await d.must("handoff.thread", { ref: first })).thread.routines.keep, null, "one step isn't a chain");
  await d.step(page.made, "to-task", { projectName: "Soil survey" });
  const { keep } = (await d.must("handoff.thread", { ref: first })).thread.routines;
  assert.deepEqual(keep.steps.map((s) => s.step), ["to-page", "to-task"]);
  const saved = await d.must("handoff.routine-save", { ref: first, name: "Write it up", asks: [] });
  assert.equal(saved.thread.routines.keep, null, "it isn't offered again once saved");
  return { first, id: saved.routine.id };
}

describe("one button for several steps", () => {
  it("does the same steps on the next record, says so, and takes them all back", async () => {
    const d = desk(), { id } = await writeItUp(d);
    const next = await d.note("Soil on the hill"), before = await d.kinds(next);
    const { ready } = (await d.must("handoff.thread", { ref: next })).thread.routines;
    assert.deepEqual(ready.map((r) => [r.name, r.begun, r.steps.map((s) => s.state)]), [["Write it up", false, ["next", "later"]]]);

    const r = await d.must("handoff.routine-run", { id, ref: next });
    assert.deepEqual([r.did, r.finished, r.waiting, r.stopped, r.missed], [2, true, undefined, undefined, undefined]);
    assert.deepEqual(await d.kinds(next), ["docs.page", "projects.task", "research.note"]);
    assert.match(JSON.stringify(r.thread.nodes), /Soil on the hill/);
    assert.deepEqual(r.thread.routines.ready, [], "nothing is left for it to do here");
    assert.deepEqual(r.thread.routines.undo, { id, name: "Write it up", count: 2 });

    const again = await d.must("handoff.routine-run", { id, ref: next });
    assert.equal(again.did, 0, "a second press makes nothing twice");
    assert.equal((await d.kinds(next)).length, 3);

    await d.must("handoff.routine-undo", { id, ref: next });
    assert.deepEqual(await d.kinds(next), before);
  });

  it("made twice at once still makes one of each", async () => {
    const d = desk(), { id } = await writeItUp(d), next = await d.note("Soil in the yard");
    await Promise.all([1, 2, 3].map(() => d.must("handoff.routine-run", { id, ref: next })));
    assert.equal((await d.kinds(next)).length, 3);
  });

  it("stops for the day and for money, and carries on after each press", async () => {
    const d = desk(), one = await d.job("Lee Henderson", "Water heater");
    await d.step(one, "book-job", { date: day(3), hour: 14, hours: 4 });
    await d.step(one, "finish-job");
    const bill = await d.step(one, "bill-job");
    await d.step(bill.made, "keep-books");
    const { keep } = (await d.must("handoff.thread", { ref: one })).thread.routines;
    assert.deepEqual(keep.steps.map((s) => [s.step, s.asks, s.always]), [["book-job", true, false], ["finish-job", false, false], ["bill-job", true, true], ["keep-books", true, true]]);
    // Even asked not to, it can't be saved to bill anyone by itself.
    const { routine } = await d.must("handoff.routine-save", { ref: one, name: "See it through", asks: ["book-job"] });
    assert.deepEqual(routine.steps.map((s) => s.asks), [true, false, true, true]);

    const two = await d.job("Sam Ortiz", "Gutter");
    const go = () => d.must("handoff.routine-run", { id: routine.id, ref: two });
    let r = await go();
    assert.deepEqual([r.did, r.waiting.id, r.waiting.on], [0, "book-job", two]);
    const shown = Object.fromEntries(r.waiting.fields.map((f) => [f.name, f.value]));
    assert.deepEqual([shown.hour, shown.hours], [14, 4], "the habits are kept");
    assert.notEqual(shown.date, day(3), "the day isn't");
    await d.must("handoff.confirm", { ref: two, step: "book-job", input: { ...shown, date: day(5) }, routine: routine.id });
    r = await go();
    assert.deepEqual([r.did, r.waiting.id], [1, "bill-job"]);
    assert.equal(globalThis._concordSTATE.tradesLens.invoices.get("ana").length, 1, "nobody was billed");
    await d.must("handoff.confirm", { ref: two, step: "bill-job", input: {}, routine: routine.id });
    r = await go();
    assert.equal(r.waiting.id, "keep-books");
    await d.must("handoff.confirm", { ref: r.waiting.on, step: "keep-books", input: {}, routine: routine.id });
    assert.deepEqual([(await go()).finished, (await d.kinds(two)).length], [true, 5]);
  });

  it("is held to a house rule, and never by surprise", async () => {
    const d = desk(), one = await d.job("Lee Henderson", "Water heater");
    await d.step(one, "book-job", { date: day(3), hour: 7, hours: 2 });
    await d.step(one, "finish-job");
    const { routine } = await d.must("handoff.routine-save", { ref: one, name: "Early start", asks: [] });
    await d.must("handoff.rule-add", { text: "Nothing before 8 AM" });
    const r = await d.must("handoff.routine-run", { id: routine.id, ref: await d.job("Sam Ortiz", "Gutter") });
    assert.deepEqual([r.did, r.waiting.id], [0, "book-job"]);
    assert.match(r.waiting.because, /Nothing before 8 AM/);
  });

  it("lets an agent press it, but not the parts that are the person's", async () => {
    const d = desk(), { id } = await writeItUp(d), next = await d.note("Soil under glass");
    const seen = await d.kay("routines", {});
    assert.match(JSON.stringify(seen), /Write it up/);
    const ran = await d.kay("routine-run", { id, ref: next });
    assert.match(JSON.stringify(ran), /"finished":true/);
    assert.equal((await d.kinds(next)).length, 3);
    const log = globalThis._concordSTATE.handoffs.get("ana").log.slice(-2);
    assert.deepEqual(log.map((e) => e.by), ["agent", "agent"]);

    const undo = await d.kay("routine-undo", { id, ref: next }), gone = await d.kay("routine-remove", { id });
    assert.equal((await d.kinds(next)).length, 3, JSON.stringify(undo).slice(0, 200));
    assert.equal((await d.must("handoff.routines")).routines.length, 1, JSON.stringify(gone).slice(0, 200));
  });

  it("belongs to one person, and says plainly what it can't do", async () => {
    const d = desk(), { first, id } = await writeItUp(d), ben = d.as("ben");
    assert.deepEqual((await ben("handoff.routines")).result.routines, []);
    for (const [name, p] of [["routine-run", { id, ref: first }], ["routine-undo", { id, ref: first }], ["routine-remove", { id }], ["routine-save", { ref: first, name: "Mine" }]]) assert.equal((await ben(`handoff.${name}`, p)).error, "not_found", name);
    assert.equal((await actions.get("handoff.routines")({ actor: null }, {}, {})).ok, false);

    const heater = await d.job("Lee Henderson", "Water heater");
    assert.match((await d.run("handoff.routine-run", { id, ref: heater })).message, /starts from a/);
    assert.equal((await d.run("handoff.routine-save", { ref: heater, name: "Nothing done" })).error, "too_short");
    assert.equal((await d.run("handoff.routine-save", { ref: first, name: "  " })).error, "name_needed");
    assert.equal((await d.run("handoff.routine-save", { ref: first, name: "write it up" })).error, "name_taken");
  });

  it("keeps what someone has worked on since when it's undone", async () => {
    const d = desk(), { id } = await writeItUp(d), next = await d.note("Soil at the gate");
    const r = await d.must("handoff.routine-run", { id, ref: next });
    const task = r.thread.nodes.find((n) => n.ref.startsWith("projects.task")).ref.split(":")[1];
    await d.must("projects.task-update", { id: task, title: "Dig a test pit" });
    const back = await d.run("handoff.routine-undo", { id, ref: next });
    assert.deepEqual([back.ok, back.error], [false, "changed_since"]);
    assert.equal((await d.kinds(next)).length, 3);
  });

  it("is still there after a restart", async () => {
    const d = desk(), { id } = await writeItUp(d);
    const kept = JSON.parse(JSON.stringify(serializeLensState(globalThis._concordSTATE)));
    globalThis._concordSTATE = {};
    hydrateLensState(globalThis._concordSTATE, kept);
    const next = await d.note("Soil after the storm");
    assert.equal((await d.must("handoff.routine-run", { id, ref: next })).finished, true);
  });
});
