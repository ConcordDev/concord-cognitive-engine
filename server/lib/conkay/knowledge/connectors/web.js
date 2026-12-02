// server/lib/conkay/knowledge/connectors/web.js
//
// Web connector (CK-RS-06): search -> fetch -> excerpt -> evidence,
// over the chat web layer (server/emergent/conscious-web-search.js:
// webSearchForChat + fetchPublicPage). fetchPublicPage already rides
// the SB-01 SSRF guard (SB-07), honors robots.txt and the blocked-URL
// policy, and returns extracted page text or null.
//
// The evidence rule this connector keeps (sources.js "web" terms):
// a citation is an excerpt of at most 400 characters plus the hash,
// URL and retrieval date of the page it came from. The full page
// text goes ONLY to the private evidence store (when one is given),
// never into a claim or a citation. A search result whose page
// cannot be fetched yields NO evidence document -- a search engine's
// snippet is not a retrieved document -- and is counted as skipped
// so the caller sees the gap instead of a silent shortfall.
//
// Search and fetch are injectable so tests replay recorded results
// with no network.

import { createHash } from "node:crypto";
import { webSearchForChat, fetchPublicPage } from "../../../../emergent/conscious-web-search.js";

export const WEB_VERSION = "1.0.0";
export const WEB_LICENSE = "Per-page copyright: excerpt + hash + url + retrieved date only; the full page is never stored as a citation.";

const today = () => new Date().toISOString().slice(0, 10);
const sha256 = (s) => createHash("sha256").update(s).digest("hex");

/**
 * Search for a topic and turn the fetched pages into evidence
 * documents: { ok, query, evidence: [doc...], skipped }.
 * Each doc: kind "url", sourceId "web", locator = the page title,
 * excerpt <= 400 chars, sha256 of the full page text as retrieved.
 */
export async function webEvidence(query, { search = webSearchForChat, fetchPage = fetchPublicPage, store = null, limit = 3 } = {}) {
  const results = (await search([query])) || [];
  const evidence = [];
  let skipped = 0;
  for (const r of results.slice(0, limit)) {
    if (!r?.url) { skipped++; continue; }
    const page = await fetchPage(r.url);
    if (!page?.text) { skipped++; continue; }
    const hash = sha256(page.text);
    if (store) {
      await store.put({ url: page.url || r.url, status: 200, body: page.text, sha256: hash, retrieved: today(), contentType: "text/html" });
    }
    evidence.push({
      kind: "url",
      sourceId: "web",
      title: page.title || r.title || page.url || r.url,
      url: page.url || r.url,
      document: null,
      author: null,
      date: null,
      retrieved: today(),
      locator: page.title || r.title || page.url || r.url,
      excerpt: page.text.slice(0, 400),
      sha256: hash,
      license: WEB_LICENSE,
      receiptRef: null,
    });
  }
  return { ok: true, query: String(query), evidence, skipped };
}
