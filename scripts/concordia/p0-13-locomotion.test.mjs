// P0-13 pin (structural, no Unity on VM — EditMode green proof-blocked-runner,
// feel proof-blocked-editor): blend thresholds 0/5.2/6.65/8.1 agree across
// LocomotionPolish, LocomotionTuning defaults, and ConcordiaPlayer speeds;
// cf.anim.locomotionPolish default TRUE is pre-existing on both sides and is
// named, not flipped.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (rel) => fs.readFileSync(path.join(U, rel), "utf8");
describe("P0-13 locomotion remainder", () => {
  it("thresholds 0 / 5.2 / 6.65 / 8.1 in LocomotionPolish, midpoint exact", () => {
    const s = read("Scripts/Aura/LocomotionPolish.cs");
    assert.match(s, /IdleThreshold = 0f/); assert.match(s, /WalkThreshold = 5\.2f/);
    assert.match(s, /BlendMidpoint = 6\.65f/); assert.match(s, /SprintThreshold = 8\.1f/);
    assert.equal((5.2 + 8.1) / 2, 6.65);
    assert.match(s, /if \(!Enabled \|\| !animator\) return;/);
  });
  it("tuning + player speeds agree with the thresholds", () => {
    const t = read("Scripts/GameplayCore/Movement/LocomotionContracts.cs");
    assert.match(t, /walkSpeed = 5\.2f/); assert.match(t, /sprintSpeed = 8\.1f/);
    assert.match(read("Scripts/ConcordiaPlayer.cs"), /sprint \? 8\.1f : 5\.2f/);
  });
  it("flag default true pre-existing both sides, named not flipped", () => {
    assert.match(read("Scripts/Aura/ConcordiaFlags.cs"), /\{ LocomotionPolish, true \}/);
    const bridge = fs.readFileSync(path.join(ROOT, "server/lib/unity-bridge.js"), "utf8");
    assert.match(bridge, /'cf\.anim\.locomotionPolish': true/);
  });
  it("EditMode test asserts thresholds/classify/blend/flag-off no-op", () => {
    const s = read("Tests/EditMode/LocomotionPolishTests.cs");
    for (const frag of ["5.2f", "6.65f", "8.1f", "Classify", "BlendWeight", "LocomotionPolish.Enabled"])
      assert.ok(s.includes(frag), frag);
    assert.ok(fs.existsSync(path.join(U, "Tests/EditMode/LocomotionPolishTests.cs.meta")));
  });
});
