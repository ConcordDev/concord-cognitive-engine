// server/lib/research/search.js
//
// One literature search for Research. OpenAlex answers first; Crossref steps
// in if OpenAlex is down, and says so. arXiv can be picked for the newest
// preprints. Every source maps to one work shape, and any filter a source
// can't apply is named in `ignored` instead of being dropped quietly.

import { cachedFetchJson } from "../external-fetch.js";
import { fetchPublicUrl } from "../public-fetch.js";
import { getOrThrow, hasSource, registerSource, clearSource } from "../feed-cache.js";
import { crossrefAuthorName } from "../crossref-authors.js";
import { latexToText } from "./citation-files.js";

export const PAGE_SIZE = 20;
export const SEARCH_SOURCES = ["openalex", "crossref", "arxiv"];
export const SEARCH_SORTS = ["relevance", "citations", "newest"];
export const SEARCH_TYPES = ["article", "preprint", "review", "book", "chapter", "thesis", "dataset"];
export const SOURCE_NAMES = { openalex: "OpenAlex", crossref: "Crossref", arxiv: "arXiv" };

const MAX_PAGE = 50; // OpenAlex stops plain paging at 10,000 results
const TTL_MS = 10 * 60_000;
const TIMEOUT_MS = 9000;
const UA = "ConcordOS/5.0 (https://concord-os.org; mailto:hello@concord-os.org)";
const ARXIV_CACHE = "arxiv-search";

const MAX_TEXT = 20_000; // publishers send any length; nothing here is read past an abstract
const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", times: "×", alpha: "α", beta: "β", gamma: "γ", mu: "μ" };
const decodeOnce = (s) => s.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]+));/gi, (all, dec, hex, name) => {
  if (name) return NAMED[name] ?? NAMED[name.toLowerCase()] ?? all;
  const code = dec ? Number(dec) : parseInt(hex, 16);
  return code > 31 && code <= 0x10FFFF && !(code >= 0xD800 && code <= 0xDFFF) ? String.fromCodePoint(code) : " ";
});

const INLINE = new Set(["sub", "sup", "i", "b", "em", "strong", "scp", "tt", "u"]);
/** Every tag goes, again until none is left, so taking one out can't join two halves into another. */
function dropTags(text) {
  let s = text; let before;
  for (let n = 0; n < 50; n++) {
    before = s;
    s = s.replace(/<\/?([a-z][\w:-]*)(?:\s[^<>]*)?\/?>/gi, (_, name) => (INLINE.has(name.toLowerCase()) ? "" : " "));
    if (s === before) return s;
  }
  return s.replace(/[<>]/g, " "); // nested on purpose
}

