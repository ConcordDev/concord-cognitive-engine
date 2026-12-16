// tests/depth/engineering-structural-load.test.js
//
// FIX-engineering-003 (CB-1451) — the structuralCheck combinator path
// never got GB-1539's negative-load refusal: the Calcs panel sends
// loadKips -1 (or 0 for a blank field) and the buckling leg answered
// with a silently null factorOfSafety ("Factor Of Safety: null", no
// message). A NEGATIVE load is refused by name. An ABSENT load keeps
// the honest Pcr-only shape. A ZERO load (the blank field) first stood
// as a refusal under main's cure; the office ruling (fleet log 39,278)
// reconciled it to the ticket's check spec: Pcr returned, factorOfSafety
// null WITH the explanation on the leg — never silent, never a refusal.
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

  it("loadKips 0 (the panel's blank-field value): Pcr returns, factorOfSafety null WITH the explanation — no silent null, no refusal", async () => {
    const r = await lensRun("engineering", "structuralCheck", { data: { ...GEO, loadKips: 0 } });
    assert.equal(r.ok, true);
    assert.equal(r.result.results.buckling.error, undefined);
    assert.ok(Math.abs(r.result.results.buckling.value - 1987.6286641082734) < 1e-6);
    assert.equal(r.result.results.buckling.factorOfSafety, null);
    assert.ok((r.result.results.buckling.warnings || []).some((w) => /axial load is zero/.test(String(w))),
      "the leg must carry the explanation for the null factor of safety");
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

  it("compute unit: columnBuckling refuses a negative load directly; zero takes the explained Pcr shape", () => {
    assert.match(String(columnBuckling({ ...GEO, loadKips: -5 }).error), /must not be negative/);
    const zero = columnBuckling({ ...GEO, loadKips: 0 });
    assert.equal(zero.error, undefined);
    assert.equal(zero.factorOfSafety, null);
    assert.ok((zero.warnings || []).some((w) => /axial load is zero/.test(String(w))));
    const absent = columnBuckling({ ...GEO });
    assert.equal(absent.error, undefined);
    assert.equal(absent.factorOfSafety, null);
  });
});
