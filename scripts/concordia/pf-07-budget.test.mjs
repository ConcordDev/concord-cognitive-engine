// PF-07 pin: budget gate passes the real catalog vs committed baseline,
// fails TEST fixtures (4k texture by dims and by token, wav audio,
// >10% growth), dimension-unknown reported, CI step wired.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkBudget, makeBaseline } from "../assets/budget.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT,
  "apps/concordia-living-world/unity-client/ASSET_MANIFEST.json"), "utf8"));
const baseline = JSON.parse(fs.readFileSync(path.join(ROOT,
  "docs/concordia/ASSET_BUDGET_BASELINE.json"), "utf8"));
describe("PF-07 CI asset budget gate", () => {
  it("real catalog passes vs baseline; unknowns reported not hidden", () => {
    const r = checkBudget(manifest.rows, baseline);
    assert.equal(r.ok, true, r.violations.join("; "));
    assert.equal(r.growth, 0);
    assert.ok(r.textures > 10000);
    assert.ok(r.dimensionUnknown > 0); // manifest has no dims today
    assert.deepEqual(makeBaseline(manifest.rows).totalBytes, baseline.totalBytes);
  });
  it("fails: 4k texture (dims), _8k token, wav, >10% growth (TEST rows)", () => {
    const base = { totalBytes: 1000 };
    assert.equal(checkBudget([{ path: "a/tex.png", bytes: 10, width: 4096, height: 4096 }], base).ok, false);
    assert.equal(checkBudget([{ path: "a/tex_8k.jpg", bytes: 10 }], base).ok, false);
    assert.equal(checkBudget([{ path: "a/tex_2k.jpg", bytes: 10 }], base).ok, true);
    assert.equal(checkBudget([{ path: "a/sound.wav", bytes: 10 }], base).ok, false);
    assert.equal(checkBudget([{ path: "a/sound.ogg", bytes: 10 }], base).ok, true);
    assert.equal(checkBudget([{ path: "a/model.glb", bytes: 1101 }], base).ok, false);
    assert.equal(checkBudget([{ path: "a/model.glb", bytes: 1100 }], base).ok, true);
    const unknown = checkBudget([{ path: "a/tex.png", bytes: 10 }], base);
    assert.equal(unknown.dimensionUnknown, 1);
  });
  it("wired into unity-ci headless pins step", () => {
    const yml = fs.readFileSync(path.join(ROOT, ".github/workflows/unity-ci.yml"), "utf8");
    assert.match(yml, /node scripts\/assets\/budget\.mjs/);
  });
});
