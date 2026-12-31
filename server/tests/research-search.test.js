// The one search at the top of Research.
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import registerResearch from "../domains/research.js";
import { arxivIdOf, arxivSearchParams, arxivTextSearchQuery, clearSearchCache, groupWorks, mapCrossrefWork, plainText, searchWorks, topicOf } from "../lib/research/search.js";
import { clearExternalFetchCache } from "../lib/external-fetch.js";
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";

const reply = (status, body) => ({
  ok: status < 300, status, json: async () => body, text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
});
let asked;
/** Answer per host; a missing host is down. */
function net(hosts) {
  asked = [];
  __setPublicFetchTestTransport(async (raw) => {
    const url = new URL(raw); asked.push(url);
    const h = hosts[url.hostname];
    if (!h) throw new Error("socket hang up");
    return typeof h === "function" ? h(url) : h;
  });
}
const LEWIS = {
  id: "https://openalex.org/W1", display_name: "Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks", doi: "https://doi.org/10.48550/arxiv.2005.11401",
  authorships: [{ author: { display_name: "Patrick Lewis" } }], publication_year: 2020, cited_by_count: 31475, type: "preprint",
  open_access: { oa_url: "https://arxiv.org/pdf/2005.11401" }, abstract_inverted_index: { Large: [0], models: [1], "&amp;": [2], facts: [3] },
};
const oa = (results, count = results.length) => reply(200, { meta: { count }, results });
const OA = "api.openalex.org", CR = "api.crossref.org", AX = "export.arxiv.org";

beforeEach(() => { clearExternalFetchCache(); clearSearchCache(); });
afterEach(() => __setPublicFetchTestTransport(null));

describe("plain text", () => {
  for (const [raw, want] of [
    ["Food &amp;amp; Drink", "Food & Drink"],
    ["Q\\&amp;A systems", "Q&A systems"],
    ["\\textit{Escherichia} growth", "Escherichia growth"],
    ["H<sub>2</sub>O and <jats:italic>x</jats:italic>", "H2O and x"],
    ["<jats:p>We show</jats:p><jats:p>this</jats:p>", "We show this"],
    ["Models with $\\alpha$ and $n$ terms", "Models with α and n terms"],
    ["From $5 to $10 a day", "From $5 to $10 a day"],
    ["p < 0.05 and q > 3", "p < 0.05 and q > 3"],
    ["Erd\\H{o}s &#8211; R&eacute;nyi &#x2014; x", "Erdős – R&eacute;nyi — x"],
    ["  ", null], [null, null],
  ]) it(JSON.stringify(raw), () => assert.equal(plainText(raw), want));

  it("leaves no tag behind when one is hidden inside another", () => {
    for (const t of ["<scr<b>ipt>x", "<if<i>rame src=a>x", "<<b>b>x", "<scr<scr<b>ipt>ipt>x", "<b".repeat(300) + ">".repeat(300)]) assert.doesNotMatch(plainText(t) || "", /<\/?[a-z][^<>]*>/i, t);
    assert.equal(plainText("p < 0.05 and q > 2"), "p < 0.05 and q > 2");
  });
  it("can't be stalled by a hostile title", () => {
    const t0 = process.hrtime.bigint();
    for (const c of ["<a ", "$\\", "&#", "\\textit{", "<sub"]) plainText(c.repeat(40_000));
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    assert.ok(ms < 2000, `took ${ms} ms`);
  });
});

