import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { validateArcChain, mainArcState }
  from "../../server/lib/concordia-main-arc.js";
const hub = JSON.parse(read("content/quests/main-arc.json"));
const sere = JSON.parse(read(
  "content/world/sere/quests/main-arc.json"));
// CP-02 canon quest set: 41 quest files under Canon/*/quests.
const canonRoot = path.join(ROOT,
  "apps/concordia-living-world/unity-client/Assets/Concordia/Resources/Concordia/Canon");
const questFiles = [], knownIds = [];
for (const land of fs.readdirSync(canonRoot)) {
  const qdir = path.join(canonRoot, land, "quests");
  if (!fs.existsSync(qdir)) continue;
  for (const f of fs.readdirSync(qdir)) {
    if (!f.endsWith(".json")) continue;
    questFiles.push(`${land}/${f}`);
    const rows = JSON.parse(fs.readFileSync(path.join(qdir, f), "utf8"));
    for (const q of Array.isArray(rows) ? rows : [rows])
      if (q?.id) knownIds.push(q.id);
  }
}
describe("AD-06 main arc completion (incl. Sere)", () => {
  it("real chains validate: hub 7 + Sere 4, CP-02 canon 41 files, entry gate known", () => {
    assert.equal(questFiles.length, 41);
    assert.equal(hub.length, 7); assert.equal(sere.length, 4);
    const out = mainArcState({ hubQuests: hub, sereQuests: sere,
      knownQuestIds: knownIds });
    assert.equal(out.hub.validation.ok, true);
    assert.equal(out.sere.validation.ok, true);
    assert.deepEqual(out.hub.validation.entries,
      ["cracks_in_the_compact"]);
    assert.deepEqual(out.hub.validation.terminals, ["a_new_compact"]);
    assert.deepEqual(out.hub.validation.externalGates.map((g) => g.gate),
      ["the_choice"]);
    assert.ok(knownIds.includes("the_choice"));
    assert.deepEqual(out.sere.validation.entries,
      ["sere_arc_1_the_ferrymans_hint"]);
    assert.deepEqual(out.sere.validation.terminals,
      ["sere_arc_4_heal_the_pact"]);
    assert.equal(out.bridge.authored, false);
    assert.match(out.bridge.missingLink, /bridge unauthored/);
    assert.equal(out.authoredContentComplete, false);
    assert.deepEqual(out.counts, { totalQuests: 11, completed: 0 });
    // Entry needs the_choice done first: nothing available cold.
    assert.deepEqual(out.hub.nextAvailable, []);
    assert.deepEqual(out.sere.nextAvailable,
      ["sere_arc_1_the_ferrymans_hint"]);
  });
  it("completion state advances server-side; full authored set completes, bridge still named", () => {
    const step = mainArcState({ hubQuests: hub, sereQuests: sere,
      knownQuestIds: knownIds, completedIds: ["the_choice"] });
    assert.deepEqual(step.hub.nextAvailable, ["cracks_in_the_compact"]);
    const all = [...hub.map((q) => q.id), ...sere.map((q) => q.id)];
    const done = mainArcState({ hubQuests: hub, sereQuests: sere,
      knownQuestIds: knownIds, completedIds: all });
    assert.equal(done.hub.complete, true);
    assert.equal(done.sere.complete, true);
    assert.equal(done.authoredContentComplete, true);
    assert.match(done.bridge.missingLink, /none invented/);
    const broken = validateArcChain(
      [{ id: "TEST_a", prerequisites: ["TEST_missing"] }], {});
    assert.equal(broken.ok, false);
    assert.equal(broken.missingLinks[0].missing, "TEST_missing");
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ QuestMainArc, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.quest\.mainArc': false/);
  });
});
