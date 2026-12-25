// "Send to…": a record of every kind in every connected app, taken into every app that
// says it can use it, by a person and by an agent, and undone again
// (docs/PRODUCT_CONNECTIONS_PLAN.md).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import registerTrades from "../domains/trades.js";
import registerCalendar from "../domains/calendar.js";
import registerAccounting from "../domains/accounting.js";
import registerProjects from "../domains/projects.js";
import registerDocs from "../domains/docs.js";
import registerLab from "../domains/lab.js";
import registerResearch from "../domains/research.js";
import registerInsurance from "../domains/insurance.js";
import registerFood from "../domains/food.js";
import registerTravel from "../domains/travel.js";
import registerEvents from "../domains/events.js";
import registerFitness from "../domains/fitness.js";
import registerRealestate from "../domains/realestate.js";
import registerMarketing from "../domains/marketing.js";
import registerCrypto from "../domains/crypto.js";
import registerBounties from "../domains/bounties.js";
import registerTimeline from "../domains/timeline.js";
import registerHandoff from "../domains/handoff.js";
import { checkBuild, saveBuild } from "../lib/conkay/build/index.js";
import { executeToolCall } from "../lib/chat-agent.js";
import { askFirst } from "../lib/ask-first.js";
import { APP_NAMES, KINDS } from "../lib/handoff/passports.js";
import { TAKERS } from "../lib/handoff/takers.js";
import { readRule } from "../lib/handoff/rules.js";
import { pendingWork } from "../lib/handoff/nudge.js";
import { hydrateLensState, serializeLensState } from "../lib/lens-state-persistence.js";
import { up as migrate518 } from "../migrations/518_conkay_builds.js";
import { up as migrate543 } from "../migrations/543_conkay_build_measurements.js";

const arm = { design: { id: "arm", name: "Wall arm" },
  nodes: [
    { id: "ARM", kind: "Assembly", name: "arm", props: { frameModel: { nodes: [{ id: "A", x: 0, y: 0, z: 0 }, { id: "B", x: "500 mm", y: 0, z: 0 }], members: [{ id: "M", i: "A", j: "B", part: "BAR" }],
      supports: [{ node: "A", fix: ["x", "y", "z", "rx", "ry", "rz"] }], loadCases: [{ id: "tip", nodal: [{ node: "B", F: [0, 0, "-100 N"] }] }], factorOfSafety: { value: 1.5, basis: "the person" } } } },
    { id: "BAR", kind: "Part", name: "bar", material: "steel-a36", position: { x: "250 mm", y: 0, z: 0 }, geometry: { shape: "box", length: "500 mm", width: "30 mm", height: "10 mm" } }],
  edges: [{ from: "ARM", to: "BAR", type: "CONTAINS" }] };

const actions = new Map();
for (const register of [registerTrades, registerCalendar, registerAccounting, registerProjects, registerDocs, registerLab, registerResearch, registerInsurance, registerRealestate, registerFood, registerTravel, registerEvents, registerFitness, registerMarketing, registerCrypto, registerBounties, registerTimeline, registerHandoff]) register((d, n, h) => actions.set(`${d}.${n}`, h));
const day = (ahead) => new Date(Date.now() + ahead * 86_400_000).toISOString().slice(0, 10);
const NOW = { tz: "America/Chicago", today: day(0) };

