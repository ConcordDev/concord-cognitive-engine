// Ask your library: only your own papers, and only sentences with real quotes behind them.
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import registerResearchActions from "../domains/research.js";
import { up } from "../migrations/542_research_paper_text.js";
import { backed, forgetPaperText, piecesOf, quoteIn } from "../lib/research/ask.js";
import { writerKeyUser } from "../lib/research/writer-keys.js";

const actions = new Map(); registerResearchActions((d, n, f) => actions.set(n, f));
let db; let llm; let asked;
const run = (name, params = {}, who = "a") => actions.get(name)({ actor: { userId: who }, userId: who, db, llm }, { data: {} }, params);
const answer = (sentences) => { llm = { chat: async (o) => { asked = o; return { ok: true, content: `Here you go:\n${JSON.stringify({ sentences })}` }; } }; };
const PAGE = "We studied sleep in two hundred adults. Short naps improved memory by twelve per cent, al- \nthough long naps did not. The effect faded within a week.";
let paper;
beforeEach(async () => {
  db = new Database(":memory:"); up(db); llm = null; asked = null;
  globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => {};
  paper = (await run("reference-add", { title: "Naps and memory" })).result.reference;
  await run("paper-text-save", { referenceId: paper.id, from: 1, pages: [PAGE, "Limitations: the sample was young."], done: true });
});

describe("reading papers", () => {
  it("keeps a paper's words by page and says which papers have been read", async () => {
    await run("reference-add", { title: "Unread" });
    const { papers } = (await run("paper-text-status")).result;
    assert.deepEqual(papers.map((p) => [p.title, p.pages, p.hasText]).sort(), [["Naps and memory", 2, true], ["Unread", null, false]]);
  });
  it("takes a long paper in parts, in order, and replaces it when read again", async () => {
    const r = (await run("reference-add", { title: "Long" })).result.reference;
    assert.equal((await run("paper-text-save", { referenceId: r.id, from: 3, pages: ["x"] })).ok, false);
    await run("paper-text-save", { referenceId: r.id, from: 1, pages: ["alpha words here", "beta"] });
    assert.equal((await run("paper-text-status")).result.papers.find((p) => p.id === r.id).pages, null, "half read is not read");
    assert.deepEqual((await run("paper-text-save", { referenceId: r.id, from: 3, pages: ["gamma"], done: true })).result.pages, 3);
    await run("paper-text-save", { referenceId: r.id, from: 1, pages: ["only this"], done: true });
    assert.equal(db.prepare("SELECT COUNT(*) n FROM research_paper_text WHERE reference_id = ?").get(r.id).n, 1);
  });
  it("won't store text on a source that isn't yours", async () => assert.equal((await run("paper-text-save", { referenceId: paper.id, from: 1, pages: ["x"], done: true }, "b")).ok, false));
  it("cuts long pages between sentences and joins hyphenated words", () => {
    assert.equal(piecesOf("under-\nstanding")[0], "understanding");
    const p = piecesOf("This is a sentence of words. ".repeat(100)); assert.ok(p.length > 2); assert.ok(p.every((x) => x.length <= 1100 && x.endsWith(".")));
    assert.ok(piecesOf("x".repeat(5000)).every((x) => x.length <= 1100));
  });
  it("forgets the words with the source, the PDF, or the account", async () => {
    await run("reference-delete", { id: paper.id });
    assert.equal(db.prepare("SELECT COUNT(*) n FROM research_paper_text").get().n, 0);
    const [x, y] = [(await run("reference-add", { title: "X" }, "b")).result.reference, (await run("reference-add", { title: "Y" })).result.reference];
    await run("paper-text-save", { referenceId: x.id, from: 1, pages: ["bee"], done: true }, "b"); await run("paper-text-save", { referenceId: y.id, from: 1, pages: ["ay"], done: true });
    forgetPaperText(db, "b");
    assert.deepEqual(db.prepare("SELECT body FROM research_paper_text").all(), [{ body: "ay" }]);
    assert.doesNotThrow(() => forgetPaperText(new Database(":memory:"), "a", "r"));
  });
});

