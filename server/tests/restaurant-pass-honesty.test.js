import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerFoodActions from "../domains/food.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`food.${name}`);
  assert.ok(fn, `food.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}
before(() => { registerFoodActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  delete globalThis.__concordLensActions;
});
const A = { actor: { userId: "owner_a" }, userId: "owner_a" };
const B = { actor: { userId: "owner_b" }, userId: "owner_b" };
const TODAY = new Date().toISOString().slice(0, 10);

function dish(ctx = A, extra = {}) {
  const r = call("pass-dish-save", ctx, {
    name: "TEST Salmon", kind: "food", price: 24, targetFoodCostPct: 30,
    allergenStatus: "declared", allergens: ["fish", "milk"],
    lines: [
      { name: "Salmon", qty: 6, unit: "oz", costPerUnit: 0.875, yieldPct: 85 },
      { name: "Butter", qty: 1, unit: "oz", costPerUnit: 0.4, yieldPct: 100 },
    ],
    ...extra,
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.result.dish;
}
function table(ctx = A, extra = {}) {
  const r = call("pass-table-save", ctx, { label: "T1", seats: 4, section: "Main", ...extra });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.result.table;
}
function booking(ctx = A, extra = {}) {
  const r = call("pass-booking-create", ctx, {
    guest: "TEST Guest", partySize: 2, date: TODAY, time: "19:00", ...extra,
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.result.booking;
}

describe("restaurant pass honesty", () => {
  it("plate cost: yield traceable, missing price/cost is unknown never on-target 0%", () => {
    const d = dish();
    // 6oz * 0.875 / 0.85 = 6.176 -> 6.18 ; butter 0.40 ; total 6.58
    assert.equal(d.lines[0].lineCost, 6.18);
    assert.equal(d.plateCost, 6.58);
    assert.equal(d.foodCostPct, 27.42);
    assert.equal(d.costStatus, "on-target");
    assert.equal(d.suggestedPrice, 21.93);
    const noPrice = dish(A, { id: undefined, name: "TEST No price", price: null });
    assert.equal(noPrice.foodCostPct, null);
    assert.equal(noPrice.costStatus, "unknown");
    const noCost = dish(A, { name: "TEST No cost", lines: [{ name: "Mystery", qty: 1, unit: "ea", costPerUnit: null }] });
    assert.equal(noCost.plateCost, null);
    assert.equal(noCost.costStatus, "unknown");
    assert.deepEqual(noCost.unknownCostLines, ["Mystery"]);
  });

  it("allergens: declaration only, allergen-free claim refused, unknown labelled, nutrition needs source", () => {
    const claim = call("pass-dish-save", A, { name: "TEST Claim", allergenFreeClaim: true, lines: [] });
    assert.equal(claim.ok, false);
    assert.match(claim.error, /allergen-free/i);
    const unknown = dish(A, { name: "TEST Unknown", allergenStatus: "unknown", allergens: [] });
    assert.equal(unknown.allergenStatus, "unknown");
    assert.match(unknown.allergenNote, /not declared.*ask the kitchen/i);
    const bad = call("pass-dish-save", A, { name: "TEST Bad", allergenStatus: "declared", allergens: ["glitter"], lines: [] });
    assert.equal(bad.ok, false);
    const nut = call("pass-dish-save", A, { name: "TEST Nut", lines: [], nutrition: { kcal: 500 } });
    assert.equal(nut.ok, false);
    const nutOk = dish(A, { name: "TEST Nut ok", nutrition: { kcal: 500, source: "operator recipe calc 2026-12-24" } });
    assert.equal(nutOk.nutrition.source, "operator recipe calc 2026-12-24");
  });

  it("booking: requested until accepted, double-book and oversize refused, seat spikes only after accept, payment stripped", () => {
    const t = table();
    const b1 = booking(A, { tableId: t.id, deposit: 50, cardNumber: "4242" });
    assert.equal(b1.status, "requested");
    assert.equal("deposit" in b1, false);
    assert.equal("cardNumber" in b1, false);
    const seatEarly = call("pass-booking-transition", A, { bookingId: b1.id, to: "seated" });
    assert.equal(seatEarly.ok, false);
    const big = booking(A, { guest: "TEST Big", partySize: 9, time: "20:00", tableId: t.id });
    const bigAccept = call("pass-booking-transition", A, { bookingId: big.id, to: "accepted" });
    assert.equal(bigAccept.ok, false);
    assert.match(bigAccept.error, /seats 4/);
    const acc = call("pass-booking-transition", A, { bookingId: b1.id, to: "accepted" });
    assert.equal(acc.ok, true, JSON.stringify(acc));
    const b2 = booking(A, { guest: "TEST Second", tableId: t.id });
    const clash = call("pass-booking-transition", A, { bookingId: b2.id, to: "accepted" });
    assert.equal(clash.ok, false);
    assert.match(clash.error, /already booked/);
    const seat = call("pass-booking-transition", A, { bookingId: b1.id, to: "seated" });
    assert.equal(seat.ok, true);
    assert.equal(seat.result.spiked, true);
    let board = call("pass-board", A, { date: TODAY }).result;
    assert.equal(board.tonight.covers, 2);
    assert.equal(board.tonight.tablesTotal, 1);
    assert.equal(board.tonight.tablesOccupied, 1);
    assert.equal(board.spiked.length, 1);
    const done = call("pass-booking-transition", A, { bookingId: b1.id, to: "completed" });
    assert.equal(done.ok, true);
    board = call("pass-board", A, { date: TODAY }).result;
    assert.equal(board.tables[0].status, "needs-clearing");
    // cross-user isolation
    assert.equal(call("pass-booking-transition", B, { bookingId: b2.id, to: "accepted" }).ok, false);
    assert.equal(call("pass-board", B, { date: TODAY }).result.bookings.length, 0);
  });

  it("calendar: accepted booking dispatch deduped; absent dispatch is honest record-only", async () => {
    const b = booking();
    const early = await call("pass-booking-calendar", A, { bookingId: b.id });
    assert.equal(early.ok, false);
    call("pass-booking-transition", A, { bookingId: b.id, to: "accepted" });
    const absent = await call("pass-booking-calendar", A, { bookingId: b.id });
    assert.equal(absent.result.calendarConfirmed, false);
    assert.match(absent.result.note, /record only/);
    let calls = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create", (ctx, _a, p) => {
      calls++; assert.match(p.title, /TEST Guest/);
      return { ok: true, result: { event: { id: "ev1" } } };
    }]]);
    const ok1 = await call("pass-booking-calendar", A, { bookingId: b.id });
    assert.equal(ok1.result.calendarConfirmed, true);
    const ok2 = await call("pass-booking-calendar", A, { bookingId: b.id });
    assert.equal(ok2.result.deduped, true);
    assert.equal(calls, 1);
  });

  it("ordering: PO from par case-rounded, sent is operator-recorded only, receiving updates stock+cost and spikes", () => {
    const sup = call("pass-supplier-save", A, { name: "TEST Supplier" }).result.supplier;
    const stock = call("pass-stock-save", A, {
      name: "Salmon fillet", supplierId: sup.id, qty: 2, unit: "lb", par: 10,
      caseSize: 6, costPerUnit: 14, expiryDate: new Date(Date.parse(TODAY) + 2 * 86400000).toISOString().slice(0, 10), countedAt: TODAY,
    }).result.stock;
    assert.ok(stock.flags.includes("below-par") && stock.flags.includes("use-soon"), JSON.stringify(stock.flags));
    const gen = call("pass-po-generate", A, {});
    assert.equal(gen.ok, true, JSON.stringify(gen));
    assert.equal(gen.result.purchaseOrders.length, 1);
    const po = gen.result.purchaseOrders[0];
    assert.equal(po.status, "draft");
    assert.equal(po.lines[0].cases, 2); // need 8, case 6 -> 2 cases = 12
    assert.equal(po.lines[0].qtyOrdered, 12);
    assert.equal(po.supplierContacted, false);
    const sent = call("pass-po-mark-sent", A, { poId: po.id });
    assert.equal(sent.result.purchaseOrder.status, "recorded-sent");
    assert.equal(sent.result.purchaseOrder.supplierContacted, false);
    assert.match(sent.result.note, /did not contact/);
    const part = call("pass-po-receive", A, { poId: po.id, lines: [{ stockId: stock.id, receivedQty: 6, newCostPerUnit: 15 }] });
    assert.equal(part.result.purchaseOrder.status, "partially-received");
    assert.equal(part.result.spiked, false);
    const full = call("pass-po-receive", A, { poId: po.id, lines: [{ stockId: stock.id, receivedQty: 6 }] });
    assert.equal(full.result.purchaseOrder.status, "received");
    assert.equal(full.result.spiked, true);
    const after = call("pass-board", A, { date: TODAY }).result.stock[0];
    assert.equal(after.qty, 14);
    assert.equal(after.costPerUnit, 15);
    const over = call("pass-po-receive", A, { poId: po.id, lines: [{ stockId: stock.id, receivedQty: 1 }] });
    assert.equal(over.ok, false);
  });

  it("prep: scaled to covers one state, spike only when every task done; temps flagged not certified", () => {
    const prep = call("pass-prep-save", A, {
      date: TODAY, covers: 80,
      tasks: [
        { name: "Portion salmon", station: "Larder", qtyPerCover: 0.25, unit: "portions" },
        { name: "Blanch greens", station: "Hot line", qtyPerCover: 0.5, unit: "portions" },
      ],
    }).result.prepList;
    assert.equal(prep.tasks[0].scaledQty, 20);
    assert.equal(prep.doneCount, 0);
    const t1 = call("pass-prep-toggle", A, { prepId: prep.id, taskIndex: 0, done: true });
    assert.equal(t1.result.spiked, false);
    assert.equal(t1.result.prepList.doneCount, 1);
    const t2 = call("pass-prep-toggle", A, { prepId: prep.id, taskIndex: 1, done: true });
    assert.equal(t2.result.spiked, true);
    assert.equal(t2.result.prepList.status, "finished");
    const temp = call("pass-temp-log", A, { area: "Walk-in", kind: "cold", tempF: 45, date: TODAY });
    assert.equal(temp.result.entry.flag, "above-cold-limit");
    assert.match(temp.result.note, /your record.*inspector/i);
    const hot = call("pass-temp-log", A, { area: "Hot hold", kind: "hot", tempF: 140, date: TODAY });
    assert.equal(hot.result.entry.flag, "in-range");
  });

  it("reviews: verified visit only via completed booking, one per booking, reply spikes, no imported rating", () => {
    const b = booking();
    const early = call("pass-review-create", A, { bookingId: b.id, rating: 5, text: "Great" });
    assert.equal(early.ok, false);
    call("pass-booking-transition", A, { bookingId: b.id, to: "accepted" });
    call("pass-booking-transition", A, { bookingId: b.id, to: "seated" });
    call("pass-booking-transition", A, { bookingId: b.id, to: "completed" });
    const rev = call("pass-review-create", A, { bookingId: b.id, rating: 4, text: "TEST lovely", source: "Google" });
    assert.equal(rev.ok, true, JSON.stringify(rev));
    assert.equal(rev.result.review.source, "own-page");
    // The restaurant typed this one itself, so it is labelled and never counts as a guest rating.
    assert.match(rev.result.review.verifiedVisitBasis, /Typed in by the restaurant/);
    const again = call("pass-review-create", A, { bookingId: b.id, rating: 5, text: "again" });
    assert.equal(again.ok, false);
    const reply = call("pass-review-reply", A, { reviewId: rev.result.review.id, text: "Thank you" });
    assert.equal(reply.result.spiked, true);
    const board = call("pass-board", A, { date: TODAY }).result;
    assert.equal(board.reviewsSummary.average, null);
    assert.equal(board.reviewsSummary.count, 0);
    assert.match(board.reviewsSummary.basis, /guests wrote themselves/i);
  });

  it("schedule: hours computed, labour cost only with entered rate and sales basis, no payroll claim", () => {
    const s1 = call("pass-shift-save", A, { staffName: "TEST Cook", station: "Hot line", date: TODAY, start: "15:00", end: "23:00", ratePerHour: 18 });
    assert.equal(s1.result.shift.hours, 8);
    assert.equal(s1.result.shift.labourCost, 144);
    const s2 = call("pass-shift-save", A, { staffName: "TEST Host", station: "Floor", date: TODAY, start: "17:00", end: "22:00" });
    assert.equal(s2.result.shift.labourCost, null);
    // a shift may cross midnight (product sheet: 11 pm to 2 am is 3 h); one with no length is refused
    const bad = call("pass-shift-save", A, { staffName: "X", date: TODAY, start: "23:00", end: "23:00" });
    assert.equal(bad.ok, false);
    let board = call("pass-board", A, { date: TODAY }).result;
    assert.equal(board.schedule.labourCostKnown, 144);
    assert.equal(board.schedule.labourPct, null);
    call("pass-settings-save", A, { name: "TEST Bistro", currency: "USD", weekSales: 2400, weekSalesBasis: "operator-entered week of 2026-12-21" });
    board = call("pass-board", A, { date: TODAY }).result;
    // one shift has no entered rate, so a labour % would understate — withheld
    assert.equal(board.schedule.labourPct, null);
    assert.match(board.schedule.basis, /no entered rate/);
    call("pass-shift-save", A, { id: s2.result.shift.id, staffName: "TEST Host", station: "Floor", date: TODAY, start: "17:00", end: "22:00", ratePerHour: 18 });
    board = call("pass-board", A, { date: TODAY }).result;
    assert.equal(board.schedule.labourCostKnown, 234); // 144 + 5h*18
    assert.equal(board.schedule.labourPct, 9.75);
    assert.match(board.schedule.basis, /not payroll/i);
    assert.equal(board.settings.currency, "USD");
  });

  it("currency unset by default, settings validate; waitlist wait is host-quoted only", () => {
    const board = call("pass-board", A, { date: TODAY }).result;
    assert.equal(board.settings.currency, null);
    assert.equal(call("pass-settings-save", A, { currency: "dollars" }).ok, false);
    const w = call("pass-waitlist-add", A, { guest: "TEST Walk-in", partySize: 3 });
    assert.equal(w.result.entry.quotedWaitMin, null);
    assert.match(w.result.entry.waitNote, /no wait quoted/i);
    const w2 = call("pass-waitlist-add", A, { guest: "TEST Walk-in 2", partySize: 2, quotedWaitMin: 25 });
    assert.equal(w2.result.entry.quotedWaitMin, 25);
    assert.match(w2.result.entry.waitNote, /quoted by the host/);
  });

  it("export provenance + import dedupe with rejected reasons; waste totals per unit never mixed", () => {
    dish(); booking();
    call("pass-waste-add", A, { item: "Salmon trim", qty: 2, unit: "kg", reason: "prep_waste", costImpact: 10, date: TODAY });
    call("pass-waste-add", A, { item: "Milk", qty: 3, unit: "L", reason: "spoilage", costImpact: 4, date: TODAY });
    const board = call("pass-board", A, { date: TODAY }).result;
    assert.deepEqual(board.waste.totalsByUnit, { kg: 2, L: 3 });
    assert.equal(board.waste.totalCostImpact, 14);
    const exp = call("pass-export", A, { format: "json" });
    const parsed = JSON.parse(exp.result.content);
    assert.match(parsed.provenance, /operator records/);
    assert.equal(parsed.dishes.length, 1);
    assert.equal(JSON.stringify(parsed).includes("cardNumber"), false);
    const imp = call("pass-import", A, { kind: "bookings", rows: [
      { guest: "TEST Guest", partySize: 2, date: TODAY, time: "19:00" },
      { guest: "TEST New", partySize: 4, date: TODAY, time: "20:30" },
      { guest: "", partySize: 0, date: "nope", time: "99:99" },
    ] });
    assert.equal(imp.result.imported, 1);
    assert.equal(imp.result.deduped, 1);
    assert.equal(imp.result.rejected.length, 1);
    assert.ok(imp.result.rejected[0].reason.length > 0);
    const imported = call("pass-board", A, { date: TODAY }).result.bookings.find((b) => b.guest === "TEST New");
    assert.equal(imported.status, "requested");
  });

  it("legacy records preserved: explicit import dedupes, legacy confirmed becomes requested, legacy reviews unverified excluded from average", () => {
    // seed legacy stores the way older macros wrote them
    call("floorplan-table-add", A, { label: "Legacy 1", seats: 2 });
    const biz = call("biz-create", A, { name: "TEST Legacy Bistro", cuisine: "test" }).result.business;
    call("reservation-create", A, { bizId: biz.id, partySize: 2, dateTime: `${TODAY}T18:00` });
    call("review-create", B, { bizId: biz.id, rating: 5, text: "TEST legacy review" });
    assert.ok(globalThis._concordSTATE.foodLens);
    const imp1 = call("pass-legacy-import", A, {});
    assert.equal(imp1.ok, true, JSON.stringify(imp1));
    assert.ok(imp1.result.imported.tables >= 1);
    const board = call("pass-board", A, { date: TODAY }).result;
    const legacyBooking = board.bookings.find((b) => b.legacyId);
    assert.ok(legacyBooking, "legacy booking imported");
    assert.equal(legacyBooking.status, "requested");
    assert.equal(board.settings.name, "TEST Legacy Bistro");
    assert.equal(board.reviewsSummary.legacyUnverifiedCount, 1);
    assert.equal(board.reviewsSummary.average, null);
    const imp2 = call("pass-legacy-import", A, {});
    assert.equal(imp2.result.imported.tables, 0);
    assert.equal(imp2.result.imported.bookings, 0);
  });

  it("menu engineering needs sales+margin basis; quadrant from recorded counts only", () => {
    const mk = (name, price, cost, sales) => dish(A, {
      name, price, salesCount: sales,
      lines: [{ name: "Base", qty: 1, unit: "ea", costPerUnit: cost, yieldPct: 100 }],
    });
    mk("TEST Star", 20, 8, 40); mk("TEST Plow", 14, 8, 40);
    mk("TEST Puzzle", 20, 8, 10); mk("TEST Dog", 14, 8, 10);
    const board = call("pass-board", A, { date: TODAY }).result;
    const byName = Object.fromEntries(board.dishes.map((d) => [d.name, d.quadrant]));
    assert.equal(byName["TEST Star"], "star");
    assert.equal(byName["TEST Plow"], "plowhorse");
    assert.equal(byName["TEST Puzzle"], "puzzle");
    assert.equal(byName["TEST Dog"], "dog");
  });
});
