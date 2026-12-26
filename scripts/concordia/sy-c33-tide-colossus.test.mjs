import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { TIDE_COLOSSUS, createTideEncounter, applyTideHit,
  tideLandAssignment }
  from "../../server/lib/concordia-tide-colossus.js";
import { DUNGEON_ENCOUNTERS }
  from "../../server/lib/dungeon-instance.js";
describe("SY-C33 Tide Colossus", () => {
  it("authored data verbatim; scaling mirrors openInstance; land Q14-unassigned", () => {
    assert.equal(TIDE_COLOSSUS, DUNGEON_ENCOUNTERS.tide_colossus);
    assert.equal(TIDE_COLOSSUS.baseHp, 6000);
    assert.deepEqual(TIDE_COLOSSUS.phases.map((p) => p.name),
      ["rising", "surge", "undertow"]);
    assert.equal(TIDE_COLOSSUS.lockoutH, 24);
    assert.equal("land" in TIDE_COLOSSUS, false);
    const solo = createTideEncounter({});
    assert.equal(solo.encounter.maxHp, 6000);
    assert.equal(solo.encounter.land, null);
    assert.equal(createTideEncounter({ partySize: 3 })
      .encounter.maxHp, Math.round(6000 * 2.2));
    assert.equal(createTideEncounter({ partySize: 2, healthMul: 1.5 })
      .encounter.maxHp, Math.round(6000 * 1.5 * 1.6));
    const gated = createTideEncounter({ land: "TEST_land" });
    assert.equal(gated.ok, false);
    assert.equal(gated.reason, "land-unassigned-q14");
    assert.match(tideLandAssignment().gate, /Q14.*Ramaj/);
    assert.equal(createTideEncounter({ partySize: 0 }).ok, false);
  });
  it("phases from server table; cap reject-not-clamp; defeat closes", () => {
    const { encounter: enc } = createTideEncounter({});
    const over = applyTideHit(enc,
      { userId: "TEST_u", damage: Number.MAX_SAFE_INTEGER });
    assert.equal(over.ok, false);
    assert.equal(over.reason, "damage_cap_exceeded");
    assert.equal(enc.hp, 6000);
    // shared damage cap is 500: phase crossings via capped hits
    let r;
    for (let i = 0; i < 6; i++)
      r = applyTideHit(enc, { userId: "TEST_u", damage: 500 });
    assert.equal(r.ok, true); assert.equal(r.hp, 3000);
    assert.equal(r.phaseName, "surge"); assert.ok(r.presenter);
    for (let i = 0; i < 4; i++)
      r = applyTideHit(enc, { userId: "TEST_u", damage: 500 });
    assert.equal(r.hp, 1000); assert.equal(r.phaseName, "undertow");
    for (let i = 0; i < 2; i++)
      r = applyTideHit(enc, { userId: "TEST_u", damage: 500 });
    assert.equal(r.status, "defeated"); assert.equal(r.hp, 0);
    assert.equal(applyTideHit(enc,
      { userId: "TEST_u", damage: 1 }).ok, false);
    assert.equal(enc.damageBy.TEST_u, 6000);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ CombatTideColossus, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.combat\.tideColossus': false/);
  });
});
