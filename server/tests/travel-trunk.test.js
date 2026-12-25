// Travel, the Steamer Trunk: what the server saves, works out, shares and refuses.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerTravelActions from "../domains/travel.js";
import registerCalendar from "../domains/calendar.js";
import { settle } from "../lib/travel/trunk.js";

const ACTIONS = new Map();
const put = (domain, name, fn) => ACTIONS.set(`${domain}.${name}`, fn);
const A = { actor: { userId: "ana" } }, B = { actor: { userId: "ben" } }, today = "2027-02-01", tz = "America/New_York";
const call = (name, params = {}, ctx = A) => ACTIONS.get(`travel.${name}`)(ctx, { id: null, data: {}, meta: {} }, { today, tz, ...params });
const must = async (name, params, ctx) => { const r = await call(name, params, ctx); assert.equal(r.ok, true, `${name}: ${r.error}`); return r.result; };
const refused = async (name, params, why, ctx) => { const r = await call(name, params, ctx); assert.equal(r.ok, false, `${name} should be refused`); assert.match(r.error, why); };
before(() => { registerTravelActions(put); registerCalendar(put); });
beforeEach(() => { globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => {}; globalThis.__concordLensActions = ACTIONS; });

const newTrip = async (extra, ctx) => (await must("trunk-trip-save", { name: "Lisbon", destination: "Lisbon", startDate: "2027-05-10", endDate: "2027-05-14", travelers: 2, ...extra }, ctx)).trip;
const board = (tripId) => must("trunk-board", { tripId });
const OUT = { type: "flight", from: "EWR", to: "LIS", number: "TP 210", date: "2027-05-10", time: "21:55", endTime: "09:50", confirmationCode: "QX7T2M" };

describe("a trunk", () => {
  it("keeps each person's trips to themselves, and refuses dates that can't be", async () => {
    const t = await newTrip(); assert.equal(t.durationDays, 5);
    await refused("trunk-trip-save", { destination: "Rome", startDate: "2027-05-14", endDate: "2027-05-10" }, /before you leave/);
    await refused("trunk-trip-save", { destination: "7", startDate: "2027-05-10", endDate: "2027-05-11" }, /Where are you going/);
    assert.equal((await must("trunk-board", {}, B)).trips.length, 0);
    await must("trunk-trip-save", { id: t.id, currency: "EUR" }); assert.equal((await newTrip({ name: "Next one", currency: "" })).currency, "EUR", "the next trip counts money the same way");
    await refused("trunk-booking-save", { tripId: t.id, ...OUT }, /not found/, B);
  });
  it("puts a label on only when a booking with its code is saved", async () => {
    const t = await newTrip();
    await refused("trunk-booking-save", { tripId: t.id, ...OUT, to: "EWR" }, /same place/);
    await refused("trunk-booking-save", { tripId: t.id, ...OUT, confirmationCode: "", status: "confirmed" }, /confirmation code/);
    assert.equal((await board(t.id)).bookings.length, 0, "a refused booking leaves nothing behind");
    const hotel = await must("trunk-booking-save", { tripId: t.id, type: "hotel", provider: "Casa", date: "2027-05-11", endDate: "2027-05-14" });
    assert.equal(hotel.labelPasted, false);
    const flight = await must("trunk-booking-save", { tripId: t.id, ...OUT, cardNumber: "4242" });
    assert.equal(flight.labelPasted, true); assert.ok(!JSON.stringify(globalThis._concordSTATE.travelLens.bookings.get(t.id)).includes("4242"), "a card number is never kept");
    await refused("trunk-booking-save", { tripId: t.id, ...OUT }, /already on this trunk/);
    assert.equal((await must("trunk-booking-save", { tripId: t.id, id: hotel.booking.id, confirmationCode: "H1" })).labelPasted, true, "the same booking changes, it isn't added twice");
    assert.equal((await board(t.id)).bookings.length, 2);
  });
  it("reads times where they happen", async () => {
    const t = await newTrip(), { booking: b } = await must("trunk-booking-save", { tripId: t.id, ...OUT });
    assert.deepEqual([b.endDate, b.minutes, b.title, b.startTz, b.endTz], ["2027-05-11", 415, "Newark to Lisbon", "America/New_York", "Europe/Lisbon"]);
    assert.ok(b.km > 5300 && b.km < 5600, String(b.km));
    const days = (await board(t.id)).days;
    assert.deepEqual([days[0].events[0].text, days[0].bed.type, days[1].events[0].text, days[1].events[0].time], ["Fly Newark to Lisbon", "flight", "Arrive Lisbon", "09:50"]);
  });
  it("stretches a trip by a day for a flight that needs it, and says so", async () => {
    const t = await newTrip(), r = await must("trunk-booking-save", { tripId: t.id, ...OUT, date: "2027-05-09" });
    assert.match(r.note, /now runs May 9 to May 14/); assert.equal((await board(t.id)).trip.startDate, "2027-05-09");
  });
  it("keeps older trips and bookings as they were, without a booking's old copy showing twice", async () => {
    const old = (await must("trip-create", { name: "Porto", destination: "Porto", startDate: "2027-06-01", endDate: "2027-06-03" })).trip;
    await must("booking-import", { tripId: old.id, emailText: "Hotel reservation. Confirmation: OLD123. Check-in 2027-06-01. Total $200" });
    await must("itinerary-add", { tripId: old.id, title: "Wine cellars", day: "2027-06-02" });
    const b = await board(old.id); assert.equal(b.bookings[0].labelPasted, true);
    assert.deepEqual(b.days.map((d) => d.events.length), [1, 1, 0]);
  });
});

