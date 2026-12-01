// tests/depth/engineering-structural-load.test.js
//
// FIX-engineering-003 (CB-1451) — the structuralCheck combinator path
// never got GB-1539's negative-load refusal: the Calcs panel sends
// loadKips -1 (or 0 for a blank field) and the buckling leg answered
// with a silently null factorOfSafety ("Factor Of Safety: null", no
// message). A PRESENT load must now be a positive number, answered as
// the leg's per-calc {error} in the combinator's degrade-to-error
// shape; an ABSENT load keeps the honest Pcr-only shape.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { lensRun } from "./_harness.js";
import { columnBuckling } from "../../lib/compute/engineering-compute.js";

const GEO = {
  lengthFt: 10, modulusE: 29e6, momentI: 100, kFactor: 1,
  windMph: 120, wallHeightFt: 10, wallThicknessIn: 8, concreteFc: 4000, rebarSpacingIn: 12, rebarSize: 5,
  weldSize: 0.25, length: 10, material: "e70xx",
};

describe("structuralCheck — axial load validation (FIX-engineering-003)", () => {
  it("loadKips -1: buckling leg errors by name, other legs unaffected", async () => {
    const r = await lensRun("engineering", "structuralCheck", { data: { ...GEO, loadKips: -1 } });
    assert.equal(r.ok, true); // combinator contract: per-calc errors, never a throw
    assert.match(String(r.result.results.buckling.error), /loadKips must not be negative \(got -1\)/);
    assert.equal(r.result.results.weld.value, 37.1175);
  });

  it("loadKips 0 (the panel's blank-field value): buckling leg errors, no silent null", async () => {
    const r = await lensRun("engineering", "structuralCheck", { data: { ...GEO, loadKips: 0 } });
    assert.equal(r.ok, true);
    assert.match(String(r.result.results.buckling.error), /loadKips must be greater than 0/);
  });

  it("loadKips 'abc': buckling leg errors as not-a-number", async () => {
    const r = await lensRun("engineering", "structuralCheck", { data: { ...GEO, loadKips: "abc" } });
    assert.equal(r.ok, true);
    assert.match(String(r.result.results.buckling.error), /loadKips must be a number/);
  });

  it("loadKips absent: Pcr still computes, factorOfSafety honestly null, no error", async () => {
    const r = await lensRun("engineering", "structuralCheck", { data: { ...GEO } });
    assert.equal(r.ok, true);
    assert.equal(r.result.results.buckling.error, undefined);
    assert.ok(Math.abs(r.result.results.buckling.value - 1987.6286641082734) < 1e-6);
    assert.equal(r.result.results.buckling.factorOfSafety, null);
  });

  it("loadKips 50: factor of safety computes exactly as before", async () => {
    const r = await lensRun("engineering", "structuralCheck", { data: { ...GEO, loadKips: 50 } });
    assert.equal(r.ok, true);
    assert.ok(Math.abs(r.result.results.buckling.factorOfSafety - 39.752573282165464) < 1e-6);
  });

  it("compute unit: columnBuckling refuses a present invalid load directly", () => {
    assert.match(String(columnBuckling({ ...GEO, loadKips: -5 }).error), /must not be negative/);
    assert.match(String(columnBuckling({ ...GEO, loadKips: 0 }).error), /greater than 0/);
    const absent = columnBuckling({ ...GEO });
    assert.equal(absent.error, undefined);
    assert.equal(absent.factorOfSafety, null);
  });
});
