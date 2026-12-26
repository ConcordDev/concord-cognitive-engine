import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { importGrokQuests, classifyAuthoredQuests, validateQuestRow }
  from "../../server/lib/concordia-grok-quest-import.js";
import { readdirSync } from "node:fs";
function questFiles(dir, prefix = "content/quests") {
  const out = [];
  for (const e of readdirSync(path.join(ROOT, dir),
      { withFileTypes: true })) {
    const rel = `${prefix}/${e.name}`;
    if (e.isDirectory()) out.push(...questFiles(rel, rel));
    else if (e.name.endsWith(".json"))
      out.push({ path: rel, quests: JSON.parse(read(rel)) });
  }
  return out;
}
describe("CP-04 Grok side quests -> quest content", () => {
  it("authored tree classified: 36 files / 123 quests, all valid, no dup ids", () => {
    const files = questFiles("content/quests");
    const out = classifyAuthoredQuests(files);
    assert.equal(out.counts.files, 36);
    assert.equal(out.counts.quests, 123);
    assert.equal(out.counts.invalid, 0,
      "every authored quest passes the importer schema");
    assert.deepEqual(out.duplicates, []);
    assert.equal(Object.values(out.bySource)
      .reduce((a, b) => a + b, 0), 123);
    assert.ok(out.bySource["sub-world:sovereign-ruins"] > 0);
    assert.ok(out.bySource["sub-world:fantasy"] > 0);
  });
  it("CP-03 absent: import honest-empty; validator rejects bad TEST rows, accepts good", () => {
    const empty = importGrokQuests(null);
    assert.equal(empty.honestEmpty, true);
    assert.match(empty.note, /NOT FOUND/);
    assert.equal(importGrokQuests([]).counts.imported, 0);
    const good = { id: "TEST_q1", title: "TEST",
      objectives: [{ id: "o1", type: "talk_to" }] };
    assert.equal(validateQuestRow(good).ok, true);
    const out = importGrokQuests([good, good,
      { id: "TEST_q2", title: "TEST",
        objectives: [{ id: "o", type: "TEST_bogus" }] },
      { title: "no id", objectives: [] }],
      { sourceLabel: "TEST" });
    assert.equal(out.counts.imported, 1);
    assert.equal(out.counts.rejected, 3);
    assert.match(out.rejected[0].problems.join(" "), /duplicate/);
    assert.match(out.rejected[1].problems.join(" "), /unknown objective/);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ ContentGrokQuestImport, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.content\.grokQuestImport': false/);
  });
});
