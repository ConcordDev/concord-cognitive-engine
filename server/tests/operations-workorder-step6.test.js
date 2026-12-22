// Operations step 6 (dossier B2, B8, S5): work orders that use stock.
// The blocker scenario: 50 TEST Oak stools were recorded complete and 0 stock
// moved and 0 finished goods appeared. Now recording production consumes the
// BOM and makes finished goods.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerManufacturing from "../domains/manufacturing.js";

const ACTIONS = new Map();
before(() => { registerManufacturing((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn)); });
let saves = 0;
beforeEach(() => {
  saves = 0;
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => { saves += 1; };
});
const A = { actor: { userId: "a" }, userId: "a" };
const B = { actor: { userId: "b" }, userId: "b" };
const call = (ctx, name, params = {}) => ACTIONS.get(`manufacturing.${name}`)(ctx, { id: null, data: {}, meta: {} }, params);
const stock = (ctx, sku) => call(ctx, "inventory-status").result.items.find((i) => i.sku === sku);

function stoolShop(ctx = A, legs = 300) {
  call(ctx, "inventory-upsert", { sku: "OAK-LEG", name: "Oak leg", onHand: legs, unitCost: 3.5 });
  call(ctx, "inventory-upsert", { sku: "SEAT", name: "Seat", onHand: 100, unitCost: 12 });
  const b = call(ctx, "bom-save", { product: "STOOL", lines: [{ component: "OAK-LEG", quantity: 4 }, { component: "SEAT", quantity: 1 }] });
  assert.equal(b.ok, true, JSON.stringify(b));
}
const wo = (ctx, p = {}) => call(ctx, "work-order-create", { product: "STOOL", quantity: 50, ...p }).result.order;

