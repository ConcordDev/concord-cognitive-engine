// Every citation style, word for word, and citing inside a document.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import registerResearchActions from "../domains/research.js";
import { citeDocument, formatCitation, formatCitationHtml, STYLE_LIST } from "../lib/research/styles.js";

const GO = { id: "go", title: "Mastering the game of Go", authors: "David Silver, Aja Huang", year: 2016, journal: "Nature", volume: "529", issue: "7587", pages: "484-489", doi: "10.1038/nature16961", type: "article" };
const BOOK = { id: "book", title: "The art of programming", authors: "Donald E. Knuth", year: 1997, journal: "Addison-Wesley", type: "book" };
const SITE = { id: "site", title: "How to cite", authors: "World Health Organization", year: 2020, journal: "WHO", url: "https://who.int/cite", type: "webpage" };
const SAME = { id: "same", title: "Another go", authors: "David Silver, Aja Huang", year: 2016, journal: "Science", type: "article" };
const MANY = { id: "many", title: "Attention", authors: "Ashish Vaswani, Noam Shazeer, Niki Parmar, Jakob Uszkoreit, Llion Jones, Aidan N. Gomez, Lukasz Kaiser", year: 2017, type: "article" };
const all = Object.fromEntries([GO, BOOK, SITE, SAME, MANY].map((r) => [r.id, r]));

const EXPECTED = {
  apa: ["Silver, D., & Huang, A. (2016). Mastering the game of Go. Nature, 529(7587), 484-489. https://doi.org/10.1038/nature16961", "Knuth, D. E. (1997). The art of programming. Addison-Wesley."],
  mla: ["Silver, David, and Aja Huang. \"Mastering the Game of Go.\" Nature, vol. 529, no. 7587, 2016, pp. 484-489, https://doi.org/10.1038/nature16961.", "Knuth, Donald E. The Art of Programming. Addison-Wesley, 1997."],
  chicago: ["Silver, David, and Aja Huang. \"Mastering the Game of Go.\" Nature 529, no. 7587 (2016): 484-489. https://doi.org/10.1038/nature16961.", "Knuth, Donald E. The Art of Programming. Addison-Wesley, 1997."],
  "chicago-author-date": ["Silver, David, and Aja Huang. 2016. “Mastering the Game of Go.” Nature 529 (7587): 484–489. https://doi.org/10.1038/nature16961.", "Knuth, Donald E. 1997. The Art of Programming. Addison-Wesley."],
  vancouver: ["Silver D, Huang A. Mastering the game of Go. Nature. 2016;529(7587):484-489. doi:10.1038/nature16961.", "Knuth DE. The art of programming. Addison-Wesley; 1997."],
  harvard: ["Silver, D. and Huang, A. (2016) ‘Mastering the game of Go’, Nature, 529(7587), pp. 484–489. Available at: https://doi.org/10.1038/nature16961.", "Knuth, D. E. (1997) The art of programming. Addison-Wesley."],
  ieee: ["D. Silver and A. Huang, “Mastering the game of Go,” Nature, vol. 529, no. 7587, pp. 484–489, 2016, doi: 10.1038/nature16961.", "D. E. Knuth, The art of programming. Addison-Wesley, 1997."],
  ama: ["Silver D, Huang A. Mastering the game of Go. Nature. 2016;529(7587):484-489. doi:10.1038/nature16961", "Knuth DE. The Art of Programming. Addison-Wesley; 1997."],
  nature: ["Silver, D. & Huang, A. Mastering the game of Go. Nature 529, 484–489 (2016).", "Knuth, D. E. The art of programming (Addison-Wesley, 1997)."],
  science: ["D. Silver, A. Huang, Mastering the game of Go. Nature 529, 484–489 (2016).", "D. E. Knuth, The art of programming (Addison-Wesley, 1997)."],
  cell: ["Silver, D., and Huang, A. (2016). Mastering the game of Go. Nature 529, 484–489. https://doi.org/10.1038/nature16961.", "Knuth, D.E. (1997). The art of programming (Addison-Wesley)."],
  acs: ["Silver, D.; Huang, A. Mastering the Game of Go. Nature 2016, 529 (7587), 484–489. https://doi.org/10.1038/nature16961.", "Knuth, D. E. The Art of Programming; Addison-Wesley, 1997."],
  aps: ["D. Silver and A. Huang, Mastering the game of Go, Nature 529, 484 (2016).", "D. E. Knuth, The Art of Programming (Addison-Wesley, 1997)."],
  acm: ["David Silver and Aja Huang. 2016. Mastering the game of Go. Nature 529, 7587 (2016), 484–489. https://doi.org/10.1038/nature16961", "Donald E. Knuth. 1997. The art of programming. Addison-Wesley."],
  asa: ["Silver, David, and Aja Huang. 2016. “Mastering the Game of Go.” Nature 529(7587):484–489. doi:10.1038/nature16961.", "Knuth, Donald E. 1997. The Art of Programming. Addison-Wesley."],
  apsa: ["Silver, David, and Aja Huang. 2016. “Mastering the Game of Go.” Nature 529(7587): 484–489. https://doi.org/10.1038/nature16961.", "Knuth, Donald E. 1997. The Art of Programming. Addison-Wesley."],
  elsevier: ["Silver, D., Huang, A., 2016. Mastering the game of Go. Nature 529, 484–489. https://doi.org/10.1038/nature16961", "Knuth, D.E., 1997. The art of programming. Addison-Wesley."],
  springer: ["Silver D, Huang A (2016) Mastering the game of Go. Nature 529:484–489. https://doi.org/10.1038/nature16961", "Knuth DE (1997) The art of programming. Addison-Wesley."],
  mhra: ["Silver, David, and Aja Huang, ‘Mastering the Game of Go’, Nature, 529.7587 (2016), pp. 484–489, doi:10.1038/nature16961", "Knuth, Donald E., The Art of Programming (Addison-Wesley, 1997)"],
  oscola: ["Silver D and Huang A, ‘Mastering the Game of Go’ (2016) 529(7587) Nature 484", "Knuth DE, The Art of Programming (Addison-Wesley 1997)"],
  abnt: ["SILVER, David; HUANG, Aja. Mastering the game of Go. Nature, v. 529, n. 7587, p. 484-489, 2016. DOI: 10.1038/nature16961.", "KNUTH, Donald E. The art of programming. Addison-Wesley, 1997."],
};

