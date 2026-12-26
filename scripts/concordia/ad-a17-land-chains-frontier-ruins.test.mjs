import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { frontierRuinsChains, landChainState }
  from "../../server/lib/concordia-land-chains-frontier-ruins.js";

const loadLand = (dir) => fs.readdirSync(path.join(ROOT, dir))
  .filter((f) => f.endsWith(".json")).sort()
  .flatMap((f) => JSON.parse(read(path.join(dir, f))));

const frontier = loadLand("content/quests/sub-worlds/concord-link-frontier");
const ruins = loadLand("content/quests/sub-worlds/sovereign-ruins");
describe("AD-A17 Frontier + Ruins chains", () => {
  it("real authored data: 9+9 quests, 3 chains of 3 per land, no missing links", () => {
    const out = frontierRuinsChains({ frontierQuests: frontier,
      ruinsQuests: ruins });
    assert.equal(out.counts.quests, 18);
    assert.equal(out.counts.chains, 6);
    assert.equal(out.counts.missingLinks, 0);
    assert.equal(out.ok, true);
    for (const l of out.lands) {
      assert.equal(l.total, 9); assert.deepEqual(l.chainSizes, [3, 3, 3]);
      assert.equal(l.entries.length, 3); assert.equal(l.terminals.length, 3);
      assert.equal(l.nextAvailable.length, 3);
    }
    assert.equal(out.grok.found, false);
    assert.match(out.editor, /AD-A15/);
  });
  it("server completion state: completing an entry unlocks its follow-up only", () => {
    const entry = frontierRuinsChains({ frontierQuests: frontier,
      ruinsQuests: ruins }).lands[0].entries[0];
    const out = frontierRuinsChains({ frontierQuests: frontier,
      ruinsQuests: ruins, completedIds: [entry] });
    assert.equal(out.counts.completed, 1);
    assert.ok(!out.lands[0].nextAvailable.includes(entry));
    assert.equal(out.lands[0].nextAvailable.length, 3);
    assert.equal(out.lands[0].complete, false);
  });
  it("missing link named, never invented; empty input honest-empty", () => {
    const out = landChainState({ lands: [{ landId: "x", quests: [
      { id: "a", prerequisites: ["ghost_quest"] }] }] });
    assert.equal(out.ok, false);
    assert.deepEqual(out.lands[0].missingLinks,
      [{ quest: "a", missing: "ghost_quest", kind: "prerequisite" }]);
    const empty = landChainState({});
    assert.equal(empty.counts.quests, 0); assert.equal(empty.grok.found, false);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ QuestFrontierRuinsChains, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.quest\.frontierRuinsChains': false/);
  });
});
