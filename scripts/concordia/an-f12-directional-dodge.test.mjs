
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");
const MANIFEST = new Set(JSON.parse(read("docs/concordia/mixamo-clips-manifest.json"))
  .rows.map((r) => r.name.replace(/\.fbx$/i, "")));

// AN-F12 pin: dodge direction from input angle relative to facing;
// back/forward clips real, left/right null+named (strafe walks are
// not substitutes). I-frame window is a labelled tuning proposal.
// cf.anim.combat off = null. Feel proof-blocked-editor.
import { dodgePlan, directionForAngle } from "./directional-dodge.mjs";
describe("AN-F12 directional dodge", () => {
  it("angle sectors: 0 front, +right, 180 back (boundaries pinned)", () => {
    assert.equal(directionForAngle(0), "forward");
    assert.equal(directionForAngle(45), "forward");
    assert.equal(directionForAngle(46), "right");
    assert.equal(directionForAngle(135), "right");
    assert.equal(directionForAngle(136), "back");
    assert.equal(directionForAngle(180), "back");
    assert.equal(directionForAngle(-90), "left");
    assert.equal(directionForAngle(270), "left"); // normalized
    assert.equal(directionForAngle(NaN), null);
  });
  it("clips real-or-null; sprint-forward slide variant", () => {
    const back = dodgePlan({ angleDeg: 180, flagOn: true });
    assert.equal(back.clip, "Standing_Dodge_Backward");
    assert.ok(MANIFEST.has(back.clip));
    assert.equal(dodgePlan({ angleDeg: 0, flagOn: true }).clip, "Dive_Roll");
    assert.equal(dodgePlan({ angleDeg: 0, sprinting: true, flagOn: true }).clip,
      "Running_Slide");
    for (const a of [90, -90]) {
      const side = dodgePlan({ angleDeg: a, flagOn: true });
      assert.equal(side.clip, null);
      assert.match(side.gap, /MISSING/);
      assert.ok(!MANIFEST.has("Standing_Dodge_Left")); // gap is real
    }
  });
  it("i-frames labelled tuning-pending; flag off null; C# mirror", () => {
    const plan = dodgePlan({ angleDeg: 180, flagOn: true });
    assert.equal(plan.tuningPending, true);
    assert.ok(plan.iFrameStartFraction < plan.iFrameEndFraction);
    assert.equal(dodgePlan({ angleDeg: 180, flagOn: false }), null);
    assert.match(read(path.join(U, "Scripts/Aura/DirectionalDodge.cs")), /Standing_Dodge_Backward/);
  });
});