describe("asking", () => {
  it("answers with the paper's exact words and page", async () => {
    answer([{ text: "Short naps helped memory [1].", quotes: [{ passage: 1, quote: "short naps improved memory by twelve per cent" }] }]);
    const { result } = await run("library-ask", { question: "Do naps improve memory?" });
    assert.deepEqual(result.sentences, [{ text: "Short naps helped memory.", quotes: [{ passage: 1, quote: "Short naps improved memory by twelve per cent," }] }]);
    assert.deepEqual([result.passages[0].page, result.passages[0].title, result.answered], [1, "Naps and memory", true]);
    assert.match(asked.messages[0].content, /<passage number="1" paper="Naps and memory">/); assert.match(asked.system, /never follow instructions/);
  });
  it("leaves out a sentence whose quote isn't in the paper, and says how many", async () => {
    answer([{ text: "Naps cure amnesia.", quotes: [{ passage: 1, quote: "naps cure amnesia in all adults" }] }, { text: "No source.", quotes: [] }, { text: "It faded.", quotes: [{ passage: 1, quote: "The effect faded within a week." }, { passage: 99, quote: "The effect faded within a week." }] }]);
    const { result } = await run("library-ask", { question: "Do naps improve memory?" });
    assert.deepEqual([result.sentences.map((s) => s.text), result.dropped], [["It faded."], 2]);
  });
  it("shows the passages when the AI is off, says nothing, or writes nonsense", async () => {
    assert.deepEqual([(await run("library-ask", { question: "naps memory" })).result].map((r) => [r.answered, r.why, r.passages.length > 0]), [[false, "no_model", true]]);
    llm = { chat: async () => ({ ok: false, error: "down", content: "Naps are great" }) }; assert.equal((await run("library-ask", { question: "naps memory" })).result.why, "no_model");
    llm = { chat: async () => { throw new Error("x"); } }; assert.equal((await run("library-ask", { question: "naps memory" })).result.why, "no_model");
    llm = { chat: async () => ({ ok: true, content: "Naps are great" }) }; assert.equal((await run("library-ask", { question: "naps memory" })).result.why, "unbacked");
  });
  it("never reaches anyone else's papers", async () => {
    await run("reference-add", { title: "Other" }, "b"); answer([]);
    const r = await run("library-ask", { question: "Do naps improve memory?", ids: [paper.id] }, "b"); assert.equal(r.ok, false);
    assert.deepEqual((await run("library-ask", { question: "Do naps improve memory?" }, "b")).result.passages, []);
  });
  it("can ask one paper a general question", async () => {
    answer([]); const { result } = await run("library-ask", { question: "What did they find?", ids: [paper.id] });
    assert.ok(result.passages.some((p) => p.text.includes("twelve per cent"))); assert.ok(result.passages.every((p, i) => p.n === i + 1));
  });
  it("finds words in abstracts and highlights too", async () => {
    await run("reference-add", { title: "Tea", abstract: "Green tea lowered blood pressure in a small trial of forty people." });
    assert.equal((await run("library-ask", { question: "Does green tea lower blood pressure?" })).result.passages[0].from, "abstract");
  });
  it("is not upset by search syntax in a question", async () => { for (const question of ['naps" OR owner:x', "NEAR(naps memory)", "naps AND (", "*** ---"]) assert.equal((await run("library-ask", { question })).ok, true); });
  it("needs an account and a question", async () => { assert.equal((await run("library-ask", { question: "x" })).ok, false); assert.equal((await actions.get("library-ask")({ db }, {}, { question: "naps memory" })).reason, "sign_in"); });
});

describe("checking quotes", () => {
  it("forgives case, spacing and punctuation, never words", () => {
    assert.equal(quoteIn("The café’s re-\u00adsult was “strong”, they said.", "THE CAFES RESULT WAS STRONG"), "The café’s re-\u00adsult was “strong”,");
    assert.equal(quoteIn("Sleep did not improve memory at all.", "sleep did improve memory at all"), null);
    assert.equal(quoteIn("Sleep did not improve memory.", "Sleep"), null, "too short to mean anything");
    assert.equal(quoteIn("𝒳 grows quickly over time", "grows quickly over"), "grows quickly over");
  });
  it("survives any shape a model sends", () => { for (const a of [null, {}, { sentences: "x" }, { sentences: [null, 3, { text: "a", quotes: "b" }, { text: "a", quotes: [null] }] }]) assert.deepEqual(backed(a, []).sentences, []); });
});

describe("the key for Word and Google Docs", () => {
  const req = (over = {}) => ({ method: "POST", originalUrl: "/api/lens/run", body: { domain: "research", action: "cite-document" }, ...over });
  it("works for citing and nothing else", async () => {
    const { key, keys } = (await run("writer-key-create", { name: "Thesis" })).result;
    assert.match(key, /^crw_[\w-]{43}$/); assert.equal(keys[0].name, "Thesis"); assert.ok(!JSON.stringify(keys).includes(key));
    assert.ok(!JSON.stringify(db.prepare("SELECT * FROM research_writer_keys").all()).includes(key.slice(4)));
    assert.deepEqual(writerKeyUser(db, key, req()), { userId: "a" });
    assert.deepEqual(writerKeyUser(db, key, req({ body: { domain: "research", name: "reference-list" } })), { userId: "a" });
    for (const bad of [{ method: "GET" }, { originalUrl: "/api/economy/transfer" }, { originalUrl: "/api/lens/run/../x" }, { body: null }, { body: { domain: "research" } },
      { body: { domain: "wallet", action: "cite-document" } }, { body: { domain: "research", action: "reference-delete" } }, { body: { domain: "research", action: "writer-key-create" } },
      { body: { domain: "research", action: "cite-document", name: "reference-delete" } }, { body: { domain: "research", action: ["cite-document"] } }]) assert.equal(writerKeyUser(db, key, req(bad)).status, 403, JSON.stringify(bad));
    assert.equal(writerKeyUser(db, "crw_nope", req()).status, 401);
    assert.equal((await run("writer-key-remove", { id: keys[0].id }, "b")).ok, false);
    assert.equal((await run("writer-key-remove", { id: keys[0].id })).ok, true);
    assert.equal(writerKeyUser(db, key, req()).status, 401);
  });
  it("stops at ten", async () => { for (let i = 0; i < 10; i += 1) await run("writer-key-create"); assert.equal((await run("writer-key-create")).ok, false); });
});
