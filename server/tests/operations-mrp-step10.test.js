// Operations step 10: MRP. Known scenario, known suggestions.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerManufacturing from "../domains/manufacturing.js";
import registerSupplychain from "../domains/supplychain.js";

const ACTIONS = new Map();
before(() => { const reg = (d, n, fn) => ACTIONS.set(`${d}.${n}`, fn); registerManufacturing(reg); registerSupplychain(reg); });
beforeEach(() => { globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => {}; });
const A = { actor: { userId: "a" }, userId: "a" };
const call = (key, params = {}, ctx = A) => ACTIONS.get(key)(ctx, { id: null, data: {}, meta: {} }, params);

function scenario() {
  call("manufacturing.inventory-upsert", { sku: "OAK-LEG", onHand: 120, unitCost: 3.5 });
  call("manufacturing.bom-save", { product: "STOOL", lines: [{ component: "OAK-LEG", quantity: 4 }, { component: "SEAT", quantity: 1 }] });
  call("manufacturing.work-order-create", { product: "STOOL", quantity: 50, dueDate: "2027-03-01" });
  // 30 more legs already on order, 10-day lead time.
  const po = call("supplychain.workOrderCreate", { item: "Oak leg", sku: "OAK-LEG", supplier: "TEST Supplier", quantity: 30, unitCost: 3.5, leadTimeDays: 10 }).result.workOrder;
  call("supplychain.workOrderAdvance", { workOrderId: po.id, stage: "ordered" });
}

describe("mrp-run", () => {
  it("known scenario: 50 stools need 200 legs and 50 seats; legs net 50 after 120 on hand and 30 on order", () => {
    scenario();
    const r = call("manufacturing.mrp-run");
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.openOrders, 1);
    const legs = r.result.suggestions.find((x) => x.sku === "OAK-LEG");
    assert.deepEqual([legs.gross, legs.onHand, legs.onOrder, legs.quantity], [200, 120, 30, 50]);
    assert.equal(legs.supplier, "TEST Supplier");
    assert.equal(legs.leadTimeDays, 10);
    assert.equal(legs.leadTimeSource, "last purchase order");
    assert.equal(legs.needBy, "2027-03-01");
    assert.equal(legs.orderBy, "2027-02-19", "10 days before 1 March");
    const seat = r.result.suggestions.find((x) => x.sku === "SEAT");
    assert.equal(seat.quantity, 50);
    assert.equal(seat.leadTimeDays, 14);
    assert.equal(seat.leadTimeSource, "assumed 14 days");
    assert.match(r.result.method, /No demand forecast/);
  });

  it("nothing to order when stock and orders cover the need; a finished order needs nothing", () => {
    call("manufacturing.inventory-upsert", { sku: "OAK-LEG", onHand: 500 });
    call("manufacturing.inventory-upsert", { sku: "SEAT", onHand: 500 });
    call("manufacturing.bom-save", { product: "STOOL", lines: [{ component: "OAK-LEG", quantity: 4 }, { component: "SEAT", quantity: 1 }] });
    call("manufacturing.work-order-create", { product: "STOOL", quantity: 50 });
    const r = call("manufacturing.mrp-run");
    assert.deepEqual(r.result.suggestions, []);
    assert.equal(r.result.covered.length, 2);
  });

  it("an order whose product has no BOM is named, not guessed", () => {
    call("manufacturing.work-order-create", { product: "MYSTERY", quantity: 5 });
    const r = call("manufacturing.mrp-run");
    assert.equal(r.result.skipped.length, 1);
    assert.match(r.result.skipped[0].reason, /no saved BOM/);
  });

  it("is per account", () => {
    scenario();
    const r = call("manufacturing.mrp-run", {}, { actor: { userId: "b" }, userId: "b" });
    assert.equal(r.result.openOrders, 0);
  });
});

describe("demandForecast says it is flat", () => {
  it("returns the same value each period and says why", () => {
    const history = [10, 12, 11, 13].map((demand) => ({ demand }));
    const r = ACTIONS.get("supplychain.demandForecast")(A, { id: null, data: { history }, meta: {} }, {});
    assert.equal(r.result.flat, true);
    assert.equal(new Set(r.result.forecast.map((f) => f.predicted)).size, 1);
    assert.match(r.result.note, /same number/);
  });
});
