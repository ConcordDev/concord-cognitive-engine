// Automotive Glovebox honesty pins (approved look 2026-12-22 17:43 ET).
// Own record, not a live link: odometer derived from highest reading,
// out-of-order readings flagged never silently reordered into truth;
// economy only from full-tank pairs / logged charge sessions, partial
// fills excluded named; no charge % or range invented; sticker only
// from recorded service; overdue only server-derived; paperwork days
// left computed from stated expiry; money categories reconcile to
// total; VIN masked on board; export provenance; import dedupe.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerAutomotiveActions from "../domains/automotive.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
const call = (name, ctx, params = {}) => {
  const fn = ACTIONS.get(`automotive.${name}`);
  assert.ok(fn, `automotive.${name} not registered`);
  return fn(ctx, { id: null, data: params, meta: {} }, params);
};
const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const ctxB = { actor: { userId: "user_b" }, userId: "user_b" };
const TODAY = "2026-12-24";
const VIN = "1HGCM82633A004352";

before(() => { registerAutomotiveActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = {};
  globalThis._concordSaveStateDebounced = () => {};
  delete globalThis.__concordLensActions;
});

function seed() {
  const hatch = call("vehicles-create", ctxA, {
    name: "Hatch", make: "Testmake", model: "Hatchback", year: 2019,
    vin: VIN, licensePlate: "TEST-123", odometer: 42000, odometerUnit: "mi", fuelUnit: "gal",
  }).result.vehicle;
  const ev = call("vehicles-create", ctxA, {
    name: "City EV", make: "Testmake", model: "Voltish", year: 2022, odometer: 10000,
  }).result.vehicle;
  call("fuel-log", ctxA, { vehicleId: hatch.id, date: "2026-12-01", odometer: 42000, volume: 10, totalCost: 35, fullTank: true });
  call("fuel-log", ctxA, { vehicleId: hatch.id, date: "2026-12-10", odometer: 42300, volume: 10, totalCost: 36, fullTank: true });
  call("fuel-log", ctxA, { vehicleId: hatch.id, date: "2026-12-15", odometer: 42400, volume: 2, totalCost: 8, fullTank: false });
  call("fuel-log", ctxA, { vehicleId: ev.id, date: "2026-12-02", odometer: 10000, volume: 20, totalCost: 6, fuelGrade: "electric" });
  call("fuel-log", ctxA, { vehicleId: ev.id, date: "2026-12-12", odometer: 10100, volume: 25, totalCost: 7.5, fuelGrade: "electric" });
  call("service-log", ctxA, { vehicleId: hatch.id, serviceType: "Oil Change", date: "2026-11-01", odometer: 41500, cost: 60, shop: "Corner Garage" });
  call("schedule-create", ctxA, { vehicleId: hatch.id, serviceType: "Oil Change", intervalMiles: 5000, lastDoneOdometer: 41500, lastDoneDate: "2026-11-01" });
  call("schedule-create", ctxA, { vehicleId: hatch.id, serviceType: "Brake Inspection", intervalMonths: 12, lastDoneDate: "2025-12-01" });
  call("documents-create", ctxA, { vehicleId: hatch.id, kind: "insurance", title: "Insurance card", provider: "Test Mutual", policyNumber: "POL-9", expiryDate: "2027-01-10" });
  call("documents-create", ctxA, { vehicleId: hatch.id, kind: "registration", title: "Registration", expiryDate: "2026-12-01" });
  call("renewals-create", ctxA, { vehicleId: hatch.id, kind: "warranty", title: "Powertrain warranty", renewalDate: "2027-06-01" });
  call("expenses-log", ctxA, { vehicleId: hatch.id, category: "insurance", amount: 120, date: "2026-12-05", note: "December premium" });
  call("trips-log", ctxA, { vehicleId: hatch.id, date: "2026-12-20", distance: 40, purpose: "business", from: "Home", to: "Site" });
  call("trips-log", ctxA, { vehicleId: hatch.id, date: "2026-12-21", distance: 25, purpose: "personal" });
  return { hatch, ev };
}