/** Publisher text to plain text: entities (even doubled), JATS/HTML tags, LaTeX. */
export function plainText(raw) {
  if (raw === null || raw === undefined) return null;
  let s = decodeOnce(decodeOnce(String(raw).slice(0, MAX_TEXT)));
  s = dropTags(s);
  // Maths only; "$5 and $10" stays. The braces keep "$\alpha$ and" from losing its space.
  const maths = s.replace(/\$([^$]*[\\^_{][^$]*|[a-zA-Z])\$/g, "{$1}");
  if (maths !== s || /\\[a-zA-Z&%$#_{}"'`^~]/.test(s)) s = latexToText(maths.replace(/(?<!\\)\$/g, "\\$"));
  return s.replace(/\s+/g, " ").trim() || null;
}

const bareDoi = (v) => (v ? String(v).replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "") : null);

const OPENALEX_TYPE = { article: "article", preprint: "preprint", review: "review", book: "book", chapter: "book-chapter", thesis: "dissertation", dataset: "dataset" };
const CROSSREF_TYPE = { article: "journal-article", preprint: "posted-content", book: "book", chapter: "book-chapter", thesis: "dissertation", dataset: "dataset" };
const typeFrom = (map, v) => Object.keys(map).find((k) => map[k] === v) || null;

export function mapOpenAlexWork(w) {
  const authors = (w.authorships || []).map((a) => plainText(a.author?.display_name)).filter(Boolean);
  let abstract = null;
  if (w.abstract_inverted_index && typeof w.abstract_inverted_index === "object") {
    const positions = [];
    for (const [word, idxs] of Object.entries(w.abstract_inverted_index)) {
      for (const i of idxs) positions[i] = word;
    }
    abstract = plainText(positions.filter(Boolean).join(" "))?.slice(0, 4000) || null;
  }
  const doi = bareDoi(w.doi);
  const b = w.biblio || {};
  return {
    id: w.id || null,
    title: plainText(w.display_name || w.title) || "Untitled",
    authors,
    year: w.publication_year || null,
    venue: plainText(w.primary_location?.source?.display_name || w.host_venue?.display_name),
    volume: b.volume ? String(b.volume) : null,
    issue: b.issue ? String(b.issue) : null,
    pages: b.first_page ? (b.last_page && b.last_page !== b.first_page ? `${b.first_page}-${b.last_page}` : String(b.first_page)) : null,
    doi,
    citationCount: typeof w.cited_by_count === "number" ? w.cited_by_count : 0,
    openAccessUrl: w.open_access?.oa_url || w.primary_location?.pdf_url || null,
    url: w.id || (doi ? `https://doi.org/${doi}` : null),
    abstract,
    source: "openalex",
    type: typeFrom(OPENALEX_TYPE, w.type),
  };
}

export function mapCrossrefWork(w) {
  const title = plainText([(w?.title || [])[0], (w?.subtitle || [])[0]].filter(Boolean).join(": "));
  if (!title || !w.DOI) return null;
  const people = w.author || [];
  return {
    id: `https://doi.org/${w.DOI}`,
    title,
    authors: people.map(crossrefAuthorName),
    authorList: people.map((a) => {
      if (!a?.family) return { family: crossrefAuthorName(a), literal: true };
      const swapped = a.given && crossrefAuthorName(a) === `${a.family} ${a.given}`;
      return swapped ? { family: a.given, given: a.family } : { family: a.family, given: a.given, suffix: a.suffix };
    }),
    year: [w.issued, w["published-print"], w["published-online"]].map((d) => d?.["date-parts"]?.[0]?.[0]).find(Boolean) || null,
    venue: plainText((w["container-title"] || [])[0]),
    volume: w.volume ? String(w.volume) : null,
    issue: w.issue ? String(w.issue) : null,
    pages: w.page ? String(w.page) : null,
    doi: w.DOI,
    citationCount: typeof w["is-referenced-by-count"] === "number" ? w["is-referenced-by-count"] : null,
    openAccessUrl: null,
    url: `https://doi.org/${w.DOI}`,
    abstract: plainText(w.abstract)?.slice(0, 4000) || null,
    source: "crossref",
    type: typeFrom(CROSSREF_TYPE, w.type),
  };
}

export function mapArxivWork(xml) {
  const entries = [];
  for (const [, e] of String(xml).matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const get = (tag) => plainText(e.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`))?.[1]);
    const id = get("id")?.replace(/^http:/, "https:") || null;
    const arxivId = id?.match(/arxiv\.org\/abs\/(.+)$/)?.[1] || null;
    const published = get("published");
    entries.push({
      id,
      title: get("title"),
      authors: [...e.matchAll(/<author>\s*<name>([^<]+)<\/name>/g)].map((m) => plainText(m[1])),
      year: published ? Number(published.slice(0, 4)) : null,
      venue: "arXiv", doi: null, citationCount: null,
      openAccessUrl: arxivId ? `https://arxiv.org/pdf/${arxivId}.pdf` : null,
      url: id, abstract: get("summary"), source: "arxiv", type: "preprint",
      primaryClass: e.match(/<arxiv:primary_category[^>]*\bterm="([^"]+)"/)?.[1] || null,
    });
  }
  return entries;
}