describe("citation styles", () => {
  const written = STYLE_LIST.filter((s) => s.inText);
  it("has an expected answer for every style", () => assert.deepEqual(written.map((s) => s.id).sort(), Object.keys(EXPECTED).sort()));
  for (const { id, name } of written) {
    it(`${name}: a paper and a book`, () => assert.deepEqual([formatCitation(GO, id), formatCitation(BOOK, id)], EXPECTED[id]));
    it(`${name}: says something sensible about a web page and a bare title`, () => {
      const site = formatCitation(SITE, id); assert.match(site, /World Health Organization/i); assert.match(site, /2020/); assert.doesNotMatch(site, /\.\.|undefined|null|[\uE000-\uE003]| {2}/);
      const bare = formatCitation({ id: "x", title: "Only a title", type: "article" }, id); assert.match(bare, /only a title/i); assert.match(bare, /n\.d\./); assert.doesNotMatch(bare, /undefined|null|, ,| {2}/);
    });
  }
  it("keeps italics and bold for pasting, and escapes what a title carries", () => {
    assert.equal(formatCitationHtml(GO, "nature"), "Silver, D. &amp; Huang, A. Mastering the game of Go. <i>Nature</i> <b>529</b>, 484–489 (2016).");
    assert.match(formatCitationHtml({ ...GO, title: "<img onerror=x>\uE000" }, "apa"), /&lt;img onerror=x&gt;\. /i);
    assert.equal(formatCitationHtml(GO, "bibtex"), null);
  });
  it("the picker on the page offers exactly these", () => {
    const ts = readFileSync(new URL("../../concord-frontend/components/research/desk/cite-styles.ts", import.meta.url), "utf8");
    assert.deepEqual([...ts.matchAll(/id: '([^']+)', name: '([^']+)'/g)].map((m) => [m[1], m[2]]), STYLE_LIST.map((s) => [s.id, s.name]));
  });
});

