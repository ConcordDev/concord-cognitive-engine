// global-catalog-paging.test.js — Pair 1 Batch 1 repair (Review 3 P2,
// unwired-unreachable): the Global lens's indicator catalog search
// pulled the whole World Bank catalog as one slab (per_page=20000,
// ~20 MB of JSON) through the SSRF-guarded fetch, whose body cap is
// 5 MB — so every catalog search failed with SSRF_BODY_TOO_LARGE and
// the catalog was dead for every query. The cure pages the catalog at
// per_page=1000 (~1 MB per page, measured live: 29,544 indicators,
// 30 pages) and filters across all pages. GLOBAL_JS_PATH overrides the
// module path so the pin runs against a pristine copy.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const P = process.env.GLOBAL_JS_PATH
  || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "domains", "global.js");
const src = fs.readFileSync(P, "utf8");

describe("global.searchIndicators — the catalog is paged, never slabbed", () => {
  it("the oversized single-slab pull is gone", () => {
    // The code form ends the template literal (per_page=20000`); the fix's
    // own comment quotes the old value with a comma after it, which is
    // history, not a pull.
    assert.ok(!src.includes("per_page=20000`"), "the 20000 slab pull is still present in code");
    assert.ok(!/per_page=\$\{?20000/.test(src), "a 20000 page size is still constructed");
  });
  it("pages are fetched at a size under the guarded fetch's body cap", () => {
    assert.match(src, /const PAGE_SIZE = 1000;/);
    assert.match(src, /per_page=\$\{PAGE_SIZE\}&page=\$\{p\}/);
  });
  it("matches are collected across all reported pages, with the scan scope surfaced", () => {
    assert.match(src, /first\[0\]\?\.pages/);
    assert.ok(src.includes("catalogPages: reportedPages"));
    assert.ok(src.includes("catalogScanned: pages"));
  });
});
