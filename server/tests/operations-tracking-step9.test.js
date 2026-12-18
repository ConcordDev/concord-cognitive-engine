// Operations step 9 (dossier S17, B-status): status comes from real events.
// A mocked carrier event moves a saved shipment; a typed change sets "by hand".
import { describe, it, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import registerLogistics from "../domains/logistics.js";
import registerManufacturing from "../domains/manufacturing.js";

const ACTIONS = new Map();
before(() => {
  const reg = (d, n, fn) => ACTIONS.set(`${d}.${n}`, fn);
  registerLogistics(reg); registerManufacturing(reg);
});
const realFetch = globalThis.fetch;
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  process.env.SHIPENGINE_API_KEY = "test-key";
});
afterEach(() => { globalThis.fetch = realFetch; delete process.env.SHIPENGINE_API_KEY; });
const A = { actor: { userId: "a" }, userId: "a" };
const call = (key, params = {}) => ACTIONS.get(key)(A, { id: null, data: {}, meta: {} }, params);
const mock = (status_code) => {
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ status_code, estimated_delivery_date: "2027-01-05", events: [{ occurred_at: "2026-12-20T09:00:00Z", city_locality: "Leeds", state_province: "", country_code: "GB", description: "Departed" }] }) });
};

describe("status from real events", () => {
  it("a carrier event moves the saved shipment and marks it not-by-hand", async () => {
    const c = call("logistics.shipments-create", { origin: "Hull", destination: "Leeds", trackingNumber: "1Z9" });
    const id = c.result.shipment.id;
    assert.equal(c.result.shipment.statusByHand, true, "a new record starts as typed by hand");
    mock("IT");
    const r = await call("logistics.shipment-track", { trackingNumber: "1Z9", carrier: "UPS" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.shipment.id, id, "updates the saved shipment, not a stray copy");
    assert.equal(r.result.shipment.status, "in_transit");
    assert.equal(r.result.shipment.statusByHand, false);
    assert.equal(r.result.shipment.currentLocation, "Leeds, GB");
    assert.equal(call("logistics.shipments-list").result.shipments.length, 1);
  });

  it("a person typing a status sets by-hand again", async () => {
    const c = call("logistics.shipments-create", { origin: "Hull", destination: "Leeds", trackingNumber: "1Z9" });
    mock("DE");
    await call("logistics.shipment-track", { shipmentId: c.result.shipment.id });
    assert.equal(call("logistics.shipments-get", { id: c.result.shipment.id }).result.shipment.status, "delivered");
    const s = call("logistics.shipments-set-status", { id: c.result.shipment.id, status: "exception" });
    assert.equal(s.result.shipment.statusByHand, true);
  });

  it("a tracking number we have not saved becomes one shipment", async () => {
    mock("AC");
    const r = await call("logistics.shipment-track", { trackingNumber: "NEW1", carrier: "FedEx" });
    assert.equal(r.result.shipment.status, "picked_up");
    assert.equal(call("logistics.shipments-list").result.shipments.length, 1);
  });

  it("an unknown carrier word leaves the status alone", async () => {
    const c = call("logistics.shipments-create", { origin: "Hull", destination: "Leeds", trackingNumber: "1Z9" });
    mock("UN");
    const r = await call("logistics.shipment-track", { trackingNumber: "1Z9" });
    assert.equal(r.result.shipment.status, "label_created");
    assert.equal(r.result.shipment.id, c.result.shipment.id);
  });

  it("a carrier 'in transit' on unshipped stock is recorded and warns about the shortfall", async () => {
    call("manufacturing.inventory-upsert", { sku: "STOOL", kind: "finished_good", onHand: 3 });
    const c = call("logistics.shipments-create", { origin: "W", destination: "C", trackingNumber: "T9", items: [{ sku: "STOOL", description: "Stool", quantity: 5 }] });
    mock("IT");
    const r = await call("logistics.shipment-track", { shipmentId: c.result.shipment.id });
    assert.equal(r.ok, true);
    assert.equal(r.result.shipment.status, "in_transit");
    assert.match(r.result.warning, /STOOL/);
    assert.equal(call("manufacturing.inventory-status").result.items.find((i) => i.sku === "STOOL").onHand, 3);
  });

  it("a GPS track from a shipment needs cities and says plainly when the lookup fails", async () => {
    const empty = call("logistics.shipments-create", { origin: "Hull", destination: "Leeds" });
    // The geocoder is a guarded public fetch, so a sandbox with no egress is an honest failure, not a made-up position.
    const r = await call("logistics.gps-track-from-shipment", { shipmentId: empty.result.shipment.id });
    assert.equal(r.ok, false);
    assert.match(r.error, /Could not look up the cities/);
    assert.equal((await call("logistics.gps-track-from-shipment", { shipmentId: "nope" })).ok, false);
    const noCity = call("logistics.shipments-create", { origin: "", destination: "Leeds", direction: "inbound", poNumber: "" });
    assert.equal(noCity.ok, false, "origin required unless it comes from a PO");
  });
});
