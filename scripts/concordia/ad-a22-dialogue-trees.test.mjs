import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { compileDialogueTrees }
  from "../../server/lib/concordia-dialogue-trees.js";
import fs2 from "node:fs";
const all = [];
for (const f of fs2.readdirSync(path.join(ROOT, "content/quests")).filter((f) => f.endsWith(".json"))) {
  const d = JSON.parse(read("content/quests/" + f));
  all.push(...(Array.isArray(d) ? d : d.quests ?? [d]));
}
describe("AD-A22 dialogue trees", () => {
  it("real authored trees compile; counts reconcile", () => {
    const r = compileDialogueTrees(all);
    assert.equal(r.counts.quests, 60);
    assert.equal(r.counts.moralQuests, 9);
    assert.equal(r.counts.brokenLinks, 0);
    assert.equal(r.duplicates.length, 0);
    assert.equal(r.cycles.length, 0);
    assert.equal(r.valid, true);
    assert.match(r.cp03, /NOT FOUND/);
    console.log("AD-A22 nodes", r.counts.nodes, "edges", r.counts.edges,
      "branchOptions", r.counts.branchOptions, "clues", r.counts.clues,
      "orphanOptions", r.orphanOptions.length);
  });
  it("broken links, duplicates, cycles named in TEST fixture", () => {
    const r = compileDialogueTrees([
      { id: "a", follow_up_quest_ids: ["b", "ghost"],
        moral_branch: { options: [{ id: "empty_opt" }] },
        breadcrumbs: [{ id: "bc1", content: "TEST", unlocks_after: "nope" }],
        objectives: [] },
      { id: "b", follow_up_quest_ids: ["a"] },
      { id: "a" }]);
    assert.equal(r.valid, false);
    assert.ok(r.brokenLinks.some((l) => l.to === "ghost"));
    assert.ok(r.brokenLinks.some((l) => l.kind === "unlocks_after"));
    assert.deepEqual(r.duplicates, ["a"]);
    assert.equal(r.orphanOptions.length, 1);
    assert.ok(r.cycles.length >= 1);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ QuestDialogueTrees, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.quest\.dialogueTrees': false/);
  });
});
