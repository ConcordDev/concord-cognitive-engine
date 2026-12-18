// Mind step 7 (dossier issue 7): worksheets keep a draft per step and reopen
// where they stopped; each step has a help line; drafts don't count as done.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerMh from "../domains/mentalhealth.js";

const A = new Map();
before(() => registerMh((d, n, fn) => A.set(`${d}.${n}`, fn)));
beforeEach(() => { globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => {}; });
const u1 = { actor: { userId: "u1" }, userId: "u1" };
const u2 = { actor: { userId: "u2" }, userId: "u2" };
const w = (ctx, n, p = {}) => A.get(`mental-health.worksheet-${n}`)(ctx, {}, p);

describe("worksheet drafts", () => {
  it("every step carries a help line", () => {
    for (const t of w(u1, "templates").result.templates) for (const f of t.fields) assert.ok(f.help, `${t.id}.${f.key}`);
  });
  it("three steps filled, saved as draft, reopen at the step with answers intact", () => {
    const first = w(u1, "save", { templateId: "thought_record", status: "draft", step: 1, responses: { situation: "late for work" } });
    const id = first.result.worksheet.id;
    w(u1, "save", { id, status: "draft", step: 2, responses: { situation: "late for work", emotion: "anxious 70" } });
    w(u1, "save", { id, status: "draft", step: 3, responses: { situation: "late for work", emotion: "anxious 70", automaticThought: "I always mess up" } });
    const drafts = w(u1, "list", { status: "draft" }).result.worksheets;
    assert.equal(drafts.length, 1, "one worksheet, not three");
    assert.equal(drafts[0].step, 3);
    assert.equal(drafts[0].answered, 3);
    assert.equal(drafts[0].responses.automaticThought, "I always mess up");
  });
  it("finishing turns the draft into a completed worksheet", () => {
    const id = w(u1, "save", { templateId: "cognitive_reframe", status: "draft", responses: { trigger: "email" } }).result.worksheet.id;
    w(u1, "save", { id, status: "done", responses: { trigger: "email", reframe: "one email is not the whole job" } });
    assert.equal(w(u1, "list", { status: "draft" }).result.count, 0);
    assert.equal(w(u1, "list", { status: "done" }).result.count, 1);
  });
  it("a draft with no answers needs an existing worksheet; done still needs an answer", () => {
    assert.equal(w(u1, "save", { templateId: "thought_record", status: "draft", responses: {} }).ok, false);
    assert.equal(w(u1, "save", { templateId: "thought_record", responses: {} }).ok, false);
  });
  it("risk words in a draft step flag it", () => {
    const r = w(u1, "save", { templateId: "thought_record", status: "draft", responses: { automaticThought: "it's hopeless" } });
    assert.equal(r.result.riskFlag, true);
  });
  it("another account cannot update or see the draft", () => {
    const id = w(u1, "save", { templateId: "thought_record", status: "draft", responses: { situation: "x" } }).result.worksheet.id;
    assert.equal(w(u2, "save", { id, status: "done", responses: { situation: "y" } }).ok, false);
    assert.equal(w(u2, "list").result.count, 0);
  });
  it("old rows without a status read as done", () => {
    globalThis._concordSTATE.mentalHealthLens = { worksheets: new Map([["u1", [{ id: "old", templateId: "thought_record", title: "t", responses: {}, answered: 1, totalFields: 7, date: "2026-01-01", at: "2026-01-01T00:00:00Z" }]]]) };
    assert.equal(w(u1, "list", { status: "done" }).result.count, 1);
  });
});
