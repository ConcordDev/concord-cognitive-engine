// Reference files in and out of the Research library: BibTeX, RIS, CSL JSON.
// Expected values are written by hand from the formats' own rules.

import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerResearchActions from "../domains/research.js";
import {
  arxivIdOf, detectCitationFormat, latexToText, parseBibtex, parseCitationFile, parseCsl, parseRis, parseZoteroRdf, uniqueKeys,
  MAX_IMPORT_CHARS, MAX_IMPORT_ENTRIES,
} from "../lib/research/citation-files.js";

const ACTIONS = new Map();
const call = (name, ctx, params = {}) => ACTIONS.get(name)(ctx, { id: null, data: {}, meta: {} }, params);
const ann = { actor: { userId: "ann" }, userId: "ann" };
const bob = { actor: { userId: "bob" }, userId: "bob" };

before(() => registerResearchActions((_d, name, fn) => ACTIONS.set(name, fn)));
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});

const GO = {
  title: "Mastering the game of Go with deep neural networks and tree search",
  authors: ["David Silver", "Aja Huang", "George van den Driessche"], year: 2016, venue: "Nature",
  volume: "529", issue: "7587", pages: "484-489", doi: "10.1038/nature16961", url: "https://doi.org/10.1038/nature16961", source: "crossref",
};
const ATTENTION = {
  title: "Attention Is All You Need", authors: ["Ashish Vaswani", "Łukasz Kaiser"], year: 2017, venue: "arXiv",
  url: "http://arxiv.org/abs/1706.03762v7", source: "arxiv", primaryClass: "cs.CL",
};
const add = (ctx, work, tags) => call("academic-import", ctx, { work, tags }).result.reference;
const cite = (ctx, ref, style) => call("cite-format", ctx, { id: ref.id, style }).result.citation;
const exported = (ctx, params) => call("library-export", ctx, params).result;

