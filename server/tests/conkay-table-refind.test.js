// CK-GAP-2's ruled second path (CB-1598): a value printed in a table —
// where the unit lives in the column heading — counts as evidence only
// through structure: the cell holds the number, its row names the
// subject, its column header names the property AND carries the unit,
// all inside the cited passage. The literal matcher is untouched.
// Negative pins are the spec: wrong row, wrong column, unit-less
// header, prose-only value and a computed value all refuse.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { tableRefind, literalRefind } from "../lib/conkay/research/extract.js";
import { openstaxValueEvidence } from "../lib/conkay/knowledge/connectors/openstax.js";

// The lookup's own flattening (openstax-lookup pageText): cells joined
// by " | ", rows closed by ". ".
const TABLE = "Some typical elastic properties are tabulated here. Material | Young's modulus (GPa) | Ultimate tensile strength (MPa). Steel | 200 | 400. Aluminum | 70 | 310. Copper | 120 | 210";
const doc = (excerpt, locator = "University Physics Volume 1, 12.3") => ({ locator, excerpt, sha256: "x" });
const P = { value: 200, unit: "GPa", row: "Steel", property: "Young's modulus" };

describe("tableRefind (CB-1598 structured path)", () => {
  it("attaches where the structure genuinely states the value", () => {
    const hit = tableRefind(P, [doc(TABLE)]);
    assert.equal(hit.ok, true);
    assert.equal(hit.value, 200);
    assert.equal(hit.via, "table");
  });

  it("refuses the wrong row: another material's value earns nothing", () => {
    const r = tableRefind({ ...P, value: 70 }, [doc(TABLE)]);
    assert.equal(r.ok, false);
    assert.equal(r.reason, "value_not_in_table");
    assert.equal("value" in r, false, "a refusal carries no value");
  });

  it("refuses the wrong column: the same row's tensile number is not the modulus", () => {
    const r = tableRefind({ ...P, value: 400 }, [doc(TABLE)]);
    assert.equal(r.ok, false);
  });

  it("refuses a unit-less header", () => {
    const r = tableRefind(P, [doc("Material | Young's modulus | Strength. Steel | 200 | 400")]);
    assert.equal(r.ok, false);
    assert.equal(r.reason, "no_table_header");
  });

  it("refuses a unit mismatch: the GPa column does not serve an MPa proposal", () => {
    const r = tableRefind({ ...P, unit: "MPa" }, [doc(TABLE)]);
    assert.equal(r.ok, false);
  });

  it("refuses a prose-only value: no table structure, no match (the literal path governs prose)", () => {
    const prose = "The Young's modulus of steel is about 200 GPa in round numbers.";
    assert.equal(tableRefind(P, [doc(prose)]).ok, false);
    assert.equal(literalRefind({ value: 200, unit: "GPa" }, [doc(prose)]).ok, true, "the literal path still owns prose");
  });

  it("a computed value never matches a source: 2224.6 sits in no cell and refuses", () => {
    const r = tableRefind({ value: 2224.6, unit: "GPa", row: "Steel", property: "Young's modulus" }, [doc(TABLE)]);
    assert.equal(r.ok, false);
  });

  it("the locator binds the search: the table in another document does not rescue the proposal", () => {
    const docs = [doc("No table here.", "Book A, 1.1"), doc(TABLE, "Book B, 2.2")];
    assert.equal(tableRefind({ ...P, locator: "Book A, 1.1" }, docs).ok, false);
    assert.equal(tableRefind({ ...P, locator: "Book B, 2.2" }, docs).ok, true);
  });

  it("the value evidence attaches through the table path with a stub lookup, and only there", async () => {
    const lookup = async () => ({ ok: true, results: [{ book: "University Physics Volume 1", section: "12.3", url: "https://openstax.org/x", passage: TABLE }] });
    const kept = await openstaxValueEvidence("Young's modulus Steel", { value: 200, unit: "GPa", row: "Steel", property: "Young's modulus" }, { lookup });
    assert.ok(Array.isArray(kept) && kept.length === 1, "the steel modulus attaches from the table");
    const refused = await openstaxValueEvidence("Young's modulus Steel", { value: 70, unit: "GPa", row: "Steel", property: "Young's modulus" }, { lookup });
    assert.equal(refused, null, "aluminum's number earns the steel solve nothing");
  });
});
