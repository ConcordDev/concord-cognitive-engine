import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");

import { createProjectile, stepProjectile, segmentPointDistance, PROJECTILE_TUNING }
  from "../../server/lib/concordia-projectile.js";
const target = (id,x,y,z,extra={}) => ({ id, position:{x,y,z}, radius:0.5,
  alive:true, hostile:true, ...extra });
describe("SY-C25 ranged projectiles", () => {
  it("segment-sphere collision: earliest intersected target hit, wide shot misses", () => {
    assert.equal(segmentPointDistance({x:0,y:0,z:0},{x:10,y:0,z:0},{x:5,y:3,z:0}).distance, 3);
    const { projectile } = createProjectile({ origin:{x:0,y:0,z:0},
      velocity:{x:50,y:0,z:0}, shooterId:"s1", nowMs:0 });
    // two targets on the path: nearer (earliest t) wins
    const r = stepProjectile(projectile, { dtMs: 200, nowMs: 200,
      targets: [target("far",9,0,0), target("near",4,0,0)] });
    assert.equal(r.outcome, "hit"); assert.equal(r.targetId, "near");
    const wide = createProjectile({ origin:{x:0,y:0,z:0},
      velocity:{x:50,y:0,z:0}, shooterId:"s1", nowMs:0 }).projectile;
    const miss = stepProjectile(wide, { dtMs: 200, nowMs: 200,
      targets: [target("off",5,3,0), target("friend",5,0,0,{hostile:false}),
        target("dead",5,0,0,{alive:false}), target("s1",5,0,0)] });
    assert.equal(miss.outcome, "flying"); // no fake/snap hit
  });
  it("gravity drops the arc; max range (80m ranged reach) expires; invalid refused", () => {
    assert.match(read("server/lib/combat-netcode.js"), /RANGED_WEAPON_REACH_M\s+= 80/);
    assert.equal(PROJECTILE_TUNING.maxRangeM, 80);
    const p = createProjectile({ origin:{x:0,y:10,z:0},
      velocity:{x:10,y:0,z:0}, shooterId:"s1", nowMs:0 }).projectile;
    const r = stepProjectile(p, { dtMs: 1000, nowMs: 1000, targets: [] });
    assert.ok(r.position.y < 10); // gravity applied
    assert.ok(Math.abs(r.velocity.y - -9.81) < 1e-9);
    const fast = createProjectile({ origin:{x:0,y:0,z:0},
      velocity:{x:100,y:5,z:0}, shooterId:"s1", nowMs:0 }).projectile;
    const exp = stepProjectile(fast, { dtMs: 1000, nowMs: 1000, targets: [] });
    assert.equal(exp.outcome, "expired"); assert.equal(exp.reason, "max-range");
    assert.equal(createProjectile({origin:{x:0,y:0,z:0},velocity:{x:0,y:0,z:0},shooterId:"s"}).reason,"zero-velocity");
    assert.equal(stepProjectile(fast,{dtMs:100,nowMs:1100}).reason,"projectile-dead");
    assert.match(read(path.join(U,"Scripts/Aura/ConcordiaFlags.cs")), /\{ CombatProjectiles, false \}/);
    assert.match(read(path.join(ROOT,"server/lib/unity-bridge.js")), /'cf\.combat\.projectiles': false/);
  });
});