/** One person with one record of every kind. */
/** One of each thing Fitness keeps. */
async function train(must) {
  const { session } = await must("fitness.floor-start", { name: "Squat day" }), { liftId } = await must("fitness.floor-lift-add", { ex: "Barbell_Squat" });
  await must("fitness.floor-set-save", { liftId, weight: 100, reps: 5 }); await must("fitness.floor-lift-save", { liftId, pain: true, note: "Sore knee" }); await must("fitness.floor-finish", {});
  return {
    "fitness.session": session.id, "fitness.workout": (await must("fitness.floor-routine-save", { name: "Fives", lifts: [{ ex: "Barbell_Squat", sets: 5, lo: 5, hi: 5 }] })).routine.id,
    "fitness.activity": (await must("fitness.floor-activity-save", { kind: "run", name: "River loop", distance: 5, secs: 1500, note: "Sore after" })).activity.id, "fitness.day": (await must("fitness.floor-plan-day-save", { date: day(10), kind: "run", title: "Long run", distance: 8 })).planDayId,
  };
}
async function desk() {
  globalThis._concordSTATE = {};
  globalThis.__concordLensActions = actions;
  const db = new Database(":memory:"); migrate518(db); migrate543(db);
  const ctx = (userId) => ({ db, userId, actor: { userId, id: userId } });
  const as = (userId) => async (name, params = {}) => actions.get(name)(ctx(userId), { data: {} }, name.startsWith("handoff.") ? { ...NOW, ...params } : params);
  const must = async (...a) => { const r = await as("ana")(...a); assert.equal(r.ok, true, `${a[0]}: ${JSON.stringify(r)}`); return r.result; };
  const kay = (action, params) => executeToolCall(ctx("ana"), async () => ({ ok: false, error: "macro not found" }), actions, { tool: "run_lens_action", params: { domain: "handoff", action, approval: true, params: { ...NOW, ...params } } });
  const ran = await checkBuild(arm, { text: "in mm", settle: false });
  const design = saveBuild(db, { userId: "ana", brief: "an arm for a shelf", answers: [], result: { ok: true, summary: "an arm", ir: arm, plan: { questions: [], assumptions: [], sources: [] }, report: ran.report } });
  const customerId = (await must("trades.customer-upsert", { name: "Lee Henderson" })).customer.id;
  const lineItems = [{ desc: "Labour", qty: 3, unitPrice: 95 }];
  const billed = (await must("trades.job-create", { customerId, description: "Fix the gutter" })).job;
  for (const [step, input] of [["finish-job"], ["bill-job", { amount: 120 }]]) await must("handoff.confirm", { ref: `trades.job:${billed.id}`, step, input });
  const project = (await must("projects.project-create", { name: "Workshop", description: "Fit out the shed", targetDate: day(40) })).project;
  const protocol = (await must("lab.protocol-create", { name: "Soil pH", description: "Three samples", steps: [{ text: "Weigh 10 g of soil" }, { text: "Read the pH" }] })).protocol;
  const policy = (await must("insurance.policy-add", { carrier: "Acme Mutual", policyNumber: "HO-1", kind: "home", annualPremium: 1200, effectiveDate: day(-30), renewalDate: day(60) })).policy;
  const home = (await must("realestate.place-record", { title: "Mill Cottage", address: "4 Mill Lane", price: 325000, beds: 3, yearlyTax: 2100, description: "Stone, by the river." })).place;
  await must("realestate.notes-save", { listingId: home.id, text: "Damp in the back bedroom" });
  await must("crypto.cabinet-holding-record", { symbol: "bitcoin", ticker: "BTC", name: "Bitcoin", qty: 0.5, paid: 12000, date: "2025-03-01", note: "First one" });
  await must("food.pass-settings-save", { name: "The Pass", currency: "USD", turnMinutes: 90 });
  const table = (await must("food.pass-booking-create", { guest: "Okafor", partySize: 4, date: day(7), time: "19:00", notes: "Window seat" })).booking;
  await must("food.pass-booking-transition", { bookingId: table.id, to: "accepted" });
  await must("food.pass-stock-save", { name: "Butter", qty: 1, unit: "lb", par: 9, caseSize: 4, costPerUnit: 4.5 });
  const [order] = (await must("food.pass-po-generate")).purchaseOrders;
  const trip = (await must("travel.trunk-trip-save", { name: "Lisbon", destination: "Lisbon", startDate: day(30), endDate: day(35), currency: "USD" })).trip;
  await must("travel.trunk-day-add", { tripId: trip.id, title: "Tram 28", day: day(32) });
  const { event } = await must("events.box-event-save", { name: "Barn dance", kind: "party", day: day(20), start: "19:00", end: "23:00", venue: "The barn" });
  await must("events.box-guest-save", { eventId: event.id, name: "Priya Private", email: "priya@example.com", reply: "yes", size: 3 }); await must("events.box-money-set", { eventId: event.id, currency: "USD" });
  await must("events.box-vendor-save", { eventId: event.id, name: "The Slow Hours", role: "Band", cost: 420, arrives: "17:00" });
  const start = `${day(9)}T15:00:00.000Z`;
  const ids = {
    "conkay.design": design,
    "trades.quote": (await must("trades.quotes-create", { customerId, title: "New deck", lineItems })).quote.id,
    "trades.job": (await must("trades.job-create", { customerId, description: "Replace water heater", scheduledFor: `${day(5)}T09:00` })).job.id,
    "calendar.event": (await must("calendar.events-create", { title: "Site visit", description: "Bring the ladder", start, end: `${day(9)}T16:00:00.000Z` })).event.id,
    "trades.invoice": globalThis._concordSTATE.tradesLens.invoices.get("ana")[0].id,
    "accounting.invoice": (await must("accounting.invoice-create", { customerName: "Sam Ortiz", total: 300 })).invoice.id,
    "accounting.expense": (await must("accounting.expenses-create", { accountId: "acct_6000", amount: 240, vendor: "Tool Shop", memo: "Table saw", date: day(-1) })).expense.id,
    "accounting.bill": (await must("accounting.bills-create", { vendorName: "City Power", total: 80, expenseAccountId: "acct_6200", memo: "Power for March" })).bill.id,
    "projects.project": project.id,
    "projects.task": (await must("projects.task-create", { projectId: project.id, title: "Order timber", description: "Oak, 12 boards", dueDate: day(12) })).task.id,
    "docs.page": (await must("docs.page-create", { title: "Shed plan" })).page.id,
    "lab.protocol": protocol.id,
    "lab.run": (await must("lab.protocol-run", { id: protocol.id })).run.id,
    "lab.page": (await must("lab.notebook-create", { title: "Soil notes", project: "Garden", body: "Clay near the fence.", tags: ["soil"] })).entry.id,
    "research.source": (await must("research.reference-add", { title: "Oak in wet ground", authors: "R. Vale; P. Finch", year: 2019, abstract: "Oak lasts 25 years in clay." })).reference.id,
    "research.note": (await must("research.note-create", { title: "Which timber", body: "Oak beats pine. Order by spring." })).note.id,
    "insurance.policy": policy.id,
    "insurance.claim": (await must("insurance.claim-file", { policyId: policy.id, carrier: "Acme Mutual", description: "Hail broke the shed window", incidentDate: day(-3) })).claim.id,
    "realestate.home": home.id,
    "realestate.viewing": (await must("realestate.viewing-request", { listingId: home.id, date: day(6), time: "11:00", notes: "Ask about the roof" })).viewing.id,
    "travel.trip": trip.id,
    "events.event": event.id, "events.supplier": globalThis._concordSTATE.eventsLens.events.get("ana")[0].vendors[0].id,
    ...(await train(must)),
    "travel.booking": (await must("travel.trunk-booking-save", { tripId: trip.id, type: "flight", number: "TP 210", from: "EWR", to: "LIS", date: day(30), time: "21:55", endTime: "09:50", confirmationCode: "QX7T2M", cost: 640 })).booking.id,
    "restaurant.booking": table.id, "restaurant.order": order.id,
    "restaurant.dish": (await must("food.pass-dish-save", { name: "Lemon sole", price: 24, section: "Mains", allergenStatus: "declared", allergens: ["fish"], lines: [{ name: "Sole", qty: 1, unit: "ea", costPerUnit: 7 }] })).dish.id,
    "marketing.campaign": (await must("marketing.board-campaign-create", { name: "Spring open day", goal: "Get neighbours to visit" })).campaign.id,
    "crypto.coin": "bitcoin",
    "bounties.commission": (await must("bounties.board-create", { title: "Draw a shop sign", brief: "A hand-painted sign for the front window.", kind: "design", due: day(20), steps: ["Sketch", "Final"] })).commission.id,
    "insurance.belonging": (await must("insurance.asset-add", { name: "Camera", kind: "electronics", value: 900 })).asset.id,
  };
  await must("docs.block-add", { pageId: ids["docs.page"], type: "heading1", text: "What it needs" });
  await must("docs.block-add", { pageId: ids["docs.page"], type: "todo", text: "Pick the timber" });
  return { db, ctx, as, must, kay, ids, ref: (kind) => `${kind}:${ids[kind]}` };
}
/** What a person has to fill in: every field that is needed and has no value yet. */
function filled(fields) {
  const out = {};
  for (const f of fields) {
    if (f.value !== undefined && f.value !== null) continue;
    if (f.required || f.name === "customerName" || f.name === "projectName") {
      if (f.type === "select") { if (f.options.length) out[f.name] = f.options[0].value; } else if (f.type === "money") out[f.name] = 45.5; else if (f.type === "text" && f.name === "vendor") out.vendor = "Timber Yard";
    }
  }
  return out;
}
const count = (k) => k.all({ userId: "ana" }).length;

