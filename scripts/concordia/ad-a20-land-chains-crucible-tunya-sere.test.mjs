import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { crucibleTunyaSereChains }
  from "../../server/lib/concordia-land-chains-crucible-tunya-sere.js";

const loadLand = (dir) => fs.readdirSync(path.join(ROOT, dir))
  .filter((f) => f.endsWith(".json")).sort()
  .flatMap((f) => JSON.parse(read(path.join(dir, f))));

const crucible = loadLand("content/quests/sub-worlds/lattice-crucible");
const tunya = loadLand("content/world/tunya/quests");
const sere = JSON.parse(read("content/world/sere/quests/main-arc.json"));
describe("AD-A20 Crucible + Tunya + Sere chains", () => {
  it("real counts reconcile: 9 + 8 + 4 = 21, no missing links", () => {
    const out = crucibleTunyaSereChains({ crucibleQuests: crucible,
      tunyaQuests: tunya, sereQuests: sere });
    assert.equal(out.counts.quests, 21);
    assert.equal(out.counts.missingLinks, 0); assert.equal(out.ok, true);
    const by = Object.fromEntries(out.lands.map((l) => [l.landId, l]));
    assert.deepEqual(by["lattice-crucible"].chainSizes, [3, 3, 3]);
    assert.deepEqual(by.tunya.chainSizes, [4, 2, 2]);
    assert.deepEqual(by.sere.chainSizes, [4]);
    assert.equal(out.bridge.authored, false);
    assert.match(out.bridge.missingLink, /unauthored/);
    assert.equal(out.grok.found, false);
  });
  it("Tunya cross-chain gate: vessine finale waits on arks finale too", () => {
    const ids = tunya.map((q) => q.id)
      .filter((id) => id !== "tunya_arks_of_memory_2_curated_vault"
        && id !== "tunya_vessine_origin_2_chart_match");
    const out = crucibleTunyaSereChains({ crucibleQuests: crucible,
      tunyaQuests: tunya, sereQuests: sere, completedIds: ids });
    const t = out.lands.find((l) => l.landId === "tunya");
    assert.ok(t.nextAvailable.includes("tunya_arks_of_memory_2_curated_vault"));
    assert.ok(!t.nextAvailable.includes("tunya_vessine_origin_2_chart_match"));
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ QuestCrucibleTunyaSereChains, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.quest\.crucibleTunyaSereChains': false/);
  });
});