describe("search", () => {
  it("asks OpenAlex with every filter and maps what comes back", async () => {
    net({ [OA]: oa([LEWIS], 912) });
    const r = await searchWorks({ query: "  retrieval  augmented generation ", yearFrom: 2019, yearTo: "2021", type: "preprint", openAccess: true, page: 2 });
    assert.equal(r.ok, true);
    const p = asked[0].searchParams;
    assert.equal(p.get("search"), "retrieval augmented generation");
    assert.equal(p.get("filter"), "from_publication_date:2019-01-01,to_publication_date:2021-12-31,type:preprint,is_oa:true");
    assert.equal(p.get("sort"), "relevance_score:desc"); assert.equal(p.get("page"), "2");
    const { results: [w], ...rest } = r.result;
    assert.deepEqual(rest, { query: "retrieval augmented generation", source: "openalex", sourceName: "OpenAlex", page: 2, total: 912, ignored: [], note: null, hasMore: true });
    assert.equal(w.abstract, "Large models & facts"); assert.equal(w.citationCount, 31475); assert.equal(w.type, "preprint"); assert.equal(w.doi, "10.48550/arxiv.2005.11401");
  });

  it("falls back to Crossref when OpenAlex is down, and says so", async () => {
    net({ [CR]: reply(200, { message: { "total-results": 1, items: [{ DOI: "10.1234/a", title: ["Cats &amp; dogs"], author: [{ given: "Gabriel", family: "García Márquez" }], issued: { "date-parts": [[1982]] }, type: "journal-article" }] } }) });
    const r = (await searchWorks({ query: "cats", openAccess: true })).result;
    assert.equal(r.source, "crossref"); assert.equal(r.note, "OpenAlex isn't answering, so these come from Crossref.");
    assert.deepEqual(r.ignored, ["openAccess"]); assert.equal(r.hasMore, false);
    assert.equal(r.results[0].title, "Cats & dogs"); assert.deepEqual(r.results[0].authorList[0], { family: "García Márquez", given: "Gabriel", suffix: undefined });
  });

  // Walked live: "tortoises", most cited, opened with genetics software, a
  // review of aging and a star simulator, because each mentions one somewhere.
  const paper = (n, cites, date) => ({ ...LEWIS, id: `https://openalex.org/W${n}`, display_name: `Paper ${n}`, cited_by_count: cites, publication_date: date, publication_year: Number(date.slice(0, 4)) });
  it("orders the closest matches, not everything that mentions the word", async () => {
    net({ [OA]: oa([paper(1, 5, "2001-01-01"), paper(2, 90, "1999-01-01"), paper(3, 40, "2010-01-01")], 83508) });
    const r = (await searchWorks({ query: "tortoises", sort: "citations" })).result;
    const p = asked[0].searchParams;
    assert.equal(p.get("sort"), "relevance_score:desc"); assert.equal(p.get("per-page"), "100"); assert.equal(p.get("page"), "1");
    assert.deepEqual(r.results.map((w) => w.citationCount), [90, 40, 5]);
    assert.equal(r.note, "The 3 closest matches, most cited first."); assert.equal(r.total, 3); assert.equal(r.hasMore, false);
    assert.equal("date" in r.results[0], false);
  });

  it("pages through those matches without asking again", async () => {
    net({ [OA]: oa(Array.from({ length: 45 }, (_, i) => paper(i + 1, i, "2001-01-01")), 45) });
    const pages = []; for (const page of [1, 2, 3]) pages.push((await searchWorks({ query: "tortoises", sort: "citations", page })).result);
    assert.deepEqual(pages.map((r) => [r.results.length, r.hasMore, r.note]), [[20, true, null], [20, true, null], [5, false, null]]);
    assert.equal(new Set(pages.flatMap((r) => r.results.map((w) => w.id))).size, 45); assert.equal(asked.length, 1);
  });

  it("looks at recent years for newest, never at dates still to come, and widens when there is little", async () => {
    const today = new Date().toISOString().slice(0, 10); const since = new Date().getUTCFullYear() - 2;
    net({ [OA]: oa(Array.from({ length: 25 }, (_, i) => paper(i + 1, 0, `${since}-01-${String(i + 1).padStart(2, "0")}`)), 900) });
    const r = (await searchWorks({ query: "tortoises", sort: "newest" })).result;
    assert.equal(asked[0].searchParams.get("filter"), `from_publication_date:${since}-01-01,to_publication_date:${today}`);
    assert.equal(r.results[0].title, "Paper 25"); assert.equal(r.note, `The 25 closest matches since ${since}, newest first.`);
    clearExternalFetchCache(); net({ [OA]: oa([paper(1, 0, "1950-01-01")]) });
    const old = (await searchWorks({ query: "tortoises", sort: "newest" })).result;
    assert.equal(asked.length, 2); assert.equal(asked[1].searchParams.get("filter"), `to_publication_date:${today}`); assert.equal(old.results.length, 1);
  });

  it("searches for the subject of a request, and leaves titles alone", () => {
    for (const [said, want] of [
      ["facts about tortoises", "tortoises"], ["stuff about tortoises", "tortoises"], ["find me some papers on sulcata diet?", "sulcata diet"],
      ["Attention is all you need", "Attention is all you need"], ["Information theory", "Information theory"], ["Research on", "Research on"],
      ["What the tortoise said to Achilles", "What the tortoise said to Achilles"], ['"facts about tortoises"', '"facts about tortoises"'],
    ]) assert.equal(topicOf(said), want, said);
  });

  it("keeps Crossref on the subject when it only shares a question word", async () => {
    const item = (DOI, title) => ({ DOI, title: [title], type: "journal-article" });
    net({ [CR]: reply(200, { message: { "total-results": 4_188_139, items: [item("1/a", "How long do neutrinos live?"), item("1/b", "Hippos: how long do they live"), item("1/c", "Do tortoises live longer than people")] } }) });
    const r = (await searchWorks({ query: "how long do tortoises live" })).result;
    assert.equal(asked.at(-1).searchParams.get("query.bibliographic"), "tortoises live");
    assert.deepEqual(r.results.map((w) => w.title), ["Do tortoises live longer than people"]);
  });

  it("never swaps source part way down a list", async () => {
    net({ [CR]: reply(200, { message: { "total-results": 90, items: [] } }) });
    const r = await searchWorks({ query: "cats", page: 2 });
    assert.deepEqual([r.ok, r.reason, r.error], [false, "source_down", "OpenAlex isn't answering right now. Try again in a minute."]);
    assert.deepEqual(asked.map((u) => u.hostname), [OA]);
  });

  it("says both are down in plain words, with nothing raw", async () => {
    net({});
    assert.equal((await searchWorks({ query: "cats" })).error, "OpenAlex and Crossref aren't answering right now. Try again in a minute.");
  });

  it("doesn't remember a failure", async () => {
    net({}); assert.equal((await searchWorks({ query: "cats" })).ok, false);
    net({ [OA]: oa([LEWIS]) }); assert.equal((await searchWorks({ query: "cats" })).ok, true);
  });

  it("reads arXiv over https and names what arXiv can't do", async () => {
    net({ [AX]: reply(200, `<feed><opensearch:totalResults xmlns:o="x">41</opensearch:totalResults><entry><id>http://arxiv.org/abs/1706.03762v7</id><title>Attention Is\n All You Need</title><summary>Q\\&amp;A</summary><published>2017-06-12T00:00:00Z</published><author><name>Ashish Vaswani</name></author><arxiv:primary_category term="cs.CL"/></entry></feed>`) });
    const r = (await searchWorks({ query: "attention need", source: "arxiv", sort: "citations", type: "book", yearFrom: 2017 })).result;
    assert.equal(asked[0].protocol, "https:"); assert.match(asked[0].href, /submittedDate:\[201701010000\+TO\+/);
    assert.deepEqual(r.ignored, ["sort", "type"]); assert.equal(r.total, 41); assert.equal(r.hasMore, true);
    assert.equal(r.results[0].url, "https://arxiv.org/abs/1706.03762v7"); assert.equal(r.results[0].title, "Attention Is All You Need"); assert.equal(r.results[0].abstract, "Q&A"); assert.equal(r.results[0].primaryClass, "cs.CL");
    assert.equal(arxivTextSearchQuery('a "b"'), "all:a+AND+all:b");
  });

  it("finds an arXiv paper by its exact title or its id", async () => {
    // The walk searched "Attention is all you need" and got nothing: the
    // small words went in as their own AND clauses.
    assert.equal(arxivSearchParams("Attention is all you need"),
      "search_query=%28ti:%22Attention+is+all+you+need%22%29+OR+%28all:Attention+AND+all:all+AND+all:you+AND+all:need%29");
    assert.equal(arxivIdOf("1706.03762"), "1706.03762");
    assert.equal(arxivIdOf("arXiv:1706.03762v7"), "1706.03762v7");
    assert.equal(arxivIdOf("hep-th/9901001"), "hep-th/9901001");
    assert.equal(arxivIdOf("attention 1706.03762"), null);
    assert.equal(arxivSearchParams("1706.03762"), "id_list=1706.03762");
    assert.equal(arxivSearchParams("transformers"), "search_query=all:transformers");
    net({ [AX]: reply(200, "<feed></feed>") });
    await searchWorks({ query: "attention need", source: "arxiv", yearFrom: 2017 });
    // the year range wraps the whole (phrase OR words) query
    assert.match(asked[0].href, /search_query=%28%28ti:%22attention\+need%22%29\+OR\+%28all:attention\+AND\+all:need%29%29\+AND\+submittedDate/);
    net({ [AX]: reply(200, "<feed></feed>") });
    await searchWorks({ query: "arXiv:1706.03762", source: "arxiv" });
    assert.equal(asked[0].searchParams.get("id_list"), "1706.03762");
  });

  it("groups one work's copies and puts an exact title first", () => {
    const works = [
      { title: "Is Attention All You Need?", authors: ["A Rival"], year: 2025, citationCount: 3 },
      { title: "Attention is all you need", authors: ["Ashish Vaswani"], year: 2023, citationCount: 120 },
      { title: "All You Need Is LSD", authors: ["Someone Else"], year: 2018, citationCount: 9 },
      { title: "Attention Is All You Need", authors: ["A. Vaswani"], year: 2017, citationCount: 90000, doi: "10.5555/x" },
    ];
    const g = groupWorks(works, "Attention is all you need");
    assert.equal(g.length, 3);
    assert.equal(g[0].title, "Attention is all you need");
    assert.equal(g[0].year, 2017);
    assert.equal(g[0].citationCount, 90000);
    assert.equal(g[0].doi, "10.5555/x");
    assert.equal(g[0].versions, 2);
    assert.deepEqual(groupWorks(works, "x", { exactFirst: false }).map((w) => w.year), [2025, 2017, 2018]);
  });

  it("asks for real words and real years", async () => {
    net({ [OA]: oa([]) });
    for (const bad of [{ query: "" }, { query: "a" }, { query: "x".repeat(301) }, { query: "cats", yearFrom: "20" }, { query: "cats", yearTo: "soon" }, { query: "cats", yearFrom: 2021, yearTo: 2020 }]) {
      const r = await searchWorks(bad); assert.equal(r.reason, "invalid", JSON.stringify(bad)); assert.match(r.error, /\.$/);
    }
    assert.equal(asked.length, 0);
    const none = await searchWorks({ query: "zzzz", source: "evil", sort: "x", type: "y", page: -4 });
    assert.deepEqual([none.result.source, none.result.page, none.result.hasMore, none.result.results.length], ["openalex", 1, false, 0]);
  });

  it("drops a Crossref record nobody could cite", () => {
    assert.equal(mapCrossrefWork({ DOI: "10.1/x" }), null); assert.equal(mapCrossrefWork({ title: ["x"] }), null);
  });
});

describe("search inside a library", () => {
  it("marks what this person already has, and nobody else's", async () => {
    const A = new Map(); registerResearch((_d, n, f) => A.set(n, f));
    globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => {};
    const call = (who, name, params) => A.get(name)({ actor: { userId: who }, userId: who }, {}, params);
    net({ [OA]: oa([LEWIS]) });
    const first = (await call("ann", "works-search", { query: "rag" })).result.results[0];
    assert.equal(first.libraryId, null);
    const { reference } = (await call("ann", "academic-import", { work: first })).result;
    assert.equal(reference.type, "preprint"); assert.equal(reference.arxivId, "2005.11401");
    assert.equal((await call("ann", "works-search", { query: "rag" })).result.results[0].libraryId, reference.id);
    assert.equal((await call("bo", "works-search", { query: "rag" })).result.results[0].libraryId, null);
  });
});
