import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");

import { createLockState, acquireLock, tickLock, releaseLock, LOCK_TUNING }
  from "../../server/lib/concordia-lock-on.js";
const cand = (id, d, a, extra={}) => ({ id, distanceM: d, angleDeg: a, alive: true, hostile: true, ...extra });
describe("SY-C12 lock-on", () => {
  it("acquires via SY-C01 resolver; stickiness keeps current target", () => {
    const s = createLockState();
    const pool = [cand("near", 10, 40), cand("center", 30, 0)];
    const r = acquireLock(s, { selfId: "me", candidates: pool, nowMs: 0 });
    assert.equal(r.ok, true);
    const first = s.targetId;
    // rival slightly better raw score: sticky hysteresis keeps lock
    const pool2 = pool.map((c) => c.id === first ? c : { ...c, distanceM: c.distanceM - 2 });
    acquireLock(s, { selfId: "me", candidates: pool2, nowMs: 100 });
    assert.equal(s.targetId, first);
    // cycle excludes current
    const cyc = acquireLock(s, { selfId: "me", candidates: pool, nowMs: 200, excludeId: first });
    assert.notEqual(cyc.targetId, first);
    assert.equal(acquireLock(createLockState(),{selfId:"me",candidates:[cand("friend",5,0,{hostile:false})]}).ok,false);
  });
  it("break rules: dead/range/angle/LOS-grace; hysteresis band keeps lock", () => {
    const s = createLockState();
    acquireLock(s, { selfId: "me", candidates: [cand("e1", 20, 0)], nowMs: 0 });
    // 65m / 90deg: outside SY-C01 acquire cone, inside break band -> kept
    assert.equal(tickLock(s,{candidate:cand("e1",65,90),nowMs:100}).locked,true);
    assert.equal(tickLock(s,{candidate:cand("e1",20,0,{lineOfSight:false}),nowMs:200}).losGrace,true);
    assert.equal(tickLock(s,{candidate:cand("e1",20,0,{lineOfSight:false}),nowMs:200+LOCK_TUNING.losGraceMs}).locked,true);
    const broke = tickLock(s,{candidate:cand("e1",20,0,{lineOfSight:false}),nowMs:201+LOCK_TUNING.losGraceMs});
    assert.equal(broke.reason, "line-of-sight-lost"); assert.equal(s.targetId, null);
    acquireLock(s, { selfId: "me", candidates: [cand("e2", 20, 0)], nowMs: 0 });
    assert.equal(tickLock(s,{candidate:cand("e2",20,0,{alive:false}),nowMs:10}).reason,"target-dead");
    acquireLock(s, { selfId: "me", candidates: [cand("e3", 20, 0)], nowMs: 0 });
    assert.equal(releaseLock(s).released, "e3");
    assert.match(read("server/lib/concordia-lock-on.js"), /AN-F21/);
    assert.equal(LOCK_TUNING.tuningPending, true);
    assert.match(read(path.join(U,"Scripts/Aura/ConcordiaFlags.cs")), /\{ CombatLockOn, false \}/);
    assert.match(read(path.join(ROOT,"server/lib/unity-bridge.js")), /'cf\.combat\.lockOn': false/);
  });
});
