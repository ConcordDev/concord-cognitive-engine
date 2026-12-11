// Pin for FIX-wellness-002 — wearable import has no range validation
// (dossier 8071 SPLIT): the `wearable-import` handler stored out-of-range
// readings silently (sleep 30h, HRV -10) because it never checked
// METRIC_BOUNDS — the manual `metrics-log` handler enforces the same table.
// The cure validates each import reading against METRIC_BOUNDS[mapped] and
// skips + counts range-rejected readings by reason (the FIX-wellness-006
// pattern: invalidDates / futureDates → outOfRange, named in the panel
// summary). A separate line in the same cure maps `water` / `water_ml` in
// WEARABLE_FIELD_MAP so water imports reach the bounds check instead of
// skipping as unknown type.
//
// Run: node --test tests/wellness-002-import-range.test.js

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerWellness from "../domains/wellness.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, userId, params = {}) {
  const fn = ACTIONS.get(`wellness.${name}`);
  if (!fn) throw new Error(`wellness.${name} not registered`);
  return fn({ actor: { userId } }, params);
}

before(() => { registerWellness(register); });
beforeEach(() => {
  globalThis._concordSTATE = {};
  globalThis._concordSaveStateDebounced = () => {};
});

function importReadings(userId, readings, source = "whoop") {
  return call("wearable-import", userId, { source, readings });
}
function storedMetrics(userId) {
  return call("metrics-list", userId, {}).result.metrics;
}

describe("FIX-wellness-002 — wearable import enforces METRIC_BOUNDS", () => {
  it("sleep 30h is skipped as out of range, not stored (cure leg)", () => {
    const out = importReadings("user_a", [{ type: "sleep", value: 30, date: "2026-12-07" }]);
    assert.equal(out.ok, true);
    assert.equal(out.result.summary.imported, 0);
    assert.equal(out.result.summary.skipped, 1);
    assert.equal(out.result.summary.outOfRange, 1);
    assert.equal(storedMetrics("user_a").length, 0);
  });

  it("HRV -10 is skipped as out of range, not stored (cure leg)", () => {
    const out = importReadings("user_a", [{ type: "hrv", value: -10, date: "2026-12-07" }]);
    assert.equal(out.ok, true);
    assert.equal(out.result.summary.imported, 0);
    assert.equal(out.result.summary.skipped, 1);
    assert.equal(out.result.summary.outOfRange, 1);
    assert.equal(storedMetrics("user_a").length, 0);
  });

  it("a batch with both out-of-range readings skips both and counts 2 (cure leg)", () => {
    const out = importReadings("user_a", [
      { type: "sleep", value: 30, date: "2026-12-07" },
      { type: "hrv", value: -10, date: "2026-12-07" },
      { type: "steps", value: 9100, date: "2026-12-07" },
    ]);
    assert.equal(out.ok, true);
    assert.equal(out.result.summary.imported, 1);
    assert.equal(out.result.summary.skipped, 2);
    assert.equal(out.result.summary.outOfRange, 2);
    const stored = storedMetrics("user_a");
    assert.equal(stored.length, 1);
    assert.equal(stored[0].type, "steps");
  });

  it("water -5 is skipped as out of range once water is mapped (cure leg, separate line)", () => {
    const out = importReadings("user_a", [{ type: "water", value: -5, date: "2026-12-07" }]);
    assert.equal(out.ok, true);
    assert.equal(out.result.summary.imported, 0);
    assert.equal(out.result.summary.skipped, 1);
    assert.equal(out.result.summary.outOfRange, 1);
    assert.equal(storedMetrics("user_a").length, 0);
  });

  it("water 25000 is skipped as out of range (water_ml bound is 20000)", () => {
    const out = importReadings("user_a", [{ type: "water_ml", value: 25000, date: "2026-12-07" }]);
    assert.equal(out.ok, true);
    assert.equal(out.result.summary.outOfRange, 1);
    assert.equal(storedMetrics("user_a").length, 0);
  });

  it("boundary values still store: sleep 24 and HRV 300 import; sleep 24.01 and HRV 301 skip", () => {
    const out = importReadings("user_a", [
      { type: "sleep", value: 24, date: "2026-12-07" },
      { type: "sleep", value: 24.01, date: "2026-12-06" },
      { type: "hrv", value: 300, date: "2026-12-07" },
      { type: "hrv", value: 301, date: "2026-12-06" },
    ]);
    assert.equal(out.ok, true);
    assert.equal(out.result.summary.imported, 2);
    assert.equal(out.result.summary.skipped, 2);
    assert.equal(out.result.summary.outOfRange, 2);
    assert.equal(storedMetrics("user_a").length, 2);
  });

  it("valid in-range imports still store, with no range rejections (preserved)", () => {
    const out = importReadings("user_a", [
      { type: "sleep", value: 7.5, date: "2026-12-07" },
      { type: "hrv", value: 62, date: "2026-12-07" },
      { type: "steps", value: 9100, date: "2026-12-07" },
    ]);
    assert.equal(out.ok, true);
    assert.equal(out.result.summary.imported, 3);
    assert.equal(out.result.summary.skipped, 0);
    assert.equal(out.result.summary.outOfRange ?? 0, 0);
    assert.equal(storedMetrics("user_a").length, 3);
  });

  it("water 500 imports once water is mapped (cure leg, separate line)", () => {
    const out = importReadings("user_a", [{ type: "water", value: 500, date: "2026-12-07" }]);
    assert.equal(out.ok, true);
    assert.equal(out.result.summary.imported, 1);
    assert.equal(out.result.summary.skipped, 0);
    assert.equal(out.result.summary.outOfRange ?? 0, 0);
    const stored = storedMetrics("user_a");
    assert.equal(stored.length, 1);
    assert.equal(stored[0].type, "water_ml");
    assert.equal(stored[0].value, 500);
  });

  it("date rejections are still counted by reason, separately from range (preserved FIX-wellness-006)", () => {
    const out = importReadings("user_a", [
      { type: "sleep", value: 7.5, date: "2999-01-01" },
      { type: "sleep", value: 7.5, date: "2026-13-45" },
    ]);
    assert.equal(out.ok, true);
    assert.equal(out.result.summary.imported, 0);
    assert.equal(out.result.summary.skipped, 2);
    assert.equal(out.result.summary.futureDates, 1);
    assert.equal(out.result.summary.invalidDates, 1);
    assert.equal(out.result.summary.outOfRange ?? 0, 0);
    assert.equal(storedMetrics("user_a").length, 0);
  });
});

// Pristine-control note: on pristine main, 7 of the 9 tests fail —
// sleep 30, HRV -10, the batch, water -5 / 25000 / 500, and the
// boundary test — because out-of-range readings are imported and stored
// and the summary carries no outOfRange count (undefined). The two
// preserved tests (valid in-range imports; date rejections by reason)
// pass on pristine and on the fix alike.