describe("BibTeX out", () => {
  it("writes each author separately, family name first, and keeps real names capital", () => {
    assert.equal(cite(ann, add(ann, GO), "bibtex"), [
      "@article{silver2016,",
      "  title={Mastering the game of {Go} with deep neural networks and tree search},",
      "  author={Silver, David and Huang, Aja and van den Driessche, George},",
      "  year={2016},", "  journal={Nature},", "  volume={529},", "  number={7587},", "  pages={484--489},",
      "  doi={10.1038/nature16961},", "  url={https://doi.org/10.1038/nature16961}", "}",
    ].join("\n"));
  });

  it("files an arXiv preprint under its arXiv number, not as a journal article", () => {
    assert.equal(cite(ann, add(ann, ATTENTION), "bibtex"), [
      "@misc{vaswani2017,",
      "  title={Attention Is All You Need},",
      "  author={Vaswani, Ashish and Kaiser, Łukasz},", "  year={2017},",
      "  doi={10.48550/arXiv.1706.03762},", "  eprint={1706.03762},", "  archivePrefix={arXiv},",
      "  primaryClass={cs.CL},", "  url={https://arxiv.org/abs/1706.03762}", "}",
    ].join("\n"));
  });

  it("does not cut a long author list", () => {
    const authors = Array.from({ length: 300 }, (_, i) => `Given${i} Family${String.fromCharCode(97 + (i % 26))}x`);
    const bib = cite(ann, add(ann, { title: "Big collaboration", authors, year: 2012 }), "bibtex");
    assert.equal(bib.match(/ and /g).length, 299);
  });

  it("gives two papers by the same author and year different keys", () => {
    add(ann, { ...GO, doi: "10.1/a", title: "Paper one" }); add(ann, { ...GO, doi: "10.1/b", title: "Paper two" });
    const { content } = exported(ann, { format: "bibtex" });
    assert.match(content, /@article\{silver2016,/); assert.match(content, /@article\{silver2016a,/);
    const keys = uniqueKeys(Array(28).fill("k"));
    assert.equal(new Set(keys).size, 28); assert.equal(keys[26], "kz"); assert.equal(keys[27], "kaa");
  });
});

describe("RIS out", () => {
  it("writes one AU line per author and splits the pages", () => {
    assert.deepEqual(cite(ann, add(ann, GO), "ris").split("\r\n"), [
      "TY  - JOUR", "AU  - Silver, David", "AU  - Huang, Aja", "AU  - van den Driessche, George", "PY  - 2016",
      "TI  - Mastering the game of Go with deep neural networks and tree search", "T2  - Nature",
      "VL  - 529", "IS  - 7587", "SP  - 484", "EP  - 489", "DO  - 10.1038/nature16961",
      "UR  - https://doi.org/10.1038/nature16961", "ER  -",
    ]);
  });
});

describe("arXiv papers in the written styles", () => {
  it("names the arXiv number and links to it", () => {
    const r = add(ann, ATTENTION);
    assert.equal(cite(ann, r, "apa"), "Vaswani, A., & Kaiser, Ł. (2017). Attention Is All You Need (arXiv:1706.03762). arXiv. https://doi.org/10.48550/arXiv.1706.03762");
    assert.equal(cite(ann, r, "mla"), 'Vaswani, Ashish, and Łukasz Kaiser. "Attention Is All You Need." arXiv, 2017, https://doi.org/10.48550/arXiv.1706.03762.');
  });
  it("reads the number from old and new ids and from links", () => {
    assert.equal(arxivIdOf({ url: "https://arxiv.org/pdf/1706.03762v7.pdf" }), "1706.03762");
    assert.equal(arxivIdOf({ url: "http://arxiv.org/abs/hep-th/9711200v3" }), "hep-th/9711200");
    assert.equal(arxivIdOf({ doi: "10.48550/arXiv.1706.03762" }), "1706.03762");
    assert.equal(arxivIdOf({ url: "https://evil.example/arxiv.org/abs/1706.03762" }), null);
  });
});

describe("bibliography order and scope", () => {
  it("sorts by family name, then year", () => {
    add(ann, ATTENTION); add(ann, GO); add(ann, { title: "Later Go", authors: ["David Silver", "Aja Huang", "George van den Driessche"], year: 2018 });
    const { entries } = call("bibliography-build", ann, { style: "apa" }).result;
    assert.deepEqual(entries.map((e) => e.slice(0, 7)), ["Silver,", "Silver,", "Vaswani"]);
    assert.match(entries[0], /2016/); assert.match(entries[1], /2018/);
  });
  it("covers a tag, a selection or a collection when asked", () => {
    const go = add(ann, GO, ["games"]); const att = add(ann, ATTENTION, ["nlp"]);
    assert.equal(call("bibliography-build", ann, { tag: "Games" }).result.count, 1);
    assert.equal(call("bibliography-build", ann, { ids: [att.id, "nope"] }).result.count, 1);
    const col = call("collection-create", ann, { name: "Thesis ch. 1" }).result.collection;
    call("collection-add-reference", ann, { collectionId: col.id, referenceId: go.id });
    const out = exported(ann, { collectionId: col.id, format: "ris" });
    assert.equal(out.count, 1); assert.equal(out.filename, "thesis-ch-1.ris");
    assert.equal(call("library-export", bob, { collectionId: col.id }).error, "collection not found");
  });
});

const jsonResponse = (status, body) => ({ ok: true, status, json: async () => body, text: async () => JSON.stringify(body) });
const core = (r) => ({
  title: r.title, authors: r.authors, year: r.year, type: r.type, journal: r.journal, volume: r.volume,
  issue: r.issue, pages: r.pages, doi: r.doi, arxivId: r.arxivId ?? null,
});

describe("round trip", () => {
  for (const format of ["bibtex", "ris", "csljson"]) {
    it(`${format}: export, import into an empty library, nothing lost`, () => {
      add(ann, GO); add(ann, ATTENTION);
      add(ann, { title: "100% of A & B: costs $5 {really} #1_x ~ C\\D", authors: ["Gabriel García Márquez", "World Health Organization"], year: 1999, venue: "Q & A", doi: "10.1/x_y", type: "article" });
      const file = exported(ann, { format });
      const got = call("library-import", bob, { content: file.content }).result;
      assert.deepEqual([got.format, got.added, got.duplicates, got.skipped], [format, 3, 0, []]);
      const mine = call("reference-list", ann).result.references.map(core);
      const theirs = call("reference-list", bob).result.references.map(core);
      const byTitle = (a, b) => a.title.localeCompare(b.title);
      // Export fills in the DOI arXiv registers; everything else is unchanged.
      mine.find((r) => r.arxivId).doi = "10.48550/arXiv.1706.03762";
      assert.deepEqual(theirs.sort(byTitle), mine.sort(byTitle));
      // The second trip is identical text, so nothing drifts.
      assert.equal(exported(bob, { format }).content, file.content);
      const again = call("library-import", bob, { content: file.content }).result;
      assert.deepEqual([again.added, again.duplicates], [0, 3]);
    });
  }
  it("500 references survive", () => {
    const text = Array.from({ length: 500 }, (_, i) => `@article{k${i}, title={Paper ${i}}, author={Doe${i}, Jane and Roe, Rick}, year=2001, doi={10.5/${i}}}`).join("\n");
    assert.equal(call("library-import", ann, { content: text }).result.added, 500);
    assert.equal(call("library-import", bob, { content: exported(ann, { format: "ris" }).content }).result.added, 500);
  });
});

describe("files from other apps", () => {
  it("reads BibTeX as Zotero, JabRef and Google Scholar write it", () => {
    const { works, skipped } = parseBibtex(`
      % a comment line
      @comment{ignored, {nested}}
      @string{ nat = "Nature" }
      @Article{one, author = "G{\\"o}del, Kurt and {\\'E}. Cartan and {World Health Organization}",
        title = {{The {BERT}} of \\textit{all} caf\\'{e}s --- a na\\"{\\i}ve \\& na{\\"\\i}ve view}, journal = nat # " Physics",
        year = 1931, month = jan, pages = {1--2}, keywords = {logic; sets, proofs} }
      @inproceedings(two, title={Late}, author={King, Jr., Martin Luther and van der Berg, Jan and others}, date={2020-03-01}, booktitle={Proc. X})
      @article{broken, title={never closed
    `);
    assert.equal(works.length, 2);
    assert.equal(works[0].title, "The BERT of all cafés — a naïve & naïve view");
    assert.deepEqual(works[0].authorList, [
      { family: "Gödel", given: "Kurt" }, { family: "Cartan", given: "É." },
      { family: "World Health Organization", given: "", literal: true },
    ]);
    assert.deepEqual([works[0].venue, works[0].year, works[0].pages, works[0].tags], ["Nature Physics", 1931, "1-2", ["logic", "sets", "proofs"]]);
    assert.deepEqual(works[1].authorList, [{ family: "King", suffix: "Jr.", given: "Martin Luther" }, { family: "van der Berg", given: "Jan" }]);
    assert.deepEqual([works[1].type, works[1].year, works[1].venue], ["conference", 2020, "Proc. X"]);
    assert.deepEqual(skipped.map((x) => x.key), ["broken"]);
  });
  it("reads RIS with wrapped lines, a byte-order mark and no ER", () => {
    const { works } = parseRis("\uFEFFTY  - JOUR\r\nAU  - Curie, Marie\r\nT1  - A long\r\n title\r\nY1  - 1903/01/02\r\nSP  - 10-12\r\nTY  - BOOK\r\nTI  - Two\r\nA1  - Plato\r\nPB  - Press");
    assert.equal(works.length, 2);
    assert.deepEqual([works[0].title, works[0].year, works[0].pages, works[0].authorList[0].family], ["A long title", 1903, "10-12", "Curie"]);
    assert.deepEqual([works[1].type, works[1].authorList[0], works[1].venue], ["book", { family: "Plato", given: "", literal: true }, "Press"]);
  });
  it("keeps a two-word family name together", () => {
    call("library-import", ann, { content: "@book{m, title={Cien}, author={García Márquez, Gabriel}, year={1967}}" });
    const [r] = call("reference-list", ann).result.references;
    assert.equal(cite(ann, r, "apa"), "García Márquez, G. (1967). Cien.");
    // Retyping the authors by hand drops the imported split.
    call("reference-update", ann, { id: r.id, authors: "Isabel Allende" });
    assert.equal(cite(ann, r, "apa"), "Allende, I. (1967). Cien.");
  });
  it("turns LaTeX into plain text without inventing anything", () => {
    assert.equal(latexToText("Erd\\H{o}s, \\L ukasz, stra\\ss e, \\c{c}a, \\unknown{kept}"), "Erdős, Łukasz, straße, ça, kept");
  });
});

const rdf = (body) => `<?xml version="1.0"?>\n<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:z="http://www.zotero.org/namespaces/export#" xmlns:bib="http://purl.org/net/biblio#">${body}</rdf:RDF>`;
const people = (...p) => `<bib:authors><rdf:Seq>${p.map(([a, b]) => `<rdf:li><foaf:Person><foaf:surname>${a}</foaf:surname>${b ? `<foaf:givenName>${b}</foaf:givenName>` : ""}</foaf:Person></rdf:li>`).join("")}</rdf:Seq></bib:authors>`;
// Laid out the way Zotero's own export writes it: the journal is a separate node, and carries the DOI.
const ZOTERO = rdf(`
  <bib:Article rdf:about="https://www.nature.com/articles/nature16961"><z:itemType>journalArticle</z:itemType>
    <dcterms:isPartOf rdf:resource="urn:issn:0028-0836"/>${people(["Silver", "David"], ["Huang", "Aja"], ["van den Driessche", "George"])}
    <link:link rdf:resource="#item_3"/><dc:subject>games</dc:subject><dc:subject><z:AutomaticTag><rdf:value>Computer science</rdf:value></z:AutomaticTag></dc:subject>
    <dc:title>Mastering the game of Go &amp; tree search</dc:title><dcterms:abstract>Line one.\nLine two &#8212; done.</dcterms:abstract><dc:date>2016-01</dc:date>
    <dc:identifier><dcterms:URI><rdf:value>https://www.nature.com/articles/nature16961</rdf:value></dcterms:URI></dc:identifier><bib:pages>484-489</bib:pages></bib:Article>
  <bib:Journal rdf:about="urn:issn:0028-0836"><prism:volume>529</prism:volume><dc:title>Nature</dc:title><dc:identifier>DOI 10.1038/nature16961</dc:identifier><prism:number>7587</prism:number><dc:identifier>ISSN 0028-0836</dc:identifier></bib:Journal>
  <z:Attachment rdf:about="#item_3"><z:itemType>attachment</z:itemType><dc:title>Full Text PDF</dc:title></z:Attachment>
  <bib:Memo rdf:about="#item_9"><rdf:value>&lt;p&gt;my note&lt;/p&gt;</rdf:value></bib:Memo>
  <bib:Document rdf:about="http://arxiv.org/abs/1706.03762"><z:itemType>preprint</z:itemType>${people(["Vaswani", "Ashish"], ["Google Brain"])}<dc:title>Attention Is All You Need</dc:title><dc:date>June 12, 2017</dc:date><prism:number>arXiv:1706.03762 [cs.CL]</prism:number></bib:Document>
  <bib:Book rdf:about="urn:isbn:1"><z:itemType>book</z:itemType><dcterms:isPartOf><bib:Series><dc:title>A series</dc:title></bib:Series></dcterms:isPartOf><dc:publisher><foaf:Organization><foaf:name>MIT Press</foaf:name></foaf:Organization></dc:publisher><dc:title>Deep Learning</dc:title></bib:Book>
  <bib:Article rdf:about="#item_12"><z:itemType>journalArticle</z:itemType></bib:Article>
  <z:Collection rdf:about="#collection_1"><dc:title>Thesis</dc:title><dcterms:hasPart rdf:resource="urn:isbn:1"/></z:Collection>`);

describe("Zotero RDF in", () => {
  it("brings every creator and detail, and leaves out attachments, notes and folders", () => {
    const { works, skipped } = parseZoteroRdf(ZOTERO);
    assert.deepEqual(works.map((w) => [w.title, w.type, w.venue, w.year]), [["Mastering the game of Go & tree search", "article", "Nature", 2016], ["Attention Is All You Need", "preprint", "", 2017], ["Deep Learning", "book", "MIT Press", null]]);
    assert.deepEqual(works[0].authorList.map((a) => [a.family, a.given]), [["Silver", "David"], ["Huang", "Aja"], ["van den Driessche", "George"]]);
    const { volume, issue, pages, doi, url, abstract, tags } = works[0];
    assert.deepEqual({ volume, issue, pages, doi, url, abstract, tags }, { volume: "529", issue: "7587", pages: "484-489", doi: "10.1038/nature16961", url: "https://www.nature.com/articles/nature16961", abstract: "Line one. Line two — done.", tags: ["games", "Computer science"] });
    assert.equal(works[1].arxivId, "1706.03762"); assert.equal(works[1].authorList[1].literal, true);
    assert.deepEqual(skipped, [{ key: "#item_12", reason: "No title." }]);
  });
  it("adds them to the library once, and matches a paper already there", () => {
    add(ann, GO);
    const first = call("library-import", ann, { content: ZOTERO }).result; assert.equal(first.format, "rdf"); assert.equal(first.added, 2); assert.equal(first.duplicates, 1);
    const again = call("library-import", ann, { content: ZOTERO }).result; assert.equal(again.added, 0); assert.equal(again.duplicates, 3);
    const book = call("reference-list", ann).result.references.find((r) => r.title === "Deep Learning"); assert.equal(book.year, null); assert.equal(book.citationCount, null);
    const page = (who) => call("library-import", ann, { content: `@misc{a, title={Home page}, author={${who}, A}}` }).result.added;
    const hand = call("reference-add", ann, { title: "By hand", year: null }).result.reference; assert.equal(hand.year, null);
    assert.equal(call("reference-update", ann, { id: hand.id, year: "" }).result.reference.year, null); assert.equal(call("reference-update", ann, { id: hand.id, year: "1999" }).result.reference.year, 1999);
    assert.deepEqual([page("Ng"), page("Ng"), page("Ito")], [1, 0, 1]);
  });
  it("does not trust the file: no entity tricks, no broken files half read, no stall", () => {
    const bomb = `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "boom">]>${rdf("<bib:Book><dc:title>&a;&#xD800;</dc:title></bib:Book>").slice(21)}`;
    assert.equal(parseZoteroRdf(bomb).works[0].title, "&a;&#xD800;");
    for (const bad of [ZOTERO.slice(0, 900), rdf("<a></b>"), rdf("<a>".repeat(5000) + "</a>".repeat(5000))]) { assert.equal(parseZoteroRdf(bad).works.length, 0); assert.match(parseZoteroRdf(bad).skipped[0].reason, /isn't a complete RDF/); }
    assert.match(parseCitationFile("<?xml version='1.0'?><html/>").error, /doesn't look like/);
    const started = Date.now(); parseZoteroRdf(rdf("<".repeat(400_000))); parseZoteroRdf(rdf(`<a ${"x=".repeat(200_000)}>`)); parseZoteroRdf(rdf("<!--".repeat(100_000)));
    assert.ok(Date.now() - started < 3000, `took ${Date.now() - started}ms`);
  });
});

describe("bad input", () => {
  it("says what is wrong and writes nothing", () => {
    const no = (content, extra) => call("library-import", ann, { content, ...extra });
    assert.match(no("").error, /Choose a file/); assert.match(no(null).error, /Choose a file/); assert.match(no({ length: 5 }).error, /Choose a file/);
    assert.match(no("hello there").error, /doesn't look like/);
    assert.match(no("x".repeat(MAX_IMPORT_CHARS + 1)).error, /too big/);
    assert.match(no("@article{a, title={x}}\n".repeat(MAX_IMPORT_ENTRIES + 1)).error, /more than 2000/);
    assert.equal(no("@article{a, title={x}}", { collectionId: "someone-elses" }).error, "collection not found");
    assert.equal(call("reference-list", ann).result.references.length, 0);
    assert.equal(call("library-export", ann, {}).reason, "no_references");
    assert.match(call("library-export", ann, { format: "__proto__" }).error, /format must be/);
  });
  it("is not confused by hostile names, prototypes or endless braces", () => {
    const { works } = parseBibtex("@article{x, __proto__={bad}, constructor={bad}, title={T}, author={ and and A B and {}}}");
    assert.equal(works[0].title, "T"); assert.equal({}.bad, undefined);
    const started = Date.now();
    parseBibtex("@article{".repeat(20_000)); parseBibtex(`@article{a, title=${"{".repeat(200_000)}`); parseBibtex(`@a{b, title={x}, author={${"a ".repeat(50_000)}}}`);
    parseRis("AU  - \n".repeat(100_000));
    assert.ok(Date.now() - started < 3000, `took ${Date.now() - started}ms`);
    assert.equal(parseCsl("{not json").works.length, 0);
    assert.equal(parseCsl('[null, 5, {"title": {"x": 1}}]').skipped.length, 3);
    assert.equal(parseCitationFile("[]", "ris").works.length, 0);
    assert.equal(detectCitationFormat("mail me @ home"), null);
  });
  it("an exported field cannot open a new entry", () => {
    add(ann, { title: "Evil } @book{x, title={Injected}", authors: ["A B"], year: 2000, doi: "10.1/z\n}", url: "https://x.example/}{" });
    const { works } = parseBibtex(exported(ann, { format: "bibtex" }).content);
    assert.equal(works.length, 1); assert.equal(works[0].title, "Evil } @book{x, title={Injected}");
    add(bob, { title: "Line\r\nER  - \r\nTY  - BOOK\r\nTI  - Injected", authors: ["A B"], year: 2000 });
    assert.equal(parseRis(exported(bob, { format: "ris" }).content).works.length, 1);
  });
  it("needs an account to import", () => {
    assert.equal(call("library-import", {}, { content: "@article{a, title={x}}" }).ok, false);
  });
});

describe("add by DOI", () => {
  it("keeps the family name Crossref gives, and every author", async () => {
    const author = [{ given: "Gabriel", family: "García Márquez" }, { name: "ATLAS Collaboration" }, ...Array.from({ length: 80 }, (_, i) => ({ given: "A", family: `Fam${i}` }))];
    const { clearExternalFetchCache } = await import("../lib/external-fetch.js");
    clearExternalFetchCache();
    const { __setPublicFetchTestTransport } = await import("../lib/public-fetch.js");
    __setPublicFetchTestTransport(async () => jsonResponse(200, { message: { DOI: "10.1234/gm", title: ["X"], author, issued: { "date-parts": [[1982]] } } }));
    try {
      const { reference } = (await call("academic-resolve-import", ann, { identifier: "10.1234/gm" })).result;
      const bib = cite(ann, reference, "bibtex");
      assert.match(bib, /author=\{García Márquez, Gabriel and \{ATLAS Collaboration\} and Fam0, A and/);
      assert.equal(bib.match(/ and /g).length, 81);
    } finally { __setPublicFetchTestTransport(null); }
  });
});
