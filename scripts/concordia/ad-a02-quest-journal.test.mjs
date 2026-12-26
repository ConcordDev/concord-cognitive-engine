import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createRequire } from "node:module";
const Database = createRequire(new URL("../../server/package.json", import.meta.url))("better-sqlite3");
import { getJournal, journalLines }
  from "../../server/lib/concordia-quest-journal.js";
function testDb() {
  const db = new Database(":memory:"); // TEST db, migration-068 shapes
  db.exec(`CREATE TABLE player_quests (id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
      quest_id TEXT NOT NULL, world_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active', completed_at INTEGER,
      rewarded_at INTEGER, accepted_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(user_id, world_id, quest_id));
    CREATE TABLE quest_objectives (id TEXT PRIMARY KEY, quest_id TEXT NOT NULL,
      type TEXT NOT NULL, target TEXT NOT NULL, required_count INTEGER DEFAULT 1,
      description TEXT, order_index INTEGER DEFAULT 0);
    CREATE TABLE player_quest_progress (id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
      world_id TEXT NOT NULL, quest_id TEXT NOT NULL, objective_id TEXT NOT NULL,
      current_count INTEGER DEFAULT 0, completed_at INTEGER,
      UNIQUE(user_id, world_id, quest_id, objective_id));
    CREATE TABLE world_quests (id TEXT PRIMARY KEY, world_id TEXT,
      giver_npc_id TEXT, title TEXT, description TEXT,
      objectives_json TEXT, reward_json TEXT, status TEXT);`);
  db.prepare(`INSERT INTO world_quests (id, world_id, giver_npc_id, title, description)
    VALUES ('TEST-q1', 'TEST-world', 'TEST-npc', 'TEST Quest', 'TEST desc')`).run();
  db.prepare(`INSERT INTO player_quests (id, user_id, quest_id, world_id, status)
    VALUES ('TEST-pq1', 'TEST-user', 'TEST-q1', 'TEST-world', 'active'),
           ('TEST-pq2', 'TEST-user', 'TEST-q2', 'TEST-world', 'completed')`).run();
  db.prepare(`INSERT INTO quest_objectives (id, quest_id, type, target,
      required_count, description, order_index)
    VALUES ('TEST-o1', 'TEST-q1', 'reach_location', 'TEST-place', 1, 'Reach TEST place', 0),
           ('TEST-o2', 'TEST-q1', 'gather', 'herb', 3, NULL, 1)`).run();
  db.prepare(`INSERT INTO player_quest_progress
      (id, user_id, world_id, quest_id, objective_id, current_count, completed_at)
    VALUES ('TEST-pr1', 'TEST-user', 'TEST-world', 'TEST-q1', 'TEST-o1', 1, 123),
           ('TEST-pr2', 'TEST-user', 'TEST-world', 'TEST-q1', 'TEST-o2', 2, NULL)`).run();
  return db;
}
describe("AD-A02 journal", () => {
  it("journal from real server quest tables, exact progress", () => {
    assert.match(read("server/migrations/068_quest_state_machine.js"),
      /player_quest_progress/);
    const db = testDb();
    const j = getJournal(db, "TEST-user", "TEST-world");
    assert.equal(j.ok, true);
    assert.equal(j.active.length, 1); assert.equal(j.completed.length, 1);
    const e = j.active[0];
    assert.deepEqual([e.title, e.titleMissing, e.giverNpcId],
      ["TEST Quest", false, "TEST-npc"]);
    assert.deepEqual(e.objectives.map((o) => [o.current, o.required, o.done]),
      [[1, 1, true], [2, 3, false]]);
    assert.deepEqual(journalLines(e),
      ["TEST Quest", "[x] Reach TEST place 1/1", "[ ] gather herb 2/3"]);
    db.close();
  });
  it("missing title/objectives named, never invented; honest empty", () => {
    const db = testDb();
    const j = getJournal(db, "TEST-user", "TEST-world");
    const done = j.completed[0];
    assert.deepEqual([done.title, done.titleMissing, done.objectivesKnown],
      ["TEST-q2", true, false]);
    assert.ok(journalLines(done).includes("(no objectives recorded)"));
    assert.equal(getJournal(db, "TEST-nobody", "TEST-world").empty, true);
    assert.equal(getJournal(db, null, "TEST-world").ok, false);
    db.close();
    assert.match(read("server/lib/concordia-quest-journal.js"), /GATE-1/);
  });
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ QuestJournal, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.quest\.journal': false/);
  });
});
