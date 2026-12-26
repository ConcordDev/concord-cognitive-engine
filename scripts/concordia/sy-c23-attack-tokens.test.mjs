import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");

import { createTokenPool, TOKEN_TUNING } from "../../server/lib/concordia-attack-tokens.js";
describe("SY-C23 attack tokens", () => {
  it("pool cap + FIFO fairness: release grants longest waiter, no queue jump", () => {
    const pool = createTokenPool();
    const req = (attackerId, nowMs=0) => pool.request({ targetId: "player", attackerId, nowMs });
    assert.equal(req("e1").granted, true);
    assert.equal(req("e2").granted, true);
    assert.deepEqual([req("e3").queuePosition, req("e4").queuePosition], [0, 1]);
    assert.equal(req("e3").duplicate, true); // no double queue slot
    assert.equal(req("e1").duplicate, true); // no second token
    const rel = pool.release({ targetId: "player", attackerId: "e2", nowMs: 100 });
    assert.deepEqual(rel.grantedNext, ["e3"]); // FIFO, not e4
    assert.deepEqual(pool.snapshot("player", 100),
      { holders: ["e1","e3"], queue: ["e4"] });
    // separate target = separate pool
    assert.equal(pool.request({targetId:"npc",attackerId:"e4",nowMs:100}).granted,true);
    assert.equal(pool.request({targetId:"x",attackerId:"x"}).reason,"self-target");
  });
  it("stale holders and waiters expire by TTL; expiry promotes waiter", () => {
    const pool = createTokenPool();
    pool.request({targetId:"p",attackerId:"e1",nowMs:0});
    pool.request({targetId:"p",attackerId:"e2",nowMs:0});
    pool.request({targetId:"p",attackerId:"e3",nowMs:TOKEN_TUNING.tokenTtlMs - 100});
    const snap = pool.snapshot("p", TOKEN_TUNING.tokenTtlMs + 1);
    assert.deepEqual(snap.holders, ["e3"]); // e1/e2 expired, e3 promoted
    assert.deepEqual(snap.queue, []);
    assert.equal(TOKEN_TUNING.tuningPending, true);
    assert.match(read(path.join(U,"Scripts/Aura/ConcordiaFlags.cs")), /\{ CombatAttackTokens, false \}/);
    assert.match(read(path.join(ROOT,"server/lib/unity-bridge.js")), /'cf\.combat\.attackTokens': false/);
  });
});
