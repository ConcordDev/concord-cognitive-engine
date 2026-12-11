// CB-1507 item 2 — the two-writer conflict target.
//
// Two writing copies sharing one DATA_DIR used to lose accepted writes,
// two ways, both pinned here. The raw primitives (whole-snapshot
// writeFileAtomicSync, an unguarded critical stamp) still have that
// fault by construction; the programme cured it one layer up, and this
// file now drives the cures themselves:
//
//   Scenario 1 (whole-snapshot overwrite): a stale writer's save erased
//     the other writer's accepted write. Cure (item 6): record-by-record
//     persistence (lib/lens-record-store.js) — each writer's save is a
//     three-way, version-checked diff of only the records it changed, so
//     writes merge instead of overwriting whole.
//   Scenario 2 (floor regression): writer B's critical stamp overwrote
//     writer A's floor with B's lower, independent seq. Cure (item 3):
//     the owner-only save guard (lib/save-owner.js) — a non-owner never
//     stamps, composed the way server.js composes it.
//
// The writers are two independent instances of the REAL lib primitives,
// each with its own seq space and its own SQLite handle on the shared
// file — exactly what two processes have. The assertions are the
// original invariants, unweakened.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import {
  criticalStampPathFor,
  writeCriticalStamp,
  readCriticalStamp,
} from "../lib/read-your-write.js";
import { createSaveOwnerGuard } from "../lib/save-owner.js";
import { createLensRecordStore, joinSerializedStore } from "../lib/lens-record-store.js";

let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "twowriter-")); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const STORE = "calendarLens";

// One writer process, modelled on server.js's save composition: a
// private mutation counter, its own DB handle + record-store base, and
// the owner-only guard in front of every stamp.
function makeWriter(statePath, id) {
  let seq = 0;
  const db = new Database(path.join(dir, "concord.db"));
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  const records = createLensRecordStore(db);
  const guard = createSaveOwnerGuard({
    dataDir: dir,
    env: { CONCORD_SAVE_OWNER_GUARD: "1", CONCORD_SAVE_OWNER_ID: id },
  });
  let base;
  return {
    // Boot from the records already on disk, as a starting process does.
    boot() {
      const loaded = records.loadStore(STORE);
      if (loaded) base = { records: loaded.records, versions: loaded.versions };
    },
    // Record-backed save of this writer's in-memory store.
    saveStore(serialized) {
      seq++;
      const res = records.syncStore(STORE, serialized, base);
      base = res.base;
      return res;
    },
    stampCritical(at) {
      if (!guard.isOwner()) return null; // a non-owner never stamps
      seq++;
      writeCriticalStamp(criticalStampPathFor(statePath), { seq, at });
      return seq;
    },
    load() {
      const loaded = records.loadStore(STORE);
      return joinSerializedStore(loaded.records, loaded.shape);
    },
    setSeq(n) { seq = n; },
    close() { db.close(); },
  };
}

describe("two writers, one DATA_DIR", () => {
  it("scenario 1: both writers' accepted records survive in the final on-disk snapshot", () => {
    const statePath = path.join(dir, "concord_state.json");
    // Both writers boot from the same starting state.
    const starting = { seedUser: ["rec_seed"] };
    const seeder = makeWriter(statePath, "writer-seed");
    seeder.saveStore(starting);
    seeder.close();
    const a = makeWriter(statePath, "writer-a");
    const b = makeWriter(statePath, "writer-b");
    try {
      a.boot();
      b.boot();
      // A accepts a write and saves.
      a.saveStore({ ...starting, userA: ["rec_from_a"] });
      // B — whose in-memory state never saw A's write — accepts its own
      // write and saves.
      const res = b.saveStore({ ...starting, userB: ["rec_from_b"] });
      assert.deepEqual(res.conflicts, [], "disjoint records must merge without conflict");
      const onDisk = a.load();
      assert.deepEqual(onDisk.userA, ["rec_from_a"],
        "writer A's accepted record must survive writer B's save");
      assert.deepEqual(onDisk.userB, ["rec_from_b"],
        "writer B's accepted record must survive in the final snapshot");
      assert.deepEqual(onDisk.seedUser, ["rec_seed"]);
    } finally { a.close(); b.close(); }
  });

  it("scenario 2: the read-your-write floor never moves backward when two writers stamp", () => {
    const statePath = path.join(dir, "concord_state.json");
    const a = makeWriter(statePath, "writer-a");
    const b = makeWriter(statePath, "writer-b");
    // A is a long-lived writer: its critical save stamps the floor at
    // a high seq (item 1's restart seeding keeps one lineage honest;
    // a second CONCURRENT writer is a different lineage entirely).
    a.setSeq(4999);
    const aSeq = a.stampCritical("2026-11-29T12:00:00.000Z");
    assert.equal(readCriticalStamp(criticalStampPathFor(statePath)).seq, aSeq);
    // B, a second writer with its own young seq space, stamps its own
    // critical save to the same sidecar.
    assert.equal(b.stampCritical("2026-11-29T12:00:01.000Z"), null,
      "a non-owner must not stamp");
    a.close(); b.close();
    const floor = readCriticalStamp(criticalStampPathFor(statePath));
    assert.ok(floor.seq >= aSeq,
      `the floor must never move backward (was ${aSeq}, now ${floor.seq})`);
  });
});
