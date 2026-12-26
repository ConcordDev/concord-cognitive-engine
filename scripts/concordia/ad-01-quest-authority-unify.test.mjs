import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { QUEST_PATHS, classifyQuestPaths, routeQuestAction }
  from "../../server/lib/concordia-quest-authority-unify.js";
describe("AD-01 quest authority unification", () => {
  it("every inventoried path really exists in its file", () => {
    for (const p of QUEST_PATHS)
      assert.ok(read(p.file).includes(p.needle),
        `${p.action} needle ${p.needle} missing in ${p.file}`);
    const c = classifyQuestPaths();
    assert.equal(c.legacyCount, 2);
    assert.deepEqual(c.byClass.authority,
      ["report-progress", "record-progress"]);
  });
  it("flag off = legacy unchanged by name; flag on = explicit redirect", () => {
    for (const p of QUEST_PATHS) {
      const off = routeQuestAction(p.action, { flagOn: false });
      assert.deepEqual([off.path, off.redirected], [p.path, false]);
    }
    const on = routeQuestAction("sim-quests", { flagOn: true });
    assert.deepEqual([on.redirected, on.class], [true, "authority"]);
    assert.match(on.from, /sim\/quests/);
    const auth = routeQuestAction("report-progress", { flagOn: true });
    assert.equal(auth.redirected, false);
    assert.equal(routeQuestAction("TEST-bogus").reason, "unknown-quest-action");
  });
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ QuestAuthority, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.quest\.authority': false/);
  });
});
