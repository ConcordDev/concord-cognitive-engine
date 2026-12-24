import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerFoodActions from "../domains/food.js";

// What a working night needs: no table held twice, nothing ordered twice, costs that follow
// the last delivery, and labour measured against the week it belongs to.
const ACTIONS = new Map();
const ctx = { actor: { userId: "u" }, userId: "u" };
const run = (name, params = {}) => ACTIONS.get(name)(ctx, { id: null, data: {}, meta: {} }, params);
const ok = (name, params) => { const r = run(name, params); assert.equal(r.ok, true, JSON.stringify(r)); return r.result; };
const no = (name, params, re) => { const r = run(name, params); assert.equal(r.ok, false, JSON.stringify(r)); assert.match(r.error, re); };
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const TODAY = day(0);
before(() => registerFoodActions((d, n, fn) => ACTIONS.set(n, fn)));
beforeEach(() => { globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => {}; });
const table = (label = "1", seats = 4) => ok("pass-table-save", { label, seats }).table;
const book = (tableId, date, time, guest = "G") => ok("pass-booking-create", { guest, partySize: 2, date, time, tableId }).booking;
const accept = (b) => ({ bookingId: b.id, to: "accepted" });
const stock = (extra) => ok("pass-stock-save", { name: "Salmon", qty: 1, par: 10, unit: "lb", costPerUnit: 10, ...extra }).stock;
const board = (date = TODAY) => ok("pass-board", { date, today: TODAY });

describe("restaurant service", () => {
  it("holds a table for its whole sitting, including past midnight", () => {
    const t = table();
    ok("pass-booking-transition", accept(book(t.id, day(9), "18:30")));
    no("pass-booking-transition", accept(book(t.id, day(9), "20:29")), /held for 120 minutes/);
    no("pass-booking-transition", accept(book(t.id, day(9), "16:31")), /already booked/);
    ok("pass-booking-transition", accept(book(t.id, day(9), "20:30")));
    ok("pass-booking-transition", accept(book(t.id, day(9), "23:30")));
    no("pass-booking-transition", accept(book(t.id, day(10), "00:30")), /already booked/);
  });
  it("lets the owner set the sitting length", () => {
    const t = table(); no("pass-settings-save", { turnMinutes: 5 }, /15 to 480/); ok("pass-settings-save", { turnMinutes: 60 });
    ok("pass-booking-transition", accept(book(t.id, day(3), "18:00")));
    ok("pass-booking-transition", accept(book(t.id, day(3), "19:00")));
  });
  it("seats a booking only on its day, and only at a free table", () => {
    const t = table(); const later = book(t.id, day(40), "18:00"); ok("pass-booking-transition", accept(later));
    no("pass-booking-transition", { bookingId: later.id, to: "seated", today: TODAY }, /seated on the day/);
    const now = book(t.id, TODAY, "12:00"); ok("pass-booking-transition", accept(now));
    ok("pass-table-save", { id: t.id, label: "1", seats: 4, status: "out-of-service" });
    no("pass-booking-transition", { bookingId: now.id, to: "seated", today: TODAY }, /out of service/);
    ok("pass-table-save", { id: t.id, label: "1", seats: 4, status: "free" });
    ok("pass-booking-transition", { bookingId: now.id, to: "seated", today: TODAY });
    assert.equal(board().spiked.length, 1);
  });
  it("does not order again what is already on its way", () => {
    const s = stock(); const [po] = ok("pass-po-generate").purchaseOrders;
    const again = ok("pass-po-generate"); assert.equal(again.purchaseOrders.length, 0); assert.match(again.note, /ordered twice/);
    ok("pass-po-receive", { poId: po.id, lines: [{ stockId: s.id, receivedQty: 9 }] });
    assert.equal(board().stock[0].qty, 10);
    stock({ qty: 4 }); assert.equal(ok("pass-po-generate").purchaseOrders[0].lines[0].need, 6);
  });
  it("costs a dish from the stock price, across units, and re-costs it on delivery", () => {
    const s = stock({ costPerUnit: 14 });
    ok("pass-dish-save", { name: "Salmon", price: 24, lines: [{ name: "Salmon", stockId: s.id, qty: 6, unit: "oz", yieldPct: 85 }] });
    assert.equal(board().dishes[0].plateCost, 6.18); // 6 oz at $14/lb, 85% yield
    const [po] = ok("pass-po-generate").purchaseOrders;
    ok("pass-po-receive", { poId: po.id, lines: [{ stockId: s.id, receivedQty: 9, newCostPerUnit: 28 }] });
    assert.equal(board().dishes[0].plateCost, 12.35);
    ok("pass-dish-save", { name: "Bad unit", price: 24, lines: [{ name: "Salmon", stockId: s.id, qty: 1, unit: "ml" }] });
    const bad = board().dishes[1]; assert.equal(bad.plateCost, null); assert.equal(bad.lines[0].unitMismatch, true); assert.equal(bad.costStatus, "unknown");
  });
  it("measures labour against the week on screen, and lets sales be cleared", () => {
    ok("pass-settings-save", { weekSales: 1000 });
    for (const d of ["2027-01-04", "2027-01-10", "2027-01-11"]) ok("pass-shift-save", { staffName: "A", date: d, start: "10:00", end: "20:00", ratePerHour: 10 });
    const w = board("2027-01-06").schedule; assert.deepEqual([w.weekStart, w.weekEnd, w.hours, w.labourPct], ["2027-01-04", "2027-01-10", 20, 20]);
    assert.equal(ok("pass-settings-save", { weekSales: null }).settings.weekSales, null);
    assert.equal(ok("pass-shift-save", { staffName: "B", date: "2027-01-05", start: "23:00", end: "02:00" }).shift.hours, 3);
  });
  it("takes wasted food out of stock and prices it from stock", () => {
    stock({ qty: 2, costPerUnit: 16 });
    const e = ok("pass-waste-add", { item: "salmon", qty: 8, unit: "oz", reason: "spoilage" }).entry;
    assert.equal(e.costImpact, 8); assert.equal(board().stock[0].qty, 1.5);
    no("pass-waste-add", { item: "Salmon", qty: 9, unit: "lb" }, /on hand/); no("pass-waste-add", { item: "Salmon", qty: 1, unit: "ml" }, /counted in lb/);
  });
});
