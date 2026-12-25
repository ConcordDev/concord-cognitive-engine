/** The sample restaurant: the real rules on a store that lives for one call. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { registerRestaurantSample } from "../lib/restaurant-sample.js";

let handler; let options;
registerRestaurantSample((_d, name, h, o) => { assert.equal(name, "pass-sample"); handler = h; options = o; });
const today = new Date().toISOString().slice(0, 10);
const open = (steps = [], more = {}) => handler({}, null, { today, date: today, steps, ...more });
const step = (action, input = {}) => ({ action, input });

describe("restaurant: the sample", () => {
  it("opens for a visitor with a service in full swing", () => {
    assert.equal(options.guestRead, true);
    const { board } = open().result;
    assert.equal(board.settings.name, "Marlow Street Kitchen");
    assert.equal(board.settings.published, false);
    assert.equal(board.tables.length, 8);
    assert.equal(board.tonight.tablesOccupied, 1);
    assert.equal(board.tonight.covers, 28);
    // half chicken 5.20 + 50 g of 9.00/kg butter 0.45 + one lemon 0.40
    assert.equal(board.dishes.find((d) => /chicken/i.test(d.name)).plateCost, 6.05);
    assert.ok(board.tickets.some((t) => t.kind === "booking" && /Reyes/.test(t.title)));
  });

  it("does real work step by step, and the same steps always give the same board", () => {
    const reyes = open().result.board.bookings.find((b) => b.guest === "Reyes");
    const steps = [step("pass-booking-transition", { bookingId: reyes.id, to: "accepted" }), step("pass-booking-transition", { bookingId: reyes.id, to: "seated" })];
    const a = open(steps).result; const b = open(steps).result;
    assert.equal(a.board.tonight.tablesOccupied, 2);
    assert.equal(a.board.spiked.length, open().result.board.spiked.length + 1);
    assert.deepEqual(a.board.tables, b.board.tables);
    assert.equal(a.stepsLeft, 58);
  });

  it("keeps the app's own rules: two parties cannot hold one table", () => {
    const { bookings } = open().result.board; const taken = bookings.find((b) => b.guest === "Lindqvist"); const other = bookings.find((b) => b.guest === "Reyes");
    const r = open([step("pass-booking-transition", { bookingId: other.id, to: "accepted", tableId: taken.tableId })]);
    assert.equal(r.ok, false);
  });

  it("seats a walk-in at a table and keeps that table taken until they go", () => {
    const { waitlist, tables } = open().result.board; const marta = waitlist[0]; const four = tables.find((t) => t.label === "4"); const three = tables.find((t) => t.label === "3");
    const sit = (tableId, more = {}) => step("pass-waitlist-transition", { id: marta.id, to: "seated", tableId, time: "18:40", ...more });
    const { board, result } = open([sit(four.id)]).result;
    assert.equal(board.tables.find((t) => t.id === four.id).status, "occupied");
    assert.equal(board.tonight.covers, 31); assert.equal(board.waitlist.length, 0);
    assert.deepEqual([result.booking.guest, result.booking.time, result.booking.source, result.booking.status], ["Marta", "18:40", "walk-in", "seated"]);
    const done = open([sit(four.id), step("pass-booking-transition", { bookingId: result.booking.id, to: "completed" })]).result.board;
    assert.equal(done.tables.find((t) => t.id === four.id).status, "needs-clearing");
    assert.match(open([sit(three.id)]).error, /occupied/);
    assert.match(open([sit(tables[0].id)]).error, /seats 2/);
    assert.match(open([sit("nope")]).error, /not on your floor/);
    assert.equal(open([sit(undefined)]).result.board.tonight.covers, 28);
  });

  it("leaves nothing behind", () => {
    open([step("pass-supplier-save", { name: "Left behind" })]);
    assert.ok(!open().result.board.suppliers.some((s) => s.name === "Left behind"));
  });

  it("will not publish, add to a calendar, reach other pages or run forever", () => {
    for (const s of [step("pass-settings-save", { published: true }), step("pass-booking-calendar"), step("pass-page"), step("pass-legacy-import"), step("constructor"), null]) {
      const r = open([s]); assert.equal(r.ok, false); assert.match(r.error, /free account/);
    }
    assert.match(open(Array.from({ length: 61 }, () => step("pass-po-generate"))).error, /as far as/);
    assert.match(open([step("pass-supplier-save", { name: "x".repeat(4100) })]).error, /too long/);
    assert.equal(open("nonsense").ok, true);
  });
});
