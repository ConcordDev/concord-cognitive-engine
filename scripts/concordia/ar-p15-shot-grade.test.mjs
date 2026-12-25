// AR-P15 pin: numeric grading math on TEST pixel fixtures (known luma),
// flags fire on dark/flat/blown frames, PPM path, shot list covers
// M0-M8 plan-named shots. No visual judgement claimed.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { gradePixels, gradePpm } from "./shot-grade.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const solid = (w, h, [r, g, b]) => { // TEST fixture
  const a = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) { a.set([r, g, b, 255], i * 4); }
  return a;
};
describe("AR-P15 shot-gate program", () => {
  it("mid-grey: luma ~0.5, no near-black, flat flag (zero variance)", () => {
    const g = gradePixels(solid(30, 30, [128, 128, 128]), 30, 30);
    assert.ok(Math.abs(g.meanLuminance - 128 / 255) < 1e-9);
    assert.equal(g.nearBlackShare, 0);
    assert.ok(g.flags.some((f) => f.startsWith("flat")));
    assert.match(g.verdict, /Ramaj\/editor/);
  });
  it("black frame: very_dark + mostly_near_black; white: blown_out", () => {
    const black = gradePixels(solid(10, 10, [0, 0, 0]), 10, 10);
    assert.equal(black.nearBlackShare, 1);
    assert.ok(black.flags.some((f) => f.startsWith("very_dark")));
    assert.ok(black.flags.some((f) => f.startsWith("mostly_near_black")));
    const white = gradePixels(solid(10, 10, [255, 255, 255]), 10, 10);
    assert.ok(white.flags.some((f) => f.startsWith("blown_out")));
  });
  it("half black / half white: mean 0.5, near-black 0.5, thirds energy > 0", () => {
    const a = solid(60, 60, [0, 0, 0]);
    for (let y = 0; y < 60; y++) for (let x = 30; x < 60; x++) a.set([255, 255, 255, 255], (y * 60 + x) * 4);
    const g = gradePixels(a, 60, 60);
    assert.ok(Math.abs(g.meanLuminance - 0.5) < 1e-9);
    assert.equal(g.nearBlackShare, 0.5);
    assert.ok(g.thirdsShare > 0 && g.thirdsShare < 1);
    assert.deepEqual(g.flags, []);
  });
  it("PPM P6 path + refusals", () => {
    const ppm = Buffer.concat([Buffer.from("P6\n2 1\n255\n"), Buffer.from([255, 0, 0, 0, 0, 255])]);
    const g = gradePpm(ppm);
    assert.equal(g.ok, true);
    assert.ok(Math.abs(g.meanLuminance - (0.2126 + 0.0722) / 2) < 1e-9);
    assert.equal(gradePpm(Buffer.from("P3 nonsense")).ok, false);
    assert.equal(gradePixels(new Uint8Array(4), 10, 10).ok, false);
  });
  it("SHOTS.md lists plan-named shots per milestone, judgement seat named", () => {
    const doc = fs.readFileSync(path.join(ROOT, "docs/concordia/SHOTS.md"), "utf8");
    for (const s of ["SHOT 01", "SHOT 03", "SHOT 05", "SHOT 07", "SHOT 10", "SHOT 11",
      "SHOT 12", "SHOT 13", "SHOT 14", "GATE-0", "AR-SHOT-HUB", "AR-SHOT-SERE"])
      assert.ok(doc.includes(s), s);
    assert.match(doc, /Ramaj\/editor seat/);
  });
});
