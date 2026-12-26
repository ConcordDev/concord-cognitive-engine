import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { compileCompanionRegistry, companionMarker }
  from "../../server/lib/concordia-companions-content.js";
function loadWorld(file) {
  const dir = path.join(ROOT, "content/world");
  const rows = [];
  for (const land of fs.readdirSync(dir).sort()) {
    const p = path.join(dir, land, file);
    if (fs.existsSync(p)) rows.push(...JSON.parse(read(p)));
  }
  return rows;
}
describe("CP-11 companions content", () => {
  it("real census: 137 NPCs, 32 creatures, 0 markers, honest-empty", () => {
    const npcs = loadWorld("npcs.json");
    const creatures = loadWorld("creatures.json");
    const quests = fs.readdirSync(path.join(ROOT, "content/quests"))
      .filter((f) => f.endsWith(".json"))
      .flatMap((f) => JSON.parse(read(path.join("content/quests", f))));
    const r = compileCompanionRegistry({ npcs, creatures, quests });
    assert.equal(r.census.npcRows, 137);
    assert.equal(r.census.creatureRows, 32);
    assert.equal(r.census.questRows, 60);
    assert.equal(r.counts.companions, 0);
    assert.equal(r.honestEmpty, true);
    assert.match(r.cp03, /NOT FOUND/);
    assert.ok(r.census.archetypes.warrior > 0);
  });
  it("TEST marked rows compile; unmarked archetype never promoted", () => {
    const r = compileCompanionRegistry({
      npcs: [{ id: "TEST-companion", name: "TEST", world_id: "test",
        companion: true, quest_hooks: ["q1", "missing"] },
        { id: "plain-warrior", archetype: "warrior" }],
      creatures: [{ id: "TEST-pet", recruitable: true }],
      quests: [{ id: "q1" }] });
    assert.deepEqual(r.companions.map((c) => c.id),
      ["TEST-companion", "TEST-pet"]);
    assert.deepEqual(
      r.companions[0].dialogue.hooksResolvingToQuests, ["q1"]);
    assert.equal(companionMarker({ companion: "yes" }), null);
    assert.equal(companionMarker(null), null);
  });
  it("empty input is honest-empty, duplicates named", () => {
    assert.equal(compileCompanionRegistry().honestEmpty, true);
    const r = compileCompanionRegistry({ npcs: [
      { id: "x", companion_role: "scout" },
      { id: "x", companion: true }] });
    assert.deepEqual(r.duplicates, ["x"]);
    assert.equal(r.companions[0].role, "scout");
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ ContentCompanionsContent, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.content\.companionsContent': false/);
  });
});
