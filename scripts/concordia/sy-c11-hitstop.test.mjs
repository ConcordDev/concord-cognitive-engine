import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");

import { deriveHitstop, HITSTOP_TUNING } from "../../server/lib/concordia-hitstop.js";
import { SEVERITY_FEEL } from "../../server/lib/combat/impact-feel.js";
describe("SY-C11 hitstop + impact", () => {
  it("durations derive from existing SEVERITY_FEEL; kill floors at knockdown", () => {
    const r = deriveHitstop({ severity: "rocked" });
    assert.equal(r.targetHitstopMs, SEVERITY_FEEL.rocked.targetPauseMs);
    assert.equal(r.attackerHitstopMs, SEVERITY_FEEL.rocked.attackerPauseMs);
    assert.equal(deriveHitstop({severity:"flinch",killed:true}).severity,"knockdown");
    assert.equal(deriveHitstop({severity:"none"}).targetHitstopMs,0);
    assert.ok(deriveHitstop({severity:"rocked",momentum:400}).knockback
      > deriveHitstop({severity:"rocked",momentum:0}).knockback);
  });
  it("reduced motion: shake zeroed (AN-F22), hitstop scaled; shake setting clamps", () => {
    const rm = deriveHitstop({ severity: "knockdown", reducedMotion: true, cameraShake: 1 });
    assert.equal(rm.shakeAmplitudeFactor, 0);
    assert.equal(rm.targetHitstopMs,
      Math.round(SEVERITY_FEEL.knockdown.targetPauseMs * HITSTOP_TUNING.reducedMotionHitstopScale));
    assert.equal(deriveHitstop({severity:"rocked",cameraShake:5}).shakeAmplitudeFactor,1);
    assert.equal(deriveHitstop({severity:"rocked",cameraShake:-1}).shakeAmplitudeFactor,0);
    assert.equal(HITSTOP_TUNING.tuningPending, true);
    assert.match(read(path.join(U,"Scripts/Aura/ConcordiaFlags.cs")), /\{ FeelHitstop, false \}/);
    assert.match(read(path.join(ROOT,"server/lib/unity-bridge.js")), /'cf\.feel\.hitstop': false/);
  });
});
