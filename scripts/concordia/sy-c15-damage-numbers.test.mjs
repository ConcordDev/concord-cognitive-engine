import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");

import { aggregateDamageNumbers, DAMAGE_NUMBER_TUNING }
  from "../../server/lib/concordia-damage-numbers.js";
// TEST hit events in combat:hit shape (event-shapes.js), labelled.
const ev = (victimId, damage, tsMs, isCrit=false) =>
  ({ attackerId: "TEST-attacker", victimId, damage, isCrit, tsMs });
describe("SY-C15 damage numbers", () => {
  it("aggregates same-victim hits inside window; crit propagates; sums exact", () => {
    const out = aggregateDamageNumbers([
      ev("v1", 10, 1000), ev("v1", 15, 1200, true), ev("v1", 5, 2000),
      ev("v2", 7, 1100),
    ]);
    assert.equal(out.length, 3);
    assert.equal(out[0].total, 25); assert.equal(out[0].hits, 2);
    assert.equal(out[0].text, "25!"); assert.equal(out[0].isCrit, true);
    assert.equal(out[2].total, 5);
    // window edge inclusive
    const edge = aggregateDamageNumbers([ev("v1",1,0),ev("v1",2,DAMAGE_NUMBER_TUNING.aggregateWindowMs)]);
    assert.equal(edge.length, 1); assert.equal(edge[0].total, 3);
  });
  it("invalid/zero events produce nothing; accessibility toggle + reduced motion", () => {
    assert.deepEqual(aggregateDamageNumbers([ev("v1",0,0),ev("v1",-3,0),
      {victimId:"v1",damage:"x",tsMs:0},{damage:5,tsMs:0}]), []);
    assert.deepEqual(aggregateDamageNumbers([ev("v1",10,0)],{settings:{enabled:false}}),[]);
    assert.equal(aggregateDamageNumbers([ev("v1",10,0)],{settings:{reducedMotion:true}})[0].animated,false);
    assert.equal(aggregateDamageNumbers([ev("v1",10,0)])[0].animated,true);
    assert.equal(DAMAGE_NUMBER_TUNING.tuningPending, true);
    assert.match(read(path.join(U,"Scripts/Aura/ConcordiaFlags.cs")), /\{ HudDamageNumbers, false \}/);
    assert.match(read(path.join(ROOT,"server/lib/unity-bridge.js")), /'cf\.hud\.damageNumbers': false/);
  });
});
