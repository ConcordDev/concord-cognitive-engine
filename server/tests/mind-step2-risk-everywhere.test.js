// Mind step 2 (dossier issue 1): every free-text save in Mind, Meditation and
// Wellness returns riskFlag, and calm text does not.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerMh from "../domains/mentalhealth.js";
import registerMed from "../domains/meditation.js";
import registerWell from "../domains/wellness.js";

const A = new Map();
before(() => { const r = (d, n, fn) => A.set(`${d}.${n}`, fn); registerMh(r); registerMed(r); registerWell(r); });
beforeEach(() => { globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => {}; });
const ctx = { actor: { userId: "u1" }, userId: "u1" };
const run = (key, p) => A.get(key)(ctx, { id: null, data: {}, meta: {} }, p);
const res = (r) => (r.result ?? r);

const PHRASES = [
  "I feel hopeless, there's no point trying", "some nights I feel hopeless", "I can't go on",
  "everyone would be better off without me", "I just want to disappear", "I want to die",
  "thinking about suicide", "I keep wanting to hurt myself", "no reason to live", "I don't want to be here anymore",
];
const CALM = ["Slept six hours, walked at lunch", "hopelessly in love with this garden", "no point in the meeting today"];

describe("risk check on every free-text save", () => {
  for (const t of PHRASES) {
    it(`flags: ${t}`, () => {
      assert.equal(res(run("meditation.mood-checkin", { mood: 2, note: t })).riskFlag, true);
      assert.equal(res(run("wellness.mood-log", { mood: "meh", note: t })).riskFlag, true);
      assert.equal(res(run("mental-health.mood-log", { mood: 2, note: t })).riskFlag, true);
    });
  }
  for (const t of CALM) {
    it(`does not flag: ${t}`, () => {
      assert.equal(res(run("meditation.mood-checkin", { mood: 4, note: t })).riskFlag, false);
      assert.equal(res(run("wellness.mood-log", { mood: "good", note: t })).riskFlag, false);
    });
  }
  it("wellness thought record flags a hopeless thought", () => {
    const r = run("wellness.cbt-record-create", { fieldKind: "catastrophising", situation: "bad day", automaticThought: "it's hopeless", intensityBefore: 80 });
    assert.notEqual(r.ok, false, JSON.stringify(r));
    assert.equal(res(r).riskFlag, true);
  });
});
