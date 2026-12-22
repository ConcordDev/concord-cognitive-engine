// Operations step 7 (dossier B3, S10, S11, S12, supplychain-003): receiving
// that adds stock. The blocker: PO-1010 (200 oak legs) reached "received" and
// on hand stayed 120.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerSupplychain from "../domains/supplychain.js";
import registerManufacturing from "../domains/manufacturing.js";

const ACTIONS = new Map();
before(() => {
  const reg = (d, n, fn) => ACTIONS.set(`${d}.${n}`, fn);
  registerSupplychain(reg); registerManufacturing(reg);
});
let saves = 0;
beforeEach(() => {
  saves = 0;
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => { saves += 1; };
});
const A = { actor: { userId: "a" }, userId: "a" };
const B = { actor: { userId: "b" }, userId: "b" };
const ANON = { actor: { userId: "anon" }, userId: "anon" };
const call = (ctx, key, params = {}) => ACTIONS.get(key)(ctx, { id: null, data: {}, meta: {} }, params);
const sc = (ctx, name, params) => call(ctx, `supplychain.${name}`, params);
const mf = (ctx, name, params) => call(ctx, `manufacturing.${name}`, params);
const onHand = (ctx, sku) => mf(ctx, "inventory-status").result.items.find((i) => i.sku === sku)?.onHand;
function orderedPo(ctx, extra = {}) {
  const c = sc(ctx, "workOrderCreate", { item: "Oak leg", supplier: "TEST Supplier", quantity: 200, unitCost: 3.5, sku: "OAK-LEG", ...extra });
  assert.equal(c.ok, true, JSON.stringify(c));
  const id = c.result.workOrder.id;
  sc(ctx, "workOrderAdvance", { workOrderId: id, stage: "ordered" });
  return id;
}

