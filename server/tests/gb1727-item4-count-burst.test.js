// GB-1727 item 4 — the synchronous COUNT burst must not come back.
//
// The writer heap-OOM audit (2026-12-03) named three costs in the crash
// window: a COUNT(*) on embodied_signal_log, a COUNT(*) on
// npc_conversations, and worlds.anchors_for_world. Traced on current code:
//   - the per-world npc_conversations count (lib/archetype-needs.js) and
//     anchors_for_world (domains/worlds.js) are ALREADY index-served —
//     legs 3–4 pin those query plans so an index drop turns CI red
//     instead of silently re-creating the block;
//   - the genuine bare-COUNT site is the predictive-growth detector's
//     15-table sampling loop — legs 1–2 pin its chunked counter: exact
//     totals, bounded synchronous slices.
//
// Run: node --test server/tests/gb1727-item4-count-burst.test.js
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { countTableRowsChunked, runPredictiveGrowthDetector } from "../lib/detectors/predictive-growth-detector.js";
import { up as migrate118 } from "../migrations/118_npc_conversations.js";
// NOTE: migration 063 (world_buildings) cannot run standalone in a pin —
// its up() also reads world_visits from an earlier migration — so the
// anchors leg mirrors 063's table + index definitions verbatim instead.

let Database;
before(async () => { Database = (await import("better-sqlite3")).default; });

function rowsDb(n, { gapEvery = 0 } = {}) {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE sample (id TEXT PRIMARY KEY, v INTEGER)");
  const ins = db.prepare("INSERT INTO sample (id, v) VALUES (?, 1)");
  const tx = db.transaction(() => { for (let i = 0; i < n; i++) ins.run(`r${i}`); });
  tx();
  if (gapEvery) db.exec(`DELETE FROM sample WHERE rowid % ${gapEvery} = 0`);
  return db;
}

describe("countTableRowsChunked", () => {
  it("returns the exact count, in bounded slices", async () => {
    const db = rowsDb(10_500);
    let slices = 0;
    const n = await countTableRowsChunked(db, "sample", { sliceRows: 1000, onSlice: () => slices++ });
    assert.equal(n, 10_500);
    assert.equal(slices, 11, "10,500 rows at 1,000/slice must take 11 slices — no single full-table stretch");
  });

  it("stays exact across rowid gaps (deletes)", async () => {
    const db = rowsDb(9_000, { gapEvery: 3 });
    const exact = db.prepare("SELECT COUNT(*) AS n FROM sample").get().n;
    assert.equal(await countTableRowsChunked(db, "sample", { sliceRows: 777 }), exact);
  });

  it("an empty table counts 0", async () => {
    const db = rowsDb(0);
    assert.equal(await countTableRowsChunked(db, "sample"), 0);
  });
});

describe("the detector samples through the chunked counter", () => {
  it("reports exact counts for the named tables", async () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE embodied_signal_log (id TEXT PRIMARY KEY, world_id TEXT, channel TEXT, value REAL, observed_at INTEGER)");
    db.exec("CREATE TABLE npc_conversations (id TEXT PRIMARY KEY, world_id TEXT, npc_a TEXT, npc_b TEXT, opened_at INTEGER, last_msg_at INTEGER, expires_at INTEGER, status TEXT, composer TEXT, seed_context_json TEXT, messages_json TEXT)");
    const insE = db.prepare("INSERT INTO embodied_signal_log (id, world_id, channel, value, observed_at) VALUES (?, 'w1', 'c', 0.5, 1)");
    const insN = db.prepare("INSERT INTO npc_conversations (id, world_id, npc_a, npc_b, opened_at, last_msg_at, expires_at) VALUES (?, 'w1', 'a', 'b', 1, 1, 9)");
    for (let i = 0; i < 4321; i++) insE.run(`e${i}`);
    for (let i = 0; i < 321; i++) insN.run(`n${i}`);
    const root = mkdtempSync(path.join(tmpdir(), "gb1727-det-"));
    try {
      const report = await runPredictiveGrowthDetector({ root, db, state: {} });
      const info = report.findings.find((f) => f.id === "predictive_growth_summary");
      assert.ok(info, "first-run info finding carries the sampled counts");
      assert.equal(info.evidence.currentTableRows.embodied_signal_log, 4321);
      assert.equal(info.evidence.currentTableRows.npc_conversations, 321);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("the already-indexed queries the audit named — plans pinned", () => {
  it("archetype-needs' npc_conversations count is served by idx_npc_conv_world", () => {
    const db = new Database(":memory:");
    migrate118(db);
    const plan = db.prepare(`
      EXPLAIN QUERY PLAN
      SELECT COUNT(*) AS n FROM npc_conversations
      WHERE world_id = ? AND opened_at >= ?
    `).all("w1", 0).map((r) => r.detail).join(" | ");
    assert.match(plan, /USING (COVERING )?INDEX idx_npc_conv_world/, `plan: ${plan}`);
    assert.doesNotMatch(plan, /SCAN npc_conversations(?! USING)/, `plan: ${plan}`);
  });

  it("worlds.anchors_for_world is served by a world_id index", () => {
    const db = new Database(":memory:");
    // world_buildings + indexes exactly as migration 063 defines them.
    db.exec(`
      CREATE TABLE world_buildings (
        id TEXT PRIMARY KEY, world_id TEXT NOT NULL, building_type TEXT NOT NULL,
        name TEXT, x REAL NOT NULL, y REAL NOT NULL, z REAL NOT NULL,
        rotation REAL DEFAULT 0, width REAL DEFAULT 10, depth REAL DEFAULT 10,
        height REAL DEFAULT 8, material TEXT DEFAULT 'stone', floors INTEGER DEFAULT 1,
        owner_type TEXT DEFAULT 'world', owner_id TEXT, is_seed INTEGER DEFAULT 0,
        state TEXT DEFAULT 'standing', health_pct REAL DEFAULT 1.0,
        npc_occupant TEXT, created_at INTEGER DEFAULT (unixepoch())
      );
      CREATE INDEX idx_wbuildings_world ON world_buildings(world_id);
      CREATE INDEX idx_wbuildings_pos ON world_buildings(world_id, x, z);
    `);
    const plan = db.prepare(`
      EXPLAIN QUERY PLAN
      SELECT id, name, x, z, building_type, owner_type
      FROM world_buildings
      WHERE world_id = ? AND name IS NOT NULL AND state != 'collapsed'
      ORDER BY (is_seed = 1) DESC, height DESC
      LIMIT 40
    `).all("w1").map((r) => r.detail).join(" | ");
    assert.match(plan, /USING (COVERING )?INDEX idx_wbuildings_(world|pos)/, `plan: ${plan}`);
    assert.doesNotMatch(plan, /SCAN world_buildings(?! USING)/, `plan: ${plan}`);
  });
});