describe("automotive glovebox honesty", () => {
  it("board reconciles: derived odometer, economy full-tank only, charge sessions only", () => {
    const { hatch, ev } = seed();
    const board = call("glove-board", ctxA, { today: TODAY }).result;
    assert.equal(board.aggregate.vehicles, 2);
    const h = board.vehicles.find((v) => v.id === hatch.id);
    assert.equal(h.odometerDerived, 42400);
    assert.equal(h.fuelTotals.volume, 22);
    assert.equal(h.fuelTotals.cost, 79);
    assert.equal(h.economy.value, 30); // (42300-42000)/10 full-tank pair
    assert.match(h.economy.basis, /full-tank/i);
    assert.equal(h.economy.partialFillsExcluded, 1);
    const e = board.vehicles.find((v) => v.id === ev.id);
    assert.equal(e.chargeTotals.kwh, 45);
    assert.equal(e.chargeTotals.sessions, 2);
    assert.equal(e.economy.value, 4); // 100 mi / 25 kWh logged session
    assert.equal(e.economy.unit, "mi/kWh");
    assert.match(e.economy.basis, /logged charge sessions/i);
    assert.equal(JSON.stringify(board).includes("chargePercent"), false);
    assert.equal(JSON.stringify(board).includes(VIN), false); // VIN masked on board
    assert.equal(h.vinMasked.endsWith("4352"), true);
  });

  it("sticker from recorded service only; overdue server-derived; out-of-order flagged", () => {
    const { hatch } = seed();
    let board = call("glove-board", ctxA, { today: TODAY }).result;
    const h = board.vehicles.find((v) => v.id === hatch.id);
    assert.equal(h.sticker.serviceType, "Oil Change");
    assert.equal(h.sticker.date, "2026-11-01");
    assert.equal(h.sticker.nextDueOdometer, 46500);
    const brakes = board.schedule.find((s) => s.serviceType === "Brake Inspection");
    assert.equal(brakes.status, "overdue");
    const oil = board.schedule.find((s) => s.serviceType === "Oil Change");
    assert.equal(oil.status, "ok");
    assert.equal(oil.milesRemaining, 4100);
    assert.equal(board.aggregate.overdue, 1);
    // Out-of-order reading: later date, lower odometer — flagged, derived stays max.
    call("service-log", ctxA, { vehicleId: hatch.id, serviceType: "Tyre check", date: "2026-12-20", odometer: 41000, cost: 0 });
    board = call("glove-board", ctxA, { today: TODAY }).result;
    const flagged = board.service.find((s) => s.serviceType === "Tyre check");
    assert.equal(flagged.outOfOrder, true);
    assert.equal(board.vehicles.find((v) => v.id === hatch.id).odometerDerived, 42400);
    assert.ok(board.aggregate.outOfOrderReadings >= 1);
  });

  it("paperwork days-left from stated expiry; money categories reconcile; trips split", () => {
    seed();
    const board = call("glove-board", ctxA, { today: TODAY }).result;
    const reg = board.paperwork.find((p) => p.title === "Registration");
    assert.equal(reg.status, "expired");
    assert.equal(reg.daysLeft, -23);
    const ins = board.paperwork.find((p) => p.title === "Insurance card");
    assert.equal(ins.daysLeft, 17);
    assert.equal(ins.status, "due_soon");
    assert.equal(board.paperwork[0].status, "expired"); // expired first
    const catSum = Object.values(board.money.byCategoryYear).reduce((a, b) => a + b, 0);
    assert.equal(Math.round(catSum * 100) / 100, board.money.totalYear);
    // fuel mirrors 35+36+8+6+7.5=92.5, service mirror 60, manual insurance 120
    assert.equal(board.money.totalYear, 272.5);
    assert.equal(board.money.byCategoryYear.fuel, 92.5);
    assert.equal(board.money.byCategoryYear.maintenance, 60);
    assert.equal(board.trips.totalMiles, 65);
    assert.equal(board.trips.businessMiles, 40);
    assert.equal(call("glove-board", ctxB, { today: TODAY }).result.aggregate.vehicles, 0);
  });

  it("settings currency validated; export provenance; import dedupe + rejected named", () => {
    seed();
    assert.equal(call("glove-settings", ctxA, { currency: "US" }).ok, false);
    assert.equal(call("glove-settings", ctxA, { currency: "USD" }).ok, true);
    const exp = JSON.parse(call("glove-export", ctxA).result.content);
    assert.match(exp.provenance, /Provenance: Automotive \(The Glovebox\)/);
    assert.match(exp.provenance, /VIN/); // warns the file carries identifiers
    assert.equal(exp.vehicles.length, 2);
    const again = call("glove-import", ctxA, exp);
    assert.equal(again.result.vehiclesImported, 0);
    assert.equal(again.result.vehiclesDeduped, 2);
    assert.equal(again.result.fuelImported, 0);
    const probe = call("glove-import", ctxB, {
      vehicles: [
        { name: "Imported wagon", make: "Testmake", model: "Wagon", year: 2018, odometer: 80000 },
        { make: "NoName" },
      ],
      fuel: [{ vehicleName: "Imported wagon", date: "2026-12-01", odometer: 80000, volume: 9, totalCost: 30, fullTank: true }],
    });
    assert.equal(probe.result.vehiclesImported, 1, JSON.stringify(probe));
    assert.equal(probe.result.rejected.length, 1);
    assert.equal(probe.result.fuelImported, 1);
    const boardB = call("glove-board", ctxB, { today: TODAY }).result;
    assert.equal(boardB.vehicles[0].name, "Imported wagon");
    assert.equal(boardB.money.totalYear, 30); // fuel mirror recreated once, not doubled
  });

  it("calendar reminder confirmed + deduped; impossible date refused", async () => {
    seed();
    const bad = await call("glove-calendar", ctxA, { title: "Brake inspection — Hatch", date: "2026-02-30" });
    assert.equal(bad.ok, false);
    let created = 0; const calEvents = [];
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, params) => { created++; const e = { id: "e1", ...params }; calEvents.push(e); return { ok: true, result: { event: e } }; }],
      ["calendar.events-search", async (_c, _a, params) => { const hits = calEvents.filter((e) => (e.title + e.description).includes(params.query)); return { ok: true, result: { events: hits, total: hits.length } }; }],
    ]);
    const first = await call("glove-calendar", ctxA, { title: "Brake inspection — Hatch", date: "2026-12-29" });
    assert.equal(first.result.confirmed, true, JSON.stringify(first));
    const second = await call("glove-calendar", ctxA, { title: "Brake inspection — Hatch", date: "2026-12-29" });
    assert.equal(second.result.deduped, true);
    assert.equal(created, 1);
  });
});

