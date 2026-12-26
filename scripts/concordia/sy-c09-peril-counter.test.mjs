import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");

import { judgePerilCounter, PERIL_TUNING } from "../../server/lib/concordia-peril-counter.js";
describe("SY-C09 peril counters + perfect dodge", () => {
  it("reuses telegraph-peril substrate: thrust/sweep/grab counters", () => {
    assert.match(read("server/lib/concordia-peril-counter.js"), /telegraph-peril/);
    const thrust = { heavy: true, weapon: "spear" };
    const ok = judgePerilCounter({ attack: thrust, defenseAction: "dodge", defenseStartMs: 9700, impactAtMs: 10000 });
    assert.equal(ok.outcome, "countered"); assert.equal(ok.perilKind, "thrust");
    const wrong = judgePerilCounter({ attack: thrust, defenseAction: "block", defenseStartMs: 9700, impactAtMs: 10000 });
    assert.equal(wrong.outcome, "wrong-counter"); assert.equal(wrong.requiredCounter, "dodge");
    assert.equal(judgePerilCounter({attack:{heavy:true,weapon:"axe"},defenseAction:"jump",defenseStartMs:9700,impactAtMs:10000}).outcome,"countered");
    assert.equal(judgePerilCounter({attack:{heavy:true,kind:"grab"},defenseAction:"block",defenseStartMs:9700,impactAtMs:10000}).outcome,"wrong-counter");
    assert.equal(judgePerilCounter({attack:{heavy:true,kind:"grab"},defenseAction:"parry",defenseStartMs:9700,impactAtMs:10000}).outcome,"countered");
  });
  it("perfect dodge only inside tight window; mistimed/light never negated", () => {
    const thrust = { heavy: true, weapon: "spear" };
    assert.equal(judgePerilCounter({attack:thrust,defenseAction:"dodge",defenseStartMs:10000-150,impactAtMs:10000}).outcome,"perfect-dodge");
    assert.equal(judgePerilCounter({attack:thrust,defenseAction:"dodge",defenseStartMs:10000-151,impactAtMs:10000}).outcome,"countered");
    assert.equal(judgePerilCounter({attack:thrust,defenseAction:"dodge",defenseStartMs:10000-501,impactAtMs:10000}).outcome,"mistimed");
    assert.equal(judgePerilCounter({attack:thrust,defenseAction:"dodge",defenseStartMs:10001,impactAtMs:10000}).outcome,"mistimed");
    assert.equal(judgePerilCounter({attack:{heavy:false,weapon:"spear"},defenseAction:"dodge",defenseStartMs:9900,impactAtMs:10000}).outcome,"not-perilous");
    assert.equal(PERIL_TUNING.tuningPending, true);
    assert.match(read(path.join(U,"Scripts/Aura/ConcordiaFlags.cs")), /\{ CombatPerilCounters, false \}/);
    assert.match(read(path.join(ROOT,"server/lib/unity-bridge.js")), /'cf\.combat\.perilCounters': false/);
  });
});
