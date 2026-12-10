// §6-flagged fixer-authored gate for FIX-research-007 (B6).
// The CrossRef keyword-search import path dropped the bibliographic
// locator (volume/issue/pages), so imported references cited without
// them. Works items must carry the locator Crossref returns.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import registerScholarlyApiMacros from "../domains/scholarly-apis.js";

describe("FIX-research-007 crossref locator", () => {
  it("works items carry volume, issue and pages", async () => {
    const map = new Map();
    registerScholarlyApiMacros((d, n, h) => map.set(`${d}.${n}`, h));
    const handler = map.get("research.live_crossref");
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      assert.match(String(url), /volume/);
      return {
        ok: true,
        json: async () => ({
          message: {
            "total-results": 1,
            items: [{
              DOI: "10.1360/n012019-00133",
              title: ["Locator test"],
              author: [{ given: "A", family: "B" }],
              "published-print": { "date-parts": [[2020]] },
              "container-title": ["SCIENTIA SINICA Mathematica"],
              volume: "50",
              issue: "3",
              page: "367",
              URL: "https://doi.org/10.1360/n012019-00133",
            }],
          },
        }),
      };
    };
    try {
      const r = await handler(null, { query: "locator" });
      assert.equal(r.ok, true);
      assert.equal(r.works[0].volume, "50");
      assert.equal(r.works[0].issue, "3");
      assert.equal(r.works[0].pages, "367");
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
