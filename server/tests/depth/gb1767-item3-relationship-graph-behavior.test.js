// GB-1767 item 3 — computeRelationshipGraph. The relationships endpoint
// ran `SELECT ... FROM emergent_communications ORDER BY initiated_at DESC
// LIMIT ?` with no WHERE (full scan + sort of the whole table, 152 s) and
// loaded every named identity per call. The cure TTL-caches the graph per
// (db, limit), fetches names only for the connected ids, and computes
// isolated as (named-identity count) minus (connected named ids). The
// covering initiated-at index is a separate migration (536) and ships
// alone; this file pins the code cure. Uses a seeded in-memory DB and
// calls the exported compute function directly (no server boot).
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { computeRelationshipGraph } from "../../domains/genesis.js";

function makeDb() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE emergent_identity (
      emergent_id TEXT PRIMARY KEY, given_name TEXT, naming_origin TEXT,
      naming_metadata TEXT, current_focus TEXT, last_active_at INTEGER,
      identity_locked INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE emergent_communications (
      id TEXT PRIMARY KEY, from_emergent_id TEXT NOT NULL,
      to_emergent_id TEXT NOT NULL, intent TEXT NOT NULL, context TEXT,
      response TEXT, initiated_at INTEGER NOT NULL, completed_at INTEGER,
      status TEXT NOT NULL DEFAULT 'pending');
  `);
  return db;
}

function seedIdentity(db, id, name) {
  db.prepare(
    "INSERT INTO emergent_identity (emergent_id, given_name, naming_origin, naming_metadata, current_focus, last_active_at) VALUES (?, ?, 'test', '{}', 'building', ?)"
  ).run(id, name, Date.now());
}

function seedComm(db, id, from, to, initiatedAt) {
  db.prepare(
    "INSERT INTO emergent_communications (id, from_emergent_id, to_emergent_id, intent, context, response, initiated_at, completed_at, status) VALUES (?, ?, ?, 'greet', '', '', ?, NULL, 'completed')"
  ).run(id, from, to, initiatedAt);
}

describe("GB-1767 item 3: relationship graph is TTL-cached per limit", () => {
  let db;
  beforeEach(() => {
    db = makeDb();
    seedIdentity(db, "a", "Ada");
    seedIdentity(db, "b", "Bo");
    seedIdentity(db, "c", "Cy");
    const now = Date.now();
    seedComm(db, "c1", "a", "b", now - 1000);
    seedComm(db, "c2", "b", "a", now - 2000);
  });

  it("serves a repeat call from the cache: later comms do not appear until the TTL passes", () => {
    const first = computeRelationshipGraph(db, { limit: 600, STATE: {} });
    assert.equal(first.ok, true);
    assert.equal(first.result.totalCommunications, 2);
    assert.equal(first.result.edges.length, 1);
    // A new communication lands after the first call.
    seedComm(db, "c3", "a", "c", Date.now());
    const second = computeRelationshipGraph(db, { limit: 600, STATE: {} });
    // Cached: the second call returns the same graph (c3 invisible).
    assert.deepEqual(second, first);
    assert.equal(second.result.totalCommunications, 2);
  });

  it("names only connected ids and counts isolated correctly", () => {
    // a and b are connected; c is named but isolated; d is unnamed.
    seedIdentity(db, "d", null);
    const res = computeRelationshipGraph(db, { limit: 600, STATE: {} });
    assert.equal(res.ok, true);
    const byId = new Map(res.result.nodes.map((n) => [n.id, n]));
    assert.equal(byId.get("a").label, "Ada");
    assert.equal(byId.get("b").label, "Bo");
    assert.equal(byId.has("c"), false); // isolated identities are not nodes
    assert.equal(res.result.isolated, 1); // only c is named and unconnected
    assert.equal(res.result.totalCommunications, 2);
    assert.equal(res.result.edges.length, 1);
    assert.equal(res.result.edges[0].weight, 2);
  });

  it("keeps the graph shape: nodes, edges, isolated, totalCommunications", () => {
    const res = computeRelationshipGraph(db, { limit: 600, STATE: {} });
    assert.equal(res.ok, true);
    assert.ok(Array.isArray(res.result.nodes));
    assert.ok(Array.isArray(res.result.edges));
    assert.equal(typeof res.result.isolated, "number");
    assert.equal(typeof res.result.totalCommunications, "number");
  });
});
