// The same emergent skill is stored once (PR-A5).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";
import { ensureSkillsTable, createSkill, evolveSkill, getSkill } from "../lib/emergent-skills.js";
import { generateHybrid, recordEncounter, ensureCrossbreedingTables } from "../lib/creature-crossbreeding.js";

const db = new Database(":memory:");
const count = (origin) => db.prepare("SELECT COUNT(*) n FROM emergent_skills WHERE origin = ?").get(origin).n;
const ember = (over = {}) => ({
  name: "ember", verb: "burn", origin: "npc_a",
  effects: [{ kind: "damage", params: { amount: 8 } }], ...over,
});

before(async () => { await runMigrations(db); db.pragma("foreign_keys = OFF"); ensureSkillsTable(db); });

test("the same skill five times is one row, and always the same skill", () => {
  const ids = Array.from({ length: 5 }, (_, i) => createSkill(db, ember({ gameplayEvent: `time ${i}` })).skill.id);
  assert.equal(count("npc_a"), 1);
  assert.equal(new Set(ids).size, 1);
  assert.equal(getSkill(ids[0]).name, "ember");
});

test("a skill that differs in any way that matters is kept separately", () => {
  const origin = "npc_b";
  const made = [
    ember({ origin }),
    ember({ origin, name: "cinder" }),
    ember({ origin, verb: "scorch" }),
    ember({ origin, effects: [{ kind: "damage", params: { amount: 9 } }] }),
    ember({ origin, costs: { stamina: 5 } }),
    ember({ origin, parentId: "someone" }),
  ].map((s) => createSkill(db, s).skill.id);
  assert.equal(new Set(made).size, 6);
  assert.equal(count(origin), 6);
  assert.notEqual(createSkill(db, ember({ origin: "npc_c" })).skill.id, made[0]);
});

test("evolving still makes a new skill the first time", () => {
  const parent = createSkill(db, ember({ origin: "npc_d" })).skill;
  const stronger = (s) => ({ ...s, effects: [{ kind: "damage", params: { amount: 20 } }] });
  const a = evolveSkill(db, parent.id, stronger).skill;
  const b = evolveSkill(db, parent.id, stronger).skill;
  assert.notEqual(a.id, parent.id);
  assert.equal(a.provenance.parentId, parent.id);
  assert.equal(b.id, a.id);
});

test("breeding the same two creatures again and again adds their two skills once", () => {
  ensureCrossbreedingTables(db);
  const wolf = { id: "wolf", topology: "quadruped", massKg: 80, heightM: 1.4, worldId: "fantasy", skillIds: [], abilitySeeds: [{ effects: [{ kind: "damage", params: { amount: 8 } }] }] };
  const hound = { ...wolf, id: "hound", massKg: 70, abilitySeeds: [{ effects: [{ kind: "damage", params: { amount: 6 } }] }] };
  for (let i = 0; i < 25; i++) recordEncounter(db, { aId: wolf.id, bId: hound.id, worldA: "fantasy", worldB: "fantasy" });
  for (let i = 0; i < 10; i++) {
    const r = generateHybrid(db, { a: wolf, b: hound });
    assert.equal(r.ok, true);
    assert.equal(r.hybrid.skillIds.filter((id) => getSkill(id)).length, 2);
  }
  assert.equal(count("crossbreed"), 1);
  assert.equal(count("fusion"), 1);
});
