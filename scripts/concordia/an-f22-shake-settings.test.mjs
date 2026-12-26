
// AN-F22 pin: shake amplitude honours ConcordiaSettings (reducedMotion
// drops shake, cameraShake 0..1 scales) behind cf.feel.shakeSettings
// default OFF; flag off = legacy amplitude byte-for-byte. CombatFeel
// routes its LateUpdate offset through the resolver. ChaseCamera FOV
// punch is AN-F21 editor cross-lane, untouched here.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { scaleShake, REDUCED_MOTION_SHAKE_FACTOR } from "./shake-settings.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");
describe("AN-F22 shake respects settings", () => {
  it("flag off: legacy amplitude unchanged whatever settings say", () => {
    assert.equal(scaleShake(0.22, { flagOn: false, reducedMotion: true, cameraShake: 0 }), 0.22);
    assert.equal(scaleShake(0.12, {}), 0.12);
  });
  it("flag on: reduced motion drops shake; intensity scales and clamps", () => {
    assert.equal(REDUCED_MOTION_SHAKE_FACTOR, 0);
    assert.equal(scaleShake(0.22, { flagOn: true, reducedMotion: true, cameraShake: 1 }), 0);
    assert.equal(scaleShake(0.22, { flagOn: true, cameraShake: 0.5 }), 0.11);
    assert.equal(scaleShake(0.22, { flagOn: true, cameraShake: 0 }), 0);
    assert.equal(scaleShake(0.22, { flagOn: true, cameraShake: 7 }), 0.22);
    assert.equal(scaleShake(0.22, { flagOn: true, cameraShake: -2 }), 0);
    assert.equal(scaleShake(0.22, { flagOn: true, cameraShake: NaN }), 0.22);
    assert.equal(scaleShake(-1, { flagOn: true, cameraShake: 1 }), 0);
    assert.equal(scaleShake(NaN, { flagOn: true }), 0);
  });
  it("C# mirror + CombatFeel wiring + flag default off both sides", () => {
    const cs = read(path.join(U, "Scripts/Aura/ShakeSettings.cs"));
    assert.match(cs, /ReducedMotionShakeFactor = 0f/);
    const feel = read(path.join(U, "Scripts/CombatFeel.cs"));
    assert.match(feel, /ShakeSettings\.Scale\(_shake \* 0\.42f/);
    assert.match(feel, /ConcordiaFlags\.On\(ConcordiaFlags\.FeelShakeSettings\)/);
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ FeelShakeSettings, false \}/);
    assert.match(read(path.join(ROOT, "server/lib/unity-bridge.js")), /'cf\.feel\.shakeSettings': false/);
  });
});
