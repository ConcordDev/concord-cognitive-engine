// Mind step 10: one store per thing. mind-migrate copies old meditation and
// wellness rows into the mental-health stores once; two accounts stay apart;
// the export covers every store.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerMh from "../domains/mentalhealth.js";

const A = new Map();
before(() => registerMh((d, n, fn) => A.set(`${d}.${n}`, fn)));
const u1 = { actor: { userId: "u1" }, userId: "u1" };
const u2 = { actor: { userId: "u2" }, userId: "u2" };
const c = (ctx, n, p = {}) => A.get(`mental-health.${n}`)(ctx, {}, p);
const today = new Date().toISOString();

beforeEach(() => {
  globalThis._concordSaveStateDebounced = () => {};
  globalThis._concordSTATE = {
    dtus: new Map(),
    meditationLens: {
      moods: new Map([["u1", [{ id: "md1", mood: 4, note: "ok", at: today }]]]),
      sessions: new Map([["u1", [{ id: "ms1", title: "Box", category: "breathwork", durationMin: 4, completedAt: today }]]]),
      reminders: new Map([["u1", [{ id: "rm1", time: "20:00", days: ["mon"], enabled: true, createdAt: today }]]]),
    },
    wellnessLens: { moods: new Map([["u1", [{ id: "w1", mood: "great", moodScore: 4, note: "", date: today.slice(0, 10), at: today }]]]),
      metrics: new Map([["u1", [{ id: "m1", type: "sleep_hours", value: 7.5, date: today.slice(0, 10), at: today }, { id: "m2", type: "steps", value: 9000, date: today.slice(0, 10), at: today }]]]) },
    wellnessTherapy: {
      sessions: new Map([["u1", [{ id: "t1", kind: "breathing", title: "478", durationMin: 5, note: "", date: today.slice(0, 10), at: today }]]]),
      thoughtRecords: new Map([["u1", [{ id: "tr1", situation: "late", emotion: "worry", automaticThought: "I fail", evidenceFor: "", evidenceAgainst: "I passed", reframe: "one slip", intensityAfter: 30, date: today.slice(0, 10), at: today }]]]),
    },
  };
});

describe("mind-migrate", () => {
  it("copies moods, sessions, reminders and CBT records into the one store", () => {
    const r = c(u1, "mind-migrate");
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(r.result.migrated, { moods: 2, sessions: 2, reminders: 1, worksheets: 1, sleep: 1 });
    const moods = c(u1, "mood-history", { days: 7 }).result.series;
    assert.deepEqual(moods.map((m) => m.mood).sort(), [4, 5]);
    assert.equal(c(u1, "session-history").result.count, 2);
    assert.equal(c(u1, "reminder-list").result.reminders.length, 1);
    const ws = c(u1, "worksheet-list").result.worksheets;
    assert.equal(ws.length, 1);
    assert.equal(ws[0].responses.balancedThought, "one slip");
    c(u1, "sleep-log", { hoursSlept: 6.5, quality: 4 });
    const sleep = c(u1, "sleep-history", { days: 7 }).result;
    assert.equal(sleep.nights, 2);
    assert.equal(sleep.avgHours, 7);
    assert.equal(sleep.avgQuality, 4, "an unrated night does not drag the average down");
  });
  it("a deleted sit stays deleted after the next copy, for its owner only", () => {
    c(u1, "mind-migrate");
    const sit = c(u1, "session-history").result.sessions.find((x) => x.title === "Box");
    assert.equal(c(u2, "session-delete", { id: sit.id }).ok, false);
    assert.equal(c(u1, "session-delete", { id: sit.id }).ok, true);
    assert.equal(c(u1, "mind-migrate").result.total, 0);
    assert.equal(c(u1, "session-history").result.count, 1);
  });
  it("is idempotent: a second run adds nothing", () => {
    c(u1, "mind-migrate");
    const again = c(u1, "mind-migrate");
    assert.equal(again.result.total, 0);
    assert.equal(c(u1, "mood-history", { days: 7 }).result.count, 2);
  });
  it("leaves the old stores untouched", () => {
    c(u1, "mind-migrate");
    assert.equal(globalThis._concordSTATE.meditationLens.moods.get("u1").length, 1);
  });
  it("two accounts can't see each other's migrated rows", () => {
    c(u1, "mind-migrate");
    assert.equal(c(u2, "mind-migrate").result.total, 0);
    assert.equal(c(u2, "mood-history", { days: 7 }).result.count, 0);
    assert.equal(c(u2, "mind-export").result.data.moods.length, 0);
  });
});

describe("mind-export", () => {
  it("covers every store and holds only the caller's rows", () => {
    c(u1, "checkin-save", { mood: 4, factors: ["Sleep"] });
    c(u1, "journal-save", { body: "words here" });
    c(u1, "sleep-log", { hoursSlept: 7 });
    c(u1, "session-log", { durationMin: 5 });
    c(u1, "screener-score", { id: "gad7", answers: [1, 1, 1, 1, 1, 1, 1] });
    c(u2, "checkin-save", { mood: 2 });
    const d = c(u1, "mind-export").result.data;
    for (const k of ["moods", "sessions", "sleep", "gratitude", "factors", "reminders", "worksheets", "journal", "breathing", "screeners", "companion"]) assert.ok(Array.isArray(d[k]), k);
    assert.equal(d.screeners.length, 1);
    assert.equal(d.moods.length, 1);
    assert.equal(d.journal.length, 1);
    assert.equal(d.sleep.length, 1);
    assert.equal(d.sessions.length, 1);
    assert.equal(d.factors.length, 1);
  });
});
