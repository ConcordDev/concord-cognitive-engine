// LG-F1 — the On-Time Rate scored 0% for a shipment delivered ON
// its estimated date (Pair 3 post-deploy re-walk, 2026-12-04:
// estimated 2026-12-04, delivered 07:10 ET).
//
// Mechanism: the on-time comparison parsed the date-only estimate
// as UTC midnight and added a 12-hour grace — a deadline of noon
// UTC on the estimated date. A 07:10 ET delivery (12:10 UTC)
// missed it by ten minutes and scored late, while the same
// scenario delivered before 07:00 ET (the Dec 2 sitting) scored
// 100% on the same code. A date-only estimate names a calendar
// date, not an instant: a delivery anywhere on that date is on
// time. Timestamp estimates keep the instant comparison with its
// 12-hour grace. The cure is one shared predicate
// (deliveryOnTime) at all three computation sites:
// dashboard-summary, delay-risk-score's carrier history, and
// carrier-scorecard.
import { test } from "node:test";
import assert from "node:assert/strict";
import registerLogisticsActions from "../domains/logistics.js";

globalThis._concordSTATE = {};

const handlers = new Map();
registerLogisticsActions((domain, action, handler) => {
  handlers.set(`${domain}:${action}`, handler);
});
const create = handlers.get("logistics:shipments-create");
const setStatus = handlers.get("logistics:shipments-set-status");
const summary = handlers.get("logistics:dashboard-summary");
const addCarrier = handlers.get("logistics:carriers-add");
const scorecard = handlers.get("logistics:carrier-scorecard");
const riskScore = handlers.get("logistics:delay-risk-score");

const ctxFor = (userId) => ({ actor: { userId } });

// Create a shipment, advance it to delivered, then pin its
// actualDelivery to a fixed instant (set-status stamps "now";
// the returned record is the stored one, so the pin is exact).
function makeDelivered(ctx, { estimatedDelivery, actualDelivery, carrierId = "" }) {
  const r = create(ctx, null, {
    origin: "A", destination: "B", weightLbs: 10, carrierId, estimatedDelivery,
  });
  assert.equal(r.ok, true);
  const shipment = r.result.shipment;
  const d = setStatus(ctx, null, { id: shipment.id, status: "delivered" });
  assert.equal(d.ok, true);
  shipment.actualDelivery = actualDelivery;
  return shipment;
}

test("LG-F1: a delivery at 07:10 ET on its estimated date is on time", () => {
  const ctx = ctxFor("lgf1-filed");
  makeDelivered(ctx, {
    estimatedDelivery: "2026-12-04",
    actualDelivery: "2026-12-04T12:10:00.000Z", // 07:10 EST
  });
  const sum = summary(ctx, null, {});
  assert.equal(sum.result.onTimePct, 100);
});

test("LG-F1: a late-evening delivery on its estimated date is on time", () => {
  const ctx = ctxFor("lgf1-evening");
  makeDelivered(ctx, {
    estimatedDelivery: "2026-12-04",
    actualDelivery: "2026-12-04T23:30:00.000Z",
  });
  const sum = summary(ctx, null, {});
  assert.equal(sum.result.onTimePct, 100);
});

test("guard: a delivery the day after its estimated date is late", () => {
  const ctx = ctxFor("lgf1-nextday");
  makeDelivered(ctx, {
    estimatedDelivery: "2026-12-04",
    actualDelivery: "2026-12-05T12:10:00.000Z",
  });
  const sum = summary(ctx, null, {});
  assert.equal(sum.result.onTimePct, 0);
});

test("guard: a delivery the day before its estimated date is on time", () => {
  const ctx = ctxFor("lgf1-early");
  makeDelivered(ctx, {
    estimatedDelivery: "2026-12-04",
    actualDelivery: "2026-12-03T12:10:00.000Z",
  });
  const sum = summary(ctx, null, {});
  assert.equal(sum.result.onTimePct, 100);
});

test("guard: a timestamp estimate keeps its 12-hour grace", () => {
  const inside = ctxFor("lgf1-grace-in");
  makeDelivered(inside, {
    estimatedDelivery: "2026-12-04T09:00:00.000Z",
    actualDelivery: "2026-12-04T20:00:00.000Z", // 11h after the estimate
  });
  assert.equal(summary(inside, null, {}).result.onTimePct, 100);

  const outside = ctxFor("lgf1-grace-out");
  makeDelivered(outside, {
    estimatedDelivery: "2026-12-04T09:00:00.000Z",
    actualDelivery: "2026-12-04T22:00:00.000Z", // 13h after the estimate
  });
  assert.equal(summary(outside, null, {}).result.onTimePct, 0);
});

test("LG-F1: the carrier scorecard reads the same date semantics", () => {
  const ctx = ctxFor("lgf1-scorecard");
  const car = addCarrier(ctx, null, { name: "Date Lines", code: "DTL", modes: ["parcel"] });
  assert.equal(car.ok, true);
  makeDelivered(ctx, {
    estimatedDelivery: "2026-12-04",
    actualDelivery: "2026-12-04T12:10:00.000Z",
    carrierId: car.result.carrier.id,
  });
  const cards = scorecard(ctx, null, {}).result.scorecards;
  assert.equal(cards.length, 1);
  assert.equal(cards[0].onTimePct, 100);
});

test("LG-F1: delay-risk carrier history does not charge same-date deliveries as late", () => {
  const ctx = ctxFor("lgf1-risk");
  const car = addCarrier(ctx, null, { name: "Risk Lines", code: "RSK", modes: ["parcel"] });
  assert.equal(car.ok, true);
  const carrierId = car.result.carrier.id;
  makeDelivered(ctx, {
    estimatedDelivery: "2026-12-04",
    actualDelivery: "2026-12-04T12:10:00.000Z",
    carrierId,
  });
  makeDelivered(ctx, {
    estimatedDelivery: "2026-12-03",
    actualDelivery: "2026-12-03T18:45:00.000Z",
    carrierId,
  });
  const live = create(ctx, null, {
    origin: "A", destination: "B", weightLbs: 10, carrierId, estimatedDelivery: "2026-12-06",
  });
  assert.equal(live.ok, true);
  setStatus(ctx, null, { id: live.result.shipment.id, status: "in_transit" });
  const risk = riskScore(ctx, null, { shipmentId: live.result.shipment.id });
  assert.equal(risk.ok, true);
  assert.equal(
    risk.result.factors.some((f) => f.factor === "carrier_history"),
    false,
  );
});
