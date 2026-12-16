// logistics-shipment-items-008.test.js
// FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
// read-only to the fixer; this file is offered as the ticket's gate
// evidence, not as a suite edit).
//
// FIX-logistics-008 — a shipment had no line items anywhere: the
// create form offered no items field and shipments-create stored
// none, so what was IN the shipment could not be recorded. The
// handler now accepts items rows ({description, quantity}),
// sanitized: blank descriptions and non-positive quantities dropped,
// descriptions capped at 120 chars. On the pristine handler the
// stored shipment has no items field and this test fails. Harness
// mirrors logistics-domain-parity.test.js.
//
// Run: node --test server/tests/logistics-shipment-items-008.test.js

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerLogisticsActions from "../domains/logistics.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`logistics.${name}`);
  assert.ok(fn, `logistics.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}
before(() => { registerLogisticsActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});
const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };

describe("FIX-logistics-008 — shipments carry line items", () => {
  it("stores sanitized items and returns them on get", () => {
    const r = call("shipments-create", ctxA, {
      origin: "Poughkeepsie", destination: "Albany",
      items: [
        { description: "  Crated pumps ", quantity: 2 },
        { description: "", quantity: 5 },
        { description: "Bolts", quantity: 0 },
        { description: "Gaskets", quantity: "3" },
      ],
    });
    assert.equal(r.ok, true);
    assert.deepEqual(r.result.shipment.items, [
      { description: "Crated pumps", quantity: 2 },
      { description: "Gaskets", quantity: 3 },
    ]);
    const got = call("shipments-get", ctxA, { id: r.result.shipment.id });
    assert.deepEqual(got.result.shipment.items, r.result.shipment.items);
  });

  it("a shipment without items stores an empty list, not undefined", () => {
    const r = call("shipments-create", ctxA, { origin: "A", destination: "B" });
    assert.deepEqual(r.result.shipment.items, []);
  });
});