describe("automotive figma-refine standing guards (12/50)", () => {
  it("strict/atomic: non-string and over-long refuse, nothing changed", () => {
    const { hatch } = seed();
    assert.equal(call("glove-settings", ctxA, { currency: 42 }).ok, false);
    assert.equal(call("vehicles-create", ctxA, { name: { x: 1 } }).ok, false);
    assert.equal(call("vehicles-create", ctxA, { name: "Truck", make: ["x"] }).ok, false);
    assert.equal(call("vehicles-create", ctxA, { name: "x".repeat(121) }).ok, false);
    const before = call("glove-board", ctxA, { today: TODAY }).result.vehicles.find((v) => v.id === hatch.id);
    assert.equal(call("vehicles-update", ctxA, { id: hatch.id, name: "Renamed", make: { x: 1 } }).ok, false);
    const after = call("glove-board", ctxA, { today: TODAY }).result.vehicles.find((v) => v.id === hatch.id);
    assert.equal(after.name, before.name);
  });
  it("legacy fuel/service: civil dates refuse impossible, station strict", () => {
    const { hatch } = seed();
    assert.equal(call("fuel-log", ctxA, { vehicleId: hatch.id, date: "2026-02-30", odometer: 42500, volume: 5, totalCost: 20 }).ok, false);
    assert.equal(call("fuel-log", ctxA, { vehicleId: hatch.id, date: "2026-12-20", odometer: 42500, volume: 5, totalCost: 20, station: { x: 1 } }).ok, false);
    assert.equal(call("service-log", ctxA, { vehicleId: hatch.id, serviceType: "Tyres", date: "2026-02-30", odometer: 42500, cost: 10 }).ok, false);
  });
  it("import cap + reconcile: non-object vehicle, bad fuel date named", () => {
    const r = call("glove-import", ctxB, { vehicles: [{ name: "Imported van" }, null, { name: 42 }],
      fuel: [{ vehicleName: "Imported van", date: "2026-02-30", odometer: 10, volume: 5, totalCost: 10 }] }).result;
    assert.equal(r.vehiclesImported + r.vehiclesDeduped + r.rejected.filter((x) => x.startsWith("vehicle")).length, 3);
    assert.ok(r.rejected.some((x) => /fuel/.test(x)));
    assert.equal(r.fuelImported, 0);
    const many = Array.from({ length: 205 }, (_, i) => ({ name: `Vehicle ${i}` }));
    const r2 = call("glove-import", ctxB, { vehicles: many }).result;
    assert.equal(r2.vehiclesImported + r2.vehiclesDeduped + r2.rejected.filter((x) => x.startsWith("vehicle")).length, 205);
    assert.ok(r2.rejected.some((x) => /cap|200/.test(x)));
  });
  it("calendar heal + unverifiable; generic export masked VIN/policy once", async () => {
    seed();
    let events = []; let seq = 0; let searchFails = false;
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, params) => { const e = { id: `ev${++seq}`, ...params }; events.push(e); return { ok: true, result: { event: e } }; }],
      ["calendar.events-search", async (_c, _a, params) => { if (searchFails) throw new Error("down"); const hits = events.filter((e) => (e.title + e.description).includes(params.query)); return { ok: true, result: { events: hits, total: hits.length } }; }],
    ]);
    const c1 = await call("glove-calendar", ctxA, { title: "Oil due", date: "2027-01-15" });
    assert.equal(c1.result.confirmed, true); assert.equal(events.length, 1);
    searchFails = true;
    const c2 = await call("glove-calendar", ctxA, { title: "Oil due", date: "2027-01-15" });
    assert.equal(c2.result.confirmed, false); assert.equal(events.length, 1);
    searchFails = false; events = [];
    const c3 = await call("glove-calendar", ctxA, { title: "Oil due", date: "2027-01-15" });
    assert.equal(c3.result.confirmed, true); assert.equal(c3.result.deduped, false); assert.equal(events.length, 1);
    const { collectLensExport, hasLensExportProvider } = await import("../lib/lens-export.js");
    assert.equal(hasLensExportProvider("automotive"), true);
    const exp = await collectLensExport({ domain: "automotive", ctx: ctxA, runMacro: async (d, a) => a === "list" && d === "lens" ? { ok: true, artifacts: [] } : { ok: true, dtus: [] } });
    const rows = exp.artifacts || [];
    assert.equal(rows.filter((r) => r.type === "automotive-vehicle").length, 2);
    const blob = JSON.stringify(rows);
    assert.equal(blob.includes(VIN), false);
    assert.equal(blob.includes("TEST-123"), false);
    assert.equal(blob.includes("POL-9"), false);
  });
});

