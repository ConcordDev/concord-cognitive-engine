// GB-1767: recentEvaluableCreations filtered shelters with a per-row
// json_extract over ~230k rows/world (up to 17 s a call). Migration
// 532 adds the structure_type column (backfilled) + the
// (type, world_id, created_at DESC) index; the read uses the column;
// buildStructure writes it; _maybeEvaluateCreations is throttled to
// once per window per world. These pins run the real migration and
// the real read against node:sqlite with 5,000 seeded shelters:
// the plan must use the index, the result must be exactly the
// non-shelters newest-first, and the throttle must hold.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { recentEvaluableCreations, RECENT_EVALUABLE_SQL, evaluationDue, EVALUATION_THROTTLE_MS } from "../lib/npc-simulator.js";
import { buildStructure } from "../lib/npc-behaviors.js";
import { up } from "../migrations/532_dtus_structure_type.js";

let DatabaseSync = null;
try { ({ DatabaseSync } = await import("node:sqlite")); } catch { /* leg skipped below */ }

function seededDb() {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE dtus (id TEXT PRIMARY KEY, type TEXT, title TEXT, content TEXT,
    creator_id TEXT, world_id TEXT, created_at INTEGER);
    CREATE INDEX idx_dtus_creator ON dtus(creator_id, type);`);
  const ins = db.prepare(`INSERT INTO dtus (id, type, title, content, creator_id, world_id, created_at)
    VALUES (?, 'concordia_creation', ?, ?, ?, ?, ?)`);
  for (let i = 0; i < 5000; i++) {
    ins.run(`shelter-${i}`, "shelter", JSON.stringify({ structureType: "shelter" }), "npc-1", "w1", 1000 + i);
  }
  ins.run("smith-1", "blacksmith", JSON.stringify({ structureType: "blacksmith" }), "npc-2", "w1", 9000);
  ins.run("player-1", "player build", JSON.stringify({ note: "no structureType" }), "user-1", "w1", 9500);
  ins.run("player-2", "player build 2", "{}", "user-1", "w1", 8000);
  ins.run("other-world", "blacksmith", JSON.stringify({ structureType: "blacksmith" }), "npc-3", "w2", 9900);
  return db;
}

describe("GB-1767: indexed evaluable-creations read", () => {
  it("migration 532 backfills structure_type and the read returns only non-shelters, newest first", (t) => {
    if (!DatabaseSync) return t.skip("node:sqlite unavailable in this runtime");
    const db = seededDb();
    up(db);
    const rows = recentEvaluableCreations(db, "w1");
    assert.deepEqual(rows.map((r) => r.id), ["player-1", "smith-1", "player-2"]);
  });

  it("the read's query plan uses idx_dtus_type_world_created", (t) => {
    if (!DatabaseSync) return t.skip("node:sqlite unavailable in this runtime");
    const db = seededDb();
    up(db);
    const plan = db.prepare(`EXPLAIN QUERY PLAN ${RECENT_EVALUABLE_SQL}`).all("w1", 5);
    const text = plan.map((p) => p.detail).join(" | ");
    assert.match(text, /idx_dtus_type_world_created/);
    assert.ok(!RECENT_EVALUABLE_SQL.includes("json_extract"), "no per-row json_extract remains");
  });

  it("buildStructure no longer writes shelters, so none reach the read", async (t) => {
    if (!DatabaseSync) return t.skip("node:sqlite unavailable in this runtime");
    const db = seededDb();
    up(db);
    await buildStructure(
      { id: "npc-9", npcType: "generic", worldId: "w1", state: { buildProgress: 0.9 } },
      "shelter", { x: 1, y: 2 }, db,
    );
    const row = db.prepare(`SELECT structure_type FROM dtus WHERE creator_id = 'npc-9'`).get();
    assert.equal(row, undefined, "shelters are no longer saved as DTUs");
    assert.ok(!recentEvaluableCreations(db, "w1").some((r) => r.creator_id === "npc-9"));
  });

  it("evaluation is throttled to once per window per world", () => {
    assert.equal(evaluationDue("w-throttle", 0), true);
    assert.equal(evaluationDue("w-throttle", 1000), false);
    assert.equal(evaluationDue("w-throttle", EVALUATION_THROTTLE_MS), true);
    assert.equal(evaluationDue("w-other", 1000), true, "worlds throttle independently");
  });
});
