// P0-23 last safe world/position: save/load round-trip, validation,
// corrupt-row canon-spawn fallback, flag default off. In-memory DB,
// TEST rows only.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import {
  ensurePlayerStateTable, getPlayerState, playerStateEnabled, savePlayerState,
} from "../lib/concordia-player-state.js";

describe("concordia-player-state (P0-23)", () => {
  it("flag defaults off; FF_PLAYER_STATE / CONCORDIA_FF_* opt in", () => {
    assert.equal(playerStateEnabled({}), false);
    assert.equal(playerStateEnabled({ FF_PLAYER_STATE: "1" }), true);
    assert.equal(playerStateEnabled({ CONCORDIA_FF_PLAYER_STATE: "on" }), true);
    assert.equal(playerStateEnabled({ FF_PLAYER_STATE: "banana" }), false);
  });

  it("save then load returns the exact anchor; overwrite wins", () => {
    const db = new Database(":memory:");
    const saved = savePlayerState(db, "player-1", {
      worldId: "sundering", position: { x: 120.5, y: 3, z: -44.25 }, yaw: 1.5,
    });
    assert.equal(saved.ok, true);
    const loaded = getPlayerState(db, "player-1");
    assert.equal(loaded.ok, true);
    assert.equal(loaded.state.worldId, "sundering");
    assert.deepEqual(loaded.state.position, { x: 120.5, y: 3, z: -44.25 });
    assert.equal(loaded.state.yaw, 1.5);

    savePlayerState(db, "player-1", { worldId: "concordia-hub", position: { x: 1, y: 0, z: 2 } });
    const again = getPlayerState(db, "player-1");
    assert.equal(again.state.worldId, "concordia-hub");
    assert.deepEqual(again.state.position, { x: 1, y: 0, z: 2 });
    // Another user never sees player-1's anchor.
    assert.equal(getPlayerState(db, "player-2").state, null);
  });

  it("missing row is an honest null with canon-spawn fallback", () => {
    const db = new Database(":memory:");
    assert.deepEqual(getPlayerState(db, "nobody"),
      { ok: true, state: null, reason: "no_saved_state", fallback: "canon_spawn" });
  });

  it("corrupt row falls back to canon spawn, never a position", () => {
    const db = new Database(":memory:");
    ensurePlayerStateTable(db);
    db.prepare(`INSERT INTO concordia_player_state (user_id, world_id, x, y, z, yaw)
                VALUES ('p1', 'sundering', 1e12, 0, 0, 0)`).run();
    assert.deepEqual(getPlayerState(db, "p1"),
      { ok: true, state: null, reason: "corrupt_state", fallback: "canon_spawn" });
    db.prepare(`INSERT INTO concordia_player_state (user_id, world_id, x, y, z, yaw)
                VALUES ('p2', 'BAD WORLD!', 0, 0, 0, 0)`).run();
    assert.equal(getPlayerState(db, "p2").reason, "corrupt_state");
    // Next save overwrites the corrupt row cleanly.
    assert.equal(savePlayerState(db, "p1",
      { worldId: "sundering", position: { x: 5, y: 0, z: 5 } }).ok, true);
    assert.equal(getPlayerState(db, "p1").state.position.x, 5);
  });

  it("invalid saves are refused and store nothing", () => {
    const db = new Database(":memory:");
    for (const [input, reason] of [
      [{ worldId: "../etc", position: { x: 0, y: 0, z: 0 } }, "invalid_world"],
      [{ worldId: "hub", position: { x: NaN, y: 0, z: 0 } }, "invalid_position"],
      [{ worldId: "hub", position: { x: Infinity, y: 0, z: 0 } }, "invalid_position"],
      [{ worldId: "hub", position: { x: 0, y: -5000, z: 0 } }, "invalid_position"],
      [{ worldId: "hub", position: null }, "invalid_position"],
      [{ worldId: "hub", position: { x: 0, y: 0, z: 0 }, yaw: "north" }, "invalid_position"],
    ]) {
      const r = savePlayerState(db, "player-1", input);
      assert.equal(r.ok, false, JSON.stringify(input));
      assert.equal(r.reason, reason);
    }
    assert.equal(getPlayerState(db, "player-1").state, null);
    assert.equal(savePlayerState(null, "p", {}).reason, "no_gateway");
    assert.equal(getPlayerState(null, "p").reason, "no_gateway");
  });
});
