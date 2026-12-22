// Mind step 8 (dossier issues 3, 4, 5, blocker 2): one check-in. Faces with
// words and nothing pre-selected, feelings, starter factors, a note; one mood
// store; patterns need 10 days.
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

describe("check-in options", () => {
  it("faces carry words awful to great, in order", () => {
    assert.deepEqual(c(u1, "checkin-options").result.faces.map((f) => f.label), ["Awful", "Bad", "Okay", "Good", "Great"]);
  });
  it("offers starter factors and feelings with no setup", () => {
    const o = c(u1, "checkin-options").result;
    for (const n of ["Sleep", "Exercise", "Work", "Social", "Caffeine", "Alcohol", "Weather"]) assert.ok(o.factors.some((f) => f.name === n), n);
    assert.ok(o.feelings.length >= 8);
  });
  it("custom factors appear alongside the starters, not instead", () => {
    c(u1, "factor-create", { name: "Dog walk" });
    const o = c(u1, "checkin-options").result;
    assert.ok(o.factors.some((f) => f.name === "Dog walk" && f.custom));
    assert.ok(o.factors.some((f) => f.name === "Sleep"));
  });
});

describe("check-in save", () => {
  it("refuses with no mood chosen (nothing is pre-selected)", () => {
    const r = c(u1, "checkin-save", { note: "hi" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "mood_required");
  });
  it("saves mood, feelings, starter factors and a note into the one mood store", () => {
    const r = c(u1, "checkin-save", { mood: 4, feelings: ["Calm", "hopeful"], factors: ["Sleep", "exercise"], note: "good walk" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.result.entry.label, "good");
    assert.deepEqual(r.result.entry.feelings, ["calm", "hopeful"]);
    assert.equal(r.result.entry.factors.length, 2);
    const hist = c(u1, "mood-history", { days: 7 }).result.series;
    assert.equal(hist.length, 1);
    assert.equal(hist[0].id, r.result.entry.id);
  });
  it("the same factor named twice is one factor, not two", () => {
    c(u1, "checkin-save", { mood: 3, factors: ["Sleep"] });
    c(u1, "checkin-save", { mood: 4, factors: ["sleep"] });
    assert.equal(c(u1, "factor-list").result.factors.length, 1);
  });
  it("risk words in the note flag it, calm text does not", () => {
    assert.equal(c(u1, "checkin-save", { mood: 1, note: "I feel hopeless" }).result.riskFlag, true);
    assert.equal(c(u1, "checkin-save", { mood: 4, note: "fine" }).result.riskFlag, false);
  });
  it("two accounts keep separate entries and factors", () => {
    c(u1, "checkin-save", { mood: 4, factors: ["Sleep"] });
    assert.equal(c(u2, "mood-history", {}).result.count, 0);
    assert.equal(c(u2, "factor-list").result.count, 0);
  });
});

describe("patterns wait for 10 days", () => {
  it("nine days of tagged check-ins say 'too few days to tell'", () => {
    for (let i = 0; i < 9; i++) { c(u1, "checkin-save", { mood: 4, factors: ["Sleep"], date: day(i) }); c(u1, "checkin-save", { mood: 4, factors: ["Sleep"], date: day(i) }); }
    const r = c(u1, "factor-correlations", {}).result;
    assert.equal(r.tooFewDays, true);
    assert.equal(r.daysCovered, 9);
    assert.deepEqual(r.correlations, []);
  });
  it("ten days of tagged check-ins produce correlations", () => {
    for (let i = 0; i < 10; i++) { c(u1, "checkin-save", { mood: i % 2 ? 2 : 5, factors: i % 2 ? ["Work"] : ["Exercise"], date: day(i) }); }
    const r = c(u1, "factor-correlations", { minSamples: 3 }).result;
    assert.equal(r.hasData, true);
    assert.equal(r.correlations.find((x) => x.name === "Exercise").effect, "lifts");
  });
});
