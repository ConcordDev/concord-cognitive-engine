// Five-gap item, gap 1: the beam solver's material library had no HDPE, PET,
// recycled-plastic or composite entries — solveBeamStudy rejected 'hdpe',
// 'pet' and 'polyethylene' as unknown, and its only plastics were ABS and
// PLA. The new entries carry provenance (status + source, the RS-01
// vocabulary): HDPE and recycled PP are sourced from the knowledge layer's
// own claim sets, PET is default-cited, the Blend D composite is
// assumed-bounded with its density computed by rule of mixtures.
import { test } from "node:test";
import assert from "node:assert/strict";
import { solveBeamStudy, listBeamMaterials } from "../domains/engineering.js";

const DIMS = { length: 2000, height: 200, flangeWidth: 100, flangeThickness: 10, webThickness: 6 };
const run = (material) => solveBeamStudy({ dims: DIMS, loadN: 2000, support: "simply-supported", material });
const STATUSES = ["sourced", "computed", "default-cited", "assumed-bounded"];

test("hdpe, pet, recycled-pp and the Blend D composite solve a beam study", () => {
  for (const id of ["hdpe", "pet", "recycled-pp", "blend-d-composite"]) {
    const r = run(id);
    assert.equal(r.ok, true, `${id}: ${r.error || "did not solve"}`);
    assert.ok(Number.isFinite(r.result.maxStressMPa) && r.result.maxStressMPa > 0, id);
    assert.ok(Number.isFinite(r.result.maxDeflectionMm) && r.result.maxDeflectionMm > 0, id);
  }
});

test("'polyethylene' resolves to the hdpe entry", () => {
  const a = run("polyethylene");
  const b = run("hdpe");
  assert.equal(a.ok, true, a.error || "alias rejected");
  assert.equal(a.result.maxDeflectionMm, b.result.maxDeflectionMm);
  assert.equal(a.result.maxStressMPa, b.result.maxStressMPa);
});

test("every new entry carries a provenance status and a source", () => {
  const byId = new Map(listBeamMaterials().map((m) => [m.id, m]));
  for (const id of ["hdpe", "pet", "recycled-pp", "blend-d-composite"]) {
    const m = byId.get(id);
    assert.ok(m, `${id} missing from the library`);
    assert.ok(STATUSES.includes(m.status), `${id} status ${m.status}`);
    assert.ok(typeof m.source === "string" && m.source.length > 40, `${id} source`);
    assert.ok(m.E > 0 && m.yield > 0 && m.density > 0, `${id} numeric fields`);
  }
  assert.equal(byId.get("hdpe").status, "sourced");
  assert.equal(byId.get("recycled-pp").status, "sourced");
  assert.equal(byId.get("pet").status, "default-cited");
  assert.equal(byId.get("blend-d-composite").status, "assumed-bounded");
});

test("a recycled-plastic panel brief runs, and flexes like a polymer, not a metal", () => {
  const pp = run("recycled-pp");
  const steel = run("steel-a992");
  assert.equal(pp.ok, true);
  assert.equal(steel.ok, true);
  // Same section and load: deflection scales ~1/E, two orders apart here.
  assert.ok(pp.result.maxDeflectionMm > steel.result.maxDeflectionMm * 50,
    `recycled-pp deflection ${pp.result.maxDeflectionMm} vs steel ${steel.result.maxDeflectionMm}`);
});

test("an unknown material still refuses, by name", () => {
  const r = run("unobtanium");
  assert.equal(r.ok, false);
  assert.match(r.error, /unknown material: unobtanium/);
});
