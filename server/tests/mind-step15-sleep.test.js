// Mind step 15: sleep log with a date, bedtime/wake times, edit and delete.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerMh from "../domains/mentalhealth.js";

const A = new Map();
before(() => registerMh((d, n, fn) => A.set(`${d}.${n}`, fn)));
beforeEach(() => { globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => {}; });
const u1 = { actor: { userId: "u1" }, userId: "u1" };
const u2 = { actor: { userId: "u2" }, userId: "u2" };
const c = (ctx, n, p = {}) => A.get(`mental-health.${n}`)(ctx, {}, p);
const day = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

describe("sleep", () => {
  it("logs yesterday's sleep, edits it, deletes it", () => {
    const e = c(u1, "sleep-log", { hoursSlept: 6.5, quality: 3, date: day(1) }).result.entry;
    assert.equal(e.date, day(1));
    assert.equal(c(u1, "sleep-history", { days: 7 }).result.series.length, 1);
    const u = c(u1, "sleep-update", { id: e.id, hoursSlept: 7.5, quality: 4 });
    assert.equal(u.result.entry.hoursSlept, 7.5);
    assert.equal(u.result.entry.quality, 4);
    assert.equal(c(u1, "sleep-delete", { id: e.id }).ok, true);
    assert.equal(c(u1, "sleep-history", { days: 7 }).result.series.length, 0);
    assert.equal(c(u1, "sleep-delete", { id: e.id }).ok, false);
  });
  it("works hours out from bedtime and wake time, across midnight", () => {
    assert.equal(c(u1, "sleep-log", { bedtime: "23:30", wakeTime: "07:00" }).result.entry.hoursSlept, 7.5);
    assert.equal(c(u1, "sleep-log", { bedtime: "01:00", wakeTime: "08:30" }).result.entry.hoursSlept, 7.5);
    assert.equal(c(u1, "sleep-log", { bedtime: "late", wakeTime: "07:00" }).ok, false);
  });
  it("changing the times on an entry recomputes the hours", () => {
    const e = c(u1, "sleep-log", { hoursSlept: 5 }).result.entry;
    const u = c(u1, "sleep-update", { id: e.id, hoursSlept: 0, bedtime: "22:00", wakeTime: "06:00" });
    assert.equal(u.result.entry.hoursSlept, 8);
  });
  it("refuses a bad date and another account's entry", () => {
    const e = c(u1, "sleep-log", { hoursSlept: 6 }).result.entry;
    assert.equal(c(u1, "sleep-update", { id: e.id, date: "yesterday" }).ok, false);
    assert.equal(c(u2, "sleep-update", { id: e.id, hoursSlept: 1 }).ok, false);
    assert.equal(c(u2, "sleep-delete", { id: e.id }).ok, false);
  });
});