describe("work orders use stock", () => {
  it("the 50-stool scenario: recording 50 made eats 200 legs and 50 seats and makes 50 finished stools", () => {
    stoolShop();
    const o = wo(A);
    assert.equal(o.bomVersion, 1);
    const r = call(A, "work-order-update", { id: o.id, quantityProduced: 50 });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.order.status, "complete");
    assert.deepEqual(r.result.stock.consumed, { "OAK-LEG": 200, SEAT: 50 });
    assert.equal(stock(A, "OAK-LEG").onHand, 100);
    assert.equal(stock(A, "SEAT").onHand, 50);
    assert.equal(stock(A, "STOOL").onHand, 50);
    assert.equal(stock(A, "STOOL").kind, "finished_good");
  });

  it("not enough stock: refused with the shortage named, nothing moves, order unchanged", () => {
    stoolShop(A, 120);
    const o = wo(A);
    const r = call(A, "work-order-update", { id: o.id, quantityProduced: 50 });
    assert.equal(r.ok, false);
    assert.match(r.error, /OAK-LEG needs 200, 120 on hand/);
    assert.equal(stock(A, "OAK-LEG").onHand, 120);
    assert.equal(stock(A, "SEAT").onHand, 100);
    assert.equal(stock(A, "STOOL"), undefined);
    assert.equal(call(A, "work-orders").result.orders[0].quantityProduced, 0);
  });

  it("partial recordings add up; lowering the count puts stock back", () => {
    stoolShop();
    const o = wo(A);
    call(A, "work-order-update", { id: o.id, quantityProduced: 10 });
    call(A, "work-order-update", { id: o.id, quantityProduced: 25 });
    assert.equal(stock(A, "OAK-LEG").onHand, 200);
    assert.equal(stock(A, "STOOL").onHand, 25);
    const back = call(A, "work-order-update", { id: o.id, quantityProduced: 20 });
    assert.equal(back.ok, true);
    assert.equal(stock(A, "OAK-LEG").onHand, 220);
    assert.equal(stock(A, "STOOL").onHand, 20);
  });

  it("release reserves components, production uses the reservation, delete frees it", () => {
    stoolShop();
    const o = wo(A, { quantity: 10 });
    const rel = call(A, "work-order-release", { id: o.id });
    assert.equal(rel.ok, true, JSON.stringify(rel));
    assert.deepEqual(rel.result.reserved, { "OAK-LEG": 40, SEAT: 10 });
    assert.equal(stock(A, "OAK-LEG").allocated, 40);
    assert.equal(call(A, "work-order-release", { id: o.id }).ok, false, "already released");
    call(A, "work-order-update", { id: o.id, quantityProduced: 5 });
    assert.equal(stock(A, "OAK-LEG").allocated, 20);
    assert.equal(stock(A, "OAK-LEG").onHand, 280);
    call(A, "work-order-delete", { id: o.id });
    assert.equal(stock(A, "OAK-LEG").allocated, 0);
  });

  it("release is refused when stock is short (names it); allowShort reserves what exists", () => {
    stoolShop(A, 120);
    const o = wo(A);
    const rel = call(A, "work-order-release", { id: o.id });
    assert.equal(rel.ok, false);
    assert.match(rel.error, /OAK-LEG needs 200, 120 available/);
    assert.equal(stock(A, "OAK-LEG").allocated, 0);
    const some = call(A, "work-order-release", { id: o.id, allowShort: true });
    assert.equal(some.ok, true);
    assert.equal(some.result.shortages[0].component, "OAK-LEG");
    assert.equal(stock(A, "OAK-LEG").allocated, 120);
  });

  it("no allocation to a closed work order; completing early warns", () => {
    stoolShop();
    const o = wo(A, { quantity: 5 });
    const done = call(A, "work-order-update", { id: o.id, status: "complete" });
    assert.equal(done.ok, true);
    assert.match(done.result.warning, /0 of 5 recorded/);
    const al = call(A, "inventory-allocate", { sku: "OAK-LEG", quantity: 10, workOrderId: o.number });
    assert.equal(al.ok, false);
    assert.match(al.error, /already complete/);
    assert.equal(call(A, "inventory-allocate", { sku: "OAK-LEG", quantity: 10, workOrderId: "WO-OTHER" }).ok, true);
  });

  it("a product without a BOM records production without inventing stock moves, and says so", () => {
    const o = wo(A, { product: "Mystery widget", quantity: 3 });
    const r = call(A, "work-order-update", { id: o.id, quantityProduced: 3 });
    assert.equal(r.ok, true);
    assert.match(r.result.note, /no saved BOM/);
    assert.equal(call(A, "inventory-status").result.items.length, 0);
  });

  it("numbers are sequential per account, not random", () => {
    const a1 = wo(A, { product: "X" }), a2 = wo(A, { product: "Y" }), b1 = wo(B, { product: "Z" });
    assert.equal(a1.number, "WO-1001");
    assert.equal(a2.number, "WO-1002");
    assert.equal(b1.number, "WO-1001");
  });

  it("queued orders can be edited; started ones cannot; edits are validated", () => {
    stoolShop();
    const o = wo(A, { quantity: 10 });
    call(A, "work-order-release", { id: o.id });
    const e = call(A, "work-order-update", { id: o.id, quantity: 20, priority: "urgent" });
    assert.equal(e.ok, true);
    assert.equal(e.result.order.quantity, 20);
    assert.equal(e.result.order.released, false, "plan changed, reservation returned");
    assert.equal(stock(A, "OAK-LEG").allocated, 0);
    assert.equal(call(A, "work-order-update", { id: o.id, quantity: 0 }).ok, false);
    assert.equal(call(A, "work-order-update", { id: o.id, product: "  " }).ok, false);
    assert.equal(call(A, "work-order-update", { id: o.id, priority: "whenever" }).ok, false);
    call(A, "work-order-update", { id: o.id, quantityProduced: 1 });
    const late = call(A, "work-order-update", { id: o.id, quantity: 30 });
    assert.equal(late.ok, false);
    assert.match(late.error, /has started/);
  });

  it("stock moves are saved and one account cannot touch another's order", () => {
    stoolShop();
    const o = wo(A, { quantity: 4 });
    saves = 0;
    call(A, "work-order-update", { id: o.id, quantityProduced: 4 });
    assert.ok(saves > 0);
    assert.equal(call(B, "work-order-update", { id: o.id, quantityProduced: 1 }).ok, false);
    assert.equal(call(B, "work-order-release", { id: o.id }).ok, false);
  });
});
