import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createRequire } from "node:module";
const Database = createRequire(new URL("../../server/package.json", import.meta.url))("better-sqlite3");
import { createQuestSync, QUEST_REPORT_EVENT }
  from "../../server/lib/concordia-quest-sync.js";
import { resetQuestReportForTest } from "../../server/lib/quests/quest-report.js";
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
    CREATE TABLE player_inventory (id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
      item_type TEXT NOT NULL DEFAULT 'material', item_id TEXT NOT NULL,
      item_name TEXT NOT NULL DEFAULT '', quantity INTEGER NOT NULL DEFAULT 1,
      quality INTEGER NOT NULL DEFAULT 50,
      acquired_at INTEGER NOT NULL DEFAULT (unixepoch()));`);
  db.prepare(`INSERT INTO player_quests (id, user_id, quest_id, world_id, status)
    VALUES ('TEST-pq', 'TEST-user', 'TEST-q1', 'TEST-world', 'active')`).run();
  db.prepare(`INSERT INTO quest_objectives (id, quest_id, type, target, required_count)
    VALUES ('TEST-o1', 'TEST-q1', 'reach_location', 'TEST-place', 2),
           ('TEST-o2', 'TEST-q1', 'kill', 'TEST-foe', 1)`).run();
  return db;
}
describe("AD-A05 server quest sync (quest:report)", () => {
  it("idempotent reportId: replay returns ack, progress counts once", () => {
    resetQuestReportForTest();
    const db = testDb();
    const sync = createQuestSync();
    const args = { userId: "TEST-user", worldId: "TEST-world",
      questId: "TEST-q1", type: "reach_location", target: "TEST-place",
      reportId: "TEST-r1", now: 100000 };
    const ack = sync.report(db, args);
    assert.deepEqual([ack.ok, ack.current, ack.autosaveTrigger],
      [true, 1, "quest-step"]);
    const replay = sync.report(db, { ...args, now: 200000 });
    assert.deepEqual([replay.ok, replay.current, replay.already,
      replay.autosaveTrigger], [true, 1, true, null]);
    const second = sync.report(db, { ...args, reportId: "TEST-r2", now: 300000 });
    assert.deepEqual([second.current, second.objectiveComplete], [2, true]);
    db.close();
  });
  it("server-recorded types still refused; no autosave on refusal", () => {
    resetQuestReportForTest();
    const db = testDb();
    const sync = createQuestSync();
    const ack = sync.report(db, { userId: "TEST-user", worldId: "TEST-world",
      questId: "TEST-q1", type: "kill", target: "TEST-foe",
      reportId: "TEST-r3", now: 100000 });
    assert.deepEqual([ack.ok, ack.error, ack.autosaveTrigger],
      [false, "type_recorded_by_server", null]);
    assert.equal(QUEST_REPORT_EVENT, "quest:report");
    assert.match(read("server/lib/quests/quest-report.js"), /CLIENT_REPORTED_TYPES/);
    db.close();
  });
  it("P0-25 call site wired in C# QuestSync, flag-gated both layers", () => {
    const cs = read(path.join(U, "Scripts/Aura/QuestSync.cs"));
    assert.match(cs, /Autosave\.NotifyQuestStep/);
    assert.match(cs, /QuestSyncFlag|cf\.quest\.sync/);
    assert.match(read(path.join(U, "Scripts/Aura/Autosave.cs")),
      /QuestSync \(AD-A05\)/);
  });
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ QuestSync, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.quest\.sync': false/);
  });
});
