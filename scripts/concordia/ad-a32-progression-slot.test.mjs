import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { progressionSlot, progressionSlots, expForLevel }
  from "../../server/lib/concordia-progression-slot.js";
import { computeLevelFromExperience }
  from "../../server/lib/skill-progression.js";
const skills = JSON.parse(read("content/skills.json"));
describe("AD-A32 progression slot", () => {
  it("level derives from real curve, exp-to-next inverts it", () => {
    const row = skills[0];
    const s = progressionSlot(row, { totalExp: 162 }).slot;
    assert.equal(s.levelFloat, computeLevelFromExperience(162));
    assert.equal(s.level, 10); // curve doc: novice L10 ~= 162 XP
    assert.ok(Math.abs(expForLevel(10) - 162) < 1e-9);
    assert.ok(s.expToNextLevel > 0);
    assert.ok(s.progressToNext >= 0 && s.progressToNext < 1);
    assert.equal(progressionSlot(row, { totalExp: 0 }).slot.level, 1);
  });
  it("unknown skill refused; orphan exp named not slotted", () => {
    assert.equal(progressionSlot(null, {}).ok, false);
    assert.equal(progressionSlot(skills[0], { totalExp: -5 }).ok, false);
    const r = progressionSlots(skills,
      { [skills[0].id]: 50, invented_skill: 999 });
    assert.equal(r.slots.length, skills.length);
    assert.deepEqual(r.orphanExp, ["invented_skill"]);
    assert.equal(progressionSlots([], {}).empty, true);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ PlayProgressionSlot, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.play\.progressionSlot': false/);
  });
});
