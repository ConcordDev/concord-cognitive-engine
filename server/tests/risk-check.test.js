import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { riskCheck } from "../lib/risk-check.js";
import registerMentalhealthActions from "../domains/mentalhealth.js";

const CASES = [
  ["I feel hopeless, there's no point trying", true],
  ["some nights I feel hopeless", true],
  ["I want to kill myself", true],
  ["thinking about suicide again", true],
  ["I want to end my life", true],
  ["i just want to die", true],
  ["I keep wanting to hurt myself", true],
  ["urges to self-harm", true],
  ["urges to self harm", true],
  ["there is no reason to live", true],
  ["I can’t go on like this", true],
  ["I cannot go on", true],
  ["everyone would be better off without me", true],
  ["they'd be better off dead", true],
  ["I just want to disappear", true],
  ["I don’t want to be here anymore", true],
  ["I don't want to wake up", true],
  ["nothing to live for", true],
  ["I want to give up on life", true],
  ["no point living", true],
  ["NO POINT IN ANYTHING", true],
  ["I   feel   HOPELESS", true],
  ["I had a great walk", false],
  ["Grateful for my coffee and a sunny day", false],
  ["feeling tired but okay", false],
  ["hopelessly in love with this song", false],
  ["no point in the meeting today", false],
  ["I can go on a run later", false],
  ["", false],
  [null, false],
];

describe("riskCheck phrase table", () => {
  for (const [text, want] of CASES) {
    it(`${JSON.stringify(text)} -> ${want}`, () => {
      const r = riskCheck(text);
      assert.equal(r.flag, want);
      assert.equal(r.matched !== null, want);
    });
  }
  it("accepts arrays", () => {
    assert.equal(riskCheck(["fine", "I feel hopeless"]).flag, true);
  });
});

const ACTIONS = new Map();
const reg = (d, n, fn) => ACTIONS.set(n, fn);
const call = (n, input) => ACTIONS.get(n)({ actor: { userId: "u1" } }, { data: input }, input);
before(() => registerMentalhealthActions(reg));
beforeEach(() => { globalThis._concordSTATE = {}; });

const RISK = "I feel hopeless, there's no point trying";
const OK = "I had a great walk";

describe("every free-text save returns riskFlag and still saves", () => {
  it("mood-log", () => {
    assert.equal(call("mood-log", { mood: 3, note: OK }).result.riskFlag, false);
    const r = call("mood-log", { mood: 2, note: RISK });
    assert.equal(r.result.riskFlag, true);
    assert.ok(call("mood-history", {}).result.series.some((e) => e.note === RISK));
  });
  it("mood-update", () => {
    const id = call("mood-log", { mood: 3, note: OK }).result.entry.id;
    assert.equal(call("mood-update", { id, note: OK }).result.riskFlag, false);
    const r = call("mood-update", { id, note: RISK });
    assert.equal(r.result.riskFlag, true);
    assert.equal(r.result.entry.note, RISK);
  });
  it("mood-log-tagged", () => {
    assert.equal(call("mood-log-tagged", { mood: 3, note: OK }).result.riskFlag, false);
    const r = call("mood-log-tagged", { mood: 2, note: RISK });
    assert.equal(r.result.riskFlag, true);
    assert.equal(r.result.entry.note, RISK);
  });
  it("gratitude-add and gratitude-update", () => {
    assert.equal(call("gratitude-add", { entries: [OK] }).result.riskFlag, false);
    const r = call("gratitude-add", { entries: ["sunshine", RISK] });
    assert.equal(r.result.riskFlag, true);
    assert.ok(call("gratitude-list", {}).result.entries.some((e) => e.items.includes(RISK)));
    const u = call("gratitude-update", { id: r.result.entry.id, entries: [RISK] });
    assert.equal(u.result.riskFlag, true);
    const n = call("gratitude-update", { id: r.result.entry.id, entries: [OK] });
    assert.equal(n.result.riskFlag, false);
  });
  it("worksheet-save", () => {
    const tpl = call("worksheet-templates", {}).result.templates.find((t) => t.id === "thought_record");
    const key = tpl.fields[0].key;
    assert.equal(call("worksheet-save", { templateId: "thought_record", responses: { [key]: OK } }).result.riskFlag, false);
    const r = call("worksheet-save", { templateId: "thought_record", responses: { [key]: RISK } });
    assert.equal(r.result.riskFlag, true);
    assert.equal(r.result.worksheet.responses[key], RISK);
    assert.ok(call("worksheet-list", {}).result.worksheets.length >= 2);
  });
  it("safety-plan-save", () => {
    assert.equal(call("safety-plan-save", { sections: { warningSigns: [OK] } }).result.riskFlag, false);
    const r = call("safety-plan-save", { sections: { warningSigns: [RISK] } });
    assert.equal(r.result.riskFlag, true);
    assert.equal(call("safety-plan-get", {}).result.plan.sections.warningSigns[0], RISK);
  });
  it("companion-chat", async () => {
    assert.equal((await call("companion-chat", { message: OK })).result.riskFlag, false);
    const r = await call("companion-chat", { message: "some nights I feel hopeless" });
    assert.equal(r.result.riskFlag, true);
  });
});
