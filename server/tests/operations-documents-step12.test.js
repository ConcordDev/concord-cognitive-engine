// Operations step 12 (dossier: packing slip and PO PDFs). The PDFs are
// uncompressed so the test can read the text off the page and snapshot it.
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
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});
const A = { actor: { userId: "a" }, userId: "a" };
const B = { actor: { userId: "b" }, userId: "b" };
const call = (ctx, key, params = {}) => ACTIONS.get(key)(ctx, { id: null, data: {}, meta: {} }, params);

// Text shown on the page: every hex string inside a TJ/Tj operator, decoded.
function pageText(base64) {
  const raw = Buffer.from(base64, "base64").toString("latin1");
  assert.ok(raw.startsWith("%PDF-"), "is a PDF");
  const out = [];
  for (const arr of raw.matchAll(/\[([^\]]*)\]\s*TJ/g)) {
    out.push([...arr[1].matchAll(/<([0-9a-fA-F]+)>/g)].map((h) => Buffer.from(h[1], "hex").toString("latin1")).join(""));
  }
  return out.join("\n");
}

describe("packing slip PDF", () => {
  it("names the shipment, its address and its lines, and says it is not a label", async () => {
    call(A, "manufacturing.inventory-upsert", { sku: "STOOL", name: "Stool", onHand: 80 });
    const c = call(A, "logistics.shipments-create", { origin: "Leeds", destination: "Hull", carrier: "Acme", items: [{ sku: "STOOL", description: "Oak stool", quantity: 50 }] });
    assert.equal(c.ok, true, JSON.stringify(c));
    const r = await call(A, "logistics.packing-slip-pdf", { shipmentId: c.result.shipment.id });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.match(r.result.fileName, /^packing-slip-SH-1001\.pdf$/);
    const t = pageText(r.result.base64);
    for (const s of ["Packing slip", "Shipment: SH-1001", "Ship from: Leeds", "Ship to: Hull", "Carrier: Acme", "STOOL", "Oak stool", "not a carrier label"]) {
      assert.ok(t.includes(s), `page text has "${s}":\n${t}`);
    }
  });
  it("refuses an unknown shipment and another account's shipment", async () => {
    const c = call(A, "logistics.shipments-create", { origin: "Leeds", destination: "Hull" });
    assert.equal((await call(A, "logistics.packing-slip-pdf", { shipmentId: "nope" })).ok, false);
    assert.equal((await call(B, "logistics.packing-slip-pdf", { shipmentId: c.result.shipment.id })).ok, false);
  });
});

describe("purchase order PDF", () => {
  it("shows supplier, quantity and unit price, and says it is not a signed order", async () => {
    const po = call(A, "supplychain.workOrderCreate", { item: "Oak board", sku: "OAK", supplier: "Timber Ltd", quantity: 40, unitCost: 12.5 });
    assert.equal(po.ok, true, JSON.stringify(po));
    const r = await call(A, "supplychain.poPdf", { workOrderId: po.result.workOrder?.id || po.result.order?.id });
    assert.equal(r.ok, true, JSON.stringify(r));
    const t = pageText(r.result.base64);
    for (const s of ["Purchase order PO-", "Supplier: Timber Ltd", "Oak board", "$12.50", "$500.00", "not a signed contract"]) {
      assert.ok(t.includes(s), `page text has "${s}":\n${t}`);
    }
  });
  it("shows 'not set' rather than $0.00 when no price was entered", async () => {
    const po = call(A, "supplychain.workOrderCreate", { item: "Screws", quantity: 10 });
    const r = await call(A, "supplychain.poPdf", { workOrderId: (po.result.workOrder || po.result.order).id });
    assert.ok(pageText(r.result.base64).includes("not set"));
    assert.ok(!pageText(r.result.base64).includes("$0.00"));
  });
  it("refuses an unknown order", async () => {
    assert.equal((await call(A, "supplychain.poPdf", { workOrderId: "nope" })).ok, false);
  });
});

describe("route planner stop limit", () => {
  it("11 stops without coordinates is refused with the limit named", async () => {
    const stops = Array.from({ length: 11 }, (_, i) => `Stop ${i + 1}`);
    const r = await call(A, "logistics.route-optimize", { stops });
    assert.equal(r.ok, false);
    assert.match(r.error, /too many stops to geocode: 11 > 10/);
  });
});
