// CK-RS-06 pin: the web connector runs search -> fetch -> excerpt ->
// evidence (Sentinel plan RS table). Plan pin: the full body goes
// ONLY to the private evidence store -- an evidence doc never carries
// more than the 400-char excerpt. On the pre-fix tree the connector
// does not exist -- every test fails at import. Search and fetch are
// injected: no network in tests.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { webEvidence, WEB_LICENSE } from "../lib/conkay/knowledge/connectors/web.js";
import { EvidenceStore } from "../lib/conkay/knowledge/connectors/fetcher.js";

const LONG = "The yield strength of 6061-T6 aluminium is 276 MPa. " + "Filler sentence about temper and specification. ".repeat(30) + "UNIQUE-TAIL-MARKER: the 0.2% proof stress is what the datasheet guarantees.";
const searchReplay = async () => ([
  { title: "Aluminium 6061-T6 datasheet", url: "https://example.org/6061", snippet: "yield 276 MPa" },
  { title: "Blocked page", url: "https://example.org/blocked", snippet: "yield ???" },
]);
const fetchReplay = async (url) => (url.endsWith("/blocked") ? null : { text: LONG, url, title: "Aluminium 6061-T6 datasheet" });

describe("CK-RS-06 web connector", () => {
  it("search -> fetch -> evidence: locator, capped excerpt, hash of the FULL page text", async () => {
    const out = await webEvidence("6061-T6 yield strength", { search: searchReplay, fetchPage: fetchReplay });
    assert.equal(out.ok, true);
    assert.equal(out.evidence.length, 1);
    assert.equal(out.skipped, 1, "the unfetchable result is counted, not silently dropped");
    const doc = out.evidence[0];
    assert.equal(doc.sourceId, "web");
    assert.equal(doc.url, "https://example.org/6061");
    assert.ok(doc.excerpt.length <= 400);
    assert.equal(doc.sha256, createHash("sha256").update(LONG).digest("hex"), "the hash covers the full text, not the excerpt");
    assert.equal(doc.license, WEB_LICENSE);
  });

  it("the plan pin: the full body reaches ONLY the private evidence store", async () => {
    const store = new EvidenceStore(null);
    const out = await webEvidence("6061-T6 yield strength", { search: searchReplay, fetchPage: fetchReplay, store });
    const stored = await store.get(out.evidence[0].sha256);
    assert.equal(stored.body, LONG, "the store holds the full page text");
    assert.ok(!JSON.stringify(out.evidence).includes("UNIQUE-TAIL-MARKER"), "no part of the body past the excerpt leaks into the evidence");
  });

  it("a search with no results is an honest empty, not an error", async () => {
    const out = await webEvidence("nothing", { search: async () => [], fetchPage: fetchReplay });
    assert.deepEqual(out, { ok: true, query: "nothing", evidence: [], skipped: 0 });
  });

  it("results past the limit are not fetched", async () => {
    let fetches = 0;
    const many = async () => Array.from({ length: 6 }, (_, i) => ({ title: `r${i}`, url: `https://example.org/${i}` }));
    const out = await webEvidence("q", { search: many, fetchPage: async (url) => { fetches++; return { text: LONG, url, title: "t" }; }, limit: 2 });
    assert.equal(fetches, 2);
    assert.equal(out.evidence.length, 2);
  });
});
