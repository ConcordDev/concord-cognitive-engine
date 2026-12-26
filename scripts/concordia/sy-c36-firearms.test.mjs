import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createFirearm, loadReserve, startReload, finishReloadIfReady, fire }
  from "../../server/lib/concordia-firearms.js";
import { CREATIVE_LABEL } from "../../server/lib/concordia-creative-bridge.js";
const design = { designId: "f1", label: CREATIVE_LABEL, licence: "creator-owned",
  stats: { damage: 20, magazineCapacity: 2, reloadTime: 1.5 } };
describe("SY-C36 firearms", () => {
  it("unlabelled/unlicensed design cannot become a firearm", () => {
    assert.equal(createFirearm({ ...design, label: "gun" }).ok, false);
    assert.match(createFirearm({ ...design, licence: null }).reason, /licence/);
  });
  it("ammo/reload state machine is honest", () => {
    const f = createFirearm(design).firearm;
    assert.equal(fire(f, { origin: {x:0,y:0,z:0}, direction: {x:1,y:0,z:0} }).reason,
      "empty-magazine");
    loadReserve(f, 3);
    assert.equal(startReload(f, 0).readyAtMs, 1500);
    assert.equal(fire(f, { origin: {x:0,y:0,z:0}, direction: {x:1,y:0,z:0},
      nowMs: 100 }).reason, "reloading");
    assert.deepEqual(finishReloadIfReady(f, 1500),
      { ok: true, moved: 2, inMagazine: 2, reserve: 1 });
  });
  it("hitscan hits nearest sphere, misses honestly, damage from design", () => {
    const f = createFirearm(design).firearm; loadReserve(f, 2);
    startReload(f, 0); finishReloadIfReady(f, 1500);
    const targets = [
      { id: "far", alive: true, position: {x:10,y:0,z:0}, radius: 1 },
      { id: "near", alive: true, position: {x:5,y:0,z:0}, radius: 1 }];
    const shot = fire(f, { origin: {x:0,y:0,z:0}, direction: {x:1,y:0,z:0},
      targets, nowMs: 2000 });
    assert.equal(shot.hit.targetId, "near"); assert.equal(shot.damage, 20);
    const miss = fire(f, { origin: {x:0,y:0,z:0}, direction: {x:0,y:1,z:0},
      targets, nowMs: 2000 });
    assert.equal(miss.hit, null); assert.equal(miss.damage, null);
  });
  it("missing stats are null + tuningPending, reload refused by name", () => {
    const f = createFirearm({ designId: "f2", label: CREATIVE_LABEL,
      licence: "x" }).firearm;
    assert.equal(f.damage, null); assert.equal(f.tuningPending, true);
    loadReserve(f, 5);
    assert.match(startReload(f, 0).reason, /tuning-pending/);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ CombatFirearms, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.combat\.firearms': false/);
  });
});
