import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { buildSkillSheet } from "../../server/lib/concordia-skill-sheet.js";
import { expForLevel } from "../../server/lib/concordia-progression-slot.js";
const skills = [{ id: "blade", name: "Blade" }, { id: "arc", name: "Arc" }];
describe("AD-A31 skill sheet", () => {
  it("level from real exp curve; counts from events only", () => {
    const sheet = buildSkillSheet({ skillRows: skills,
      expBySkill: { blade: expForLevel(4), ghost: 500 },
      userId: "TEST-user",
      combatEvents: [
        { kind: "combat:hit", payload: { eventId: "e1",
          attackerId: "TEST-user", victimId: "npc", damage: 12,
          skillId: "blade" } },
        { kind: "combat:hit", payload: { eventId: "e1",
          attackerId: "TEST-user", victimId: "npc", damage: 12,
          skillId: "blade" } },
        { kind: "combat:kill", payload: { eventId: "e2",
          attackerId: "TEST-user", victimId: "npc", skillId: "blade" } },
        { kind: "combat:hit", payload: { eventId: "e3",
          attackerId: "TEST-user", victimId: "npc", damage: 5,
          skillId: "not-a-skill" } }] });
    const blade = sheet.rows.find((r) => r.skillId === "blade");
    assert.equal(blade.level, 4);
    assert.equal(blade.combat.hits, 1); // replay deduped by SY-C38
    assert.equal(blade.combat.kills, 1);
    assert.deepEqual(sheet.orphanExp, ["ghost"]);
    assert.deepEqual(sheet.unknownCountSkills, ["not-a-skill"]);
    assert.match(sheet.lookProof, /proof-blocked-editor/);
  });
  it("honest empty sheet", () => {
    const sheet = buildSkillSheet({});
    assert.equal(sheet.empty, true);
    assert.equal(sheet.rows.length, 0);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ PlaySkillSheet, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.play\.skillSheet': false/);
  });
});
