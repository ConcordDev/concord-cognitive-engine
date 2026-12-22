// Operations step 8 (dossier S5, S16, supplychain/logistics shared store):
// one shipments store. Outbound 50 stools drops finished goods by 50; an
// inbound shipment is made from a PO; both lenses see the same records.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerSupplychain from "../domains/supplychain.js";
import registerManufacturing from "../domains/manufacturing.js";
import registerLogistics from "../domains/logistics.js";

const ACTIONS = new Map();
before(() => {
  const reg = (d, n, fn) => ACTIONS.set(`${d}.${n}`, fn);
  registerSupplychain(reg); registerManufacturing(reg); registerLogistics(reg);
});
let saves = 0;
beforeEach(() => {
  saves = 0;
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => { saves += 1; };
});
const A = { actor: { userId: "a" }, userId: "a" };
const B = { actor: { userId: "b" }, userId: "b" };
const call = (ctx, key, params = {}) => ACTIONS.get(key)(ctx, { id: null, data: {}, meta: {} }, params);
const sc = (ctx, n, p) => call(ctx, `supplychain.${n}`, p);
const mf = (ctx, n, p) => call(ctx, `manufacturing.${n}`, p);
const lg = (ctx, n, p) => call(ctx, `logistics.${n}`, p);
const onHand = (ctx, sku) => mf(ctx, "inventory-status").result.items.find((i) => i.sku === sku)?.onHand;

describe("one shipments store", () => {
  it("a shipment made in Logistics shows in Control Tower and back, numbered SH-1001, SH-1002", () => {
    const a = lg(A, "shipments-create", { origin: "Leeds", destination: "Hull" });
    assert.equal(a.ok, true, JSON.stringify(a));
    assert.equal(a.result.shipment.reference, "SH-1001");
    const b = sc(A, "shipmentCreate", { origin: "Hull", destination: "Rotterdam" });
    assert.equal(b.result.shipment.reference, "SH-1002");
    assert.equal(sc(A, "shipmentList").result.shipments.length, 2);
    assert.equal(lg(A, "shipments-list").result.shipments.length, 2);
    assert.equal(sc(B, "shipmentList").result.shipments.length, 0, "other accounts see none");
  });

  it("the blocker: shipping 50 stools drops finished goods by 50, once", () => {
    mf(A, "inventory-upsert", { sku: "STOOL", kind: "finished_good", onHand: 80 });
    const c = lg(A, "shipments-create", { origin: "Workshop", destination: "Customer", direction: "outbound", items: [{ sku: "STOOL", description: "Oak stool", quantity: 50 }] });
    assert.equal(c.ok, true, JSON.stringify(c));
    assert.equal(onHand(A, "STOOL"), 80, "nothing leaves until it ships");
    const d = lg(A, "shipments-dispatch", { id: c.result.shipment.id });
    assert.equal(d.ok, true, JSON.stringify(d));
    assert.equal(onHand(A, "STOOL"), 30);
    assert.equal(d.result.shipment.status, "picked_up");
    lg(A, "shipments-set-status", { id: c.result.shipment.id, status: "in_transit" });
    assert.equal(onHand(A, "STOOL"), 30, "moving on does not take stock twice");
  });

  it("refuses to ship more than is free and leaves stock alone", () => {
    mf(A, "inventory-upsert", { sku: "STOOL", kind: "finished_good", onHand: 10 });
    const c = lg(A, "shipments-create", { origin: "W", destination: "C", items: [{ sku: "STOOL", description: "Stool", quantity: 50 }] });
    const d = lg(A, "shipments-dispatch", { id: c.result.shipment.id });
    assert.equal(d.ok, false);
    assert.match(d.message, /STOOL/);
    assert.equal(onHand(A, "STOOL"), 10);
    assert.equal(sc(A, "shipmentList").result.shipments[0].status, "label_created");
  });

  it("refuses stock lines for an unknown SKU", () => {
    const c = lg(A, "shipments-create", { origin: "W", destination: "C", items: [{ sku: "NOPE", description: "x", quantity: 1 }] });
    assert.equal(c.ok, false);
    assert.equal(c.error, "unknown_sku");
  });

  it("an inbound shipment is made from a PO: items and origin come from the order; an unknown PO is refused", () => {
    const po = sc(A, "workOrderCreate", { item: "Oak leg", supplier: "TEST Supplier", quantity: 200, unitCost: 3.5, sku: "OAK-LEG" }).result.workOrder;
    const bad = lg(A, "shipments-create", { direction: "inbound", poNumber: "PO-9999", destination: "Workshop" });
    assert.equal(bad.ok, false);
    assert.equal(bad.error, "po_not_found");
    const ok = lg(A, "shipments-create", { direction: "inbound", poNumber: po.poNumber, destination: "Workshop" });
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.equal(ok.result.shipment.origin, "TEST Supplier");
    assert.deepEqual(ok.result.shipment.items.map((i) => [i.sku, i.quantity]), [["OAK-LEG", 200]]);
    // Inbound never takes stock off the shelf.
    mf(A, "inventory-upsert", { sku: "OAK-LEG", onHand: 5 });
    lg(A, "shipments-set-status", { id: ok.result.shipment.id, status: "delivered" });
    assert.equal(onHand(A, "OAK-LEG"), 5);
  });

  it("Control Tower checkpoints move stock the same way and survive delete", () => {
    mf(A, "inventory-upsert", { sku: "STOOL", kind: "finished_good", onHand: 20 });
    const c = sc(A, "shipmentCreate", { origin: "W", destination: "C", items: [{ sku: "STOOL", quantity: 5, description: "Stool" }] });
    const r = sc(A, "shipmentCheckpoint", { shipmentId: c.result.shipment.id, status: "in_transit", location: "Hull" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(onHand(A, "STOOL"), 15);
    assert.equal(sc(A, "shipmentDelete", { shipmentId: c.result.shipment.id }).ok, true);
    assert.equal(lg(A, "shipments-list").result.shipments.length, 0);
  });

  it("saves are requested on create and dispatch", () => {
    mf(A, "inventory-upsert", { sku: "S", kind: "finished_good", onHand: 5 });
    saves = 0;
    const c = lg(A, "shipments-create", { origin: "W", destination: "C", items: [{ sku: "S", description: "s", quantity: 1 }] });
    lg(A, "shipments-dispatch", { id: c.result.shipment.id });
    assert.ok(saves >= 2);
  });
});
