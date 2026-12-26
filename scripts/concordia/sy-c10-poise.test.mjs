import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");

import { createPoiseState, applyPoiseHit, poiseFraction, POISE_TUNING }
  from "../../server/lib/concordia-poise.js";
import { poiseBudget } from "../../server/lib/combat-impact.js";
describe("SY-C10 enemy poise + stagger", () => {
  it("budget derives from existing combat-impact tuning, not invented", () => {
    assert.match(read("server/lib/combat-impact.js"), /BASE_POISE = 13/);
    const s = createPoiseState({});
    assert.equal(s.budget, poiseBudget({}));
    const heavy = createPoiseState({ massKg: 160 });
    assert.ok(heavy.budget > s.budget); // mass scaling from substrate
  });
  it("accumulation crosses budget -> stagger + reset; decay sheds over time", () => {
    const s = createPoiseState({}); const b = s.budget;
    assert.equal(applyPoiseHit(s,{poiseDamage:b*0.6,nowMs:0}).staggered,false);
    assert.ok(Math.abs(poiseFraction(s)-0.6) < 1e-9);
    const hit = applyPoiseHit(s,{poiseDamage:b*0.5,nowMs:100});
    assert.equal(hit.staggered, true); assert.equal(s.accumulated, 0);
    assert.equal(s.staggerCount, 1);
    // decay: accumulate then wait
    applyPoiseHit(s,{poiseDamage:8,nowMs:1000});
    const after = applyPoiseHit(s,{poiseDamage:0,nowMs:2000}); // 1s decay = 4
    assert.equal(after.accumulated, 4);
    assert.equal(applyPoiseHit(s,{poiseDamage:-1,nowMs:2000}).ok,false);
    assert.equal(POISE_TUNING.tuningPending, true);
    assert.match(read(path.join(U,"Scripts/Aura/ConcordiaFlags.cs")), /\{ CombatPoise, false \}/);
    assert.match(read(path.join(ROOT,"server/lib/unity-bridge.js")), /'cf\.combat\.poise': false/);
  });
});
