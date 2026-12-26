import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { sunderingDawnChains }
  from "../../server/lib/concordia-land-chains-sundering-dawn.js";

const loadLand = (dir) => fs.readdirSync(path.join(ROOT, dir))
  .filter((f) => f.endsWith(".json")).sort()
  .flatMap((f) => JSON.parse(read(path.join(dir, f))));

const sundering = loadLand("content/quests/sub-worlds/fantasy");
const dawn = loadLand("content/quests/sub-worlds/superhero");
describe("AD-A19 Sundering + Dawn chains", () => {
  it("real data 9+9; Dawn=superhero canon pinned from meta, not assumed", () => {
    assert.equal(JSON.parse(read("content/world/fantasy/meta.json")).world_name,
      "The Sundering");
    assert.equal(JSON.parse(read("content/world/superhero/meta.json")).world_name,
      "The Superhero City");
    const out = sunderingDawnChains({ sunderingQuests: sundering,
      dawnQuests: dawn });
    assert.equal(out.counts.quests, 18); assert.equal(out.counts.chains, 6);
    assert.equal(out.counts.missingLinks, 0); assert.equal(out.ok, true);
    for (const l of out.lands) assert.deepEqual(l.chainSizes, [3, 3, 3]);
    assert.equal(out.grok.found, false);
  });
  it("unknown completed ids do not inflate completion", () => {
    const out = sunderingDawnChains({ sunderingQuests: sundering,
      dawnQuests: dawn, completedIds: ["not_a_quest", "also_fake"] });
    assert.equal(out.counts.completed, 0);
    assert.ok(out.lands.every((l) => !l.complete));
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ QuestSunderingDawnChains, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.quest\.sunderingDawnChains': false/);
  });
});
