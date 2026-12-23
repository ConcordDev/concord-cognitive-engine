// Notes, highlights and the graph behind the Research margin.
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import registerResearch from "../domains/research.js";

const A = new Map(); registerResearch((_d, n, f) => A.set(n, f));
const as = (who) => (name, params = {}) => A.get(name)({ actor: { userId: who }, userId: who }, {}, params);
const ann = as("ann"); const bo = as("bo");
const note = (p) => ann("note-create", p).result.note;
const ref = (p) => ann("reference-add", p).result.reference;
beforeEach(() => { globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => {}; });

describe("notes", () => {
  it("a new note needs no title, and two never share one", () => {
    assert.deepEqual([1, 2, 3].map(() => note({ untitled: true }).title), ["Untitled", "Untitled 2", "Untitled 3"]);
    assert.equal(ann("note-create", { title: " " }).ok, false);
  });

  it("a rename keeps every link", () => {
    const a = note({ title: "RAG" }); const b = note({ title: "Reading", body: "see [[RAG]] and [[RAG 2]], [[RAG]]" });
    ann("note-update", { id: a.id, title: "Retrieval $& notes" });
    assert.equal(b.body, "see [[Retrieval $& notes]] and [[RAG 2]], [[Retrieval $& notes]]");
    assert.equal(ann("backlinks-for", { title: "Retrieval $& notes" }).result.count, 1);
    ann("note-update", { id: a.id, title: "  " }); assert.equal(a.title, "Retrieval $& notes");
  });

  it("leaves links alone when another note still has the old name", () => {
    const a = note({ title: "Same" }); note({ title: "Same" }); const c = note({ title: "C", body: "[[Same]]" });
    ann("note-update", { id: a.id, title: "Other" }); assert.equal(c.body, "[[Same]]");
  });
});

describe("highlights", () => {
  it("can be edited and deleted by their owner only", () => {
    const r = ref({ title: "Paper" });
    const h = ann("annotation-add", { referenceId: r.id, quote: "q", anchor: { page: 2, startOffset: 4, endOffset: 9 } }).result.annotation;
    assert.deepEqual(h.anchor, { page: 2, startOffset: 4, endOffset: 9 });
    assert.equal(bo("annotation-update", { id: h.id, text: "x" }).ok, false); assert.equal(bo("annotation-delete", { id: h.id }).ok, false);
    assert.equal(ann("annotation-update", { id: h.id, text: "why", color: "green" }).result.annotation.text, "why"); assert.equal(h.color, "green");
    ann("annotation-update", { id: h.id, color: "url(x)" }); assert.equal(h.color, "green");
    assert.equal(ann("annotation-update", { id: h.id, text: "" }).result.annotation.text, null);
    assert.equal(ann("annotation-delete", { id: h.id }).ok, true); assert.equal(ann("annotation-list").result.count, 0);
  });

  it("a page note can't be emptied by accident", () => {
    const h = ann("annotation-add", { referenceId: ref({ title: "P" }).id, text: "t", page: 1 }).result.annotation;
    assert.equal(ann("annotation-update", { id: h.id, text: " " }).ok, false); assert.equal(h.text, "t");
  });

  it("go with the source when it is deleted, and nothing else does", () => {
    const [a, b] = [ref({ title: "A" }), ref({ title: "B" })];
    for (const r of [a, b]) ann("annotation-add", { referenceId: r.id, text: "n" });
    ann("reference-delete", { id: a.id });
    assert.deepEqual(ann("annotation-list").result.annotations.map((x) => x.referenceId), [b.id]);
  });
});

describe("graph", () => {
  it("shows sources next to notes only when asked", () => {
    ref({ title: "Attention Is All You Need" }); note({ title: "N", body: "[[Attention Is All You Need]]" });
    const g = ann("note-graph", { includeReferences: true }).result;
    assert.deepEqual(g.nodes.map((n) => n.kind).sort(), ["note", "source"]); assert.equal(g.edges.length, 1); assert.equal(g.stats.noteCount, 1);
    const plain = ann("note-graph").result;
    assert.deepEqual([plain.nodes.length, plain.edges.length, plain.nodes[0].kind], [1, 0, undefined]);
  });
});
