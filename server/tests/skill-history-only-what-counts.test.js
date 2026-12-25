// An NPC's routine practice raises its skill but writes no history row (PR-A4).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { runMigrations } from "../migrate.js";
import { awardExperience } from "../lib/skill-progression.js";
import { practiceSkill } from "../lib/npc-behaviors.js";

const db = new Database(":memory:");
let n = 0;
const skill = () => {
  const id = `sk_${++n}`;
  db.prepare("INSERT INTO dtus (id, type, title, creator_id, skill_level, created_at) VALUES (?, 'skill', 'Smithing', 'npc_1', 1, unixepoch())").run(id);
  return db.prepare("SELECT * FROM dtus WHERE id = ?").get(id);
};
const rows = (id) => db.prepare("SELECT user_id, npc_id, meaningful, experience_gained FROM skill_experience_events WHERE skill_dtu_id = ?").all(id);
const level = (id) => db.prepare("SELECT skill_level, practice_count FROM dtus WHERE id = ?").get(id);

before(async () => { await runMigrations(db); db.pragma("foreign_keys = OFF"); });

test("routine NPC practice adds no row, and still raises the skill", async () => {
  const s = skill();
  const npc = { id: "npc_1", worldId: "tunya", state: {} };
  for (let i = 0; i < 5; i++) await practiceSkill(npc, s.id, db);
  assert.deepEqual(rows(s.id), []);
  assert.equal(level(s.id).practice_count, 5);
  assert.ok(level(s.id).skill_level > 1);
});

test("a meaningful NPC event adds one row", async () => {
  const s = skill();
  const r = await awardExperience(s, "practice", { npcId: "npc_1", worldId: "tunya", changedWorldState: true }, db);
  assert.deepEqual(rows(s.id), [{ user_id: null, npc_id: "npc_1", meaningful: 1, experience_gained: r.awarded }]);
});

test("a person's practice is always recorded, meaningful or not", async () => {
  const s = skill();
  const r = await awardExperience(s, "practice", { userId: "u1", worldId: "tunya" }, db);
  assert.deepEqual(rows(s.id), [{ user_id: "u1", npc_id: null, meaningful: 0, experience_gained: r.awarded }]);
});
