// Proving Ground step 5 (audit 2026-12-19): "unknown material: ASTM A36
// Structural Steel" failed the beam tool while a model was claimed shown.
// Caller spellings resolve; unknown names refuse with near matches.
import { test } from "node:test";
import assert from "node:assert/strict";
import { solveBeamStudy, resolveMaterialId } from "../domains/engineering.js";

const DIMS = { length: 3000, height: 200, flangeWidth: 100, flangeThickness: 10, webThickness: 6 };
const run = (material) => solveBeamStudy({ dims: DIMS, loadN: 5000, support: "simply-supported", material });

test("ASTM A36 spellings resolve to steel-a36 and solve", () => {
  for (const name of ["ASTM A36 Structural Steel", "A36", "steel-A36", "a36 structural steel"]) {
    assert.equal(resolveMaterialId(name), "steel-a36", name);
    const r = run(name);
    assert.equal(r.ok, true, `${name}: ${r.error || "did not solve"}`);
    assert.equal(r.result.material.id, "steel-a36");
    assert.equal(r.result.material.label, "ASTM A36 Structural Steel");
  }
});

test("unknown material refuses with near matches, never substitutes", () => {
  const r = run("unobtainium steel");
  assert.equal(r.ok, false);
  assert.match(r.error, /unknown material/);
  assert.match(r.error, /Near matches:/);
});
