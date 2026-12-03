// CK-RS-08 pin: literal re-find (Sentinel plan RS table + SS2.1).
// Plan pin: a proposed 69 GPa with an excerpt saying 70 GPa ->
// rejected; "68.9 GPa" present -> accepted. On the pre-fix tree
// research/extract.js does not exist and parse-values.js has no
// findValueInText -- the tests below fail there.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { literalRefind } from "../lib/conkay/research/extract.js";
import { findValueInText } from "../lib/conkay/knowledge/connectors/parse-values.js";
import { openstaxEvidenceDoc } from "../lib/conkay/knowledge/connectors/openstax.js";

const doc = (excerpt, locator = "University Physics Volume 1, 12.3 Stress, Strain, and Elastic Modulus") => ({
  kind: "url", sourceId: "openstax", locator, excerpt, sha256: "b".repeat(64),
});

describe("CK-RS-08 literal re-find", () => {
  it("the plan pin: 69 proposed against an excerpt saying 70 GPa is rejected; 68.9 present is accepted", () => {
    const d = doc("Young's modulus for aluminium is about 70 GPa; some tables print 68.9 GPa for specific alloys.");
    assert.deepEqual(literalRefind({ value: 69, unit: "GPa", locator: d.locator }, [d]), { ok: false, reason: "value_not_in_excerpt", locator: d.locator });
    const hit = literalRefind({ value: 68.9, unit: "GPa", locator: d.locator }, [d]);
    assert.equal(hit.ok, true);
    assert.equal(hit.value, 68.9);
    assert.equal(hit.sha256, "b".repeat(64));
  });

  it("the locator binds: a value in a DIFFERENT document does not rescue a wrong locator", () => {
    const a = doc("density 2.70 g/cm3", "MatWeb, Aluminium 6061-T6");
    const b = doc("density 2.85 g/cm3", "University Physics Volume 1, Table 12.1");
    const out = literalRefind({ value: 2.70, unit: "g/cm3", locator: b.locator }, [a, b]);
    assert.equal(out.ok, false);
    assert.equal(out.reason, "value_not_in_excerpt");
    assert.equal(literalRefind({ value: 2.70, unit: "g/cm3", locator: a.locator }, [a, b]).ok, true);
    assert.equal(literalRefind({ value: 2.70, unit: "g/cm3", locator: "no such place" }, [a, b]).reason, "locator_not_found");
  });

  it("unit must match as printed: 69 MPa does not satisfy a 69 GPa proposal", () => {
    const d = doc("the test pressure was 69 MPa during calibration");
    assert.equal(findValueInText(d.excerpt, 69, "GPa"), null);
    assert.equal(findValueInText(d.excerpt, 69, "MPa").value, 69);
    assert.equal(literalRefind({ value: 69, unit: "GPa" }, [d]).ok, false);
  });

  it("token boundaries: 690 and 169 do not contain 69; thousands separators read as printed", () => {
    assert.equal(findValueInText("a batch of 690 samples", 69, null), null);
    assert.equal(findValueInText("run 169 of the series", 69, null), null);
    assert.equal(findValueInText("Pcr is 1,142.886 kips", 1142.886, "kips").value, 1142.886);
    assert.equal(findValueInText("about 69.0 GPa", 69, "GPa").value, 69, "69.0 is the number 69");
  });

  it("no evidence and no excerpt are refusals with reasons, never a value", () => {
    assert.deepEqual(literalRefind({ value: 1, unit: "K" }, []), { ok: false, reason: "no_evidence" });
    assert.deepEqual(literalRefind({ value: 1, unit: "K" }, [{ locator: "x" }]), { ok: false, reason: "no_evidence" });
  });

  it("end to end with RS-05: a proposal against a real OpenStax evidence doc", () => {
    const ev = openstaxEvidenceDoc({
      book: "University Physics Volume 1", section: "12.3 Stress, Strain, and Elastic Modulus",
      url: "https://openstax.org/books/university-physics-volume-1/pages/12-3",
      passage: "Young's modulus for aluminum is about 69 GPa, varying little with composition.",
    }, "2026-12-02");
    assert.equal(literalRefind({ value: 69, unit: "GPa", locator: ev.locator }, [ev]).ok, true);
    assert.equal(literalRefind({ value: 70, unit: "GPa", locator: ev.locator }, [ev]).ok, false);
  });
});
