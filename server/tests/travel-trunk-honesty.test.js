import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerTravelActions from "../domains/travel.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`travel.${name}`);
  assert.ok(fn, `travel.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}
before(() => { registerTravelActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  delete globalThis.__concordLensActions;
});
const A = { actor: { userId: "trav_a" }, userId: "trav_a" };
const B = { actor: { userId: "trav_b" }, userId: "trav_b" };

function trip(ctx = A, extra = {}) {
  const r = call("trunk-trip-save", ctx, {
    name: "TEST Lisbon", destination: "Lisbon", startDate: "2027-05-10", endDate: "2027-05-14", travelers: 2, ...extra,
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.result.trip;
}

describe("travel trunk honesty", () => {
  it("trip dates validated, duration derived, cross-user isolation", () => {
    const t = trip();
    assert.equal(t.durationDays, 5);
    assert.equal(call("trunk-trip-save", A, { name: "X", destination: "Y", startDate: "2027-05-14", endDate: "2027-05-10" }).ok, false);
    assert.equal(call("trunk-board", B, {}).result.trips.length, 0);
    assert.equal(call("trunk-booking-save", B, { tripId: t.id, type: "flight", from: "JFK", to: "LIS", date: "2027-05-10" }).ok, false);
  });

  it("booking label pastes only on confirmed save; direction must agree; failed save pastes nothing", () => {
    const t = trip();
    const bad = call("trunk-booking-save", A, { tripId: t.id, type: "flight", from: "LIS", to: "LIS", date: "2027-05-10", status: "confirmed", confirmationCode: "ABC" });
    assert.equal(bad.ok, false);
    let board = call("trunk-board", A, { tripId: t.id }).result;
    assert.equal(board.labels.length, 0);
    const pending = call("trunk-booking-save", A, { tripId: t.id, type: "hotel", provider: "TEST Hotel", date: "2027-05-10", status: "needs-confirmation" });
    assert.equal(pending.ok, true, JSON.stringify(pending));
    assert.equal(pending.result.labelPasted, false);
    const noCode = call("trunk-booking-save", A, { tripId: t.id, type: "flight", from: "JFK", to: "LIS", date: "2027-05-10", status: "confirmed" });
    assert.equal(noCode.ok, false);
    assert.match(noCode.error, /confirmation code/);
    const flight = call("trunk-booking-save", A, {
      tripId: t.id, type: "flight", from: "JFK", to: "LIS", date: "2027-05-10", time: "21:30",
      status: "confirmed", confirmationCode: "TEST123", provider: "TEST Air", cost: 420, cardNumber: "4242",
    });
    assert.equal(flight.result.labelPasted, true);
    assert.equal("cardNumber" in flight.result.booking, false);
    board = call("trunk-board", A, { tripId: t.id }).result;
    assert.equal(board.labels.length, 1);
    assert.equal(board.aggregate.needingConfirmation, 1);
    assert.equal(board.aggregate.bookings, 2);
    // one booking one state: confirming the hotel moves it, no duplicate
    const confirm = call("trunk-booking-save", A, { id: pending.result.booking.id, tripId: t.id, type: "hotel", provider: "TEST Hotel", date: "2027-05-10", status: "confirmed", confirmationCode: "HTL9" });
    assert.equal(confirm.result.labelPasted, true);
    board = call("trunk-board", A, { tripId: t.id }).result;
    assert.equal(board.labels.length, 2);
    assert.equal(board.aggregate.needingConfirmation, 0);
    assert.equal(board.bookings.length, 2);
  });

  it("days: itinerary pins match day numbers, outside-trip dates flagged", () => {
    const t = trip();
    call("trunk-day-add", A, { tripId: t.id, title: "Land and check in", day: "2027-05-10", time: "11:00", location: "Lisbon" });
    call("trunk-day-add", A, { tripId: t.id, title: "Tram to Alfama", day: "2027-05-12", time: "09:00" });
    const outside = call("trunk-day-add", A, { tripId: t.id, title: "Too early", day: "2027-05-01" });
    assert.equal(outside.ok, false);
    const board = call("trunk-board", A, { tripId: t.id }).result;
    assert.equal(board.days.length, 5);
    assert.equal(board.days[0].pin, 1);
    assert.equal(board.days[2].pin, 3);
    assert.equal(board.days[0].items[0].title, "Land and check in");
    assert.equal(board.days[1].items.length, 0);
  });

  it("papers: numbers masked, expiry derived, missing named from records", () => {
    const t = trip();
    const doc = call("trunk-paper-save", A, { tripId: t.id, title: "Passport", kind: "passport", number: "X1234567", expiryDate: "2027-01-01" });
    assert.equal(doc.ok, true, JSON.stringify(doc));
    assert.equal(doc.result.paper.numberMasked, "•••4567");
    assert.equal("number" in doc.result.paper, false);
    const board = call("trunk-board", A, { tripId: t.id, today: "2026-12-24" }).result;
    assert.equal(board.papers[0].expiryStatus, "expiring-soon");
    assert.ok(board.papersMissing.some((m) => /insurance/i.test(m)));
    assert.ok(!board.papersMissing.some((m) => /passport/i.test(m)));
    const exp = call("trunk-export", A, { tripId: t.id });
    assert.equal(JSON.stringify(exp.result.content).includes("X1234567"), false);
  });

  it("pack: checklist counts reconcile, suggestions are not auto-added", () => {
    const t = trip();
    const board0 = call("trunk-board", A, { tripId: t.id }).result;
    assert.equal(board0.pack.total, 0);
    assert.ok(board0.packSuggestions.length > 0);
    const item = call("trunk-pack-add", A, { tripId: t.id, item: "Passport", category: "papers" }).result.item;
    call("trunk-pack-add", A, { tripId: t.id, item: "Charger", category: "tech" });
    call("trunk-pack-toggle", A, { tripId: t.id, id: item.id, done: true });
    const board = call("trunk-board", A, { tripId: t.id }).result;
    assert.equal(board.pack.total, 2);
    assert.equal(board.pack.done, 1);
  });

  it("budget: planned vs recorded booked, currency operator-set, unknown cost not zero-filled silently", () => {
    const t = trip();
    let board = call("trunk-board", A, { tripId: t.id }).result;
    assert.equal(board.budget.currency, null);
    call("trunk-settings-save", A, { currency: "USD" });
    assert.equal(call("trunk-settings-save", A, { currency: "dollars" }).ok, false);
    call("trunk-budget-set", A, { tripId: t.id, categories: { flights: 500, hotel: 600 } });
    call("trunk-booking-save", A, { tripId: t.id, type: "flight", from: "JFK", to: "LIS", date: "2027-05-10", status: "confirmed", confirmationCode: "A1", cost: 420 });
    call("trunk-booking-save", A, { tripId: t.id, type: "hotel", date: "2027-05-10", status: "needs-confirmation" });
    board = call("trunk-board", A, { tripId: t.id }).result;
    assert.equal(board.budget.planned, 1100);
    assert.equal(board.budget.recordedBooked, 420);
    assert.equal(board.budget.remaining, 680);
    assert.equal(board.budget.bookingsWithoutCost, 1);
    assert.match(board.budget.basis, /recorded.*not.*price|never sells/i);
  });

  it("know-before-you-go: facts need source+date; companions aggregate only real groups", () => {
    const t = trip();
    assert.equal(call("trunk-note-save", A, { tripId: t.id, title: "Visa", body: "No visa needed" }).ok, false);
    const note = call("trunk-note-save", A, { tripId: t.id, title: "Entry", body: "Check passport validity", source: "operator checked official guidance", sourceDate: "2026-12-20" });
    assert.equal(note.ok, true, JSON.stringify(note));
    call("trunk-companion-save", A, { tripId: t.id, name: "TEST Ana", role: "partner" });
    call("trunk-companion-save", A, { tripId: t.id, name: "TEST Ben", role: "friend" });
    const board = call("trunk-board", A, { tripId: t.id }).result;
    assert.deepEqual(board.companionsByRole, { partner: 1, friend: 1 });
    assert.equal(board.notes[0].sourceDate, "2026-12-20");
  });

  it("calendar transfer deduped; absent dispatch honest; export/import dedupe", async () => {
    const t = trip();
    const absent = await call("trunk-calendar", A, { tripId: t.id });
    assert.equal(absent.result.calendarConfirmed, false);
    assert.match(absent.result.note, /record only/);
    let calls = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create", () => { calls++; return { ok: true, result: { event: { id: "evT" } } }; }]]);
    const ok1 = await call("trunk-calendar", A, { tripId: t.id });
    assert.equal(ok1.result.calendarConfirmed, true);
    const ok2 = await call("trunk-calendar", A, { tripId: t.id });
    assert.equal(ok2.result.deduped, true);
    assert.equal(calls, 1);
    const imp = call("trunk-import", A, { tripId: t.id, rows: [
      { type: "rail", from: "Lisbon", to: "Porto", date: "2027-05-12", status: "confirmed", confirmationCode: "R1" },
      { type: "rail", from: "Lisbon", to: "Porto", date: "2027-05-12", status: "confirmed", confirmationCode: "R1" },
      { type: "flight", from: "X", to: "X", date: "nope" },
    ] });
    assert.equal(imp.result.imported, 1);
    assert.equal(imp.result.deduped, 1);
    assert.equal(imp.result.rejected.length, 1);
    const exp = call("trunk-export", A, { tripId: t.id });
    const parsed = JSON.parse(exp.result.content);
    assert.match(parsed.provenance, /operator records/);
    assert.match(parsed.offlineNote, /downloaded file|not.*sync/i);
  });

  it("legacy trips/bookings preserved in board without re-creation", () => {
    const legacy = call("trip-create", A, { name: "TEST Legacy", destination: "Porto", startDate: "2027-06-01", endDate: "2027-06-03" }).result.trip;
    call("booking-add", A, { tripId: legacy.id, type: "hotel", provider: "Old Hotel", confirmationCode: "OLD1", cost: 200, date: "2027-06-01" });
    const board = call("trunk-board", A, { tripId: legacy.id }).result;
    assert.equal(board.trip.name, "TEST Legacy");
    assert.equal(board.bookings.length, 1);
    assert.equal(board.labels.length, 1); // legacy with confirmation code reads confirmed
    assert.equal(board.bookings[0].legacy, true);
  });
});
