// server/tests/forecast-alert-update.test.js
//
// FIX-forecast-004 (edit leg) — forecast alert subscriptions could be
// created, listed and removed, but never edited: changing a trigger or a
// confidence floor meant deleting the subscription and losing its id and
// fire history. updateAlertSub (wrapped by the forecast.updateAlert macro
// in server.js) edits in place. These tests exercise the library function
// against a real in-memory schema, mirroring forecast-domain-parity's
// harness: identity + history preserved, validation identical to create,
// ownership enforced on every path.

import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import {
  createAlertSub,
  listAlertSubs,
  updateAlertSub,
} from "../lib/world-forecast.js";

let db;
const WORLD = "concordia-hub";

beforeEach(() => {
  db = new Database(":memory:");
});

function seedSub(overrides = {}) {
  const r = createAlertSub(db, "user_a", {
    worldId: WORLD, kind: "severe_event", minConfidence: 0.7, ...overrides,
  });
  assert.equal(r.ok, true);
  return r.subscription;
}

describe("FIX-forecast-004 — updateAlertSub edits in place", () => {
  it("updates kind, minConfidence and weatherKinds, preserving id and createdAt", () => {
    const sub = seedSub();
    const r = updateAlertSub(db, "user_a", sub.id, {
      kind: "weather", minConfidence: 0.85, weatherKinds: ["storm", "snow"],
    });
    assert.equal(r.ok, true);
    assert.equal(r.subscription.id, sub.id);
    assert.equal(r.subscription.kind, "weather");
    assert.equal(r.subscription.minConfidence, 0.85);
    assert.deepEqual(r.subscription.weatherKinds, ["storm", "snow"]);
    assert.equal(r.subscription.createdAt, sub.createdAt);
    const listed = listAlertSubs(db, "user_a", WORLD);
    assert.equal(listed.length, 1);
    assert.equal(listed[0].kind, "weather");
  });

  it("preserves lastFiredAt across an edit", () => {
    const sub = seedSub();
    db.prepare(`UPDATE forecast_alert_subs SET last_fired_at = 1700000000 WHERE id = ?`).run(sub.id);
    const r = updateAlertSub(db, "user_a", sub.id, { minConfidence: 0.5 });
    assert.equal(r.ok, true);
    assert.equal(r.subscription.lastFiredAt, 1700000000);
    assert.equal(r.subscription.minConfidence, 0.5);
    // Untouched fields keep their values.
    assert.equal(r.subscription.kind, "severe_event");
  });

  it("a partial edit (kind only) keeps confidence and weather kinds", () => {
    const sub = seedSub({ kind: "weather", weatherKinds: ["fog"] });
    const r = updateAlertSub(db, "user_a", sub.id, { kind: "drift" });
    assert.equal(r.ok, true);
    assert.equal(r.subscription.kind, "drift");
    assert.equal(r.subscription.minConfidence, 0.7);
    assert.deepEqual(r.subscription.weatherKinds, ["fog"]);
  });

  it("clearing weatherKinds with an empty array stores none", () => {
    const sub = seedSub({ kind: "weather", weatherKinds: ["fog", "snow"] });
    const r = updateAlertSub(db, "user_a", sub.id, { weatherKinds: [] });
    assert.equal(r.ok, true);
    assert.deepEqual(r.subscription.weatherKinds, []);
  });

  it("refuses an invalid kind (bad_kind) and a blank kind, changing nothing", () => {
    const sub = seedSub();
    assert.equal(updateAlertSub(db, "user_a", sub.id, { kind: "nonsense" }).ok, false);
    assert.equal(updateAlertSub(db, "user_a", sub.id, { kind: "nonsense" }).reason, "bad_kind");
    assert.equal(updateAlertSub(db, "user_a", sub.id, { kind: "" }).reason, "bad_kind");
    assert.equal(listAlertSubs(db, "user_a", WORLD)[0].kind, "severe_event");
  });

  it("refuses an out-of-range confidence floor, changing nothing", () => {
    const sub = seedSub();
    assert.equal(updateAlertSub(db, "user_a", sub.id, { minConfidence: 1.5 }).ok, false);
    assert.equal(updateAlertSub(db, "user_a", sub.id, { minConfidence: -0.2 }).ok, false);
    assert.equal(listAlertSubs(db, "user_a", WORLD)[0].minConfidence, 0.7);
  });

  it("is owner-scoped: another user's subscription is not_found and unchanged", () => {
    const sub = seedSub();
    const r = updateAlertSub(db, "user_b", sub.id, { kind: "drift" });
    assert.equal(r.ok, false);
    assert.equal(r.reason, "not_found");
    assert.equal(listAlertSubs(db, "user_a", WORLD)[0].kind, "severe_event");
  });

  it("an unknown id is not_found; missing inputs refuse", () => {
    seedSub();
    assert.equal(updateAlertSub(db, "user_a", "fas_nope", { kind: "drift" }).reason, "not_found");
    assert.equal(updateAlertSub(db, "user_a", null, { kind: "drift" }).reason, "missing_inputs");
    assert.equal(updateAlertSub(db, null, "fas_x", { kind: "drift" }).reason, "missing_inputs");
  });
});
