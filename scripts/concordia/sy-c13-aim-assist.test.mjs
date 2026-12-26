import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");

import { aimCorrection, AIM_TUNING } from "../../server/lib/concordia-aim-assist.js";
describe("SY-C13 soft aim assist", () => {
  it("cosine angle falloff + range falloff; never overshoots", () => {
    const mid = aimCorrection({ offsetDeg: 6, distanceM: 10 });
    assert.ok(mid.correctionDeg < 0); // toward target
    assert.ok(Math.abs(mid.correctionDeg) < 6);
    const edge = aimCorrection({ offsetDeg: 11, distanceM: 10 });
    assert.ok(edge.pullFraction < mid.pullFraction); // weaker near cone edge
    const far = aimCorrection({ offsetDeg: 6, distanceM: 50 });
    assert.ok(far.pullFraction < mid.pullFraction); // range falloff
    assert.equal(aimCorrection({offsetDeg:12,distanceM:10}).reason,"outside-cone");
    assert.equal(aimCorrection({offsetDeg:6,distanceM:60}).reason,"out-of-range");
    assert.equal(aimCorrection({offsetDeg:0,distanceM:10}).correctionDeg,0);
    // symmetry
    assert.equal(aimCorrection({offsetDeg:-6,distanceM:10}).correctionDeg, -mid.correctionDeg);
  });
  it("settings respect: disabled / strength 0 = exactly zero; strength clamps", () => {
    assert.equal(aimCorrection({offsetDeg:6,distanceM:10,settings:{enabled:false}}).correctionDeg,0);
    assert.equal(aimCorrection({offsetDeg:6,distanceM:10,settings:{strength:0}}).correctionDeg,0);
    const half = aimCorrection({offsetDeg:6,distanceM:10,settings:{strength:0.5}});
    const full = aimCorrection({offsetDeg:6,distanceM:10,settings:{strength:9}});
    assert.ok(Math.abs(half.correctionDeg * 2 - full.correctionDeg) < 1e-12);
    assert.equal(AIM_TUNING.tuningPending, true);
    assert.match(read(path.join(U,"Scripts/Aura/ConcordiaFlags.cs")), /\{ CombatAimAssist, false \}/);
    assert.match(read(path.join(ROOT,"server/lib/unity-bridge.js")), /'cf\.combat\.aimAssist': false/);
  });
});
