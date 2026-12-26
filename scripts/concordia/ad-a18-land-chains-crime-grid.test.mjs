import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { crimeGridChains }
  from "../../server/lib/concordia-land-chains-crime-grid.js";

const loadLand = (dir) => fs.readdirSync(path.join(ROOT, dir))
  .filter((f) => f.endsWith(".json")).sort()
  .flatMap((f) => JSON.parse(read(path.join(dir, f))));

const crime = loadLand("content/quests/sub-worlds/crime");
const grid = loadLand("content/quests/sub-worlds/cyber");
describe("AD-A18 Crime + Grid chains", () => {
  it("real data 9+9, 3x3 chains, Grid is cyber meta, no missing links", () => {
    const meta = JSON.parse(read("content/world/cyber/meta.json"));
    assert.equal(meta.world_name, "The Grid");
    const out = crimeGridChains({ crimeQuests: crime, gridQuests: grid });
    assert.equal(out.counts.quests, 18); assert.equal(out.counts.chains, 6);
    assert.equal(out.counts.missingLinks, 0); assert.equal(out.ok, true);
    for (const l of out.lands) assert.deepEqual(l.chainSizes, [3, 3, 3]);
    assert.equal(out.grok.found, false);
  });
  it("full completion of authored set is server-derived; partial is not complete", () => {
    const all = [...crime, ...grid].map((q) => q.id);
    const out = crimeGridChains({ crimeQuests: crime, gridQuests: grid,
      completedIds: all });
    assert.equal(out.counts.completed, 18);
    assert.ok(out.lands.every((l) => l.complete && l.nextAvailable.length === 0));
    const part = crimeGridChains({ crimeQuests: crime, gridQuests: grid,
      completedIds: all.slice(0, 1) });
    assert.ok(part.lands.every((l) => !l.complete));
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ QuestCrimeGridChains, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.quest\.crimeGridChains': false/);
  });
});
