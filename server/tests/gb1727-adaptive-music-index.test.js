// GB-1727 item 3 — the adaptive-stem lookups must be served by the partial
// index from migration 530, not by a full scan of dtus.
//
// The two production queries (domains/music.js list-published-stems,
// domains/studio.js adaptive lookup) share this exact SQL shape.
//
// Run: node --test server/tests/gb1727-adaptive-music-index.test.js
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { up as migrate530 } from "../migrations/530_dtus_adaptive_music_index.js";

let Database;
before(async () => { Database = (await import("better-sqlite3")).default; });

const STEM_SQL = `
  SELECT id, owner_user_id, title, body_json, tags_json, created_at
  FROM dtus
  WHERE tags_json LIKE '%adaptive_music%'
    AND visibility != 'private'
  ORDER BY created_at DESC
  LIMIT 200
`;

function fixtureDb() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE dtus (
      id TEXT PRIMARY KEY,
      owner_user_id TEXT,
      title TEXT,
      body_json TEXT,
      tags_json TEXT,
      visibility TEXT,
      created_at TEXT
    );
  `);
  const ins = db.prepare("INSERT INTO dtus (id, owner_user_id, title, body_json, tags_json, visibility, created_at) VALUES (?, 'u1', ?, '{}', ?, ?, ?)");
  // 600 ordinary rows the lookup must NOT have to scan through.
  for (let i = 0; i < 600; i++) {
    ins.run(`plain_${i}`, `plain ${i}`, JSON.stringify(["note"]), "public", `2026-01-${String((i % 28) + 1).padStart(2, "0")}T00:00:00Z`);
  }
  // The matching set: two public stems (newest last), one private stem.
  ins.run("stem_old", "old stem", JSON.stringify(["adaptive_music", "stem:bass"]), "public", "2026-02-01T00:00:00Z");
  ins.run("stem_new", "new stem", JSON.stringify(["adaptive_music", "stem:lead"]), "public", "2026-03-01T00:00:00Z");
  ins.run("stem_priv", "private stem", JSON.stringify(["adaptive_music", "stem:pad"]), "private", "2026-04-01T00:00:00Z");
  return db;
}

function planOf(db) {
  return db.prepare(`EXPLAIN QUERY PLAN ${STEM_SQL}`).all().map((r) => r.detail).join(" | ");
}

describe("migration 530 — adaptive_music partial index", () => {
  it("without the migration, the lookup scans the whole table (the defect)", () => {
    const db = fixtureDb();
    assert.match(planOf(db), /SCAN dtus/, "pre-migration plan should show the full scan this item removes");
  });

  it("with the migration, the lookup is served by the partial index", () => {
    const db = fixtureDb();
    migrate530(db);
    const plan = planOf(db);
    assert.match(plan, /USING INDEX idx_dtus_adaptive_music/, `plan must use the partial index, got: ${plan}`);
    assert.doesNotMatch(plan, /SCAN dtus(?! USING)/, `plan must not full-scan dtus, got: ${plan}`);
  });

  it("returns exactly the public tagged rows, newest first", () => {
    const db = fixtureDb();
    migrate530(db);
    const rows = db.prepare(STEM_SQL).all();
    assert.deepEqual(rows.map((r) => r.id), ["stem_new", "stem_old"]);
  });

  it("the index tracks writes: a newly published stem appears, an untagged row does not", () => {
    const db = fixtureDb();
    migrate530(db);
    db.prepare("INSERT INTO dtus (id, owner_user_id, title, body_json, tags_json, visibility, created_at) VALUES ('stem_fresh', 'u1', 'fresh', '{}', ?, 'public', '2026-05-01T00:00:00Z')")
      .run(JSON.stringify(["adaptive_music", "stem:arp"]));
    const rows = db.prepare(STEM_SQL).all();
    assert.equal(rows[0].id, "stem_fresh");
    assert.equal(rows.length, 3);
  });

  it("is idempotent (CREATE INDEX IF NOT EXISTS under the migration runner)", () => {
    const db = fixtureDb();
    migrate530(db);
    migrate530(db);
    assert.equal(db.prepare(STEM_SQL).all().length, 2);
  });
});
