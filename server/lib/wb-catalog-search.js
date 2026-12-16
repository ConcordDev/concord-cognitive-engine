/**
 * World Bank catalog search — relevance-ranked.
 *
 * The WB indicator registry has no server-side text filter, so the
 * society domain pulls pages and filters locally. Kept as a pure
 * function (the wbJson transport is injected) so the domain and the
 * tests share one implementation.
 *
 * Ranking matters: returning matches in raw catalog order buried
 * exact hits under whatever the first page matched, and stopping the
 * scan at the result limit meant deep-catalog codes were never seen.
 * Matches are therefore collected across the whole scan, scored
 * (exact code → exact name → code prefix → name prefix → code
 * fragment → name fragment; ties on score go to the shorter name,
 * which puts the headline indicator — "Population, total" — ahead of
 * its longer prefixed siblings), de-duplicated, and only then
 * truncated to the limit.
 * A code-shaped query ("SP.POP.TOTL") additionally gets a direct
 * registry lookup, since the paged scan may never reach its page.
 *
 * FIX-society-009 (scan window): the scan previously stopped after
 * 6 pages × 500 = 3,000 entries, but the registry holds ~29.5k
 * indicators ordered by code — the SP.* family (and any exact-name
 * hit past entry 3,000) was never scanned at all, so a 'population'
 * search surfaced only contains-matches from early codes and an
 * exact-name search returned nothing. The scan now pages through
 * the whole catalog, following the response's own page count; the
 * society domain's transport caches each page for 30 minutes.
 *
 * Page size is bounded by the transport, not the registry: the
 * SSRF-guarded fetch refuses response bodies over 5,242,880 bytes,
 * and a 20,000-indicator page measures 9,335,569 bytes — the first
 * form of this fix paged at 20,000 and every search died on page 1
 * (caught by the CB-1546 live re-walk, 2026-12-01). At 5,000 the
 * measured pages run 2.4–3.7 MB (29,544 indicators = 6 pages, and
 * SP.POP.TOTL sits on the last one), safely under the cap with the
 * whole catalog reachable inside CATALOG_MAX_PAGES.
 */

const CATALOG_PER_PAGE = 5000;
const CATALOG_MAX_PAGES = 10; // 50k-entry ceiling — above the real ~29.5k

export function scoreIndicatorMatch(id, name, query) {
  const idL = String(id || "").toLowerCase();
  const nameL = String(name || "").toLowerCase();
  if (!nameL.includes(query) && !idL.includes(query)) return -1;
  if (idL === query) return 0;
  if (nameL === query) return 1;
  if (idL.startsWith(query)) return 2;
  if (nameL.startsWith(query)) return 3;
  if (idL.includes(query)) return 4;
  return 5;
}

export async function searchIndicatorCatalog(wbJson, wbBase, query, limit) {
  const scored = [];
  const pushMatch = (ind) => {
    if (!ind) return;
    const score = scoreIndicatorMatch(ind.id, ind.name, query);
    if (score < 0) return;
    scored.push({
      score,
      match: {
        code: String(ind.id || ""),
        name: String(ind.name || ""),
        source: ind.source?.value || null,
        topics: Array.isArray(ind.topics) ? ind.topics.map((t) => t.value).filter(Boolean) : [],
      },
    });
  };

  if (/^[\w.]{3,}$/.test(query) && query.includes(".")) {
    try {
      const one = await wbJson(`${wbBase}/indicator/${encodeURIComponent(query.toUpperCase())}?format=json`);
      const hit = (one && one[1] && one[1][0]) || null;
      if (hit && String(hit.id || "").toLowerCase() === query) pushMatch(hit);
    } catch { /* direct lookup is best-effort; the scan still runs */ }
  }

  // Scan the WHOLE catalog: page at the widest size and follow the
  // registry's own page count (metadata on the first response). With
  // no page count reported, a short page marks the end.
  let page = 1;
  let totalPages = CATALOG_MAX_PAGES;
  while (page <= totalPages) {
    const json = await wbJson(`${wbBase}/indicator?format=json&per_page=${CATALOG_PER_PAGE}&page=${page}`);
    const list = json[1] || [];
    for (const ind of list) pushMatch(ind);
    if (!list.length) break;
    const reported = Number(json[0]?.pages);
    if (Number.isFinite(reported) && reported > 0) totalPages = Math.min(reported, CATALOG_MAX_PAGES);
    else if (list.length < CATALOG_PER_PAGE) break;
    page++;
  }

  const seen = new Set();
  return scored
    .sort((a, b) => a.score - b.score || a.match.name.length - b.match.name.length)
    .map((s) => s.match)
    .filter((m) => (seen.has(m.code) ? false : (seen.add(m.code), true)))
    .slice(0, limit);
}

// FIX-society-010: World Bank "most recent non-empty value" (mrnev=1) is a
// request, not a guarantee — responses can still carry several years per
// key. Consumers that plot or rank one row per key dedupe through here:
// the latest year wins; ties keep the first row seen.
export function latestPerKey(rows, keyOf, yearOf) {
  const by = new Map();
  for (const r of rows || []) {
    const k = keyOf(r);
    if (k == null || k === "") continue;
    const y = Number(yearOf(r));
    const prev = by.get(k);
    if (prev && Number(yearOf(prev)) >= y) continue;
    by.set(k, r);
  }
  return [...by.values()];
}
