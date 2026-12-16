// CK-RS-01 pin: provenance statuses SOURCED / COMPUTED / DEFAULT-cited /
// ASSUMED-bounded, additive on claim schema 1.1 -> 1.2 (Sentinel plan
// SS2.1). 1.0/1.1 records still validate; an ASSUMED-bounded claim
// requires an interval whose ends are sourced; a DEFAULT-cited claim
// requires its citation. On the pre-fix tree the two new statuses are
// not in STATUS_FLAGS (the shape check rejects them), SCHEMA_VERSION
// is "1.1.0", and no interval rule exists -- every test below fails.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  validateEntity, validateClaim, makeClaim, SCHEMA_VERSION, SUPPORTED_SCHEMA_VERSIONS, PROVENANCE_STATUSES,
} from "../lib/conkay/knowledge/index.js";

const doc = (locator = "Table 4") => ({ kind: "document", title: "a cited table", url: "https://example.org/table", locator });
const standard = () => ({ kind: "standard", title: "ASTM D638", locator: "Table 1" });
const law = () => ({ kind: "law", title: "Square-cube law", sourceId: "law:square-cube" });
const userStmt = () => ({ kind: "user_statement", title: "the author said so" });

function entity(over = {}) {
  return { schemaVersion: "1.1.0", id: "material:test", kind: "material", identity: { name: "Test", version: "1" }, ...over };
}

describe("CK-RS-01 provenance statuses (schema 1.2)", () => {
  it("the schema is 1.2.0 and still supports 1.0.0 / 1.1.0 records", () => {
    assert.equal(SCHEMA_VERSION, "1.2.0");
    assert.deepEqual(SUPPORTED_SCHEMA_VERSIONS, ["1.0.0", "1.1.0", "1.2.0"]);
    assert.deepEqual(validateEntity(entity()).errors, []);
    assert.deepEqual(validateEntity(entity({ schemaVersion: "1.0.0" })).errors, []);
    assert.deepEqual(validateEntity(entity({ schemaVersion: "1.2.0" })).errors, []);
  });

  it("PROVENANCE_STATUSES names exactly the four check-consumable statuses", () => {
    assert.deepEqual(PROVENANCE_STATUSES, ["sourced", "computed", "default-cited", "assumed-bounded"]);
  });

  it("a default-cited claim validates with its citation, and fails without one", () => {
    const cited = makeClaim({
      id: "c1", subject: "material:test", property: "density", kind: "quantitative",
      value: 2700, unit: "kg/m3", conditions: {}, status: ["default-cited"], support: "supported",
      evidence: [standard()],
    });
    assert.deepEqual(validateClaim(cited), []);
    const uncited = makeClaim({
      id: "c2", subject: "material:test", property: "density", kind: "quantitative",
      value: 2700, unit: "kg/m3", conditions: {}, status: ["default-cited"], support: "supported",
      evidence: [userStmt()],
    });
    assert.ok(validateClaim(uncited).some((e) => /default-cited needs the citation/.test(e)));
  });

  it("an assumed-bounded claim validates as an interval with sourced ends (source or law)", () => {
    const bySource = makeClaim({
      id: "c3", subject: "material:test", property: "density", kind: "quantitative",
      value: null, range: { min: 2600, max: 2800 }, unit: "kg/m3", conditions: {},
      status: ["assumed-bounded"], support: "supported", evidence: [doc()],
    });
    assert.deepEqual(validateClaim(bySource), []);
    const byLaw = makeClaim({
      id: "c4", subject: "material:test", property: "density", kind: "quantitative",
      value: null, range: { min: 2600, max: 2800 }, unit: "kg/m3", conditions: {},
      status: ["assumed-bounded"], support: "supported", evidence: [law()],
    });
    assert.deepEqual(validateClaim(byLaw), []);
  });

  it("assumed-bounded without an interval, or with a point value, fails", () => {
    const noInterval = makeClaim({
      id: "c5", subject: "material:test", property: "density", kind: "quantitative",
      value: 2700, unit: "kg/m3", conditions: {}, status: ["assumed-bounded"], support: "supported",
      evidence: [doc()],
    });
    const errs = validateClaim(noInterval);
    assert.ok(errs.some((e) => /assumed-bounded needs an interval/.test(e)), JSON.stringify(errs));
    assert.ok(errs.some((e) => /carries an interval, not a point value/.test(e)), JSON.stringify(errs));
  });

  it("assumed-bounded with an interval but unsourced ends fails", () => {
    const unsourced = makeClaim({
      id: "c6", subject: "material:test", property: "density", kind: "quantitative",
      value: null, range: { min: 2600, max: 2800 }, unit: "kg/m3", conditions: {},
      status: ["assumed-bounded"], support: "supported", evidence: [userStmt()],
    });
    assert.ok(validateClaim(unsourced).some((e) => /interval ends sourced/.test(e)));
  });

  it("a 1.1.0 record carrying a provenance-status claim validates whole (additive)", () => {
    const rec = entity({
      schemaVersion: "1.1.0",
      properties: [makeClaim({
        id: "c7", subject: "material:test", property: "density", kind: "quantitative",
        value: null, range: { min: 2600, max: 2800 }, unit: "kg/m3", conditions: {},
        status: ["assumed-bounded"], support: "supported", evidence: [doc()],
      })],
    });
    assert.deepEqual(validateEntity(rec).errors, []);
  });
});
