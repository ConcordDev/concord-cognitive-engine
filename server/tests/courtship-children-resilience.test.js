// Pin for FIX-courtship-003 (CB-1451): the marriages read must survive a
// database whose player_children table is absent.
//
// Live shape (CB-1496/CB-1505 desk reads, 2026-11-29): Tester's marriage
// row marriage_5e0e61f8f28b (npc innkeeper-mara) exists in
// player_marriages, active (dissolved_at NULL), keyed by the same
// player_user_id as the player_courtship row the UI reads fine — yet the
// Marriages tab read "No active marriages." Both marriages surfaces (the
// /api/courtship/marriages/mine route and the courtship.marriages macro
// behind the Past view) compose { marriages, children } in one result,
// and listChildren's bare SELECT on the missing table threw, zeroing the
// whole response. listChildren now ensures the table (migration 206's
// definition) and never throws.
//
// Pristine control: legs 1–2 fail (listChildren throws
// "no such table: player_children"); leg 3 passes both ways.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { listMyMarriages, listChildren } from "../lib/romance-engine.js";
import { up as migration206 } from "../migrations/206_romance.js";

const TESTER = "0a6c582d-5029-4372-b249-530a9675509c";

// The walk's database shape: courtship + marriages present (migration
// 206's definitions for those two), player_children absent.
function walkShapeDb() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE player_courtship (
      player_user_id TEXT NOT NULL, partner_kind TEXT NOT NULL,
      partner_id TEXT NOT NULL, affinity REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'acquainted',
      started_at INTEGER NOT NULL DEFAULT (unixepoch()),
      last_interaction INTEGER NOT NULL DEFAULT (unixepoch()),
      PRIMARY KEY (player_user_id, partner_kind, partner_id)
    );
    CREATE TABLE player_marriages (
      id TEXT PRIMARY KEY, player_user_id TEXT NOT NULL,
      partner_kind TEXT NOT NULL, partner_id TEXT NOT NULL,
      married_at INTEGER NOT NULL DEFAULT (unixepoch()),
      dissolved_at INTEGER, dissolved_reason TEXT
    );
  `);
  db.prepare(
    `INSERT INTO player_courtship (player_user_id, partner_kind, partner_id, affinity, status)
     VALUES (?, 'npc', 'innkeeper-mara', 1.0, 'married')`
  ).run(TESTER);
  db.prepare(
    `INSERT INTO player_marriages (id, player_user_id, partner_kind, partner_id)
     VALUES ('marriage_5e0e61f8f28b', ?, 'npc', 'innkeeper-mara')`
  ).run(TESTER);
  return db;
}

describe("courtship-003: marriages read survives a missing player_children table", () => {
  it("listChildren returns [] instead of throwing, and the composed marriages result carries the active marriage", () => {
    const db = walkShapeDb();
    let children;
    assert.doesNotThrow(() => { children = listChildren(db, TESTER); });
    assert.deepEqual(children, []);
    // The route/macro composition, in their evaluation order:
    const composed = { marriages: listMyMarriages(db, TESTER, true), children: listChildren(db, TESTER) };
    assert.equal(composed.marriages.length, 1);
    assert.equal(composed.marriages[0].id, "marriage_5e0e61f8f28b");
    assert.equal(composed.marriages[0].partner_name, "innkeeper-mara");
  });

  it("the read self-heals: after listChildren, player_children exists and round-trips a row", () => {
    const db = walkShapeDb();
    listChildren(db, TESTER);
    const t = db.prepare(
      `SELECT name FROM sqlite_master WHERE type='table' AND name='player_children'`
    ).get();
    assert.ok(t, "player_children was created");
    db.prepare(
      `INSERT INTO player_children (id, parent_user_id, other_parent_kind, other_parent_id, name)
       VALUES ('child_probe', ?, 'npc', 'innkeeper-mara', 'Probe')`
    ).run(TESTER);
    const kids = listChildren(db, TESTER);
    assert.equal(kids.length, 1);
    assert.equal(kids[0].name, "Probe");
  });

  it("control: on a full migration-206 database, listChildren returns real rows (passes before and after the fix)", () => {
    const db = new Database(":memory:");
    migration206(db);
    db.prepare(
      `INSERT INTO player_children (id, parent_user_id, other_parent_kind, other_parent_id, name)
       VALUES ('child_full', ?, 'npc', 'innkeeper-mara', 'Full')`
    ).run(TESTER);
    const kids = listChildren(db, TESTER);
    assert.equal(kids.length, 1);
    assert.equal(kids[0].name, "Full");
  });
});
