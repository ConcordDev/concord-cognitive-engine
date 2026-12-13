import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerFitness from "../../domains/fitness.js";

// FIX-fitness-009: the Sleep & recovery panel could log a sleep/HRV
// entry but never remove one — no recovery-delete action existed and
// the panel listed no rows. The cure adds fitness.recovery-delete
// (by date, scoped to the calling user) and a row + confirm remove
// in SleepRecovery.tsx. These pins cover the server leg; the
// component leg is pinned by
// concord-frontend/tests/fitness-recovery-delete.test.tsx.

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function callAs(userId, name, params) {
  return ACTIONS.get(`fitness.${name}`)(
    { actor: { userId } },
    { id: null, data: {}, meta: {} },
    params,
  );
}
function call(name, params) { return callAs("user_a", name, params); }
before(() => { registerFitness(register); });
beforeEach(() => {
  globalThis._concordSTATE = {};
  globalThis._concordSaveStateDebounced = () => {};
});

describe("fitness recovery delete (FIX-fitness-009)", () => {
  it("a logged entry appears in history, then deletes and stays gone", () => {
    const logged = call("recovery-log", { date: "2026-12-08", sleepHours: 7.5, hrv: 62 });
    assert.equal(logged.ok, true);
    const before = call("recovery-history", { days: 14 });
    assert.equal(before.ok, true);
    assert.equal(before.result.days.length, 1);
    assert.equal(before.result.days[0].sleepDurationHours, 7.5);
    assert.equal(before.result.days[0].hrv, 62);

    const removed = call("recovery-delete", { date: "2026-12-08" });
    assert.equal(removed.ok, true);
    assert.equal(removed.result.deleted, "2026-12-08");

    const after = call("recovery-history", { days: 14 });
    assert.equal(after.ok, true);
    assert.equal(after.result.days.length, 0);
  });

  it("deleting one entry leaves the others", () => {
    call("recovery-log", { date: "2026-12-07", sleepHours: 6, hrv: 50 });
    call("recovery-log", { date: "2026-12-08", sleepHours: 7.5, hrv: 62 });
    const removed = call("recovery-delete", { date: "2026-12-07" });
    assert.equal(removed.ok, true);
    const history = call("recovery-history", { days: 14 });
    assert.equal(history.result.days.length, 1);
    assert.equal(history.result.days[0].date, "2026-12-08");
  });

  it("deleting a missing date fails and changes nothing", () => {
    call("recovery-log", { date: "2026-12-08", sleepHours: 7.5, hrv: 62 });
    const removed = call("recovery-delete", { date: "2026-12-01" });
    assert.equal(removed.ok, false);
    const history = call("recovery-history", { days: 14 });
    assert.equal(history.result.days.length, 1);
  });

  it("deleting with no date fails", () => {
    const removed = call("recovery-delete", {});
    assert.equal(removed.ok, false);
  });

  it("a second user cannot delete another user's entry", () => {
    callAs("user_a", "recovery-log", { date: "2026-12-08", sleepHours: 7.5, hrv: 62 });
    const removed = callAs("user_b", "recovery-delete", { date: "2026-12-08" });
    assert.equal(removed.ok, false);
    const history = callAs("user_a", "recovery-history", { days: 14 });
    assert.equal(history.result.days.length, 1);
    assert.equal(history.result.days[0].date, "2026-12-08");
  });
});
