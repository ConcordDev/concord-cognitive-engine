// CK-RS-05 pin: the OpenStax connector turns textbookLookup results
// into evidence documents (Sentinel plan RS table). Plan pin: replay
// "Young's modulus aluminum" -> a claim with a locator; no network in
// tests (the lookup is injected). On the pre-fix tree the connector
// does not exist -- every test fails at import.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { openstaxEvidence, openstaxEvidenceDoc, OPENSTAX_LICENSE } from "../lib/conkay/knowledge/connectors/openstax.js";
import { makeClaim, validateClaim } from "../lib/conkay/knowledge/index.js";

const PASSAGE = "Young's modulus for aluminum is about 69 GPa. The modulus of elasticity is a measure of stiffness; for most aluminum alloys the value lies between 68 and 70 GPa at room temperature, varying little with composition or heat treatment, unlike strength properties which vary widely across tempers and alloys used in structural work today.";
const replayLookup = async () => ({
  ok: true, query: "Young's modulus aluminum", terms: ["young", "modulus", "aluminum"],
  results: [{
    book: "University Physics Volume 1", section: "12.3 Stress, Strain, and Elastic Modulus",
    url: "https://openstax.org/books/university-physics-volume-1/pages/12-3-stress-strain-and-elastic-modulus",
    passage: PASSAGE, score: 12, attribution: "University Physics Volume 1, OpenStax (Rice University), CC BY 4.0",
  }],
});

describe("CK-RS-05 OpenStax connector", () => {
  it("replay: a lookup result becomes an evidence doc with locator, capped excerpt, hash, CC BY", async () => {
    const out = await openstaxEvidence("Young's modulus aluminum", { lookup: replayLookup });
    assert.equal(out.ok, true);
    assert.equal(out.evidence.length, 1);
    const doc = out.evidence[0];
    assert.equal(doc.kind, "url");
    assert.equal(doc.sourceId, "openstax");
    assert.equal(doc.locator, "University Physics Volume 1, 12.3 Stress, Strain, and Elastic Modulus");
    assert.ok(doc.excerpt.length <= 400, `excerpt is ${doc.excerpt.length} chars`);
    assert.ok(PASSAGE.startsWith(doc.excerpt));
    assert.equal(doc.sha256, createHash("sha256").update(PASSAGE).digest("hex"));
    assert.match(doc.license, /CC BY 4\.0/);
    assert.equal(doc.license, OPENSTAX_LICENSE);
    assert.match(doc.retrieved, /^\d{4}-\d{2}-\d{2}$/);
  });

  it("the plan pin: the evidence carries a sourced claim about Young's modulus", async () => {
    const out = await openstaxEvidence("Young's modulus aluminum", { lookup: replayLookup });
    const claim = makeClaim({
      id: "c1", subject: "material:aluminium", property: "youngs_modulus", kind: "quantitative",
      value: 69, unit: "GPa", conditions: {}, status: ["sourced"], support: "supported",
      evidence: out.evidence,
    });
    assert.deepEqual(validateClaim(claim), []);
  });

  it("a failed or disabled lookup is an error result, never empty evidence", async () => {
    const off = await openstaxEvidence("anything", { lookup: async () => ({ ok: false, error: "textbook lookup is turned off" }) });
    assert.equal(off.ok, false);
    assert.match(off.error, /turned off/);
    assert.equal(off.evidence, undefined);
  });

  it("books still indexing are reported pending, with the found evidence kept", async () => {
    const out = await openstaxEvidence("optics", {
      lookup: async () => ({ ...(await replayLookup()), pending: ["college-physics"], note: "Still indexing 1 OpenStax book(s)." }),
    });
    assert.equal(out.ok, true);
    assert.deepEqual(out.pending, ["college-physics"]);
    assert.equal(out.evidence.length, 1);
  });

  it("openstaxEvidenceDoc caps a long passage at exactly 400 chars", () => {
    const doc = openstaxEvidenceDoc({ book: "B", section: "S", url: "https://openstax.org/x", passage: "x".repeat(700) }, "2026-12-02");
    assert.equal(doc.excerpt.length, 400);
    assert.equal(doc.retrieved, "2026-12-02");
  });
});