describe("citing a whole document", () => {
  const cite = (marks, style) => citeDocument(marks, style, (id) => all[id] || null);
  const texts = (o) => o.citations.map((c) => c.text);
  it("numbers sources in the order they first appear, and joins runs", () => {
    const o = cite([{ ids: ["many"] }, { ids: ["go"], page: "485" }, { ids: ["book"] }, { ids: ["book", "many", "go"] }], "ieee");
    assert.deepEqual(texts(o), ["[1]", "[2, p. 485]", "[3]", "[1–3]"]);
    assert.deepEqual(o.bibliography.map((b) => b.text.slice(0, 8)), ["[1] A. V", "[2] D. S", "[3] D. E"]);
  });
  it("raises the number for the styles that do", () => { const o = cite([{ ids: ["go", "book"] }], "nature"); assert.deepEqual(o.citations, [{ text: "1,2", superscript: true }]); });
  it("tells two works by the same people in one year apart, in the text and the list", () => {
    const o = cite([{ ids: ["go"], page: "4-5" }, { ids: ["same"] }, { ids: ["many", "book"] }], "apa");
    assert.deepEqual(texts(o), ["(Silver & Huang, 2016b, pp. 4-5)", "(Silver & Huang, 2016a)", "(Knuth, 1997; Vaswani et al., 2017)"]);
    assert.ok(o.bibliography.some((b) => b.text.startsWith("Silver, D., & Huang, A. (2016b). Mastering")));
  });
  it("uses titles for that in MLA, which has no year", () => assert.deepEqual(texts(cite([{ ids: ["go"], page: "4" }, { ids: ["same"] }, { ids: ["book"] }], "mla")), ["(Silver and Huang, “Mastering the Game of” 4)", "(Silver and Huang, “Another Go”)", "(Knuth)"]));
  it("the runs spell the same line as the text", () => { for (const { id, inText } of STYLE_LIST) if (inText && inText !== "note") for (const b of cite([{ ids: ["go", "book", "site"] }], id).bibliography) assert.equal(b.runs.map((r) => r.text).join(""), b.text); });
  it("names a source that is gone, and never guesses", () => { const o = cite([{ ids: ["nope"] }, { ids: ["go"] }], "ieee"); assert.deepEqual(o.missing, ["nope"]); assert.deepEqual(texts(o), ["[source not in your library]", "[1]"]); });
  it("refuses footnote styles and file formats", () => { assert.equal(cite([], "mhra"), null); assert.equal(cite([], "bibtex"), null); assert.equal(cite([], "toString"), null); });

  it("the action only ever sees your own library", () => {
    const actions = new Map(); registerResearchActions((d, n, f) => actions.set(n, f));
    globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => {};
    const run = (n, who, params) => actions.get(n)({ actor: { userId: who }, userId: who }, { data: {} }, params);
    const { reference } = run("reference-add", "a", GO).result;
    assert.equal(run("cite-document", "a", { style: "apa", citations: [{ ids: [reference.id] }] }).result.citations[0].text, "(Silver & Huang, 2016)");
    assert.deepEqual(run("cite-document", "b", { style: "apa", citations: [{ ids: [reference.id] }] }).result.missing, [reference.id]);
    assert.equal(run("cite-document", "a", { style: "oscola", citations: [] }).reason, "style");
    assert.equal(run("cite-document", "a", {}).ok, false);
    assert.equal(run("cite-document", "a", { citations: [{}] }).reason, "too_many");
    assert.match(run("cite-format", "a", { id: reference.id, style: "harvard" }).result.html, /<i>Nature<\/i>/);
  });
});
