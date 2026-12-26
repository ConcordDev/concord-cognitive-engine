import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { buildStoryRegistry } from "../../server/lib/concordia-hub-stories.js";
import fs2 from "node:fs";
const all = [];
for (const f of fs2.readdirSync(path.join(ROOT, "content/quests")).filter((f) => f.endsWith(".json"))) {
  const d = JSON.parse(read("content/quests/" + f));
  all.push(...(Array.isArray(d) ? d : d.quests ?? [d]));
}
describe("AD-A16 Hub stories", () => {
  it("registry over real authored quests reconciles", () => {
    const r = buildStoryRegistry(all);
    assert.equal(r.counts.quests, 60);
    assert.equal(r.counts.questsWithWorldField, 0);
    assert.equal(r.counts.brokenLinks, 0);
    assert.equal(r.stories.reduce((n, s) => n + s.questCount, 0), 60);
    assert.ok(r.stories.every((s) =>
      s.hubAttribution === "unattributed-in-authored-data"
      || s.hubAttribution === "authored-tag"));
    assert.match(r.editorAuthoring, /AD-A14/);
    console.log("AD-A16 stories", r.counts.stories, "links", r.counts.links,
      "hubAttributed", r.counts.hubAttributed,
      "largest", r.stories[0].questCount);
  });
  it("broken links named; empty honest; no invented story", () => {
    const r = buildStoryRegistry([{ id: "a", title: "A",
      follow_up_quest_ids: ["ghost"] }]);
    assert.deepEqual(r.brokenLinks, [{ from: "a", to: "ghost" }]);
    assert.equal(buildStoryRegistry([]).honestEmpty, true);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ QuestHubStories, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.quest\.hubStories': false/);
  });
});
