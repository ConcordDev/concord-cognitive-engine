// server/lib/conkay/knowledge/connectors/scholarly.js
//
// Scholarly-metadata connectors (CK-RS-07): Crossref and OpenAlex,
// each bound to its own host over the RS-04 guarded getter, mirroring
// the in-tree domain handlers (server/domains/scholarly-apis.js).
//
// What these sources prove is bibliographic: that a paper exists,
// who wrote it, where and when it appeared. The evidence document's
// locator is the work's DOI -- the durable pointer a claim cites.
// Terms (sources.js): the metadata itself is openly licensed; each
// paper's own licence is a separate matter and is noted per paper,
// never assumed from the metadata's openness.

import { documentEvidence, withHostAllowlist } from "./fetcher.js";

export const SCHOLARLY_VERSION = "1.0.0";
export const CROSSREF_HOSTS = Object.freeze(["api.crossref.org"]);
export const OPENALEX_HOSTS = Object.freeze(["api.openalex.org"]);
export const SCHOLARLY_LICENSE = "Bibliographic metadata openly licensed (Crossref / OpenAlex); the paper's own licence is noted per paper.";

export const crossrefGetter = (get) => withHostAllowlist(get, CROSSREF_HOSTS);
export const openalexGetter = (get) => withHostAllowlist(get, OPENALEX_HOSTS);

export const scholarlyUrls = {
  crossrefSearch: (q) => `https://api.crossref.org/works?query=${encodeURIComponent(q)}&rows=1&sort=relevance&select=DOI,title,author,container-title,published-print,published-online,publisher,URL`,
  openalexSearch: (q) => `https://api.openalex.org/works?search=${encodeURIComponent(q)}&per-page=1`,
};

const yearOf = (item) => item["published-print"]?.["date-parts"]?.[0]?.[0] ?? item["published-online"]?.["date-parts"]?.[0]?.[0] ?? item.publication_year ?? null;

/** Top Crossref match for a query, as an evidence document (locator = DOI). */
export async function crossrefEvidence(query, get) {
  get = crossrefGetter(get);
  const doc = await get(scholarlyUrls.crossrefSearch(query));
  if (!doc.ok) return { ok: false, error: doc.error, doc };
  if (doc.notFound) return { ok: false, notFound: true, doc };
  let items;
  try { items = JSON.parse(doc.body).message?.items || []; } catch { return { ok: false, error: "crossref returned unparseable JSON", doc }; }
  if (!items.length) return { ok: false, notFound: true, doc };
  const w = items[0];
  const title = (w.title || ["(untitled)"])[0];
  const venue = (w["container-title"] || [null])[0];
  const excerpt = `${title}${venue ? ` — ${venue}` : ""}${yearOf(w) ? ` (${yearOf(w)})` : ""}; DOI ${w.DOI}`;
  return {
    ok: true,
    work: { doi: w.DOI, title, venue, year: yearOf(w), publisher: w.publisher || null, url: w.URL || null },
    evidence: documentEvidence(doc, { sourceId: "crossref_openalex", title, locator: w.DOI, excerpt, license: SCHOLARLY_LICENSE }),
  };
}

/** Top OpenAlex match for a query, as an evidence document (locator = DOI, else the OpenAlex id). */
export async function openalexEvidence(query, get) {
  get = openalexGetter(get);
  const doc = await get(scholarlyUrls.openalexSearch(query));
  if (!doc.ok) return { ok: false, error: doc.error, doc };
  if (doc.notFound) return { ok: false, notFound: true, doc };
  let results;
  try { results = JSON.parse(doc.body).results || []; } catch { return { ok: false, error: "openalex returned unparseable JSON", doc }; }
  if (!results.length) return { ok: false, notFound: true, doc };
  const w = results[0];
  const venue = w.primary_location?.source?.display_name || null;
  const locator = w.doi || w.id;
  const excerpt = `${w.title || w.display_name}${venue ? ` — ${venue}` : ""}${w.publication_year ? ` (${w.publication_year})` : ""}; ${w.doi || w.id}`;
  return {
    ok: true,
    work: { doi: w.doi || null, openalexId: w.id, title: w.title || w.display_name, venue, year: w.publication_year ?? null },
    evidence: documentEvidence(doc, { sourceId: "crossref_openalex", title: w.title || w.display_name, locator, excerpt, license: SCHOLARLY_LICENSE }),
  };
}