// One `all:` clause per word, joined with AND. Sending the words as one value
// makes arXiv OR them (checked live).
export function arxivTextSearchQuery(query) {
  return String(query || "").split(/\s+/).map((t) => t.replace(/["()]/g, "")).filter(Boolean).slice(0, 10)
    .map((t) => `all:${encodeURIComponent(t)}`).join("+AND+");
}

// Small words arXiv's index drops. ANDing "all:is" with real words can leave
// a title like "Attention Is All You Need" unfound, so the word clauses skip
// them; the exact-title phrase below still carries every word.
const ARXIV_STOPWORDS = new Set(["a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "in", "is", "it", "of", "on", "or", "the", "to", "was", "with"]);
// New-style ids (1706.03762, 2401.01234v2) and old-style (hep-th/9901001).
const ARXIV_ID_RE = /^(?:arxiv:\s*)?((?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?)$/i;

/** The arXiv id a search names, or null ("1706.03762", "arXiv:1706.03762v7"). */
export function arxivIdOf(query) {
  return String(query || "").trim().match(ARXIV_ID_RE)?.[1] || null;
}

/**
 * The arXiv query for a search: an id goes to id_list; words become
 * (ti:"the whole phrase" OR (every meaningful word)), so an exact title
 * comes back and ranks first, and a loose search still finds papers.
 */
export function arxivSearchParams(query) {
  const id = arxivIdOf(query);
  if (id) return `id_list=${encodeURIComponent(id)}`;
  const words = String(query || "").split(/\s+/).map((t) => t.replace(/["()]/g, "")).filter(Boolean).slice(0, 10);
  const meaningful = words.filter((w) => !ARXIV_STOPWORDS.has(w.toLowerCase()));
  const andPart = arxivTextSearchQuery((meaningful.length ? meaningful : words).join(" "));
  if (words.length < 2) return `search_query=${andPart}`;
  const phrase = `ti:%22${words.map(encodeURIComponent).join("+")}%22`;
  return `search_query=%28${phrase}%29+OR+%28${andPart}%29`;
}

// "Facts about tortoises" is a request, not a title: sent whole, it finds
// philosophy papers on "facts". Only a leading request is taken off.
const REQUEST_RE = /^(?:(?:please\s+)?(?:can you\s+)?(?:find|show|give|get|tell|search|look up|looking for)\s+(?:me\s+)?(?:for\s+)?)?(?:(?:some|any|the|more|all|good|best)\s+)*(?:facts?|info|information|stuff|things|something|anything|everything|papers?|articles?|research|sources?)\s+(?:about|on|regarding)\s+(?=\S{2})/i;

/** The subject of a search, without "facts about", "find me papers on" and the like. */
export function topicOf(query) {
  const text = String(query || "").trim();
  return /^["']/.test(text) ? text : text.replace(REQUEST_RE, "").replace(/\?+$/, "").trim() || text;
}

const ASKING = new Set("a an and are as at be been best by can did do does for from good had has have how in is it its long many me most much my of on or should take than that the their there these they this to was were what when where which who whom why will with would you your".split(" "));
const wordsIn = (t) => (String(t || "").toLowerCase().normalize("NFKD").match(/[\p{L}\p{N}]{2,}/gu) || []);
const stemOf = (w) => (w.length > 4 ? w.replace(/ies$/, "y").replace(/(?<=[sxz]|ch|sh)es$/, "").replace(/(?<!s)s$/, "") : w);
/** The words that carry the subject: "how long do tortoises live" is about tortoises and live. */
const subjectWords = (text) => { const all = wordsIn(text); const kept = all.filter((w) => !ASKING.has(w)); return kept.length ? kept : all; };

/**
 * Crossref returns papers sharing any one word, so "how long do tortoises
 * live" brought hippos and neutrinos. Papers holding the most of the subject
 * go first and ones holding clearly less are left out.
 */
export function onSubject(works, query) {
  const want = [...new Set(subjectWords(query).map(stemOf))];
  if (want.length < 2) return works;
  const scored = works.map((w) => { const have = new Set(wordsIn(`${w.title} ${w.abstract || ""} ${w.venue || ""} ${(w.authors || []).join(" ")}`).map(stemOf)); return { w, n: want.filter((x) => have.has(x)).length }; });
  const best = Math.max(0, ...scored.map((x) => x.n));
  return scored.filter((x) => x.n >= best * 0.6).sort((a, b) => b.n - a.n).map((x) => x.w);
}

// OpenAlex matches a word anywhere in a paper's full text, and a plain sort
// ranks every match, so "tortoises, most cited" opened with genetics software
// that mentions one. The closest matches are taken first, then put in order.
const POOL = 100;
const POOL_ORDER = {
  citations: (a, b) => (b.citationCount || 0) - (a.citationCount || 0),
  newest: (a, b) => String(b.date || b.year || "").localeCompare(String(a.date || a.year || "")),
};
function fromPool(works, matched, q, ignored, since = null) {
  const sorted = [...works].sort(POOL_ORDER[q.sort]);
  const start = (q.page - 1) * PAGE_SIZE;
  return {
    works: sorted.slice(start, start + PAGE_SIZE).map(({ date: _date, ...w }) => w), total: sorted.length, ignored,
    note: matched > works.length || since
      ? `The ${sorted.length} closest matches${since ? ` since ${since}` : ""}, ${q.sort === "newest" ? "newest" : "most cited"} first.` : null,
  };
}

async function openalex(q) {
  if (q.sort !== "relevance") {
    // The closest matches of all time are mostly old, so "newest" looks at
    // recent years first unless the search names its own.
    const since = q.sort === "newest" && !q.yearFrom && !q.yearTo ? new Date().getUTCFullYear() - 2 : null;
    const recent = await openalexPage(since ? { ...q, yearFrom: since } : q, POOL, 1);
    if (!since || recent.works.length >= PAGE_SIZE) return fromPool(recent.works, recent.total, q, [], since);
    const all = await openalexPage(q, POOL, 1);
    return fromPool(all.works, all.total, q, []);
  }
  const { works, total } = await openalexPage(q, PAGE_SIZE, q.page);
  return { works: works.map(({ date: _date, ...w }) => w), total, ignored: [] };
}

async function openalexPage(q, size, page) {
  const today = new Date().toISOString().slice(0, 10);
  const filter = [
    q.yearFrom && `from_publication_date:${q.yearFrom}-01-01`,
    // Some records carry a date that hasn't come yet; they aren't "newest".
    (q.yearTo || q.sort === "newest") && `to_publication_date:${q.yearTo && `${q.yearTo}-12-31` < today ? `${q.yearTo}-12-31` : q.sort === "newest" ? today : `${q.yearTo}-12-31`}`,
    q.type && `type:${OPENALEX_TYPE[q.type]}`,
    q.openAccess && "is_oa:true",
  ].filter(Boolean).join(",");
  const params = new URLSearchParams({ search: q.query, "per-page": size, page, sort: "relevance_score:desc", mailto: process.env.OPENALEX_MAILTO || "hello@concord-os.org" });
  if (filter) params.set("filter", filter);
  const data = await cachedFetchJson(`https://api.openalex.org/works?${params}`, { ttlMs: TTL_MS, timeoutMs: TIMEOUT_MS });
  if (!Array.isArray(data?.results)) throw new Error("empty answer");
  return { works: data.results.map((w) => ({ ...mapOpenAlexWork(w), date: w.publication_date || null })), total: data.meta?.count ?? null };
}

async function crossref(q) {
  const filter = [
    q.yearFrom && `from-pub-date:${q.yearFrom}`,
    q.yearTo && `until-pub-date:${q.yearTo}`,
    q.type && CROSSREF_TYPE[q.type] && `type:${CROSSREF_TYPE[q.type]}`,
  ].filter(Boolean).join(",");
  // The same rule as OpenAlex; fewer papers, because Crossref answers slowly.
  const pooled = q.sort !== "relevance";
  const params = new URLSearchParams({ "query.bibliographic": subjectWords(q.query).join(" "), rows: pooled ? 60 : PAGE_SIZE, offset: pooled ? 0 : (q.page - 1) * PAGE_SIZE, sort: "relevance", order: "desc" });
  if (filter) params.set("filter", filter);
  const data = await cachedFetchJson(`https://api.crossref.org/works?${params}`, { ttlMs: TTL_MS, timeoutMs: TIMEOUT_MS, opts: { headers: { "User-Agent": UA } } });
  if (!Array.isArray(data?.message?.items)) throw new Error("empty answer");
  const works = onSubject(data.message.items.map(mapCrossrefWork).filter(Boolean), q.query);
  const total = data.message["total-results"] ?? null;
  const ignored = [q.openAccess && "openAccess", q.type && !CROSSREF_TYPE[q.type] && "type"].filter(Boolean);
  return pooled ? fromPool(works, total, q, ignored) : { works, total, ignored };
}

async function arxiv(q) {
  if (!hasSource(ARXIV_CACHE)) {
    registerSource(ARXIV_CACHE, { ttlMs: TTL_MS, maxKeys: 200, breaker: false, license: "public", fetcher: () => { throw new Error("per-call fetcher required"); } });
  }
  const years = q.yearFrom || q.yearTo ? `+AND+submittedDate:[${q.yearFrom || 1991}01010000+TO+${q.yearTo || 9999}12312359]` : "";
  let ask = arxivSearchParams(q.query);
  // The year range has to apply to the whole (phrase OR words) query.
  if (years && ask.startsWith("search_query=")) ask = `search_query=%28${ask.slice("search_query=".length)}%29${years}`;
  const url = `https://export.arxiv.org/api/query?${ask}&start=${(q.page - 1) * PAGE_SIZE}&max_results=${PAGE_SIZE}&sortBy=${q.sort === "newest" ? "submittedDate" : "relevance"}&sortOrder=descending`;
  const xml = await getOrThrow(ARXIV_CACHE, url, {
    ttlMs: TTL_MS, allowStale: false,
    fetcher: async () => {
      const r = await fetchPublicUrl(url, { headers: { "User-Agent": UA }, timeoutMs: TIMEOUT_MS });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const text = await r.text();
      if (!text.includes("<feed")) throw new Error("empty answer");
      return text;
    },
  });
  const total = Number(xml.match(/<opensearch:totalResults[^>]*>(\d+)</)?.[1]);
  return {
    works: mapArxivWork(xml).filter((w) => w.title),
    total: Number.isFinite(total) ? total : null,
    ignored: [q.sort === "citations" && "sort", q.type && q.type !== "preprint" && "type"].filter(Boolean),
  };
}

const ENGINE = { openalex, crossref, arxiv };

const titleKey = (t) => String(t || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const firstAuthorKey = (w) => titleKey(String(w.authors?.[0] || "").split(/\s+/).pop());

/**
 * One entry per work. Crossref often lists the same paper several times
 * (preprint, proceedings, reprint); entries with the same title and first
 * author become one, keeping the earliest year and the highest citation
 * count. On a relevance search an exact title match goes first, so
 * "Attention Is All You Need" isn't buried under papers that merely use
 * the phrase.
 */
export function groupWorks(works, query, { exactFirst = true } = {}) {
  const out = [];
  const byKey = new Map();
  for (const w of works || []) {
    const key = `${titleKey(w.title)}|${firstAuthorKey(w)}`;
    const seen = titleKey(w.title) ? byKey.get(key) : null;
    if (!seen) { const copy = { ...w }; byKey.set(key, copy); out.push(copy); continue; }
    if (w.year && (!seen.year || w.year < seen.year)) seen.year = w.year;
    if (typeof w.citationCount === "number" && (seen.citationCount == null || w.citationCount > seen.citationCount)) seen.citationCount = w.citationCount;
    if (!seen.openAccessUrl && w.openAccessUrl) seen.openAccessUrl = w.openAccessUrl;
    if (!seen.doi && w.doi) seen.doi = w.doi;
    seen.versions = (seen.versions || 1) + 1;
  }
  if (!exactFirst) return out;
  const want = titleKey(query);
  const exact = out.filter((w) => titleKey(w.title) === want);
  return exact.length ? [...exact, ...out.filter((w) => titleKey(w.title) !== want)] : out;
}

const yearOf = (v) => {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 1000 && n <= 2999 ? n : NaN;
};

/** Search. Resolves to { ok: true, … } or { ok: false, reason, error }. */
export async function searchWorks(params = {}) {
  const query = String(params.query || "").replace(/\s+/g, " ").trim();
  const bad = (error) => ({ ok: false, reason: "invalid", error });
  if (query.length < 2) return bad("Type at least two letters to search.");
  if (query.length > 300) return bad("That search is too long. Keep it under 300 letters.");
  const yearFrom = yearOf(params.yearFrom);
  const yearTo = yearOf(params.yearTo);
  if (Number.isNaN(yearFrom) || Number.isNaN(yearTo)) return bad("Years need four digits, like 2020.");
  if (yearFrom && yearTo && yearFrom > yearTo) return bad("The first year has to come before the last one.");
  const q = {
    query: topicOf(query), yearFrom, yearTo,
    type: SEARCH_TYPES.includes(params.type) ? params.type : null,
    openAccess: params.openAccess === true,
    sort: SEARCH_SORTS.includes(params.sort) ? params.sort : "relevance",
    page: Math.min(Math.max(Math.trunc(Number(params.page)) || 1, 1), MAX_PAGE),
  };
  const asked = SEARCH_SOURCES.includes(params.source) ? params.source : "openalex";
  // Later pages must come from the source that gave the first one, or the list
  // would repeat and skip; the caller passes that source back.
  const order = asked === "openalex" && q.page === 1 ? ["openalex", "crossref"] : [asked];
  for (const source of order) {
    try {
      const { works, total, ignored, note } = await ENGINE[source](q);
      return { ok: true, result: {
        query, source, sourceName: SOURCE_NAMES[source], page: q.page, total, ignored,
        note: [source === asked ? null : `${SOURCE_NAMES[asked]} isn't answering, so these come from ${SOURCE_NAMES[source]}.`, note].filter(Boolean).join(" ") || null,
        hasMore: q.page < MAX_PAGE && works.length > 0 && (total === null ? works.length >= PAGE_SIZE : q.page * PAGE_SIZE < total),
        results: groupWorks(works, query, { exactFirst: q.sort === "relevance" }),
      } };
    } catch { /* try the next source */ }
  }
  const names = order.map((s) => SOURCE_NAMES[s]).join(" and ");
  return { ok: false, reason: "source_down", error: `${names} ${order.length > 1 ? "aren't" : "isn't"} answering right now. Try again in a minute.` };
}

/** Drop cached searches (used by tests). */
export function clearSearchCache() {
  if (hasSource(ARXIV_CACHE)) clearSource(ARXIV_CACHE);
}