describe("Send to…", () => {
  it("every kind of record has somewhere to go, and never offers its own app", async () => {
    const { must, ids, ref } = await desk();
    assert.deepEqual(Object.keys(KINDS).filter((k) => !ids[k]), [], "the desk has one of each");
    for (const kind of Object.keys(KINDS)) {
      const { thread } = await must("handoff.thread", { ref: ref(kind) }), apps = thread.send.map((s) => s.app);
      assert.equal(thread.here, ref(kind), kind);
      assert.ok(!apps.includes(KINDS[kind].app), `${kind} isn't sent to its own app`);
      for (const app of ["projects", "calendar", "docs"].filter((a) => a !== KINDS[kind].app)) assert.ok(apps.includes(app), `${kind} to ${app}: ${apps}`);
      assert.deepEqual(new Set(apps).size, apps.length, `${kind} lists each app once`);
      for (const s of thread.send) assert.ok(APP_NAMES[s.app] === s.name && (s.step ? thread.steps.some((x) => x.id === s.step) : s.open.ref), `${kind} to ${s.app}`);
      assert.ok(thread.nodes.every((n) => n.title && n.status && n.href.startsWith(`/lenses/${KINDS[n.kind].app}?`)), `${kind} reads properly: ${JSON.stringify(thread.nodes)}`);
    }
  });

  for (const via of ["a person", "an agent"]) {
    it(`takes every kind into every app that can use it, and undoes it, pressed by ${via}`, async () => {
      const { must, kay, ref } = await desk();
      let done = 0, asked = 0;
      for (const kind of Object.keys(KINDS)) {
        const { thread } = await must("handoff.thread", { ref: ref(kind) });
        for (const step of thread.steps.filter((s) => s.send)) {
          const what = `${kind} ${step.id}`, taker = TAKERS.find((t) => t.id === step.id), into = KINDS[taker.kind];
          assert.equal(step.ready, true, `${what}: ${step.why}`);
          const input = filled(step.fields), before = count(into);
          const shown = await must("handoff.preview", { ref: ref(kind), step: step.id, input });
          assert.ok(shown.does.length && shown.does.every((d) => d.text && !/undefined|null|NaN/.test(d.text)), `${what} says what it will do: ${JSON.stringify(shown.does)}`);
          let took;
          if (via === "an agent") {
            const r = await kay("run", { ref: ref(kind), step: step.id, input });
            if (taker.ask) {
              assert.equal(r.error ?? r.result?.error, "needs_person", `${what} is the person's to press: ${JSON.stringify(r)}`);
              assert.ok(askFirst("handoff", "confirm"), "and confirm is put to them on a card");
              asked++;
              continue;
            }
            assert.equal(r.ok, true, `${what}: ${JSON.stringify(r)}`);
            took = r.result?.result ?? r.result;
          } else took = await must("handoff.confirm", { ref: ref(kind), step: step.id, input });
          assert.equal(count(into), before + 1, `${what} made one`);
          const made = into.all({ userId: "ana" }).find((r) => `${taker.kind}:${r.id}` === took.made);
          assert.ok(made, `${what} made what it says`);
          if (step.id !== "to-test") assert.equal(`${made.source.product}.${made.source.kind}:${made.source.id}`, ref(kind), `${what} knows where it came from`);
          assert.ok(took.thread.nodes.some((n) => n.ref === took.made && n.from === ref(kind)), `${what} is on the thread`);
          const theirs = (await must("handoff.thread", { ref: took.made })).thread;
          assert.ok(theirs.nodes.some((n) => n.ref === ref(kind)), `${what}: what was made shows where it came from`);
          done++;
          if (!took.undo) { assert.equal(step.undo, false, what); continue; }
          await must("handoff.undo", { id: took.undo });
          assert.ok(!into.all({ userId: "ana" }).some((r) => r.id === made.id), `${what} is gone again`);
        }
      }
      assert.ok(done >= 60, `${done} ways taken`);
      if (via === "an agent") assert.ok(asked >= 5, `${asked} left to the person`);
    });
  }

  it("carries the words across, once, and joins up as more is made", async () => {
    const { must, as, ref } = await desk(), note = ref("research.note");
    const go = (from, step, input) => must("handoff.confirm", { ref: from, step, input, view: from });
    const page = await go(note, "to-page", {});
    const written = globalThis._concordSTATE.docsLens.pages.get("ana").find((p) => `docs.page:${p.id}` === page.made);
    assert.equal(written.title, "Which timber");
    assert.ok(written.blocks.some((b) => b.text === "Oak beats pine. Order by spring."));
    assert.equal((await must("handoff.thread", { ref: note })).thread.send.find((s) => s.app === "docs").open.ref, page.made, "a page that's there is opened, not made twice");

    const task = await go(page.made, "to-task", { projectName: "Shed", dueDate: day(20) });
    const again = await go(page.made, "to-task", { projectName: "Shed", dueDate: day(20) });
    assert.equal(again.made, task.made, "pressing twice makes one task");
    const booked = await go(task.made, "to-calendar", {});
    assert.deepEqual(booked.thread.nodes.map((n) => n.ref), [note, page.made, task.made, booked.made], "one thread from the note to the day");
    assert.equal(booked.thread.next, null);
    const event = globalThis._concordSTATE.calendarLens.events.get("ana").find((e) => `calendar.event:${e.id}` === booked.made);
    assert.deepEqual([event.allDay, event.start, event.title], [true, `${day(20)}T00:00:00.000Z`, "Due: Which timber"]);

    const [, id] = task.made.split(":");
    await must("projects.task-update", { id, dueDate: day(25) });
    const moved = (await must("handoff.thread", { ref: note })).thread;
    assert.deepEqual([moved.disagree.map((d) => d.id), moved.next], [["date"], "calendar-follows"], "a day that moved is said, not changed");
    const caught = await go(task.made, "calendar-follows", {});
    assert.deepEqual([event.start, caught.thread.disagree], [`${day(25)}T00:00:00.000Z`, []]);
    await must("handoff.undo", { id: caught.undo });
    assert.equal(event.start, `${day(20)}T00:00:00.000Z`);

    assert.equal((await as("ana")("handoff.undo", { id: page.undo })).error, "undo_later_first", "the middle of a thread can't be pulled out");
  });

  it("won't undo over work the person has put in since", async () => {
    const { must, as, ref } = await desk();
    const page = await must("handoff.confirm", { ref: ref("projects.task"), step: "to-page", input: {} });
    await must("docs.block-add", { pageId: page.made.split(":")[1], type: "paragraph", text: "My own words" });
    const r = await as("ana")("handoff.undo", { id: page.undo });
    assert.deepEqual([r.ok, r.error], [false, "changed_since"]);
    assert.equal(globalThis._concordSTATE.docsLens.pages.get("ana").length, 2, "the page stays");
  });

  it("keeps a chain from any app on Home until nothing on it is left to do", async () => {
    const { must, ref } = await desk();
    const listed = async () => (await must("handoff.motion", { limit: 30 })).threads.filter((t) => t.apps.some((a) => a.ref === ref("research.note")));
    assert.deepEqual(await listed(), [], "a note nobody sent anywhere is not work in motion");
    await must("handoff.run", { ref: ref("research.note"), step: "to-page" });
    assert.deepEqual(await listed(), [], "nor is a page made from it: there is nothing to do");
    const { made } = await must("handoff.run", { ref: ref("research.note"), step: "to-task", input: { projectName: "Shed" } });
    const [going] = await listed();
    assert.deepEqual([...new Set(going.apps.map((a) => a.app))].sort(), ["projects", "research"]);
    await must("projects.task-update", { id: made.split(":")[1], status: "done" });
    assert.deepEqual(await listed(), [], "it leaves the list by itself");
  });

  it("says which task decides when a project finishes", async () => {
    const { must, ref, ids } = await desk(), projectId = ids["projects.project"];
    const add = async (title, from, to) => (await must("projects.task-create", { projectId, title, startDate: day(from), dueDate: day(to) })).task.id;
    const [oak, paint, frame] = [await add("Dry the oak", 1, 10), await add("Buy paint", 1, 2), await add("Build the frame", 11, 13)];
    for (const first of [oak, paint]) await must("projects.relation-add", { fromTaskId: first, toTaskId: frame, kind: "blocks" });
    const status = async () => (await must("handoff.thread", { ref: ref("projects.project") })).thread.nodes[0].status;
    assert.equal(await status(), '0 of 4 done. "Dry the oak" decides the finish');
    await must("projects.task-update", { id: oak, status: "done" });
    assert.equal(await status(), '1 of 4 done. "Buy paint" decides the finish');
  });

  it("finds any of your work by name, number or its own words, and reads one out", async () => {
    const { must, ref } = await desk();
    const find = async (text) => (await must("handoff.find", { text })).found.map((t) => t.ref);
    assert.equal((await find("shed plan"))[0], ref("docs.page"));
    assert.equal((await find("HO-1"))[0], ref("insurance.policy"));
    assert.ok((await find("clay")).includes(ref("research.source")), "words inside a record count too");
    assert.deepEqual(await find("the"), []);
    const { card, text } = await must("handoff.card", { ref: ref("insurance.policy") });
    assert.equal(card.title, "Acme Mutual home");
    assert.match(text, /^Acme Mutual home\nPolicy in Insurance\. Renews .+\nNumber: HO-1\nAmount: \$1,200\.00\nRenews: /);
  });

  it("belongs to one person, and survives a restart", async () => {
    const { must, as, ref } = await desk(), ben = as("ben");
    const page = await must("handoff.confirm", { ref: ref("lab.page"), step: "to-page", input: {} });
    const tries = [["thread", {}], ["card", {}], ["preview", { step: "to-task" }], ["run", { step: "to-task", input: { projectName: "Mine" } }], ["confirm", { step: "to-page" }]];
    for (const [kind, [name, params]] of Object.keys(KINDS).flatMap((k) => tries.map((t) => [k, t]))) {
      const r = await ben(`handoff.${name}`, { ref: ref(kind), ...params });
      assert.equal(r.ok, false, `${kind} ${name} for someone else: ${JSON.stringify(r)}`);
    }
    assert.deepEqual((await ben("handoff.find", { text: "soil" })).result.found, []);
    const saved = JSON.parse(JSON.stringify(serializeLensState(globalThis._concordSTATE)));
    globalThis._concordSTATE = {}; hydrateLensState(globalThis._concordSTATE, saved);
    const { thread } = await must("handoff.thread", { ref: page.made });
    assert.deepEqual(thread.nodes.map((n) => n.ref), [ref("lab.page"), page.made]);
    await must("handoff.undo", { id: page.undo });
  });
});

