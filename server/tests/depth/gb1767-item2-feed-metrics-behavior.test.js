// GB-1767 item 2 — computeFeedFiltered typeBreakdown + computeMetrics day
// buckets. The feed breakdown ran an unbounded whole-table GROUP BY over
// the (7.4M-row) activity feed on every call, and computeMetrics loaded
// every created_at in the window into JS to bucket by day. The cure
// TTL-caches the breakdown per db (the breakdown is pinned as whole-table,
// independent of the caller's `since` — see genesis-lens.test.js — so it
// cannot be time-windowed without changing a product semantic) and groups
// day buckets in SQL. These tests use a seeded in-memory DB and call the
// exported compute functions directly (no server boot).
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { computeFeedFiltered, computeMetrics } from "../../domains/genesis.js";

const DAY = 86_400_000;

function makeDb() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE emergent_identity (
      emergent_id TEXT PRIMARY KEY, given_name TEXT, naming_origin TEXT,
      naming_metadata TEXT, current_focus TEXT, last_active_at INTEGER,
      identity_locked INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE emergent_observations (
      id TEXT PRIMARY KEY, emergent_id TEXT NOT NULL, observation TEXT NOT NULL,
      context TEXT, related_dtu_ids TEXT, created_at INTEGER NOT NULL);
    CREATE TABLE emergent_activity_feed (
      id TEXT PRIMARY KEY, emergent_id TEXT, event_type TEXT NOT NULL,
      event_data TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE INDEX idx_emergent_feed_time ON emergent_activity_feed(created_at DESC);
    CREATE TABLE emergent_communications (
      id TEXT PRIMARY KEY, from_emergent_id TEXT NOT NULL,
      to_emergent_id TEXT NOT NULL, intent TEXT NOT NULL, context TEXT,
      response TEXT, initiated_at INTEGER NOT NULL, completed_at INTEGER,
      status TEXT NOT NULL DEFAULT 'pending');
  `);
  return db;
}

function seedIdentity(db, id, name, focus = "building") {
  db.prepare(
    "INSERT INTO emergent_identity (emergent_id, given_name, naming_origin, naming_metadata, current_focus, last_active_at) VALUES (?, ?, 'test', '{}', ?, ?)"
  ).run(id, name, focus, Date.now());
}

function seedFeed(db, id, type, createdAt, emergentId = "e1") {
  db.prepare(
    "INSERT INTO emergent_activity_feed (id, emergent_id, event_type, event_data, created_at) VALUES (?, ?, ?, '{}', ?)"
  ).run(id, emergentId, type, createdAt);
}

// Wraps a db so every .all() call records (sql, rowsReturned). Lets the
// test pin that the day-bucket query returns at most one row per day
// (SQL GROUP BY) instead of one row per feed event (JS row-loading).
function countingDb(db) {
  const calls = [];
  return {
    db,
    calls,
    prepare(sql) {
      const stmt = db.prepare(sql);
      return {
        all(...args) {
          const rows = stmt.all(...args);
          calls.push({ sql, rows: rows.length });
          return rows;
        },
        get(...args) { return stmt.get(...args); },
        run(...args) { return stmt.run(...args); },
      };
    },
  };
}

describe("GB-1767 item 2: feed breakdown is TTL-cached per db", () => {
  let db;
  beforeEach(() => {
    db = makeDb();
    seedIdentity(db, "e1", "Ada");
    const now = Date.now();
    // Old rows (100 days ago) + recent rows (1 day ago), two event types.
    for (let i = 0; i < 5; i++) seedFeed(db, `old-${i}`, "observe", now - 100 * DAY);
    for (let i = 0; i < 3; i++) seedFeed(db, `new-${i}`, "observe", now - 1 * DAY);
    for (let i = 0; i < 2; i++) seedFeed(db, `new-act-${i}`, "act", now - 1 * DAY);
  });

  it("stays whole-table: the breakdown counts every row, old and recent", () => {
    const res = computeFeedFiltered(db, { STATE: {} });
    assert.equal(res.ok, true);
    // 5 old + 3 recent observe, 2 recent act — the breakdown is all-time.
    assert.deepEqual(res.result.typeBreakdown, { observe: 8, act: 2 });
  });

  it("serves a repeat call from the cache: later rows do not appear until the TTL passes", () => {
    const first = computeFeedFiltered(db, { STATE: {} });
    assert.deepEqual(first.result.typeBreakdown, { observe: 8, act: 2 });
    // New rows land after the first call.
    for (let i = 0; i < 4; i++) seedFeed(db, `later-${i}`, "observe", Date.now());
    const second = computeFeedFiltered(db, { STATE: {} });
    // Cached: the second call returns the same breakdown (later rows invisible).
    assert.deepEqual(second.result.typeBreakdown, { observe: 8, act: 2 });
  });

  it("keeps the feed shape: events, total, typeBreakdown", () => {
    const res = computeFeedFiltered(db, { STATE: {} });
    assert.equal(res.ok, true);
    assert.ok(Array.isArray(res.result.events));
    assert.equal(typeof res.result.total, "number");
    assert.equal(typeof res.result.typeBreakdown, "object");
    // The events list itself is still the latest rows (limit-bounded).
    assert.equal(res.result.events.length, 10);
  });
});

describe("GB-1767 item 2: metrics day buckets are grouped in SQL", () => {
  let db;
  let wrapped;
  beforeEach(() => {
    db = makeDb();
    seedIdentity(db, "e1", "Ada");
    const now = Date.now();
    // 50 events spread over the last 7 days (well above the 7 buckets).
    for (let d = 0; d < 7; d++) {
      for (let i = 0; i < 7; i++) seedFeed(db, `d${d}-${i}`, "observe", now - d * DAY - i * 1000);
    }
    seedFeed(db, "extra", "act", now - 2 * DAY);
    wrapped = countingDb(db);
  });

  it("returns correct per-day counts and the unchanged shape", () => {
    const res = computeMetrics(wrapped, { days: 7, STATE: {} });
    assert.equal(res.ok, true);
    assert.equal(res.result.windowDays, 7);
    assert.equal(res.result.summary.feedEventsInWindow, 50);
    assert.equal(res.result.activityOverTime.length, 7);
    // The window's first bucket (7 days ago) carries 0; days 1–6 carry 7
    // each, and the day 2 days ago carries the extra 'act' event (7 + 1).
    const counts = res.result.activityOverTime.map((b) => b.count).sort((a, b) => a - b);
    assert.deepEqual(counts, [0, 7, 7, 7, 7, 7, 8]);
    assert.equal(typeof res.result.summary.totalCommunications, "number");
    assert.equal(typeof res.result.summary.totalObservations, "number");
    assert.ok(Array.isArray(res.result.focusDistribution));
    assert.ok(Array.isArray(res.result.eventTypeTotals ? Object.keys(res.result.eventTypeTotals) : []));
  });

  it("does not load one row per feed event for the day buckets", () => {
    computeMetrics(wrapped, { days: 7, STATE: {} });
    // The day-bucket query must return at most one row per day (SQL GROUP
    // BY), not one row per feed event (the old JS row-loading path returned
    // all 50 created_at values). Find the feed query that fed the buckets.
    const feedQueries = wrapped.calls.filter((c) => c.sql.includes("emergent_activity_feed"));
    assert.ok(feedQueries.length > 0, "expected at least one feed query");
    for (const q of feedQueries) {
      // No single feed query may return more rows than there are days.
      assert.ok(q.rows <= 7, `a feed query returned ${q.rows} rows (expected <= 7 days); SQL: ${q.sql.slice(0, 80)}`);
    }
  });
});
