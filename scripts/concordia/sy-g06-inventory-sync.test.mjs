import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createRequire } from "node:module";
const Database = createRequire(new URL("../../server/package.json", import.meta.url))("better-sqlite3");
import { createSyncState, diffInventory, applyDelta, inventoryVersion,
  saveSnapshot, loadSnapshot } from "../../server/lib/concordia-inventory-sync.js";
const A = [{ item_id: "wood", quantity: 3, quality: 50 },
           { item_id: "stone", quantity: 1, quality: 50 }];
const B = [{ item_id: "wood", quantity: 5, quality: 50 },
           { item_id: "herb", quantity: 2, quality: 50 }];
describe("SY-G06 server inventory sync", () => {
  it("delta applies once, replay idempotent, version deterministic", () => {
    assert.equal(inventoryVersion(A), inventoryVersion([...A].reverse()));
    const state = createSyncState(A);
    const delta = diffInventory(A, B, "TEST-delta-1");
    assert.equal(delta.upserts.length, 2); assert.equal(delta.removes.length, 1);
    const r = applyDelta(state, delta);
    assert.deepEqual([r.ok, r.versionMatchesDelta], [true, true]);
    const replay = applyDelta(state, delta);
    assert.equal(replay.already, true); assert.equal(state.rows.length, 2);
    assert.equal(state.rows.find((x) => x.item_id === "wood").quantity, 5);
  });
  it("stale base version conflicts server-wins, state untouched", () => {
    const state = createSyncState(B);
    const stale = diffInventory(A, B, "TEST-delta-2");
    const r = applyDelta(state, stale);
    assert.deepEqual([r.ok, r.reason, r.resolution, r.instruction],
      [false, "version-conflict", "server-wins", "reread-snapshot"]);
    assert.equal(state.version, inventoryVersion(B));
    assert.equal(diffInventory(A, B).reason, "missing-delta-id");
  });
  it("TEST db snapshot round-trip + honest empty", () => {
    const db = new Database(":memory:"); // TEST db
    assert.equal(loadSnapshot(db, "TEST-user").empty, true);
    const saved = saveSnapshot(db, "TEST-user", B);
    const loaded = loadSnapshot(db, "TEST-user");
    assert.equal(loaded.version, saved.version);
    assert.equal(loaded.versionVerified, true);
    assert.equal(loaded.rows.length, 2);
    db.close();
  });
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ GearInventorySync, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.gear\.inventorySync': false/);
  });
});