describe("Real Estate, Marketing, Crypto and Bounties", () => {
  const events = () => KINDS["calendar.event"].all({ userId: "ana" }).length, tasks = () => KINDS["projects.task"].all({ userId: "ana" }).length;

  it("puts a viewing on the calendar once, whichever app the button is in", async () => {
    const { must, as, ids, ref } = await desk(), before = events(), on = ref("realestate.viewing");
    const took = await must("handoff.confirm", { ref: on, step: "viewing-calendar", input: {} });
    const put = globalThis._concordSTATE.calendarLens.events.get("ana").find((e) => `calendar.event:${e.id}` === took.made);
    assert.equal(new Date(put.start).toLocaleString("en-CA", { timeZone: NOW.tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }), "11:00", "eleven where the home is, wherever the server is");
    assert.equal(events(), before + 1);
    assert.deepEqual(took.thread.nodes.map((n) => n.kind), ["realestate.home", "realestate.viewing", "calendar.event"]);
    assert.equal((await must("realestate.viewing-confirm", { id: ids["realestate.viewing"], tz: NOW.tz })).alreadyBooked, true, "Real Estate knows it is there");
    await as("ana")("handoff.confirm", { ref: on, step: "viewing-calendar", input: {} });
    assert.equal(events(), before + 1, "pressing again adds nothing");
    await must("handoff.undo", { id: took.undo });
    assert.equal(events(), before);
    const { viewings } = await must("realestate.window-list");
    assert.deepEqual([viewings[0].status, viewings[0].calendarEventId], ["requested", null], "and it is still planned");
  });

  it("shows a viewing booked from Real Estate itself, and books it again after it's deleted in Calendar", async () => {
    const { must, ids, ref } = await desk();
    const { viewing } = await must("realestate.viewing-confirm", { id: ids["realestate.viewing"], tz: NOW.tz });
    const read = async () => (await must("handoff.thread", { ref: ref("realestate.viewing") })).thread;
    assert.ok((await read()).nodes.some((n) => n.ref === `calendar.event:${viewing.calendarEventId}`));
    await must("calendar.events-delete", { id: viewing.calendarEventId });
    assert.ok((await read()).steps.some((s) => s.id === "viewing-calendar"), "offered again");
    const again = await must("handoff.confirm", { ref: ref("realestate.viewing"), step: "viewing-calendar", input: {} });
    assert.notEqual(again.made, `calendar.event:${viewing.calendarEventId}`);
  });

  it("sends a commission to Projects and Calendar with the board's own buttons, and takes them back", async () => {
    const { must, ids, ref } = await desk(), on = ref("bounties.commission"), was = [events(), tasks()];
    const mine = async () => (await must("bounties.board-get", { id: ids["bounties.commission"] })).commission;
    const day1 = await must("handoff.confirm", { ref: on, step: "commission-calendar", input: {} }), task = await must("handoff.confirm", { ref: on, step: "commission-task", input: {} });
    assert.deepEqual([events(), tasks()], [was[0] + 1, was[1] + 1]);
    assert.ok((await mine()).inCalendar && (await mine()).task.ref, "the board shows both");
    await must("bounties.board-send-to-projects", { id: ids["bounties.commission"] });
    assert.equal(tasks(), was[1] + 1, "the board's button doesn't make a second");
    await must("handoff.undo", { id: task.undo }); await must("handoff.undo", { id: day1.undo });
    assert.deepEqual([events(), tasks(), (await mine()).inCalendar, (await mine()).task], [...was, false, null]);
  });

  it("keeps other people's commissions out of your work", async () => {
    const { as, ref } = await desk();
    assert.equal((await as("bo")("bounties.board-state")).result.commissions.length, 1, "Bo can see it on the board");
    assert.equal((await as("bo")("handoff.thread", { ref: ref("bounties.commission") })).ok, false);
    assert.deepEqual((await as("bo")("handoff.find", { text: "shop sign" })).result.found, []);
  });

  it("starts a campaign as a draft with nothing in it, and won't undo over pieces already written", async () => {
    const { must, as, ref } = await desk();
    const took = await must("handoff.run", { ref: ref("docs.page"), step: "to-campaign", input: { title: "Shed day", goal: "Show the shed" } }), id = took.made.split(":")[1];
    const { campaigns } = await must("marketing.board-list"), c = campaigns.find((x) => x.id === id);
    assert.deepEqual([c.stage, c.pieces.length, c.goal], ["draft", 0, "Show the shed"]);
    await must("marketing.board-piece-save", { campaignId: id, channel: "other", title: "Come and see", body: "Saturday at ten." });
    const r = await as("ana")("handoff.undo", { id: took.undo });
    assert.equal(r.ok, false); assert.match(r.message, /pieces written|changed/);
  });

  it("never offers to advertise a coin, a policy or a home you're looking at", async () => {
    const { must, ref } = await desk();
    for (const kind of ["crypto.coin", "insurance.policy", "realestate.home", "bounties.commission"]) {
      const { thread } = await must("handoff.thread", { ref: ref(kind) });
      assert.ok(!thread.send.some((s) => s.app === "marketing"), kind);
    }
  });

  it("carries what you wrote down, and no price that would go stale", async () => {
    const { must, ref } = await desk();
    const said = async (kind) => (await must("handoff.card", { ref: ref(kind) })).text;
    const house = await said("realestate.home");
    for (const words of ["4 Mill Lane", "Asking 325,000", "3 bed", "Property tax 2,100 a year", "Damp in the back bedroom"]) assert.ok(house.includes(words), `${words}: ${house}`);
    assert.ok(!house.includes("For:"), "an address isn't a customer"); assert.ok(!house.includes("$"), "no currency was picked, so none is claimed");
    const coin = await said("crypto.coin");
    assert.match(coin, /0\.5 BTC, got .*2025, paid \$12,000\.00, First one/); assert.ok(!/worth/i.test(coin));
    assert.match(await said("realestate.viewing"), /4 Mill Lane[\s\S]*Ask about the roof/);
    assert.match(await said("bounties.commission"), /\[ \] Sketch/);
  });
});

