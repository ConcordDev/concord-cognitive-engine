import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { deriveCombatCounts, skillSheetRows }
  from "../../server/lib/concordia-skill-sheet-counts.js";
const ev = (kind, payload) => ({ kind, payload });
const events = [
  ev("combat:hit", { eventId: "1", attackerId: "me", victimId: "n1",
    damage: 10, skillId: "dtu_lattice_arc_v1" }),
  ev("combat:hit", { eventId: "1", attackerId: "me", victimId: "n1",
    damage: 10, skillId: "dtu_lattice_arc_v1" }), // replay
  ev("combat:hit", { eventId: "2", attackerId: "me", victimId: "n1",
    damage: 5 }),
  ev("combat:hit", { eventId: "3", attackerId: "n1", victimId: "me",
    damage: 7 }),
  ev("combat:kill", { eventId: "4", attackerId: "me", victimId: "n1",
    skillId: "dtu_lattice_arc_v1" }),
  ev("npc:attack", { eventId: "5", npcId: "n2", targetId: "me" }),
  ev("chat:message", { text: "hi" }),
];
describe("SY-C38 skill sheet counts", () => {
  it("counts derive from events, replay deduped, unattributed separate", () => {
    const c = deriveCombatCounts(events, { userId: "me" });
    assert.equal(c.totals.hitsDealt, 2);
    assert.equal(c.totals.damageDealt, 15);
    assert.equal(c.totals.hitsTaken, 1);
    assert.equal(c.totals.kills, 1);
    assert.equal(c.totals.npcAttacksFaced, 1);
    assert.equal(c.bySkill.dtu_lattice_arc_v1.hits, 1);
    assert.equal(c.bySkill.dtu_lattice_arc_v1.kills, 1);
    assert.equal(c.unattributed, 1);
    assert.equal(c.source.duplicates, 1);
    assert.equal(c.source.ignored, 1);
  });
  it("empty history is honest zero with source named", () => {
    const c = deriveCombatCounts([], { userId: "me" });
    assert.equal(c.empty, true); assert.match(c.emptyReason, /honest-zero/);
    assert.equal(c.totals.kills, 0);
  });
  it("sheet rows join real skill data; unknown skill named", () => {
    const skills = JSON.parse(read("content/skills.json"));
    const c = deriveCombatCounts(events, { userId: "me" });
    const rows = skillSheetRows(c, skills);
    assert.equal(rows[0].knownSkill, true);
    assert.ok(rows[0].name);
    const fake = skillSheetRows({ bySkill: { nope: { hits: 1, kills: 0,
      damage: 1 } } }, skills);
    assert.equal(fake[0].knownSkill, false); assert.equal(fake[0].name, null);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ CombatSkillSheetCounts, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.combat\.skillSheetCounts': false/);
  });
});
