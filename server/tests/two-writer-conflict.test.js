// CB-1507 item 2 — the two-writer conflict target.
//
// This file was written to FAIL on main, as the target the rest of
// the second-server-copy programme (CB-1507 items 3–7) aimed at:
// every snapshot save serialized the WHOLE in-memory state, the only
// ordering protection was a per-process counter, and the
// read-your-write floor's own header states the assumption — ONE
// writer process owns state persistence. Two writing copies sharing
// one DATA_DIR lost accepted writes, two ways, both pinned here:
//
//   Scenario 1 (whole-snapshot overwrite): writer B's save, built
//     from B's stale in-memory state, lands after writer A's and
//     silently erases A's accepted write.
//     Cure: item 6 (record-by-record saves — a record-backed store
//     persists one record per Map entry, version-checked, so writes
//     merge instead of overwriting whole) plus item 3's rule that a
//     non-owner, which never lands a snapshot, still syncs records.
//   Scenario 2 (floor regression): writer B's critical stamp
//     overwrites writer A's floor with B's lower, independent seq —
//     the floor moves backward.
//     Cure: item 3 (the owner-only save guard — a non-owner never
//     stamps).
//
// Both cures are in place for a two-writer deployment, which runs
// with CONCORD_SAVE_OWNER_GUARD on and a distinct CONCORD_SAVE_OWNER_ID
// per copy (the guard stays off by default: one process needs no
// claim, and there is deliberately no takeover of a foreign claim).
// The writers below are two independent instances of the REAL lib
// primitives — the save-owner guard, the lens record store, the
// snapshot write + ordering and the read-your-write stamp — composed
// the way server.js's savers compose them (saveStateSync /
// _runAsyncStateSave / the critical stamp), each with its own seq
// space, ordering object, guard and db handle: exactly what two
// processes have. The scenarios and their assertions are the
// original ones, unweakened.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { writeFileAtomicSync, createSnapshotOrdering } from "../lib/state-file-write.js";
import {
  criticalStampPathFor,
  writeCriticalStamp,
  readCriticalStamp,
} from "../lib/read-your-write.js";
import { createSaveOwnerGuard } from "../lib/save-owner.js";
import {
  RECORD_BACKED_LENS_KEYS,
  createLensRecordStore,
  joinSerializedStore,
} from "../lib/lens-record-store.js";

let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "twowriter-")); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

// The store the accepted writes land in: a flipped (record-backed)
// lens store whose user data is a Map field — the common shape.
const STORE = "calendarLens";
const FIELD = "eventsByUser";
const asStore = (ids) => ({ [FIELD]: { __type: "Map", entries: ids.map((id) => [id, { id }]) } });

// One writer process, modelled on server.js's save composition: a
// private mutation counter, a private snapshot ordering, a private
// save-owner guard and db handle; the owner lands the snapshot, every
// writer syncs its record-backed stores, only the owner stamps.
function makeWriter(dataDir, ownerId) {
  const env = { CONCORD_SAVE_OWNER_GUARD: "1", CONCORD_SAVE_OWNER_ID: ownerId };
  const guard = createSaveOwnerGuard({ dataDir, env });
  const statePath = path.join(dataDir, "concord_state.json");
  const records = createLensRecordStore(new DatabaseSync(path.join(dataDir, "concord.db")));
  let seq = 0;
  const ordering = createSnapshotOrdering();
  let base = records.loadStore(STORE) || undefined;
  return {
    save(ids) {
      seq++;
      if (guard.isOwner()) {
        const data = JSON.stringify({ saveSeq: seq, savedAt: new Date().toISOString() });
        if (ordering.isCurrent(seq)) {
          writeFileAtomicSync(statePath, data);
          ordering.committed(seq);
        }
      }
      const res = records.syncStore(STORE, asStore(ids), base);
      base = res.base;
      return res;
    },
    stampCritical(at) {
      seq++;
      if (guard.isOwner()) writeCriticalStamp(criticalStampPathFor(statePath), { seq, at });
      return seq;
    },
    setSeq(n) { seq = n; },
    get seq() { return seq; },
    get isOwner() { return guard.isOwner(); },
  };
}

function onDiskIds(dataDir) {
  const loaded = createLensRecordStore(new DatabaseSync(path.join(dataDir, "concord.db"))).loadStore(STORE);
  return joinSerializedStore(loaded.records, loaded.shape)[FIELD].entries.map(([k]) => k);
}

describe("two writers, one DATA_DIR", () => {
  it("the store under test is record-backed", () => {
    assert.ok(RECORD_BACKED_LENS_KEYS.has(STORE));
  });

  it("scenario 1: both writers' accepted records survive in the final on-disk state", () => {
    // Both writers boot from the same starting state.
    const starting = ["rec_seed"];
    const seeder = makeWriter(dir, "writer-a");
    seeder.save(starting);
    const a = makeWriter(dir, "writer-a");
    const b = makeWriter(dir, "writer-b");
    // A accepts a write and saves.
    const resA = a.save([...starting, "rec_from_a"]);
    // B — whose in-memory state never saw A's write — accepts its own
    // write and saves.
    const resB = b.save([...starting, "rec_from_b"]);
    assert.deepEqual(resA.conflicts, []);
    assert.deepEqual(resB.conflicts, []);
    const onDisk = onDiskIds(dir);
    assert.ok(onDisk.includes("rec_from_a"),
      "writer A's accepted record must survive writer B's save");
    assert.ok(onDisk.includes("rec_from_b"),
      "writer B's accepted record must survive in the final snapshot");
  });

  it("scenario 2: the read-your-write floor never moves backward when two writers stamp", () => {
    const statePath = path.join(dir, "concord_state.json");
    const a = makeWriter(dir, "writer-a");
    const b = makeWriter(dir, "writer-b");
    // A is a long-lived writer: its critical save stamps the floor at
    // a high seq (item 1's restart seeding keeps one lineage honest;
    // a second CONCURRENT writer is a different lineage entirely).
    a.setSeq(4999);
    const aSeq = a.stampCritical("2026-11-29T12:00:00.000Z");
    assert.equal(readCriticalStamp(criticalStampPathFor(statePath)).seq, aSeq);
    // B, a second writer with its own young seq space, stamps its own
    // critical save to the same sidecar.
    b.stampCritical("2026-11-29T12:00:01.000Z");
    assert.equal(b.isOwner, false, "the second writer holds no save claim");
    const floor = readCriticalStamp(criticalStampPathFor(statePath));
    assert.ok(floor.seq >= aSeq,
      `the floor must never move backward (was ${aSeq}, now ${floor.seq})`);
  });
});
