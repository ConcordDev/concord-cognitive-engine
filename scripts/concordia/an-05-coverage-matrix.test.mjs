
// AN-05 pin: animation coverage matrix generated from the B3 clip
// mapping (interact) + Mixamo manifest, counts reconcile
// (total = mapped + missing + broken), gaps named, committed matrix
// doc matches regeneration, CI runs the check. Broken (mapped clip
// absent from manifest) fails the check — that is the CI gate.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildMatrix, renderMatrix, checkMatrix } from "./anim-coverage-matrix.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const manifestNames = () => JSON.parse(read("docs/concordia/mixamo-clips-manifest.json"))
  .rows.map((r) => r.name.replace(/\.fbx$/i, ""));
describe("AN-05 animation coverage matrix in CI", () => {
  it("counts reconcile against real manifest; gaps named", () => {
    const matrix = buildMatrix(manifestNames());
    assert.equal(matrix.total, matrix.mapped.length + matrix.missing.length + matrix.broken.length);
    assert.equal(matrix.total, 27);
    assert.equal(matrix.mapped.length, 19);
    assert.deepEqual([...matrix.missing].sort(), ["chopping", "cooking", "eating",
      "hammering", "reading", "repair", "sawing", "sweeping"]);
    assert.deepEqual(matrix.broken, []);
    assert.equal(checkMatrix(matrix).ok, true);
  });
  it("broken mapping fails check (CI gate), missing does not", () => {
    const names = manifestNames().filter((n) => n !== "Picking_Up");
    const matrix = buildMatrix(names);
    assert.equal(matrix.broken.length, 1);
    assert.match(matrix.broken[0], /pickup->Picking_Up/);
    assert.equal(checkMatrix(matrix).ok, false);
  });
  it("committed matrix doc equals regeneration; CI step wired", () => {
    const rendered = renderMatrix(buildMatrix(manifestNames()));
    assert.equal(read("docs/concordia/ANIM_COVERAGE_MATRIX.md").trim(), rendered.trim());
    const ci = read(".github/workflows/unity-ci.yml");
    assert.match(ci, /anim-coverage-matrix\.mjs --check/);
    assert.match(ci, /an-05-coverage-matrix\.test\.mjs/);
  });
});