describe("Restaurant", () => {
  it("puts a table on the calendar at the kitchen's own clock time, for as long as it's held, and takes it off again", async () => {
    const { must, ids, ref } = await desk(), on = ref("restaurant.booking");
    const took = await must("handoff.confirm", { ref: on, step: "table-calendar", input: {} }), id = took.made.split(":")[1];
    const event = () => globalThis._concordSTATE.calendarLens.events.get("ana").find((e) => e.id === id);
    const at = (iso) => new Date(iso).toLocaleString("en-CA", { timeZone: NOW.tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    assert.deepEqual([at(event().start), at(event().end)], ["19:00", "20:30"]);
    assert.equal((await must("food.pass-booking-calendar", { bookingId: ids["restaurant.booking"], tz: NOW.tz })).deduped, true);
    await must("handoff.undo", { id: took.undo });
    assert.ok(!event() || event().deletedAt);
    // Booked again, then cancelled: the evening is free in both places.
    const again = await must("food.pass-booking-calendar", { bookingId: ids["restaurant.booking"], tz: NOW.tz });
    await must("food.pass-booking-transition", { bookingId: ids["restaurant.booking"], to: "cancelled" });
    const left = globalThis._concordSTATE.calendarLens.events.get("ana").find((e) => e.id === again.eventId);
    assert.ok(!left || left.deletedAt);
  });

  it("passes an order's cost on only when the kitchen works in dollars", async () => {
    const { must, ref } = await desk(), say = async () => (await must("handoff.card", { ref: ref("restaurant.order") })).text;
    assert.match(await say(), /8 lb Butter/); assert.match(await say(), /\$36\.00/);
    await must("food.pass-settings-save", { currency: "EUR" });
    assert.ok(!(await say()).includes("$"));
  });
});

describe("Events", () => {
  it("goes on the calendar and comes off, and tells other apps how many are coming but never who", async () => {
    const { must, ids, ref } = await desk(), on = ref("events.event"), took = await must("handoff.confirm", { ref: on, step: "event-calendar", input: {} }), kept = () => globalThis._concordSTATE.calendarLens.events.get("ana").find((e) => `calendar.event:${e.id}` === took.made && !e.deletedAt);
    assert.equal(kept().title, "Barn dance"); await must("events.box-event-save", { eventId: ids["events.event"], day: day(21) }); assert.ok(kept().start.startsWith(day(21)) || kept().start.startsWith(day(22))); await must("handoff.undo", { id: took.undo }); assert.ok(!kept());
    const { text } = await must("handoff.card", { ref: on }); assert.match(text, /3 coming/); const { thread } = await must("handoff.thread", { ref: on }); assert.ok(thread.send.some((x) => x.app === "marketing"), "an event can start a campaign"); assert.ok(!/Priya|priya/.test(text));
  });
  it("passes a supplier's cost on only in dollars", async () => {
    const { must, ids, ref } = await desk(), say = async () => (await must("handoff.card", { ref: ref("events.supplier") })).text; assert.match(await say(), /\$420\.00/); await must("events.box-money-set", { eventId: ids["events.event"], currency: "EUR" }); assert.ok(!(await say()).includes("420"));
  });
});

describe("Fitness", () => {
  const kept = (made) => globalThis._concordSTATE.calendarLens.events.get("ana").find((e) => `calendar.event:${e.id}` === made && !e.deletedAt);
  it("puts a planned day on the calendar, moves it when the day moves, and takes it off", async () => {
    const { must, ids, ref } = await desk(), on = ref("fitness.day"), took = await must("handoff.confirm", { ref: on, step: "training-calendar", input: { time: "07:00" } }); assert.equal(kept(took.made).title, "Long run"); const was = Date.parse(kept(took.made).start);
    await must("fitness.floor-plan-day-save", { id: ids["fitness.day"], date: day(12) }); assert.equal(Date.parse(kept(took.made).start) - was, 2 * 86_400_000); await must("handoff.undo", { id: took.undo }); assert.ok(!kept(took.made));
  });
  it("plans sessions with no equipment around a trip, and takes them all out again", async () => {
    const { must, ref } = await desk(), days = () => KINDS["fitness.day"].all({ userId: "ana" }).length, was = days(), took = await must("handoff.confirm", { ref: ref("travel.trip"), step: "trip-training", input: {} }); assert.equal(days(), was + 2);
    assert.ok(took.thread.nodes.some((n) => n.kind === "fitness.day")); await must("handoff.undo", { id: took.undo }); assert.equal(days(), was);
  });
  it("tells other apps what was lifted, never that it hurt or where somebody ran", async () => {
    const { must, ref } = await desk(), lifted = (await must("handoff.card", { ref: ref("fitness.session") })).text, ran = (await must("handoff.card", { ref: ref("fitness.activity") })).text;
    assert.match(lifted, /Barbell Squat: 5 at 100 kg/); assert.ok(!/pain|sore/i.test(lifted)); assert.match(ran, /5 km in 25:00/); assert.ok(!/sore|lat|route/i.test(ran));
  });
});

describe("Travel", () => {
  it("puts a flight on the calendar at the airport's own clock, and takes it off again", async () => {
    const { must, ref } = await desk(), on = ref("travel.booking"), took = await must("handoff.confirm", { ref: on, step: "travel-calendar", input: {} });
    const event = () => globalThis._concordSTATE.calendarLens.events.get("ana").find((e) => `calendar.event:${e.id}` === took.made);
    assert.equal(new Date(event().start).toLocaleString("en-CA", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }), "21:55");
    assert.deepEqual(took.thread.nodes.map((n) => n.kind), ["travel.trip", "travel.booking", "calendar.event"]);
    await must("handoff.undo", { id: took.undo }); assert.ok(!event() || event().deletedAt);
  });
  it("blocks the days of a trip, and passes a fare on only in dollars", async () => {
    const { must, ids, ref } = await desk(), took = await must("handoff.confirm", { ref: ref("travel.trip"), step: "trip-calendar", input: {} });
    const e = globalThis._concordSTATE.calendarLens.events.get("ana").find((x) => `calendar.event:${x.id}` === took.made); assert.deepEqual([e.allDay, e.start, e.end], [true, day(30), day(36)]);
    await must("handoff.undo", { id: took.undo });
    const say = async () => (await must("handoff.card", { ref: ref("travel.booking") })).text; assert.match(await say(), /\$640\.00/); assert.ok(!(await say()).includes("QX7T2M"), "the code stays in Travel");
    await must("travel.trunk-booking-save", { tripId: ids["travel.trip"], id: ids["travel.booking"], currency: "EUR" }); assert.ok(!(await say()).includes("640"));
  });
});

describe("house rules", () => {
  it("reads days and hours, and turns down what it can't check", () => {
    const read = (t) => readRule(t);
    assert.deepEqual(read("Nothing on Sundays"), { days: [0], before: null, after: null });
    assert.deepEqual(read("no work before 9:30 am on weekdays"), { days: [1, 2, 3, 4, 5], before: 570, after: null });
    assert.deepEqual(read("Don't book me after 6 p.m."), { days: [], before: null, after: 1080 });
    assert.deepEqual(read("Keep Saturday mornings free, nothing after noon"), { days: [6], before: null, after: 720 });
    for (const no of ["Be nice", "I love Sundays", "Never use Accounting", "Nothing on Sundays except church", "Nothing before 45 am", ""]) assert.equal(read(no), null, no);
  });

  it("holds an agent to them everywhere it can book, and only warns the person", async () => {
    const { must, kay, ctx, ref } = await desk();
    await must("handoff.rule-add", { text: "Nothing on Sundays" });
    const { rules } = await must("handoff.rule-add", { text: "Nothing after 6 PM" });
    const sunday = (() => { for (let i = 1; ; i++) if (new Date(`${day(i)}T00:00:00Z`).getUTCDay() === 0) return day(i); })(), monday = new Date(Date.parse(sunday) + 86_400_000).toISOString().slice(0, 10);
    const book = (over) => ({ ref: ref("projects.task"), step: "to-calendar", input: { date: sunday, hour: "9", ...over } });
    assert.equal((await must("handoff.preview", book())).rule, "Nothing on Sundays");
    assert.equal((await must("handoff.preview", book({ hour: "all" }))).rule, "Nothing on Sundays");
    assert.equal((await must("handoff.preview", book({ date: monday, hour: "17", hours: 2 }))).rule, "Nothing after 6 PM");
    assert.equal((await must("handoff.preview", book({ date: monday, hour: "16", hours: 2 }))).rule, null, "ending on the hour is fine");
    const events = () => globalThis._concordSTATE.calendarLens.events.get("ana").filter((e) => !e.deletedAt).length, had = events();
    const no = await kay("run", book());
    assert.equal(no.ok, false);
    assert.match(JSON.stringify(no), /house_rule|Nothing on Sundays/);
    // Going straight to the calendar is no way round it.
    const direct = await executeToolCall(ctx("ana"), async () => ({ ok: false }), actions, { tool: "run_lens_action", params: { domain: "calendar", action: "events-create", approval: true, params: { title: "x", start: `${sunday}T15:00:00.000Z`, tz: NOW.tz } } });
    assert.match(JSON.stringify(direct), /Nothing on Sundays/);
    assert.equal(events(), had, "nothing was booked");
    assert.equal((await kay("rule-remove", { id: rules[0].id })).ok, false, "and it can't take the rule off");
    await must("handoff.confirm", book());
    assert.equal(events(), had + 1, "the person can book over their own rule");
    const saved = JSON.parse(JSON.stringify(serializeLensState(globalThis._concordSTATE)));
    globalThis._concordSTATE = {}; hydrateLensState(globalThis._concordSTATE, saved);
    assert.equal((await must("handoff.rules")).rules.length, 2, "they last through a restart");
    assert.equal((await must("handoff.rule-remove", { id: rules[0].id })).rules.length, 1);
  });
});

describe("reaching out about work", () => {
  it("brings up what was left, once a week, and not after a bad talk", async () => {
    const { db, must, ref } = await desk();
    assert.equal(pendingWork(db, "ana"), null, "nothing is wrong, so nothing is said");
    const later = Date.now() + 7 * 86_400_000;
    assert.match(pendingWork(db, "ana", { now: later }).message, /^"Replace water heater" was booked for .+ and isn't marked done\. Did it happen\?$/);
    assert.equal(pendingWork(db, "ana", { now: later, valence: -0.6 }), null);
    pendingWork(db, "ana", { now: later }).noted();
    assert.equal(pendingWork(db, "ana", { now: later + 86_400_000 }), null, "said once is enough for a week");
    assert.ok(pendingWork(db, "ana", { now: later + 8 * 86_400_000 }));
    await must("handoff.confirm", { ref: ref("trades.job"), step: "finish-job" });
    assert.match(pendingWork(db, "ana", { now: later + 9 * 86_400_000 })?.message || "", /finished and hasn't been billed/);
    assert.equal(pendingWork(db, "ben", { now: later }), null, "and never someone else's");
  });
});
