// GB-1729 (DTU sprawl): NPC structure building minted a fresh random
// id per completion — 1.108M concordia_creation rows, 93% exact
// repeats — and the creation-evaluation read had no ORDER BY, so NPCs
// re-evaluated the same first five shelters forever. These pins drive
// the real functions against an in-memory stub db (the modules import
// hermetically; the live row counts are the desk's post-deploy read).

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildStructure, creationIdFor, NPC_CREATION_CAP } from "../lib/npc-behaviors.js";
import { recentEvaluableCreations } from "../lib/npc-simulator.js";

function stubDb({ count = 0 } = {}) {
  const rows = new Map();
  const sqlSeen = [];
  return {
    rows,
    sqlSeen,
    prepare(sql) {
      sqlSeen.push(sql);
      if (/COUNT\(\*\)/.test(sql)) return { get: () => ({ n: count + rows.size }) };
      if (/INSERT OR IGNORE/.test(sql)) return { run: (id, title, content, creator, world) => { if (!rows.has(id)) rows.set(id, { id, title, content, creator, world }); } };
      throw new Error(`unexpected SQL: ${sql}`);
    },
  };
}
const npc = () => ({ id: "npc-1", worldId: "world-1", npcType: "generic", state: {} });
const complete = async (n, type, loc, db) => { for (let i = 0; i < 5; i++) await buildStructure(n, type, loc, db); };

describe("NPC creation sprawl (GB-1729)", () => {
  it("the creation id is deterministic per npc + world + type + location", () => {
    const a = creationIdFor(npc(), "shelter", { x: 10, y: 20 });
    assert.equal(a, creationIdFor(npc(), "shelter", { x: 10, y: 20 }));
    assert.notEqual(a, creationIdFor(npc(), "shelter", { x: 11, y: 20 }), "a different spot is a different creation");
    assert.notEqual(a, creationIdFor(npc(), "blacksmith", { x: 10, y: 20 }), "a different structure at the same spot keeps its own row");
    assert.notEqual(a, creationIdFor({ ...npc(), id: "npc-2" }, "shelter", { x: 10, y: 20 }));
  });

  it("repeat completions at the same spot insert exactly one row", async () => {
    const db = stubDb();
    const n = npc();
    await complete(n, "workshop", { x: 10, y: 20 }, db);
    await complete(n, "workshop", { x: 10, y: 20 }, db);
    await complete(n, "workshop", { x: 10, y: 20 }, db);
    assert.equal(db.rows.size, 1);
    await complete(n, "workshop", { x: 30, y: 40 }, db);
    assert.equal(db.rows.size, 2, "a genuinely new spot still builds");
  });

  it("the per-NPC cap stops emission", async () => {
    const db = stubDb({ count: NPC_CREATION_CAP });
    await complete(npc(), "workshop", { x: 1, y: 1 }, db);
    assert.equal(db.rows.size, 0);
  });

  it("the cap count is pinned to the creator index (GB-1748: unhinted it walks the type index over ~1.1M rows)", async () => {
    const db = stubDb();
    await complete(npc(), "workshop", { x: 5, y: 5 }, db);
    const countSql = db.sqlSeen.find((s) => /COUNT\(\*\)/.test(s));
    assert.ok(countSql, "a cap count ran");
    assert.match(countSql, /FROM dtus INDEXED BY idx_dtus_creator/);
  });

  it("the evaluation read is newest-first and skips shelters", () => {
    let seenSql = "";
    const db = { prepare: (sql) => { seenSql = sql; return { all: () => [{ id: "c1" }] }; } };
    const out = recentEvaluableCreations(db, "world-1");
    assert.equal(out.length, 1);
    assert.match(seenSql, /ORDER BY created_at DESC/);
    // GB-1767 retired the json_extract form (per-row scan); the read
    // filters on the structure_type column (migration 532) instead.
    assert.match(seenSql, /structure_type IS NULL OR structure_type != 'shelter'/);
    assert.ok(!seenSql.includes("json_extract"), "no per-row json_extract remains");
    assert.match(seenSql, /LIMIT \?/);
  });
});

describe("NPC shelters are no longer saved as DTUs", () => {
  it("completing a shelter writes no concordia_creation row", async () => {
    const db = stubDb();
    const n = npc();
    await complete(n, "shelter", { x: 10, y: 20 }, db);
    await complete(n, "shelter", { x: 30, y: 40 }, db);
    assert.equal(db.rows.size, 0);
    assert.equal(n.state.buildProgress, 0, "building still completes and resets");
  });
});
