// The ink tick: a reference is only "verified" when a source returned a record that fits.
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import registerResearch from "../domains/research.js";
import { checkRecord, judgeBySearch, titleLikeness } from "../lib/research/verify.js";
import { clearSearchCache } from "../lib/research/search.js";
import { clearExternalFetchCache } from "../lib/external-fetch.js";
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";

const A = new Map(); registerResearch((_d, n, f) => A.set(n, f));
const as = (who) => (name, params) => A.get(name)({ actor: { userId: who }, userId: who }, {}, params);
const ann = as("ann");
let asked;
function net(routes) {
  asked = [];
  __setPublicFetchTestTransport(async (raw) => {
    const u = new URL(raw); asked.push(u.hostname);
    const h = routes[u.hostname]; if (!h) throw new Error("socket hang up");
    const body = typeof h === "function" ? await h(u) : h;
    return { ok: body !== 404, status: body === 404 ? 404 : 200, json: async () => body, text: async () => JSON.stringify(body) };
  });
}
const CR = "api.crossref.org", OA = "api.openalex.org";
const GO = { message: { DOI: "10.1038/nature16961", title: ["Mastering the game of Go with deep neural networks and tree search"], author: [{ given: "David", family: "Silver" }], issued: { "date-parts": [[2016]] } } };
const work = (title, name, year) => ({ id: "https://openalex.org/W9", display_name: title, authorships: [{ author: { display_name: name } }], publication_year: year });
const add = async (p) => (await ann("reference-add", p)).result.reference;
const check = async (ref) => ann("reference-verify", { id: ref.id });

beforeEach(() => { globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => {}; clearExternalFetchCache(); clearSearchCache(); });
afterEach(() => __setPublicFetchTestTransport(null));

describe("title likeness", () => {
  for (const [a, b, lo, hi] of [
    ["Erdős–Rényi Graphs", "erdos renyi graphs", 1, 1],
    ["Deep learning in medicine now", "Deep Learning in Medicine Now: A Survey", 0.9, 1],
    ["Attention", "Attention Is All You Need", 0, 0.5],
    ["Deep learning for cats", "Deep learning for dogs", 0, 0.69],
    ["注意力机制", "注意力机制", 1, 1], ["", "", 0, 0],
  ]) it(`${a} / ${b}`, () => { const n = titleLikeness(a, b); assert.ok(n >= lo && n <= hi, String(n)); });
});

describe("reference-verify", () => {
  it("inks a reference whose DOI is that paper, and says who confirmed it", async () => {
    net({ [CR]: GO });
    const ref = await add({ title: "Mastering the game of Go with deep neural networks", doi: "10.1038/nature16961", year: 2016 });
    assert.equal(ref.check, undefined);
    const c = (await check(ref)).result.reference.check;
    assert.equal(c.state, "verified"); assert.equal(c.by, "Crossref"); assert.equal(c.url, "https://doi.org/10.1038/nature16961"); assert.ok(Date.parse(c.at));
  });

  it("strikes a DOI that belongs to a different paper, naming that paper", async () => {
    net({ [CR]: GO });
    const c = (await check(await add({ title: "A field guide to moss", doi: "10.1038/nature16961" }))).result.reference.check;
    assert.equal(c.state, "mismatch"); assert.match(c.title, /^Mastering the game of Go/);
  });

  it("finds a paper with no DOI only when author or year agrees too", async () => {
    net({ [OA]: { meta: { count: 1 }, results: [work("Attention Is All You Need", "Ashish Vaswani", 2017)] } });
    const state = async (p) => (await check(await add(p))).result.reference.check.state;
    assert.equal(await state({ title: "Attention is all you need", authors: "Vaswani, A.", year: 2017 }), "verified");
    assert.equal(await state({ title: "Attention is all you need.", authors: "Mallory, M." }), "not_found");
    assert.equal(await state({ title: "Attention is all you need!", year: 1999 }), "not_found");
    assert.equal(await state({ title: "Attention is all you need?" }), "unchecked");
  });

  it("never saves an outage as an answer", async () => {
    net({});
    const ref = await add({ title: "Mastering the game of Go", doi: "10.1038/nature16961" });
    const r = await check(ref);
    assert.deepEqual([r.ok, r.reason], [false, "source_down"]); assert.equal(ref.check, undefined);
    net({ [CR]: GO }); assert.equal((await check(ref)).ok, true);
  });

  it("drops the tick when the details change, and keeps it when a tag does", async () => {
    net({ [CR]: GO });
    const ref = await add({ title: GO.message.title[0], doi: "10.1038/nature16961" });
    await check(ref);
    await ann("reference-update", { id: ref.id, tags: ["go"], url: "https://x.example" }); assert.equal(ref.check.state, "verified");
    await ann("reference-update", { id: ref.id, title: "Something else" }); assert.equal(ref.check, undefined);
  });

  it("doesn't tick a reference edited while the lookup ran", async () => {
    let go; const gate = new Promise((r) => { go = r; });
    net({ [CR]: async () => { await gate; return GO; } });
    const ref = await add({ title: GO.message.title[0], doi: "10.1038/nature16961" });
    const pending = check(ref);
    await ann("reference-update", { id: ref.id, title: "Edited" }); go();
    assert.equal((await pending).reason, "changed"); assert.equal(ref.check, undefined);
  });

  it("ignores a tick the browser sends", async () => {
    const check0 = { state: "verified", by: "me" };
    const ref = await add({ title: "Forged", check: check0 }); assert.equal(ref.check, undefined);
    await ann("reference-update", { id: ref.id, check: check0 }); assert.equal(ref.check, undefined);
    const imported = (await ann("academic-import", { work: { title: "Forged two", source: "crossref", check: check0 } })).result.reference;
    assert.equal(imported.check, undefined);
  });

  it("only checks the caller's own references", async () => {
    const ref = await add({ title: "Mine" });
    assert.equal((await as("bo")("reference-verify", { id: ref.id })).error, "reference not found");
  });

  it("adding by DOI arrives already inked", async () => {
    net({ [CR]: GO });
    assert.equal((await ann("academic-resolve-import", { identifier: "10.1038/nature16961" })).result.reference.check.state, "verified");
  });

  it("only links to https", () => {
    assert.equal(checkRecord("verified", { source: "arxiv", title: "x", url: "javascript:alert(1)" }).url, undefined);
    assert.equal(judgeBySearch({ title: "x" }, [], []), null);
  });
});
