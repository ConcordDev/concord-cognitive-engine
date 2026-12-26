import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");

import { buildArchetypeRegistry, getArchetype } from "../../server/lib/concordia-archetypes.js";
// TEST rows in real world_npcs/creature-card shapes, labelled.
const ROWS = [
  { id: "n1", archetype: "wolf", hp: 40, maxHp: 40, level: 2 },
  { id: "n2", archetype: "wolf", hp: 40, maxHp: 40, level: 2 },
  { id: "n3", archetype: "bandit" },                       // no stats in row
  { id: "c1", speciesId: "boar", hp: 60, maxHp: 60 },      // creature card shape
  { id: "x1" },                                            // no archetype: skipped
];
describe("SY-C22 enemy archetype framework", () => {
  it("registry derives from real row shapes; stats only where rows carry them", () => {
    const reg = buildArchetypeRegistry(ROWS);
    assert.equal(reg.total, 5); assert.equal(reg.skipped, 1);
    const wolf = getArchetype(reg, "wolf");
    assert.equal(wolf.count, 2); assert.deepEqual(wolf.ids, ["n1","n2"]);
    assert.equal(wolf.stats.hp, 40); assert.equal(wolf.statSources.hp, "row");
    assert.equal(wolf.stats.damage, null); // not in rows -> not invented
    assert.equal(wolf.tuningPending, true);
    const bandit = getArchetype(reg, "bandit");
    assert.equal(bandit.stats.hp, null); assert.equal(bandit.tuningPending, true);
    assert.equal(getArchetype(reg, "creature:boar").count, 1);
    assert.equal(getArchetype(reg, "dragon"), null); // honest missing
    assert.deepEqual(buildArchetypeRegistry([]).archetypes, []);
  });
  it("conflicting row stats recorded, first sourced value kept", () => {
    const reg = buildArchetypeRegistry([
      { id: "a", archetype: "wolf", hp: 40 },
      { id: "b", archetype: "wolf", hp: 55 },
    ]);
    const wolf = getArchetype(reg, "wolf");
    assert.equal(wolf.stats.hp, 40);
    assert.deepEqual(wolf.statConflicts, [{ field: "hp", kept: 40, saw: 55 }]);
    assert.match(read("server/lib/concordia-npc-seeder.js"), /archetype/);
    assert.match(read(path.join(U,"Scripts/Aura/ConcordiaFlags.cs")), /\{ CombatArchetypes, false \}/);
    assert.match(read(path.join(ROOT,"server/lib/unity-bridge.js")), /'cf\.combat\.archetypes': false/);
  });
});
