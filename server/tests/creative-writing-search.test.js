// creative-writing.search: owner-scoped full-text search over quick pages and
// manuscript scenes. Behavioural + adversarial.

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerCreativeWritingActions from "../domains/creativewriting.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`creative-writing.${name}`);
  assert.ok(fn, `creative-writing.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

before(() => { registerCreativeWritingActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const ctxB = { actor: { userId: "user_b" }, userId: "user_b" };

function seed(ctx = ctxA) {
  const page = call("project-create", ctx, { title: "Harbour notes", body: "The lighthouse keeper counted gulls every morning before the fog lifted." }).result.project;
  const ms = call("project-create", ctx, { title: "The Glass Tower" }).result.project;
  const ch = call("chapter-add", ctx, { projectId: ms.id, title: "One" }).result.chapter;
  const sc = call("scene-add", ctx, { projectId: ms.id, chapterId: ch.id, title: "Arrival" }).result.scene;
  call("scene-write", ctx, { sceneId: sc.id, content: "Marta reached the LIGHTHOUSE at dusk.\nShe knocked twice." });
  call("scene-update", ctx, { sceneId: sc.id, synopsis: "A stranger comes ashore" });
  return { page, ms, sc };
}

describe("creative-writing.search", () => {
  it("finds a quick page by body text, case-insensitively, with a snippet", () => {
    const { page } = seed();
    const r = call("search", ctxA, { query: "GULLS" });
    assert.equal(r.ok, true);
    const hit = r.result.results.find((x) => x.id === page.id);
    assert.ok(hit);
    assert.equal(hit.kind, "page");
    assert.equal(hit.matchIn, "text");
    assert.match(hit.snippet, /counted gulls every morning/);
    assert.equal(hit.wordCount, 11);
  });

  it("finds scenes by prose and reports the manuscript they belong to", () => {
    const { ms, sc } = seed();
    const r = call("search", ctxA, { query: "lighthouse" });
    assert.equal(r.result.count, 2);
    const scene = r.result.results.find((x) => x.kind === "scene");
    assert.equal(scene.id, sc.id);
    assert.equal(scene.projectId, ms.id);
    assert.equal(scene.projectTitle, "The Glass Tower");
    assert.match(scene.snippet, /Marta reached the LIGHTHOUSE at dusk\. She knocked twice\./);
  });

  it("matches titles and synopsis and says which", () => {
    seed();
    const t = call("search", ctxA, { query: "harbour" });
    assert.equal(t.result.results[0].matchIn, "title");
    const y = call("search", ctxA, { query: "ashore" });
    assert.equal(y.result.results[0].matchIn, "synopsis");
    assert.equal(y.result.results[0].snippet, "A stranger comes ashore");
  });

  it("never returns another user's pages or scenes", () => {
    seed(ctxA);
    const r = call("search", ctxB, { query: "lighthouse" });
    assert.equal(r.ok, true);
    assert.equal(r.result.count, 0);
    assert.equal(call("search", ctxB, { query: "harbour" }).result.count, 0);
  });

  it("an empty, blank, missing or non-string query returns nothing and does not throw", () => {
    seed();
    for (const q of ["", "   ", undefined, null, 0, {}, [], "\u0000\u0007"]) {
      const r = call("search", ctxA, { query: q });
      assert.equal(r.ok, true);
      assert.equal(r.result.count, 0, `query ${JSON.stringify(q)}`);
    }
  });

  it("treats regex metacharacters and injection-shaped text as plain text", () => {
    call("project-create", ctxA, { title: "Odd", body: "cost is (a+b)* [x] $5 <script>alert(1)</script>" });
    assert.equal(call("search", ctxA, { query: "(a+b)*" }).result.count, 1);
    assert.equal(call("search", ctxA, { query: ".*" }).result.count, 0);
    assert.equal(call("search", ctxA, { query: "<script>" }).result.count, 1);
  });

  it("strips control characters from the query and flattens them in snippets", () => {
    call("project-create", ctxA, { title: "Multi", body: "line one\nline two\tafter" });
    const r = call("search", ctxA, { query: "one\n\u0000line" });
    assert.equal(r.result.count, 1);
    assert.equal(r.result.results[0].snippet, "line one line two after");
  });

  it("caps a huge query and caps results at 50 with an honest total", () => {
    for (let i = 0; i < 60; i += 1) call("project-create", ctxA, { title: `Page ${i}`, body: "common word here" });
    const r = call("search", ctxA, { query: "common" });
    assert.equal(r.result.count, 50);
    assert.equal(r.result.total, 60);
    assert.equal(r.result.truncated, true);
    const huge = call("search", ctxA, { query: "x".repeat(100000) });
    assert.equal(huge.ok, true);
    assert.equal(huge.result.query.length, 200);
    assert.equal(huge.result.count, 0);
  });

  it("does not mutate any stored text", () => {
    const { page } = seed();
    call("search", ctxA, { query: "gulls" });
    assert.equal(call("project-get", ctxA, { id: page.id }).result.project.body, "The lighthouse keeper counted gulls every morning before the fog lifted.");
  });
});
