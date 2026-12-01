// manufacturing-gantt-persist-011.test.js
// FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
// read-only to the fixer; this file is offered as the ticket's gate
// evidence, not as a suite edit).
//
// FIX-manufacturing-011, Gantt leg — an unpinned job's start was
// recomputed from the horizon on every schedule-gantt read, so the
// Gantt drifted with the wall clock across reloads (the panel pins
// its horizon only for its own tab's lifetime). The handler now
// persists the first computed placement onto the stored job: a second
// read under a DIFFERENT horizon places the job at the same start.
// On the pristine handler the second read re-places it at the new
// horizon and this test fails. Harness mirrors
// manufacturing-domain-parity.test.js.
//
// Run: node --test server/tests/manufacturing-gantt-persist-011.test.js

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerManufacturingActions from "../domains/manufacturing.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`manufacturing.${name}`);
  assert.ok(fn, `manufacturing.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}
before(() => { registerManufacturingActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});
const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };

describe("FIX-manufacturing-011 — a placed Gantt start persists across horizons", () => {
  it("the second read under a later horizon keeps the first start", () => {
    const add = call("schedule-job-add", ctxA, { name: "B6 Gantt Probe", resource: "Line A", durationHours: 4, priority: 3 });
    assert.equal(add.ok, true);
    assert.equal(add.result.job.startAt, null);

    const first = call("schedule-gantt", ctxA, { horizonStart: "2026-12-01T08:00:00.000Z" });
    const placed = first.result.jobs.find((j) => j.id === add.result.job.id);
    assert.equal(placed.startAt, "2026-12-01T08:00:00.000Z");

    const second = call("schedule-gantt", ctxA, { horizonStart: "2026-12-05T08:00:00.000Z" });
    const replaced = second.result.jobs.find((j) => j.id === add.result.job.id);
    assert.equal(replaced.startAt, "2026-12-01T08:00:00.000Z");
    assert.equal(replaced.endAt, "2026-12-01T12:00:00.000Z");
  });
});
