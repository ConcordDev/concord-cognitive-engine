// GB-1767 item 3 — migration 536 (covering initiated-at index). The
// relationship-graph query (`ORDER BY initiated_at DESC LIMIT ?`, no WHERE)
// had no index on initiated_at alone, so it full-scanned + sorted the
// whole emergent_communications table. Migration 536 adds a covering
// index (initiated_at first, then every selected column) so the query is
// answered from the index alone. This migration ships ALONE per the
// GB-1767 routing constraints. Uses a seeded in-memory DB.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up, down } from "../../migrations/536_comm_initiated_at_covering.js";

const GRAPH_SQL = `SELECT from_emergent_id, to_emergent_id, intent, status, initiated_at
  FROM emergent_communications ORDER BY initiated_at DESC LIMIT ?`;

function makeDb() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE emergent_communications (
      id TEXT PRIMARY KEY, from_emergent_id TEXT NOT NULL,
      to_emergent_id TEXT NOT NULL, intent TEXT NOT NULL, context TEXT,
      response TEXT, initiated_at INTEGER NOT NULL, completed_at INTEGER,
      status TEXT NOT NULL DEFAULT 'pending');
    CREATE INDEX idx_comm_from ON emergent_communications(from_emergent_id);
  `);
  const now = Date.now();
  const ins = db.prepare(
    "INSERT INTO emergent_communications (id, from_emergent_id, to_emergent_id, intent, initiated_at, status) VALUES (?, ?, ?, 'greet', ?, 'completed')"
  );
  for (let i = 0; i < 20; i++) ins.run(`c${i}`, "a", "b", now - i * 1000);
  return db;
}

function planUsesCoveringIndex(db) {
  const rows = db.prepare(`EXPLAIN QUERY PLAN ${GRAPH_SQL}`).all(600);
  const text = rows.map((r) => r.detail).join(" | ");
  return { text, uses: text.includes("idx_comm_initiated_at_covering") };
}

describe("GB-1767 item 3: migration 536 covering initiated-at index", () => {
  it("creates the index and the graph query uses it (no full scan + sort)", () => {
    const db = makeDb();
    const before = planUsesCoveringIndex(db);
    assert.equal(before.uses, false, `expected no covering index before up(); plan: ${before.text}`);
    assert.ok(before.text.includes("SCAN"), `expected a table scan before up(); plan: ${before.text}`);

    up(db);
    const idx = db.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_comm_initiated_at_covering'"
    ).get();
    assert.ok(idx, "expected the covering index to exist after up()");
    const after = planUsesCoveringIndex(db);
    assert.equal(after.uses, true, `expected the graph query to use the covering index; plan: ${after.text}`);
    // SQLite still says "SCAN" for an index walk; the expensive part is the
    // temp B-tree sort, which the covering index removes (the ORDER BY is
    // served by walking the index in order, with no table lookups).
    assert.ok(!after.text.includes("USE TEMP B-TREE"), `expected no temp B-tree sort after up(); plan: ${after.text}`);
  });

  it("is idempotent and reversible", () => {
    const db = makeDb();
    up(db);
    up(db); // second run must not throw (IF NOT EXISTS)
    const idx = db.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_comm_initiated_at_covering'"
    ).get();
    assert.ok(idx, "expected the index to exist after a second up()");
    down(db);
    const gone = db.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_comm_initiated_at_covering'"
    ).get();
    assert.equal(gone, undefined, "expected the index to be gone after down()");
  });
});
