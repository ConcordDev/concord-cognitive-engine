// P0-22: getWorldReputation bind order. The query filters
// target_id = actor and world_npcs.world_id = world, but the binds
// were (worldId, actorId) — swapped — so reputation always read
// empty/neutral and server-first standing re-fetch was meaningless.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { ensureRelationsTables, getWorldReputation } from "../lib/npc-relations.js";

function fixture() {
  const db = new Database(":memory:");
  ensureRelationsTables(db);
  db.exec(`CREATE TABLE world_npcs (id TEXT PRIMARY KEY, world_id TEXT, is_dead INTEGER DEFAULT 0)`);
  db.prepare(`INSERT INTO world_npcs (id, world_id) VALUES ('npc-1','concordia-hub'),('npc-2','concordia-hub'),('npc-3','other-world')`).run();
  const ins = db.prepare(`INSERT INTO npc_opinions (id, subject_id, target_id, opinion, fear, trust) VALUES (?,?,?,?,?,?)`);
  ins.run("o1", "npc-1", "player-1", 0.8, 0.1, 0.9);
  ins.run("o2", "npc-2", "player-1", 0.6, 0.1, 0.7);
  ins.run("o3", "npc-3", "player-1", -1.0, 1.0, 0.0); // other world: excluded
  ins.run("o4", "npc-1", "player-2", -0.9, 0.9, 0.0); // other player: excluded
  return db;
}

describe("getWorldReputation (P0-22)", () => {
  it("aggregates this world's NPC opinions of this player", () => {
    const rep = getWorldReputation(fixture(), "concordia-hub", "player-1");
    assert.equal(rep.sample_size, 2);
    assert.ok(Math.abs(rep.avg_opinion - 0.7) < 1e-9, rep.avg_opinion);
    assert.equal(rep.tier, "beloved");
  });
  it("unknown player/world is an honest empty neutral, not another row", () => {
    const db = fixture();
    assert.equal(getWorldReputation(db, "concordia-hub", "nobody").sample_size, 0);
    assert.equal(getWorldReputation(db, "nowhere", "player-1").sample_size, 0);
  });
});
