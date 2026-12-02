// society-catalog-scan-009.test.js
// FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
// read-only to the fixer; this file is offered as the ticket's gate
// evidence, not as a suite edit).
//
// FIX-society-009, residual legs — the ranking lib was already pinned
// by tail-section-fixes against a 4-row catalog, but live the search
// still buried SP.POP.TOTL and an exact-name search returned nothing:
// the scan stopped after 6 pages × 500 = 3,000 entries while the real
// registry holds ~29.5k indicators ordered by code, so the SP.*
// family was never scanned. This gate drives the production
// searchIndicatorCatalog through a fake transport with REAL slicing
// semantics (per_page/page honoured, page-count metadata returned)
// over a 3,003-row catalog whose population family sits past entry
// 3,000. On the pristine lib both population cases fail (the rows are
// never seen); the exact-code case passes there too — the direct
// lookup already cured that leg.
//
// Run: node --test server/tests/society-catalog-scan-009.test.js

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { searchIndicatorCatalog } from "../lib/wb-catalog-search.js";

const catalog = [
  { id: "EG.USE.ELEC.KH.PC", name: "Access to electricity (% of population)", source: { value: "WB" }, topics: [] },
];
for (let i = 1; i <= 3000; i++) {
  catalog.push({ id: `XX.FILL.${String(i).padStart(4, "0")}`, name: `Filler indicator ${i}`, source: { value: "WB" }, topics: [] });
}
catalog.push({ id: "SP.POP.65UP.TO", name: "Population ages 65 and above, total", source: { value: "WB" }, topics: [] });
catalog.push({ id: "SP.POP.TOTL", name: "Population, total", source: { value: "WB" }, topics: [] });

const fakeWb = async (url) => {
  const direct = url.match(/\/indicator\/([^?]+)\?/);
  if (direct) {
    const hit = catalog.find((c) => c.id === decodeURIComponent(direct[1]));
    return [{ page: 1, pages: 1, total: hit ? 1 : 0 }, hit ? [hit] : []];
  }
  const u = new URL(url);
  const perPage = Number(u.searchParams.get("per_page")) || 50;
  const page = Number(u.searchParams.get("page")) || 1;
  const start = (page - 1) * perPage;
  return [
    { page, pages: Math.ceil(catalog.length / perPage), per_page: String(perPage), total: catalog.length },
    catalog.slice(start, start + perPage),
  ];
};

describe("FIX-society-009 — the scan reaches the whole catalog", () => {
  it("'population' ranks Population, total first, past the old 3,000-entry window", async () => {
    const matches = await searchIndicatorCatalog(fakeWb, "https://api.worldbank.org/v2", "population", 40);
    assert.equal(matches[0].code, "SP.POP.TOTL");
    assert.ok(matches.some((m) => m.code === "SP.POP.65UP.TO"));
  });

  it("an exact-name search finds its indicator", async () => {
    const matches = await searchIndicatorCatalog(fakeWb, "https://api.worldbank.org/v2", "population, total", 40);
    assert.equal(matches[0].code, "SP.POP.TOTL");
  });

  it("an exact code still returns first and is not duplicated by the scan", async () => {
    const matches = await searchIndicatorCatalog(fakeWb, "https://api.worldbank.org/v2", "sp.pop.totl", 40);
    assert.equal(matches[0].code, "SP.POP.TOTL");
    assert.equal(matches.filter((m) => m.code === "SP.POP.TOTL").length, 1);
  });

  it("no requested page exceeds the transport's byte-safe size", async () => {
    // Regression pin (CB-1546 live re-walk, 2026-12-01): the first
    // form of this fix paged at 20,000; a real 20,000-indicator page
    // is 9,335,569 bytes and the SSRF-guarded transport refuses
    // bodies over 5,242,880, so every live search died on page 1.
    // At 5,000 the measured real pages run 2.4–3.7 MB.
    const requested = [];
    const spyWb = async (url) => {
      const u = new URL(url);
      const pp = u.searchParams.get("per_page");
      if (pp) requested.push(Number(pp));
      return fakeWb(url);
    };
    await searchIndicatorCatalog(spyWb, "https://api.worldbank.org/v2", "population", 40);
    assert.ok(requested.length >= 1);
    assert.ok(requested.every((pp) => pp <= 5000), `page sizes requested: ${requested.join(",")}`);
  });
});
