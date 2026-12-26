import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");

import { deriveHealthBar, deriveHealthBars } from "../../server/lib/concordia-health-bar.js";
describe("SY-C14 enemy health bars", () => {
  it("derives only from server hp/maxHp; missing hp hides, never invented", () => {
    assert.deepEqual(deriveHealthBar({}), { visible: false, reason: "no-server-hp" });
    assert.equal(deriveHealthBar({hp:50}).visible,false);
    assert.equal(deriveHealthBar({hp:50,maxHp:0}).visible,false);
    const bar = deriveHealthBar({ hp: 37, maxHp: 120 });
    assert.equal(bar.visible, true);
    assert.ok(Math.abs(bar.fraction - 37/120) < 1e-12);
    assert.equal(bar.label, "37 / 120");
    assert.equal(deriveHealthBar({hp:120,maxHp:120}).reason,"full-hp");
    assert.equal(deriveHealthBar({hp:120,maxHp:120,showAtFull:true}).visible,true);
    assert.equal(deriveHealthBar({hp:0,maxHp:120}).reason,"dead");
    assert.equal(deriveHealthBar({hp:999,maxHp:120}).fraction,1); // clamp, not invent
  });
  it("ghost fraction from previous server value only; batch preserves ids", () => {
    const bar = deriveHealthBar({ hp: 40, maxHp: 100, previousHp: 75 });
    assert.equal(bar.fraction, 0.4); assert.equal(bar.ghostFraction, 0.75);
    assert.equal(deriveHealthBar({hp:40,maxHp:100,previousHp:30}).ghostFraction,0.4);
    const bars = deriveHealthBars([{id:"a",hp:10,maxHp:20},{id:"b"}]);
    assert.equal(bars[0].id,"a"); assert.equal(bars[0].fraction,0.5);
    assert.equal(bars[1].visible,false);
    // combat:hit shape carries the server fields this derives from
    assert.match(read("server/lib/event-shapes.js"), /targetHealth/);
    assert.match(read(path.join(U,"Scripts/Aura/ConcordiaFlags.cs")), /\{ HudEnemyHealthBars, false \}/);
    assert.match(read(path.join(ROOT,"server/lib/unity-bridge.js")), /'cf\.hud\.enemyHealthBars': false/);
  });
});
