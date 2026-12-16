// FIX-forecast-004 (server clause) — a weather-kind alert subscription
// with an empty weather-kinds list must refuse (weather_kinds_required),
// not store a bare subscription that can never match a kind. Walked live
// 2026-11-29: 'Weather kind' trigger + empty kinds field added a bare
// 'Weather kind · ≥70%' subscription. The other createAlertSub guards
// (bad_kind, minConfidence bounds, the 12-kind cap) are pinned as-is.
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { createAlertSub, listAlertSubs } from "../lib/world-forecast.js";

function freshDb() {
  return new Database(":memory:");
}

test("weather kind with an empty kinds list refuses and stores nothing", () => {
  const db = freshDb();
  const r = createAlertSub(db, "user-a", { kind: "weather", weatherKinds: [] });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "weather_kinds_required");
  assert.equal(listAlertSubs(db, "user-a").length, 0);
});

test("weather kind with only blank strings refuses", () => {
  const db = freshDb();
  const r = createAlertSub(db, "user-a", { kind: "weather", weatherKinds: ["", "  "] });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "weather_kinds_required");
});

test("weather kind with kinds is accepted and stored trimmed", () => {
  const db = freshDb();
  const r = createAlertSub(db, "user-a", { kind: "weather", weatherKinds: [" rain ", "storm"] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.subscription.weatherKinds, ["rain", "storm"]);
  assert.equal(listAlertSubs(db, "user-a").length, 1);
});

test("weather kinds are still capped at 12", () => {
  const db = freshDb();
  const kinds = Array.from({ length: 13 }, (_, i) => `k${i + 1}`);
  const r = createAlertSub(db, "user-a", { kind: "weather", weatherKinds: kinds });
  assert.equal(r.ok, true);
  assert.equal(r.subscription.weatherKinds.length, 12);
});

test("non-weather kinds need no weather kinds", () => {
  const db = freshDb();
  for (const kind of ["severe_event", "drift", "any"]) {
    const r = createAlertSub(db, "user-a", { kind });
    assert.equal(r.ok, true, kind);
  }
  assert.equal(listAlertSubs(db, "user-a").length, 3);
});

test("an explicitly blank kind still refuses bad_kind", () => {
  const db = freshDb();
  const r = createAlertSub(db, "user-a", { kind: "" });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "bad_kind");
});
