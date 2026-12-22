// Operations step 4 (dossier B6): Manufacturing and the Logistics Warehouse
// share one stock store. A SKU added in either shows in the other; counts and
// bin moves are saved; lots can name a SKU.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerManufacturing from "../domains/manufacturing.js";
import registerLogistics from "../domains/logistics.js";

const ACTIONS = new Map();
const register = (d, n, fn) => ACTIONS.set(`${d}.${n}`, fn);
before(() => { registerManufacturing(register); registerLogistics(register); });

let saves = 0;
beforeEach(() => {
  saves = 0;
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => { saves += 1; };
});
const A = { actor: { userId: "a" }, userId: "a" };
const B = { actor: { userId: "b" }, userId: "b" };
const call = (ctx, key, params = {}) => ACTIONS.get(key)(ctx, { id: null, data: {}, meta: {} }, params);

describe("one stock store", () => {
  it("a SKU added in Manufacturing appears in the Warehouse", () => {
    call(A, "manufacturing.inventory-upsert", { sku: "OAK-LEG", name: "Oak leg", onHand: 120, reorderPoint: 100, unitCost: 3.5, location: "Rack 2" });
    const r = call(A, "logistics.inventory-list");
    assert.equal(r.result.items.length, 1);
    assert.deepEqual(
      { sku: r.result.items[0].sku, quantity: r.result.items[0].quantity, bin: r.result.items[0].bin, reorderPoint: r.result.items[0].reorderPoint },
      { sku: "OAK-LEG", quantity: 120, bin: "Rack 2", reorderPoint: 100 });
    assert.equal(r.result.items[0].daysOfStock, null, "no invented days of stock");
  });

  it("a SKU added in the Warehouse appears on the shop floor", () => {
    const add = call(A, "logistics.inventory-add", { sku: "BOLT-8", name: "M8 bolt", quantity: 500, bin: "Bin 4", reorderPoint: 50 });
    assert.equal(add.ok, true);
    assert.ok(saves > 0);
    const st = call(A, "manufacturing.inventory-status");
    assert.equal(st.result.items[0].sku, "BOLT-8");
    assert.equal(st.result.items[0].onHand, 500);
  });

  it("count sets on hand, reports the difference, and is saved; allocated stock limits it", () => {
    call(A, "manufacturing.inventory-upsert", { sku: "S1", onHand: 100 });
    call(A, "manufacturing.inventory-allocate", { sku: "S1", quantity: 30, workOrderId: "WO-1" });
    saves = 0;
    const c = call(A, "logistics.inventory-count", { sku: "S1", counted: 90 });
    assert.equal(c.ok, true);
    assert.equal(c.result.difference, -10);
    assert.ok(saves > 0);
    assert.equal(call(A, "logistics.inventory-count", { sku: "S1", counted: 20 }).ok, false);
    assert.equal(call(A, "logistics.inventory-count", { sku: "S1", counted: -1 }).ok, false);
    assert.equal(call(A, "logistics.inventory-count", { sku: "S1", counted: "abc" }).ok, false);
  });

  it("move changes the bin and refuses an empty bin or unknown SKU", () => {
    call(A, "logistics.inventory-add", { sku: "S2", quantity: 5 });
    assert.equal(call(A, "logistics.inventory-move", { sku: "S2", bin: "Aisle 9" }).result.to, "Aisle 9");
    assert.equal(call(A, "manufacturing.inventory-status").result.items[0].location, "Aisle 9");
    assert.equal(call(A, "logistics.inventory-move", { sku: "S2", bin: "  " }).ok, false);
    assert.equal(call(A, "logistics.inventory-move", { sku: "NOPE", bin: "x" }).ok, false);
  });

  it("add refuses a blank or duplicate SKU and bad numbers", () => {
    assert.equal(call(A, "logistics.inventory-add", { sku: "" }).ok, false);
    call(A, "logistics.inventory-add", { sku: "D1", quantity: 1 });
    assert.equal(call(A, "logistics.inventory-add", { sku: "D1", quantity: 1 }).ok, false);
    assert.equal(call(A, "logistics.inventory-add", { sku: "D2", quantity: -3 }).ok, false);
    assert.equal(call(A, "logistics.inventory-add", { sku: "D3", reorderPoint: "x" }).ok, false);
  });

  it("two accounts do not see each other's stock", () => {
    call(A, "logistics.inventory-add", { sku: "ONLY-A", quantity: 1 });
    assert.equal(call(B, "logistics.inventory-list").result.items.length, 0);
    assert.equal(call(B, "logistics.inventory-count", { sku: "ONLY-A", counted: 9 }).ok, false);
  });

  it("a lot can name a SKU that exists, and is refused for one that does not", () => {
    call(A, "logistics.inventory-add", { sku: "OAK-LEG", quantity: 10 });
    assert.equal(call(A, "manufacturing.lot-register", { lotNumber: "L1", material: "Oak", sku: "OAK-LEG" }).result.lot.sku, "OAK-LEG");
    assert.equal(call(A, "manufacturing.lot-register", { lotNumber: "L2", material: "Oak", sku: "GHOST" }).ok, false);
    assert.equal(call(A, "manufacturing.lot-register", { lotNumber: "L3", material: "Oak" }).result.lot.sku, null);
  });
});