describe("what doesn't add up", () => {
  const ids = async (t) => (await board(t.id)).checks.map((c) => c.id.split(":")[0]);
  it("finds the night with no bed, and stops once there is one", async () => {
    const t = await newTrip(); assert.deepEqual(await ids(t), [], "an empty trip isn't nagged");
    await must("trunk-booking-save", { tripId: t.id, ...OUT });
    await must("trunk-booking-save", { tripId: t.id, type: "hotel", provider: "Casa", date: "2027-05-11", endDate: "2027-05-13", confirmationCode: "H1" });
    const bed = (await board(t.id)).checks.find((c) => c.id.startsWith("bed")); assert.match(bed.text, /night of Thu, May 13/);
    await must("trunk-booking-save", { tripId: t.id, type: "hotel", provider: "Quinta", date: "2027-05-13", endDate: "2027-05-14", confirmationCode: "H2" });
    assert.ok(!(await ids(t)).includes("bed"));
  });
  it("finds a change too short to make, a clash, and two cities with nothing between", async () => {
    const t = await newTrip({ endDate: "2027-05-20" }), fly = (x) => must("trunk-booking-save", { tripId: t.id, type: "flight", confirmationCode: "X1", ...x });
    await fly({ from: "EWR", to: "MAD", date: "2027-05-10", time: "19:00", endTime: "08:30" });
    const next = await fly({ from: "MAD", to: "LIS", date: "2027-05-11", time: "09:10", endTime: "09:30" });
    let c = (await board(t.id)).checks; assert.match(c.find((x) => x.id.startsWith("tight")).text, /Only 40 min to change planes in Madrid/);
    await fly({ id: next.booking.id, time: "08:00", endTime: "08:20" });
    c = (await board(t.id)).checks; assert.match(c.find((x) => x.id.startsWith("clash")).text, /leaves 30 min before/);
    await fly({ from: "OPO", to: "EWR", date: "2027-05-20", time: "12:00", endTime: "15:00" });
    c = (await board(t.id)).checks; assert.match(c.find((x) => x.id.startsWith("gap")).text, /land in Lisbon but fly out of Porto/);
    await must("trunk-booking-save", { tripId: t.id, type: "rail", from: "Lisbon", to: "Porto", date: "2027-05-15", confirmationCode: "R1" });
    assert.ok(!(await ids(t)).includes("gap"));
  });
  it("reads a passport's date against the trip", async () => {
    const t = await newTrip(); await must("trunk-booking-save", { tripId: t.id, ...OUT });
    assert.ok((await ids(t)).includes("passport"));
    const { paper } = await must("trunk-paper-save", { tripId: t.id, title: "Passport", kind: "passport", number: "X1234567", expiryDate: "2027-05-12", everyTrip: true });
    assert.ok((await ids(t)).includes("expired"));
    await must("trunk-paper-save", { tripId: t.id, id: paper.id, expiryDate: "2027-09-01" }); assert.ok((await ids(t)).includes("six"));
    await must("trunk-paper-save", { tripId: t.id, id: paper.id, expiryDate: "2030-09-01" }); assert.ok(!(await ids(t)).some((x) => ["expired", "six", "passport"].includes(x)));
    const all = JSON.stringify([await board(t.id), await must("trunk-export", { tripId: t.id }), await must("trunk-export", { tripId: t.id, format: "page" })]);
    assert.ok(!all.includes("X1234567")); assert.ok(all.includes("•••4567"));
  });
  it("says what's next while you're away, by the clock where you are", async () => {
    const now = new Date(), day = (n) => new Date(now.getTime() + n * 86_400_000).toISOString().slice(0, 10), t = await newTrip({ startDate: day(-1), endDate: day(3) });
    await must("trunk-booking-save", { tripId: t.id, type: "activity", provider: "Boat tour", date: day(2), time: "10:00" });
    await must("trunk-day-add", { tripId: t.id, title: "Yesterday's lunch", day: day(-1), time: "12:00" });
    assert.equal((await must("trunk-board", { tripId: t.id, today: day(0) })).next.text, "Boat tour");
  });
});

