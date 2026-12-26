import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");

import { createParryState, judgeParry, consumeRiposte, PARRY_TUNING }
  from "../../server/lib/concordia-parry.js";
describe("SY-C08 parry -> riposte", () => {
  it("window: inside parries, early/late fail, edges inclusive", () => {
    const s = createParryState();
    const base = { defenderId: "d1", attackerId: "a1", impactAtMs: 10000 };
    assert.equal(judgeParry(s,{...base,parryEventId:"e1",parryAtMs:10000-221}).outcome,"too-early");
    assert.equal(judgeParry(s,{...base,parryEventId:"e2",parryAtMs:10000-39}).outcome,"too-late");
    assert.equal(judgeParry(s,{...base,parryEventId:"e3",parryAtMs:10000-220}).outcome,"parried");
    assert.equal(judgeParry(s,{...base,parryEventId:"e4",parryAtMs:10000-40}).outcome,"parried");
    assert.equal(judgeParry(s,{...base,parryEventId:"e5",defenderId:"a1",parryAtMs:9900}).reason,"self-parry");
    assert.equal(PARRY_TUNING.tuningPending, true);
  });
  it("riposte token: single-use, idempotent replay, owner + expiry enforced", () => {
    const s = createParryState();
    const j = judgeParry(s,{parryEventId:"e9",defenderId:"d1",attackerId:"a1",parryAtMs:9900,impactAtMs:10000});
    const again = judgeParry(s,{parryEventId:"e9",defenderId:"d1",attackerId:"a1",parryAtMs:9900,impactAtMs:10000});
    assert.equal(again.duplicate, true); assert.equal(again.token.tokenId, j.token.tokenId);
    assert.equal(consumeRiposte(s,{tokenId:j.token.tokenId,defenderId:"intruder",nowMs:10100}).reason,"not-token-owner");
    const c1 = consumeRiposte(s,{tokenId:j.token.tokenId,defenderId:"d1",nowMs:10100});
    assert.equal(c1.ok, true); assert.equal(c1.attackerId, "a1");
    const c2 = consumeRiposte(s,{tokenId:j.token.tokenId,defenderId:"d1",nowMs:10200});
    assert.equal(c2.duplicate, true); assert.equal(c2.consumedAtMs, 10100); // no second riposte
    const j2 = judgeParry(s,{parryEventId:"e10",defenderId:"d1",attackerId:"a1",parryAtMs:9900,impactAtMs:10000});
    assert.equal(consumeRiposte(s,{tokenId:j2.token.tokenId,defenderId:"d1",nowMs:10000+PARRY_TUNING.riposteTokenTtlMs+1}).reason,"token-expired");
    assert.equal(consumeRiposte(s,{tokenId:"riposte:nope",defenderId:"d1",nowMs:0}).reason,"unknown-token");
    assert.match(read(path.join(U,"Scripts/Aura/ConcordiaFlags.cs")), /\{ CombatParry, false \}/);
    assert.match(read(path.join(ROOT,"server/lib/unity-bridge.js")), /'cf\.combat\.parry': false/);
  });
});
