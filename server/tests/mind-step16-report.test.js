// Mind step 16: the report holds only the sections the person picks.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerMh from "../domains/mentalhealth.js";

const A = new Map();
before(() => registerMh((d, n, fn) => A.set(`${d}.${n}`, fn)));
beforeEach(() => { globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => {}; });
const u = { actor: { userId: "u1" }, userId: "u1" };
const c = (n, p = {}) => A.get(`mental-health.${n}`)(u, {}, p);

describe("report sections", () => {
  it("only picked sections appear in the text and summary", () => {
    c("checkin-save", { mood: 4, note: "secret mood note" });
    c("sleep-log", { hoursSlept: 7, quality: 4 });
    c("journal-save", { title: "My private title", body: "very private body" });
    const r = c("therapist-report", { days: 30, sections: ["mood"] }).result;
    assert.match(r.text, /Mood:/);
    assert.doesNotMatch(r.text, /Sleep:/);
    assert.equal(r.summary.sleepNights, undefined);
    assert.equal(r.journalTitles, undefined);
    assert.doesNotMatch(JSON.stringify(r), /private/);
    assert.match(r.csv, /^date,mood/);
  });
  it("check-ups show the score and band, never the answers", () => {
    c("screener-score", { id: "gad7", answers: [2, 1, 1, 1, 1, 1, 1] });
    assert.doesNotMatch(c("therapist-report", { days: 30 }).result.text, /Check-ups/);
    const r = c("therapist-report", { days: 30, sections: ["checkups"] }).result;
    assert.equal(r.summary.checkupsTaken, 1);
    assert.match(r.text, /GAD-7.*: 8\/21/);
    assert.doesNotMatch(JSON.stringify(r), /answers/);
  });
  it("journal is only included when asked for, and only titles", () => {
    c("journal-save", { title: "A title", body: "the body text" });
    const d = c("therapist-report", { days: 30 }).result;
    assert.equal(d.journalTitles, undefined);
    const j = c("therapist-report", { days: 30, sections: ["journal"] }).result;
    assert.equal(j.journalTitles.length, 1);
    assert.doesNotMatch(JSON.stringify(j), /the body text/);
    assert.doesNotMatch(j.text, /Mood:/);
    assert.equal(j.csv, "");
  });
});