describe("automotive audit 11-14 pass2 legacy guards", () => {
  it("expenses/trips/shops strict: bool/hex, civil+future dates, bogus category/purpose, object text", () => {
    const { hatch } = seed();
    assert.equal(call("expenses-log", ctxA, { vehicleId: hatch.id, amount: true, date: TODAY }).ok, false);
    assert.equal(call("expenses-log", ctxA, { vehicleId: hatch.id, amount: "0x10", date: TODAY }).ok, false);
    assert.equal(call("expenses-log", ctxA, { vehicleId: hatch.id, amount: 5, date: "2026-02-30" }).ok, false);
    assert.equal(call("expenses-log", ctxA, { vehicleId: hatch.id, amount: 5, date: "2999-01-01" }).ok, false);
    assert.equal(call("expenses-log", ctxA, { vehicleId: hatch.id, amount: 5, category: "bogus", date: TODAY }).ok, false);
    assert.equal(call("expenses-log", ctxA, { vehicleId: hatch.id, amount: 5, note: { x: 1 }, date: TODAY }).ok, false);
    assert.equal(call("trips-log", ctxA, { vehicleId: hatch.id, distance: true, date: TODAY }).ok, false);
    assert.equal(call("trips-log", ctxA, { vehicleId: hatch.id, distance: 5, date: "2026-02-30" }).ok, false);
    assert.equal(call("trips-log", ctxA, { vehicleId: hatch.id, distance: 5, from: { x: 1 }, date: TODAY }).ok, false);
    assert.equal(call("trips-log", ctxA, { vehicleId: hatch.id, distance: 5, purpose: "bogus", date: TODAY }).ok, false);
    assert.equal(call("shops-create", ctxA, { name: { x: 1 } }).ok, false);
    assert.equal(call("shops-create", ctxA, { name: "Garage", rating: true }).ok, false);
    assert.equal(call("shops-create", ctxA, { name: "Garage", specialties: [{ x: 1 }] }).ok, false);
  });
  it("fuel/service/schedule/renewals strict incl fullTank string and future fuel", () => {
    const { hatch } = seed();
    assert.equal(call("fuel-log", ctxA, { vehicleId: hatch.id, date: TODAY, odometer: 42500, volume: true, totalCost: 5 }).ok, false);
    assert.equal(call("fuel-log", ctxA, { vehicleId: hatch.id, date: "2999-01-01", odometer: 42500, volume: 5, totalCost: 5 }).ok, false);
    assert.equal(call("fuel-log", ctxA, { vehicleId: hatch.id, date: TODAY, odometer: 42500, volume: 5, totalCost: 5, fullTank: "false" }).ok, false);
    const partial = call("fuel-log", ctxA, { vehicleId: hatch.id, date: TODAY, odometer: 42500, volume: 5, totalCost: 5, fullTank: false });
    assert.equal(partial.ok, true, JSON.stringify(partial));
    const board = call("glove-board", ctxA, { today: TODAY }).result;
    const h = board.vehicles.find((v) => v.id === hatch.id);
    assert.equal(h.economy.partialFillsExcluded, 2);
    assert.equal(call("service-log", ctxA, { vehicleId: hatch.id, serviceType: "Oil", date: "2999-01-01", cost: true }).ok, false);
    assert.equal(call("schedule-create", ctxA, { vehicleId: hatch.id, serviceType: "Oil", intervalMiles: true }).ok, false);
    assert.equal(call("schedule-create", ctxA, { vehicleId: hatch.id, serviceType: "Oil", intervalMonths: "0x6" }).ok, false);
    assert.equal(call("schedule-create", ctxA, { vehicleId: hatch.id, serviceType: { x: 1 }, intervalMiles: 5000 }).ok, false);
    assert.equal(call("schedule-create", ctxA, { vehicleId: hatch.id, serviceType: "Oil", intervalMiles: 5000, lastDoneDate: "2026-02-30" }).ok, false);
    assert.equal(call("renewals-create", ctxA, { vehicleId: hatch.id, title: "Ins", renewalDate: "2027-01-01", premium: true }).ok, false);
    assert.equal(call("renewals-create", ctxA, { vehicleId: hatch.id, title: { x: 1 }, renewalDate: "2027-01-01" }).ok, false);
    assert.equal(call("renewals-create", ctxA, { vehicleId: hatch.id, title: "Ins", renewalDate: "2027-01-01", autoRenew: "false" }).ok, false);
  });
  it("obd/appointments/attachments strict; javascript URL refused", () => {
    const { hatch } = seed();
    assert.equal(call("obd-import", ctxA, { vehicleId: hatch.id, readings: [{ metric: { x: 1 }, value: 1 }] }).ok, false);
    assert.equal(call("obd-import", ctxA, { vehicleId: hatch.id, readings: [{ metric: "rpm", value: true }] }).ok, false);
    assert.equal(call("obd-import", ctxA, { vehicleId: hatch.id, readings: [{ metric: "rpm", value: "0x10" }] }).ok, false);
    assert.equal(call("obd-import", ctxA, { vehicleId: hatch.id, readings: [{ metric: "rpm", value: 900, timestamp: "2026-02-30" }] }).ok, false);
    const good = call("obd-import", ctxA, { vehicleId: hatch.id, readings: [{ metric: "rpm", value: 900, timestamp: "2026-12-24T10:00:00.000Z" }] });
    assert.equal(good.ok, true, JSON.stringify(good));
    assert.equal(call("appointments-create", ctxA, { vehicleId: hatch.id, date: "2026-02-30", time: "10:00", serviceType: "Oil" }).ok, false);
    assert.equal(call("appointments-create", ctxA, { vehicleId: hatch.id, date: "2027-01-05", time: "99:99", serviceType: "Oil" }).ok, false);
    assert.equal(call("appointments-create", ctxA, { vehicleId: hatch.id, date: "2027-01-05", serviceType: { x: 1 } }).ok, false);
    assert.equal(call("appointments-create", ctxA, { vehicleId: hatch.id, date: "2027-01-05", serviceType: "Oil", status: "bogus" }).ok, false);
    const appt = call("appointments-create", ctxA, { vehicleId: hatch.id, date: "2027-01-05", time: "10:00", serviceType: "Oil" }).result.appointment;
    assert.equal(call("appointments-update", ctxA, { id: appt.id, date: "2026-02-30" }).ok, false);
    assert.equal(call("appointments-update", ctxA, { id: appt.id, time: "99:99" }).ok, false);
    assert.equal(call("appointments-update", ctxA, { id: appt.id, status: "bogus" }).ok, false);
    assert.equal(call("attachments-add", ctxA, { vehicleId: hatch.id, url: "javascript:alert(1)", caption: "x" }).ok, false);
    assert.equal(call("attachments-add", ctxA, { vehicleId: hatch.id, url: "https://example.com/a.jpg", caption: { x: 1 } }).ok, false);
    assert.equal(call("attachments-add", ctxA, { vehicleId: hatch.id, url: "https://example.com/a.jpg", kind: "bogus" }).ok, false);
  });
  it("import: shops+appointments round-trip; junk buckets accounted by name", () => {
    const { hatch } = seed();
    const shop = call("shops-create", ctxA, { name: "Corner Garage", address: "1 Main St" }).result.shop;
    call("appointments-create", ctxA, { vehicleId: hatch.id, shopId: shop.id, date: "2027-01-05", time: "10:00", serviceType: "Oil Change" });
    const exp = JSON.parse(call("glove-export", ctxA).result.content);
    const intoB = call("glove-import", ctxB, exp);
    assert.equal(intoB.ok, true, JSON.stringify(intoB));
    assert.equal(intoB.result.shopsImported, 1, JSON.stringify(intoB.result));
    assert.equal(intoB.result.appointmentsImported, 1, JSON.stringify(intoB.result));
    const boardB = call("glove-board", ctxB, { today: TODAY }).result;
    assert.equal(boardB.shops.length, 1);
    assert.equal(boardB.appointments.length, 1);
    assert.equal(boardB.appointments[0].shopName, "Corner Garage");
    const junk = call("glove-import", ctxB, { vehicles: [], documents: "junk", shops: [{ name: { x: 1 } }],
      appointments: [{ vehicleName: "Hatch", date: "2026-02-30" }], expenses: [{ vehicleName: "Hatch", amount: true, date: TODAY }],
      mysteryBucket: [1] });
    assert.ok(junk.result.rejected.some((x) => /documents/.test(x)), JSON.stringify(junk.result.rejected));
    assert.ok(junk.result.rejected.some((x) => /shop/i.test(x)), JSON.stringify(junk.result.rejected));
    assert.ok(junk.result.rejected.some((x) => /appointment/i.test(x)), JSON.stringify(junk.result.rejected));
    assert.ok(junk.result.rejected.some((x) => /expense/i.test(x)), JSON.stringify(junk.result.rejected));
    assert.ok(junk.result.rejected.some((x) => /mysteryBucket/.test(x)), JSON.stringify(junk.result.rejected));
  });
  it("calendar 99:99 refused, valid time used; documents strict text/kind/url", async () => {
    const { hatch } = seed();
    assert.equal(call("documents-create", ctxA, { vehicleId: hatch.id, title: { x: 1 }, expiryDate: "2027-01-01" }).ok, false);
    assert.equal(call("documents-create", ctxA, { vehicleId: hatch.id, title: "Doc", kind: "bogus", expiryDate: "2027-01-01" }).ok, false);
    assert.equal(call("documents-create", ctxA, { vehicleId: hatch.id, title: "Doc", fileUrl: "javascript:alert(1)", expiryDate: "2027-01-01" }).ok, false);
    let created = [];
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, params) => { created.push(params); return { ok: true, result: { event: { id: "e9", ...params } } }; }],
      ["calendar.events-search", async () => ({ ok: true, result: { events: [], total: 0 } })],
    ]);
    assert.equal((await call("glove-calendar", ctxA, { title: "Oil", date: "2027-01-15", time: "99:99" })).ok, false);
    assert.equal(created.length, 0);
    const good = await call("glove-calendar", ctxA, { title: "Oil", date: "2027-01-15", time: "18:30" });
    assert.equal(good.result.confirmed, true);
    assert.match(created[0].start, /T18:30/);
  });
});
