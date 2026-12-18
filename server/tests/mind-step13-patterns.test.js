// Mind step 13: tap-a-day detail and sleep vs mood (needs 10 days).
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

describe("mood-day", () => {
  it("returns check-ins with factor names, the night's sleep and sits", () => {
    c(u1, "checkin-save", { mood: 4, feelings: ["calm"], factors: ["Sleep"], note: "fine", date: day(1) });
    c(u1, "sleep-log", { hoursSlept: 7.5, date: day(1) });
    c(u1, "session-log", { durationMin: 10, date: day(1) });
    const r = c(u1, "mood-day", { date: day(1) }).result;
    assert.equal(r.checkins.length, 1);
    assert.deepEqual(r.checkins[0].factors, ["Sleep"]);
    assert.equal(r.sleep[0].hoursSlept, 7.5);
    assert.equal(r.sits[0].durationMin, 10);
  });
  it("is empty for a day with nothing, and refuses a bad date", () => {
    assert.equal(c(u1, "mood-day", { date: day(3) }).result.checkins.length, 0);
    assert.equal(c(u1, "mood-day", { date: "tomorrow" }).ok, false);
  });
  it("never shows another account's day", () => {
    c(u1, "checkin-save", { mood: 4, date: day(1) });
    assert.equal(c(u2, "mood-day", { date: day(1) }).result.checkins.length, 0);
  });
});

describe("sleep-vs-mood", () => {
  it("says too few days under 10", () => {
    for (let i = 0; i < 9; i++) { c(u1, "sleep-log", { hoursSlept: 8, date: day(i) }); c(u1, "checkin-save", { mood: 4, date: day(i) }); }
    const r = c(u1, "sleep-vs-mood").result;
    assert.equal(r.tooFewDays, true);
    assert.equal(r.daysCovered, 9);
  });
  it("compares rested days with short nights at 10 days", () => {
    for (let i = 0; i < 10; i++) {
      const rested = i % 2 === 0;
      c(u1, "sleep-log", { hoursSlept: rested ? 8 : 5, date: day(i) });
      c(u1, "checkin-save", { mood: rested ? 5 : 2, date: day(i) });
    }
    const r = c(u1, "sleep-vs-mood").result;
    assert.equal(r.tooFewDays, false);
    assert.equal(r.restedMood, 5);
    assert.equal(r.shortMood, 2);
    assert.equal(r.delta, 3);
  });
});