describe("days, packing, people and money", () => {
  it("keeps plans inside the trip", async () => {
    const t = await newTrip(); await refused("trunk-day-add", { tripId: t.id, title: "Too early", day: "2027-05-01" }, /outside the trip/);
    const { item } = await must("trunk-day-add", { tripId: t.id, title: "Tram 28", day: "2027-05-12", time: "09:00", place: { label: "Graça", lat: 38.72, lng: -9.13 } });
    await must("trunk-day-add", { tripId: t.id, id: item.id, time: "10:30" });
    const e = (await board(t.id)).days[2].events; assert.deepEqual([e.length, e[0].time, e[0].place.label], [1, "10:30", "Graça"]);
    await must("trunk-day-delete", { tripId: t.id, id: item.id }); assert.equal((await board(t.id)).days[2].events.length, 0);
  });
  it("suggests what this trip calls for and adds nothing by itself", async () => {
    const t = await newTrip(); await must("trunk-booking-save", { tripId: t.id, ...OUT }); await must("trunk-booking-save", { tripId: t.id, type: "car", provider: "Hire", date: "2027-05-11", endDate: "2027-05-14", confirmationCode: "C1" });
    const b = await board(t.id); assert.equal(b.pack.total, 0); assert.ok(["Passport", "Driving licence"].every((x) => b.ideas.some((i) => i.item === x)));
    await must("trunk-pack-add", { tripId: t.id, items: ["Passport", "passport", "Shoes"] }); await refused("trunk-pack-add", { tripId: t.id, item: "shoes" }, /already on the list/);
    assert.ok(!(await board(t.id)).ideas.some((i) => i.item === "Passport"));
  });
  it("counts each currency by itself, and says when a cost is unknown", async () => {
    const t = await newTrip({ currency: "EUR" });
    await must("trunk-budget-set", { tripId: t.id, categories: { travel: 500, lodging: 600 } });
    await must("trunk-booking-save", { tripId: t.id, ...OUT, cost: 420, currency: "USD" });
    await must("trunk-booking-save", { tripId: t.id, type: "hotel", provider: "Casa", date: "2027-05-11", endDate: "2027-05-14", cost: 300 });
    await must("trunk-booking-save", { tripId: t.id, type: "activity", provider: "Fado", date: "2027-05-12" });
    const m = (await board(t.id)).money; assert.deepEqual([m.currency, m.plannedTotal, m.spentTotal, m.others, m.unpriced], ["EUR", 1100, 300, [{ currency: "USD", total: 420 }], 1]);
    await refused("trunk-spend-add", { tripId: t.id, what: "Lunch", amount: -4 }, /How much/); await refused("trunk-spend-add", { tripId: t.id, what: "Lunch", amount: 4, paidBy: "Zed" }, /isn't on this trip/);
  });
  it("works out who owes whom to the cent", async () => {
    const people = ["You", "Ana", "Ben"];
    assert.deepEqual(settle([{ amount: 100, currency: "EUR", paidBy: "You" }], people)[0].pays.map((p) => [p.from, p.to, p.amount]), [["Ana", "You", 33.33], ["Ben", "You", 33.33]]);
    assert.deepEqual(settle([{ amount: 30, currency: "EUR", paidBy: "You" }, { amount: 30, currency: "EUR", paidBy: "Ana" }, { amount: 30, currency: "EUR", paidBy: "Ben" }], people)[0].pays, []);
    for (let i = 0; i < 200; i++) {
      const spends = Array.from({ length: 6 }, (_, k) => ({ amount: ((i * 37 + k * 911) % 9999) / 100 + 0.01, currency: "EUR", paidBy: people[(i + k) % 3], split: k % 2 ? people : people.slice(0, 2) })), net = Object.fromEntries(people.map((p) => [p, 0]));
      const [{ pays }] = settle(spends, people); for (const p of pays) { net[p.from] += Math.round(p.amount * 100); net[p.to] -= Math.round(p.amount * 100); }
      assert.equal(Object.values(net).reduce((a, b) => a + b, 0), 0); assert.ok(pays.length <= 2);
    }
    const t = await newTrip(), { companion } = await must("trunk-companion-save", { tripId: t.id, name: "Ana" }); await must("trunk-spend-add", { tripId: t.id, what: "Taxi", amount: 20, currency: "EUR", paidBy: "Ana" });
    assert.deepEqual((await board(t.id)).money.settle[0].pays, [{ from: "You", to: "Ana", amount: 10 }]);
    await refused("trunk-companion-delete", { tripId: t.id, id: companion.id }, /shared costs/);
  });
});

describe("sharing and carrying", () => {
  it("shares where and when, never codes, costs, seats, papers or notes, and stops when told", async () => {
    const t = await newTrip(); await must("trunk-booking-save", { tripId: t.id, ...OUT, seat: "14A", cost: 777, note: "Aisle for my knee" });
    await must("trunk-paper-save", { tripId: t.id, title: "Passport", kind: "passport", number: "X1234567" }); await must("trunk-note-save", { tripId: t.id, title: "Door", body: "Key is under the pot" });
    const { pageId } = await must("trunk-share", { tripId: t.id });
    const page = await must("trunk-page", { pageId }, { actor: null }); assert.equal(page.flights[0].from.code, "EWR");
    const said = JSON.stringify(page); for (const secret of ["QX7T2M", "14A", "777", "knee", "4567", "under the pot", "ana"]) assert.ok(!said.includes(secret), secret);
    await must("trunk-share", { tripId: t.id, on: false }); await refused("trunk-page", { pageId }, /isn't shared/); await refused("trunk-page", { pageId: "" }, /isn't shared/);
  });
  it("puts a flight on the calendar at each airport's own clock, once, and takes it off when it changes", async () => {
    const t = await newTrip(), { booking } = await must("trunk-booking-save", { tripId: t.id, ...OUT }), events = () => (globalThis._concordSTATE.calendarLens.events.get("ana") || []).filter((e) => !e.deletedAt);
    const r = await must("trunk-booking-calendar", { tripId: t.id, id: booking.id }); assert.equal((await must("trunk-booking-calendar", { tripId: t.id, id: booking.id })).eventId, r.eventId);
    assert.deepEqual([events().length, events()[0].start, events()[0].end], [1, "2027-05-11T01:55:00.000Z", "2027-05-11T08:50:00.000Z"]);
    assert.match((await must("trunk-booking-save", { tripId: t.id, id: booking.id, time: "22:30" })).note, /came off your calendar/); assert.equal(events().length, 0);
    await must("trunk-calendar", { tripId: t.id }); assert.deepEqual([events()[0].start, events()[0].end], ["2027-05-10", "2027-05-15"]);
    await must("trunk-trip-delete", { tripId: t.id }); assert.equal(events().length, 0);
  });
  it("writes a calendar file and a page that read back", async () => {
    const t = await newTrip({ name: "Lisbon <b>" }); await must("trunk-booking-save", { tripId: t.id, ...OUT });
    const ics = await must("trunk-export", { tripId: t.id, format: "ics" }); assert.ok(ics.content.split("\r\n").every((l) => Buffer.byteLength(l) <= 75));
    const back = await must("trunk-read", { tripId: t.id, text: ics.content }); assert.deepEqual([back.bookings[0].date, back.bookings[0].confirmationCode], ["2027-05-11", "QX7T2M"]);
    const page = (await must("trunk-export", { tripId: t.id, format: "page" })).content; assert.ok(page.includes("Lisbon &lt;b&gt;") && page.includes("QX7T2M") && !/src=|href=/.test(page), "it opens with no signal");
    const imp = await must("trunk-import", { tripId: t.id, rows: [{ type: "rail", from: "Lisbon", to: "Porto", date: "2027-05-12", confirmationCode: "R1" }, { type: "rail", from: "Lisbon", to: "Porto", date: "2027-05-12", confirmationCode: "R1" }, { type: "flight", date: "nope" }] });
    assert.deepEqual([imp.imported, imp.deduped, imp.rejected.length], [1, 1, 1]);
  });
  it("deletes a trip with everything kept for it, and leaves the passport", async () => {
    const t = await newTrip(); await must("trunk-paper-save", { tripId: t.id, title: "Passport", kind: "passport", everyTrip: true });
    const visa = await must("trunk-paper-save", { tripId: t.id, title: "Visa", kind: "visa" }); await must("travel-doc-attachment-upload", { docId: visa.paper.id, fileName: "visa.pdf", data: "aGVsbG8=" });
    assert.equal((await board(t.id)).papers.find((p) => p.kind === "visa").files.length, 1);
    await must("trunk-trip-delete", { tripId: t.id }); const s = globalThis._concordSTATE.travelLens;
    assert.deepEqual([s.trips.get("ana").length, s.travelDocs.get("ana").map((p) => p.kind), s.travelDocAttachments.get("ana").length], [0, ["passport"], 0]);
  });
});

describe("planning it together", () => {
  const link = async (t) => (await must("trunk-invite", { tripId: t.id, name: "Ana" })).inviteId;
  it("lets in only someone with the link, reads names from where each of them stands, and squares the same bill", async () => {
    const t = await newTrip({ currency: "EUR" }); await must("trunk-companion-save", { tripId: t.id, name: "Ben" });
    assert.equal((await must("trunk-board", { tripId: t.id }, B)).trip, null);
    await refused("trunk-invite", { tripId: t.id }, /your name/); const inviteId = await link(t);
    assert.deepEqual(await must("trunk-peek", { inviteId }, { actor: null }), { from: "Ana", name: "Lisbon", destination: "Lisbon", startDate: "2027-05-10", endDate: "2027-05-14" });
    await refused("trunk-join", { inviteId: "nope", name: "Zed" }, /closed/, { actor: { userId: "zed" } }); await refused("trunk-join", { inviteId, name: "Ana" }, /already a Ana/, B);
    await must("trunk-join", { inviteId, name: "ben" }, B); assert.match((await must("trunk-join", { inviteId, name: "Ben" }, B)).note, /already on/);
    await must("trunk-spend-add", { tripId: t.id, what: "Taxi", amount: 20, paidBy: "You" }, B); await must("trunk-booking-save", { tripId: t.id, ...OUT }, B);
    const mine = await board(t.id), his = await must("trunk-board", { tripId: t.id }, B);
    assert.deepEqual([mine.people, his.people, his.from, his.trips[0].from], [["You", "Ben"], ["You", "Ana"], "Ana", "Ana"]);
    assert.deepEqual([mine.money.settle[0].pays, his.money.settle[0].pays], [[{ from: "You", to: "Ben", amount: 10 }], [{ from: "Ana", to: "You", amount: 10 }]]);
    assert.equal(mine.bookings.length, 1); assert.equal(mine.companions.length, 1, "Ben was already on the list, so he isn't added twice");
  });
  it("keeps each person's papers, numbers and calendar their own", async () => {
    const t = await newTrip(); await must("trunk-join", { inviteId: await link(t), name: "Ben" }, B);
    const { paper } = await must("trunk-paper-save", { tripId: t.id, title: "Passport", kind: "passport", number: "X1234567", everyTrip: true }); await must("trunk-membership-save", { program: "Miles", number: "M998877" });
    const his = await must("trunk-board", { tripId: t.id }, B); assert.deepEqual([his.papers.length, his.memberships.length], [0, 0]); await refused("trunk-number", { id: paper.id }, /No number/, B);
    assert.equal((await must("trunk-number", { id: paper.id })).number, "X1234567"); assert.equal((await board(t.id)).memberships[0].number, "•••8877");
    const { booking } = await must("trunk-booking-save", { tripId: t.id, ...OUT }); const events = (u) => (globalThis._concordSTATE.calendarLens.events.get(u) || []).filter((e) => !e.deletedAt).length;
    await must("trunk-booking-calendar", { tripId: t.id, id: booking.id }); await must("trunk-booking-calendar", { tripId: t.id, id: booking.id }, B); assert.deepEqual([events("ana"), events("ben")], [1, 1]);
    await must("trunk-booking-save", { tripId: t.id, id: booking.id, time: "20:00" }, B); assert.deepEqual([events("ana"), events("ben")], [0, 0], "a changed flight leaves nobody with the old time");
  });
  it("leaves the trip itself to its owner, and lets people go", async () => {
    const t = await newTrip(); await must("trunk-join", { inviteId: await link(t), name: "Ben" }, B);
    for (const x of ["trunk-trip-delete", "trunk-share", "trunk-invite"]) await refused(x, { tripId: t.id, name: "Ben" }, /whose trip it is/, B);
    await must("trunk-leave", { tripId: t.id }, B); assert.equal((await must("trunk-board", { tripId: t.id }, B)).trip, null); await refused("trunk-day-add", { tripId: t.id, title: "Sneak in" }, /not found/, B);
    await must("trunk-join", { inviteId: t.inviteId || await link(t), name: "Ben" }, B); await must("trunk-companion-delete", { tripId: t.id, id: (await board(t.id)).companions[0].id });
    assert.equal((await must("trunk-board", {}, B)).trips.length, 0); const old = await link(t); await must("trunk-invite", { tripId: t.id, on: false }); await refused("trunk-peek", { inviteId: old }, /closed/);
  });
  it("lets a viewer look and not touch", async () => {
    const t = await newTrip(); await must("trip-share", { tripId: t.id, collaborator: "ben", role: "viewer" }); assert.equal((await must("trunk-board", { tripId: t.id }, B)).role, "viewer");
    await refused("trunk-booking-save", { tripId: t.id, ...OUT }, /look at this trip/, B); await refused("trunk-trip-save", { id: t.id, name: "Mine" }, /not found/, B);
  });
});

describe("the sample", () => {
  const sample = (steps = []) => ACTIONS.get("travel.trunk-sample")({ actor: null }, null, { steps });
  it("has something to find, can be worked, and saves nothing", async () => {
    const r = await sample(); assert.equal(r.ok, true, r.error); const b = r.result.board, found = b.checks.map((c) => c.id.split(":")[0]);
    assert.ok(["bed", "code", "six"].every((k) => found.includes(k)), found.join()); assert.equal(b.bookings.filter((x) => x.labelPasted).length, 4);
    const hotel = b.bookings.find((x) => !x.labelPasted), next = await sample([{ action: "trunk-booking-save", input: { tripId: b.trip.id, id: hotel.id, confirmationCode: "CAM-88" } }]);
    assert.equal(next.result.board.bookings.filter((x) => x.labelPasted).length, 5); assert.equal(globalThis._concordSTATE.travelLens, undefined);
  });
  it("takes a spreadsheet, like a real trunk", async () => {
    const b = (await sample()).result.board, r = await sample([{ action: "trunk-import", input: { tripId: b.trip.id, rows: [{ type: "hotel", provider: "Casa Azul", date: b.trip.startDate, confirmationCode: "AZ1" }] } }]);
    assert.equal(r.ok, true, r.error); assert.equal(r.result.board.bookings.length, b.bookings.length + 1);
  });
  it("won't share, search the map or add to a calendar", async () => { for (const action of ["trunk-share", "trunk-find-place", "trunk-calendar", "trip-create"]) assert.match((await sample([{ action, input: {} }])).error, /free account/); assert.match((await sample(Array(61).fill({}))).error, /as far as the sample goes/); });
});
