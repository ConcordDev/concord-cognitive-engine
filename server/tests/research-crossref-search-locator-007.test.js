// §6-flagged fixer-authored gate for FIX-research-007 (B6).
// Return leg: PR #3064 fixed the live_crossref search path, but the
// research lens keyword-searches through research.crossref-search in
// server/domains/research.js, whose select string omits volume,issue,page
// and whose mapper drops them — so the panel imports nulls and every
// citation style renders without the bibliographic locator. B3's GB-1842
// re-review (dossier line 7496) imported DOI 10.1360/n012019-00133 via
// keyword search and APA/MLA/Chicago/Vancouver/BibTeX all omitted
// volume 50, issue 3, page 367. This pins the keyword-search path end
// to end, plus the duplicate-path backfill that heals pre-fix stored
// records (which carry null locator fields) on re-import.
import { describe, it, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import registerActions from "../domains/research.js";
import { clearExternalFetchCache } from "../lib/external-fetch.js";
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";

// The research domain fetches through cachedFetchJson → fetchPublicUrl,
// whose SSRF guard resolves the upstream hostname before the stubbed
// globalThis.fetch is ever reached — so a fetch stub alone cannot drive
// crossref-search in this sandbox (its DNS answers a private IP for
// api.crossref.org). The sanctioned seam for lens-action macros is the
// module-scope test transport: it replaces egress and skips the guard,
// exactly as opts.fetchImpl does for direct callers. Production never
// sets it.

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
before(() => { registerActions(register); });

const CTX = { actor: { userId: "u-locator" }, userId: "u-locator" };

function resetState() {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  clearExternalFetchCache();
}

async function run(ctx, action, params = {}) {
  const fn = ACTIONS.get(`research.${action}`);
  assert.ok(fn, `action registered: ${action}`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() { return body; },
    async text() { return typeof body === "string" ? body : JSON.stringify(body); },
  };
}

// The ticket item as Crossref returns it for the keyword search.
const CROSSREF_ITEM = {
  DOI: "10.1360/n012019-00133",
  title: ["Graph neural network"],
  author: [{ given: "Yuting", family: "Liu" }],
  "published-print": { "date-parts": [[2020, 3, 1]] },
  "container-title": ["SCIENTIA SINICA Mathematica"],
  volume: "50",
  issue: "3",
  page: "367",
  type: "journal-article",
  subject: [],
  "is-referenced-by-count": 7,
  URL: "https://doi.org/10.1360/n012019-00133",
  score: 50,
};

function crossrefSearchResponse(items) {
  return { message: { "total-results": items.length, items } };
}

describe("FIX-research-007 crossref-search locator", () => {
  beforeEach(() => {
    resetState();
    __setPublicFetchTestTransport(async () => { throw new Error("network disabled"); });
  });
  afterEach(() => { __setPublicFetchTestTransport(null); });

  it("crossref-search requests and returns volume, issue and pages", async () => {
    const seen = [];
    __setPublicFetchTestTransport(async (url) => {
      seen.push(String(url));
      return jsonResponse(200, crossrefSearchResponse([CROSSREF_ITEM]));
    });
    const r = await run(CTX, "crossref-search", { query: "graph neural network", limit: 15 });
    assert.equal(r.ok, true);
    assert.match(seen[0], /volume,issue,page/);
    const w = r.result.works[0];
    assert.equal(w.doi, "10.1360/n012019-00133");
    assert.equal(w.volume, "50");
    assert.equal(w.issue, "3");
    assert.equal(w.pages, "367");
  });

  it("keyword-search import cites with the locator in APA and MLA", async () => {
    __setPublicFetchTestTransport(async () => jsonResponse(200, crossrefSearchResponse([CROSSREF_ITEM])));
    const search = await run(CTX, "crossref-search", { query: "graph neural network", limit: 15 });
    const w = search.result.works[0];
    // The panel's import mapping, field by field.
    const imported = await run(CTX, "academic-import", {
      work: {
        title: w.title,
        authors: (w.authors || []).map((a) => a.name),
        year: w.publishedYear,
        venue: w.containerTitle,
        volume: w.volume ?? null,
        issue: w.issue ?? null,
        pages: w.pages ?? null,
        doi: w.doi,
        url: w.url,
        citationCount: w.citationCount,
        source: "crossref",
      },
    });
    assert.equal(imported.ok, true);
    const ref = imported.result.reference;
    assert.equal(ref.volume, "50");
    assert.equal(ref.issue, "3");
    assert.equal(ref.pages, "367");
    const apa = await run(CTX, "cite-format", { id: ref.id, style: "apa" });
    assert.match(apa.result.citation, /50\(3\), 367/);
    const mla = await run(CTX, "cite-format", { id: ref.id, style: "mla" });
    assert.match(mla.result.citation, /vol\. 50, no\. 3/);
    assert.match(mla.result.citation, /p\. 367/);
  });

  it("a duplicate re-import heals a pre-fix record's missing locator", async () => {
    const stale = {
      title: "Graph neural network",
      authors: ["Yuting Liu"],
      year: 2020,
      venue: "SCIENTIA SINICA Mathematica",
      doi: "10.1360/n012019-00133",
      source: "crossref",
    };
    const first = await run(CTX, "academic-import", { work: stale });
    assert.equal(first.ok, true);
    assert.equal(first.result.reference.volume, null);
    const second = await run(CTX, "academic-import", {
      work: { ...stale, volume: "50", issue: "3", pages: "367" },
    });
    assert.equal(second.ok, true);
    assert.equal(second.result.duplicate, true);
    assert.equal(second.result.reference.id, first.result.reference.id);
    assert.equal(second.result.reference.volume, "50");
    assert.equal(second.result.reference.issue, "3");
    assert.equal(second.result.reference.pages, "367");
    const refs = await run(CTX, "reference-list", {});
    assert.equal(refs.result.references.length, 1);
  });
});
