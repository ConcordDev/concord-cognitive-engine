// FIX-logistics-006 (server leg) — shipments-create must refuse an
// out-of-range estimated delivery date instead of storing it verbatim
// ('275760-01-01' saved silently before the fix). Drives the real
// domain module with a fake registerLensAction.
import { test } from "node:test";
import assert from "node:assert/strict";
import registerLogisticsActions from "../domains/logistics.js";

globalThis._concordSTATE = {};

const handlers = new Map();
registerLogisticsActions((domain, action, handler) => {
  handlers.set(`${domain}:${action}`, handler);
});
const create = handlers.get("logistics:shipments-create");
const list = handlers.get("logistics:shipments-list");
const ctx = { actor: { userId: "owner-1" } };

test("an absurd estimated delivery date is refused with a message and nothing is stored", () => {
  const r = create(ctx, null, { origin: "A", destination: "B", weightLbs: 10, estimatedDelivery: "275760-01-01" });
  assert.equal(r.ok, false);
  assert.match(r.message, /Estimated delivery must be a valid date/);
  const after = list(ctx, null, {});
  assert.equal((after.result?.shipments || after.shipments || []).length, 0);
});

test("a sane estimated delivery date is accepted and stored", () => {
  const r = create(ctx, null, { origin: "A", destination: "B", weightLbs: 10, estimatedDelivery: "2027-01-01" });
  assert.equal(r.ok, true);
  assert.equal((r.result?.shipment || r.shipment)?.estimatedDelivery, "2027-01-01");
});

test("no estimated delivery date is accepted", () => {
  const r = create(ctx, null, { origin: "A", destination: "B", weightLbs: 10 });
  assert.equal(r.ok, true);
  assert.equal((r.result?.shipment || r.shipment)?.estimatedDelivery, null);
});

test("a garbage date string is refused", () => {
  const r = create(ctx, null, { origin: "A", destination: "B", weightLbs: 10, estimatedDelivery: "not-a-date" });
  assert.equal(r.ok, false);
});