describe("receiving adds stock", () => {
  it("the blocker: receive 120 of 200, PO stays open, on hand +120, lot created; the rest closes it", () => {
    mf(A, "inventory-upsert", { sku: "OAK-LEG", onHand: 120, unitCost: 3.5 });
    const id = orderedPo(A);
    const r = sc(A, "poReceive", { workOrderId: id, quantity: 120, lot: "OAK-L1" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.open, true);
    assert.equal(r.result.workOrder.stage, "ordered", "partial receipt leaves it open");
    assert.equal(r.result.workOrder.receivedQty, 120);
    assert.equal(onHand(A, "OAK-LEG"), 240);
    const lots = mf(A, "lots-list").result.lots;
    assert.ok(lots.some((l) => l.lotNumber === "OAK-L1" && l.sku === "OAK-LEG" && l.quantity === 120 && l.poNumber));
    assert.ok(saves > 0);

    const rest = sc(A, "poReceive", { workOrderId: id, quantity: 80 });
    assert.equal(rest.ok, true);
    assert.equal(rest.result.workOrder.stage, "received");
    assert.equal(onHand(A, "OAK-LEG"), 320);
    assert.equal(sc(A, "poReceive", { workOrderId: id, quantity: 1 }).ok, false, "fully received");
  });

  it("refuses over-receipt, bad quantities, missing SKU, duplicate lot, and receiving before it is ordered", () => {
    const c = sc(A, "workOrderCreate", { item: "Bolt", quantity: 10 });
    const id = c.result.workOrder.id;
    assert.match(sc(A, "poReceive", { workOrderId: id, quantity: 1, sku: "BOLT" }).error, /not been ordered/);
    sc(A, "workOrderAdvance", { workOrderId: id, stage: "ordered" });
    assert.match(sc(A, "poReceive", { workOrderId: id, quantity: 1 }).error, /SKU/);
    assert.match(sc(A, "poReceive", { workOrderId: id, quantity: 11, sku: "BOLT" }).error, /Only 10/);
    assert.equal(sc(A, "poReceive", { workOrderId: id, quantity: 0, sku: "BOLT" }).ok, false);
    assert.equal(sc(A, "poReceive", { workOrderId: id, quantity: -2, sku: "BOLT" }).ok, false);
    assert.equal(sc(A, "poReceive", { workOrderId: id, quantity: "abc", sku: "BOLT" }).ok, false);
    assert.equal(onHand(A, "BOLT"), undefined, "nothing was added by the refusals");
    assert.equal(sc(A, "poReceive", { workOrderId: id, quantity: 4, sku: "BOLT", lot: "L9" }).ok, true);
    assert.match(sc(A, "poReceive", { workOrderId: id, quantity: 2, sku: "BOLT", lot: "L9" }).error, /already exists/);
  });

  it("marking received without counting is refused; the cost follows what was paid (weighted average)", () => {
    mf(A, "inventory-upsert", { sku: "OAK-LEG", onHand: 100, unitCost: 3 });
    const id = orderedPo(A, { quantity: 100, unitCost: 5 });
    const jump = sc(A, "workOrderAdvance", { workOrderId: id, stage: "received" });
    assert.equal(jump.ok, false);
    assert.match(jump.error, /Use Receive/);
    assert.equal(sc(A, "workOrderAdvance", { workOrderId: id, stage: "closed" }).ok, false);
    sc(A, "poReceive", { workOrderId: id, quantity: 100 });
    const item = mf(A, "inventory-status").result.items.find((i) => i.sku === "OAK-LEG");
    assert.equal(item.onHand, 200);
    assert.equal(item.unitCost, 4);
    assert.equal(sc(A, "workOrderAdvance", { workOrderId: id, stage: "closed" }).ok, true);
  });

  it("approval records who and when; each stage records the actor", () => {
    const c = sc(A, "workOrderCreate", { item: "Resin", quantity: 5 });
    const id = c.result.workOrder.id;
    const adv = sc(A, "workOrderAdvance", { workOrderId: id });
    assert.equal(adv.result.workOrder.stage, "approved");
    assert.equal(adv.result.workOrder.approvedBy, "a");
    assert.ok(adv.result.workOrder.approvedAt > 0);
    assert.ok(adv.result.workOrder.history.every((h) => h.by === "a" && h.at > 0));
  });

  it("input validation: junk and negative numbers are refused, not coerced", () => {
    assert.equal(sc(A, "workOrderCreate", { item: "X", quantity: "lots" }).ok, false);
    assert.equal(sc(A, "workOrderCreate", { item: "X", quantity: -5 }).ok, false);
    assert.equal(sc(A, "workOrderCreate", { item: "X", quantity: 0 }).ok, false);
    assert.equal(sc(A, "workOrderCreate", { item: "X", quantity: 5, unitCost: -1 }).ok, false);
    assert.equal(sc(A, "workOrderCreate", { item: "X", quantity: 5, unitCost: "free" }).ok, false);
    assert.equal(sc(A, "workOrderCreate", { item: "X" }).ok, true, "quantity defaults to 1 when omitted");
  });

  it("reorder suggestions: 20 available, reorder at 100 -> order 80; open POs are subtracted; supplier remembered", () => {
    mf(A, "inventory-upsert", { sku: "OAK-LEG", name: "Oak leg", onHand: 20, reorderPoint: 100, unitCost: 3.5 });
    const first = sc(A, "reorderSuggestions").result.suggestions;
    assert.deepEqual(first.map((x) => [x.sku, x.quantity, x.supplier]), [["OAK-LEG", 80, null]]);
    orderedPo(A, { quantity: 50, supplier: "TEST Supplier" });
    const after = sc(A, "reorderSuggestions").result.suggestions;
    assert.equal(after[0].quantity, 30);
    assert.equal(after[0].onOrder, 50);
    assert.equal(after[0].supplier, "TEST Supplier");
    mf(A, "inventory-upsert", { sku: "FINE", onHand: 500, reorderPoint: 10 });
    assert.equal(sc(A, "reorderSuggestions").result.suggestions.some((x) => x.sku === "FINE"), false);
  });

  it("accounts are separate; anonymous callers cannot receive", () => {
    const id = orderedPo(A);
    assert.equal(sc(B, "poReceive", { workOrderId: id, quantity: 1, sku: "OAK-LEG" }).ok, false);
    assert.equal(sc(ANON, "poReceive", { workOrderId: id, quantity: 1, sku: "OAK-LEG" }).ok, false);
    assert.equal(sc(B, "reorderSuggestions").result.suggestions.length, 0);
  });
});
