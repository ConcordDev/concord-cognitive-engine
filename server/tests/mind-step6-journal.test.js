// Mind step 6 (dossier issues 6, FIX-mental-health-010, FIX-meditation-003):
// a real journal. Create, draft, edit, delete, search, export; owner-scoped;
// risk-checked.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerMh from "../domains/mentalhealth.js";

const A = new Map();
before(() => registerMh((d, n, fn) => A.set(`${d}.${n}`, fn)));
beforeEach(() => { globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => {}; });
const u1 = { actor: { userId: "u1" }, userId: "u1" };
const u2 = { actor: { userId: "u2" }, userId: "u2" };
const j = (ctx, n, p = {}) => A.get(`mental-health.journal-${n}`)(ctx, {}, p);

describe("journal", () => {
  it("offers starter prompts", () => assert.ok(j(u1, "prompts").result.prompts.length >= 5));
  it("create, edit, list newest first, delete", () => {
    const a = j(u1, "save", { title: "Mon", body: "walked at lunch" }).result.entry;
    assert.equal(a.status, "saved");
    const b = j(u1, "save", { body: "tired" }).result.entry;
    j(u1, "save", { id: a.id, title: "Monday", body: "walked at lunch, felt better" });
    const list = j(u1, "list").result;
    assert.equal(list.count, 2);
    assert.equal(list.entries[0].id, a.id, "most recently edited first");
    assert.equal(list.entries[0].title, "Monday");
    assert.equal(j(u1, "delete", { id: b.id }).ok, true);
    assert.equal(j(u1, "list").result.count, 1);
    assert.equal(j(u1, "delete", { id: b.id }).ok, false);
  });
  it("drafts keep even when empty-ish, saved entries need words", () => {
    assert.equal(j(u1, "save", { body: "  " }).ok, false);
    const d = j(u1, "save", { body: "half a thou", status: "draft" });
    assert.equal(d.result.entry.status, "draft");
    const done = j(u1, "save", { id: d.result.entry.id, body: "half a thought, finished", status: "saved" });
    assert.equal(done.result.entry.status, "saved");
    assert.equal(j(u1, "list").result.count, 1, "the same entry, not a second one");
  });
  it("search finds by body or title, case-insensitive", () => {
    j(u1, "save", { title: "Garden", body: "Planted tomatoes" });
    j(u1, "save", { body: "Rainy day" });
    assert.equal(j(u1, "list", { q: "TOMATO" }).result.count, 1);
    assert.equal(j(u1, "list", { q: "garden" }).result.count, 1);
    assert.equal(j(u1, "list", { q: "zzz" }).result.count, 0);
    assert.equal(j(u1, "list", { q: "zzz" }).result.total, 2);
  });
  it("risk words flag the save but the writing is kept", () => {
    const r = j(u1, "save", { body: "I feel hopeless, there's no point trying" });
    assert.equal(r.result.riskFlag, true);
    assert.equal(j(u1, "list").result.count, 1);
    assert.equal(j(u1, "save", { body: "good day" }).result.riskFlag, false);
  });
  it("two accounts cannot see or change each other's entries", () => {
    const a = j(u1, "save", { body: "mine" }).result.entry;
    assert.equal(j(u2, "list").result.count, 0);
    assert.equal(j(u2, "save", { id: a.id, body: "taken" }).ok, false);
    assert.equal(j(u2, "delete", { id: a.id }).ok, false);
    assert.equal(j(u1, "list").result.entries[0].body, "mine");
  });
  it("export is markdown with every entry, drafts marked", () => {
    j(u1, "save", { title: "One", body: "first" });
    j(u1, "save", { body: "unfinished", status: "draft" });
    const e = j(u1, "export").result;
    assert.equal(e.count, 2);
    assert.match(e.text, /first/);
    assert.match(e.text, /\(draft\)/);
  });
});
