import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");

import { resolveBlock, angleDeltaDeg, bearingDeg, BLOCK_TUNING }
  from "../../server/lib/concordia-block-arc.js";
import { createStamina } from "../../server/lib/concordia-stamina-model.js";
describe("SY-C07 block frontal arc", () => {
  it("frontal hit blocked with chip; side/back bypass; not-blocking passes", () => {
    const front = resolveBlock({ blocking: true, facingDeg: 0, attackerBearingDeg: 30, damage: 20 });
    assert.equal(front.outcome, "blocked");
    assert.equal(front.damageThrough, 20 * BLOCK_TUNING.chipFraction);
    assert.equal(resolveBlock({blocking:true,facingDeg:0,attackerBearingDeg:120,damage:20}).reason,"outside-frontal-arc");
    assert.equal(resolveBlock({blocking:true,facingDeg:0,attackerBearingDeg:180,damage:20}).outcome,"unblocked");
    assert.equal(resolveBlock({blocking:false,facingDeg:0,attackerBearingDeg:0,damage:20}).damageThrough,20);
    // boundary inclusive, wrap-around facing
    assert.equal(resolveBlock({blocking:true,facingDeg:350,attackerBearingDeg:60,damage:20}).outcome,"blocked"); // delta 70
    assert.equal(resolveBlock({blocking:true,facingDeg:350,attackerBearingDeg:61,damage:20}).outcome,"unblocked");
    assert.equal(angleDeltaDeg(10, 350), 20); assert.equal(angleDeltaDeg(350, 10), -20);
    assert.equal(bearingDeg({x:0,z:0},{x:0,z:5}), 0);
    assert.equal(resolveBlock({blocking:true,facingDeg:NaN,attackerBearingDeg:0,damage:20}).reason,"unknown-geometry");
    assert.equal(BLOCK_TUNING.tuningPending, true);
  });
  it("stamina integration (SY-C06): drain 0.55x poise, guard-break lets full damage through", () => {
    const s = createStamina({ value: 100 });
    const r = resolveBlock({ blocking: true, facingDeg: 0, attackerBearingDeg: 0,
      damage: 20, poiseDamage: 20, stamina: s });
    assert.equal(r.staminaDrained, 11); assert.equal(s.value, 89);
    const weak = createStamina({ value: 5 });
    const br = resolveBlock({ blocking: true, facingDeg: 0, attackerBearingDeg: 0,
      damage: 20, poiseDamage: 20, stamina: weak });
    assert.equal(br.outcome, "guard-broken"); assert.equal(br.damageThrough, 20);
    // bypassed hit does not drain stamina
    const s2 = createStamina({ value: 100 });
    resolveBlock({ blocking: true, facingDeg: 0, attackerBearingDeg: 180,
      damage: 20, poiseDamage: 20, stamina: s2 });
    assert.equal(s2.value, 100);
    assert.match(read(path.join(U,"Scripts/Aura/ConcordiaFlags.cs")), /\{ CombatBlockArc, false \}/);
    assert.match(read(path.join(ROOT,"server/lib/unity-bridge.js")), /'cf\.combat\.blockArc': false/);
  });
});
