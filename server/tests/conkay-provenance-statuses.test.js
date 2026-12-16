// Five-gap item, gap 5: the beam, chemistry and pressure-vessel helpers
// output no provenance statuses. Their outputs now carry the RS-01
// vocabulary (knowledge/schema.js PROVENANCE_STATUSES): material
// properties carry the library entry's status (gap 1 supplied them; the
// older entries read default-cited), solver results are computed, and
// cited requirements/references are sourced. The vessel leg rides PR
// #2697's pin (its helper is new in that PR); this pin covers beam + chem.
import { test } from "node:test";
import assert from "node:assert/strict";
import { solveBeamStudy } from "../domains/engineering.js";
import { solveChemEquilibrium } from "../lib/receipts/chem-equilibrium.js";

const DIMS = { length: 2000, height: 200, flangeWidth: 100, flangeThickness: 10, webThickness: 6 };
const STATUSES = ["sourced", "computed", "default-cited", "assumed-bounded"];

test("beam: a gap-1 material carries its own sourced status through the solve", () => {
  const r = solveBeamStudy({ dims: DIMS, loadN: 2000, support: "simply-supported", material: "hdpe" });
  assert.equal(r.ok, true);
  assert.equal(r.result.provenance.material.status, "sourced");
  assert.match(r.result.provenance.material.source, /ASTM D4976/);
  assert.equal(r.result.provenance.results, "computed");
});

test("beam: the Blend D composite reads assumed-bounded; a legacy metal reads default-cited", () => {
  const blend = solveBeamStudy({ dims: DIMS, loadN: 2000, support: "simply-supported", material: "blend-d-composite" });
  assert.equal(blend.result.provenance.material.status, "assumed-bounded");
  const steel = solveBeamStudy({ dims: DIMS, loadN: 2000, support: "simply-supported", material: "steel-a992" });
  assert.equal(steel.result.provenance.material.status, "default-cited");
  assert.ok(!("source" in steel.result.provenance.material));
  for (const r of [blend, steel]) assert.ok(STATUSES.includes(r.result.provenance.material.status));
});

test("chem: a computed flame temperature is computed; its reference is sourced", async (t) => {
  const out = await solveChemEquilibrium({ fuel: "CH4", phi: 1, T0: 300, P0atm: 1 });
  if (out.status !== "COMPUTED") {
    // The Cantera kernel is not provisioned in every tree (it is on the
    // deployed host and in CI); where it is, this leg asserts in full.
    t.skip(`chem kernel not provisioned in this tree (status ${out.status})`);
    return;
  }
  assert.equal(out.provenance.flameTemperature, "computed");
  assert.equal(out.provenance.reference, "sourced");
  assert.match(out.provenance.referenceCase, /Turns/);
});
