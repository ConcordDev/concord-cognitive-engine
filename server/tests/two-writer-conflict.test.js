// CB-1507 item 2 — the two-writer conflict target.
//
// THIS TEST FAILS ON MAIN TODAY, BY DESIGN. It is the target the rest
// of the second-server-copy programme (CB-1507 items 3–7) is aimed at:
// today every snapshot save serializes the WHOLE in-memory state, the
// only ordering protection is a per-process counter, and the
// read-your-write floor's own header states the assumption — ONE
// writer process owns state persistence. Two writing copies sharing
// one DATA_DIR lose accepted writes, two ways, both pinned here:
//
//   Scenario 1 (whole-snapshot overwrite): writer B's snapshot,
//     serialized from B's stale in-memory state, lands after writer
//     A's and silently erases A's accepted write.
//     Expected cure: item 6 (record-by-record saves — writes merge
//     instead of overwriting whole).
//   Scenario 2 (floor regression): writer B's critical stamp
//     overwrites writer A's floor with B's lower, independent seq —
//     the floor moves backward.
//     Expected cure: item 3 (the owner-only save guard — a non-owner
//     never stamps).
//
// The writers below are two independent instances of the REAL lib
// primitives (writeFileAtomicSync + createSnapshotOrdering + the
// read-your-write stamp functions), composed the way server.js
// composes them, each with its own seq space and ordering object —
// exactly what two processes have. Each later item's PR reports which
// scenarios still fail; the programme is done with this file when
// both pass without the scenarios being weakened.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeFileAtomicSync, createSnapshotOrdering } from "../lib/state-file-write.js";
import {
  criticalStampPathFor,
  writeCriticalStamp,
  readCriticalStamp,
} from "../lib/read-your-write.js";

let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "twowriter-")); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

// One writer process, modelled on server.js's save composition: a
// private mutation counter, a private snapshot ordering, whole-state
// serialization, atomic landing.
function makeWriter(statePath) {
  let seq = 0;
  const ordering = createSnapshotOrdering();
  return {
    saveWholeSnapshot(records) {
      seq++;
      const data = JSON.stringify({ saveSeq: seq, savedAt: new Date().toISOString(), records });
      if (ordering.isCurrent(seq)) {
        writeFileAtomicSync(statePath, data);
        ordering.committed(seq);
      }
    },
    stampCritical(at) {
      seq++;
      writeCriticalStamp(criticalStampPathFor(statePath), { seq, at });
      return seq;
    },
    setSeq(n) { seq = n; },
    get seq() { return seq; },
  };
}

describe("two writers, one DATA_DIR", () => {
  it("scenario 1: both writers' accepted records survive in the final on-disk snapshot", () => {
    const statePath = path.join(dir, "concord_state.json");
    // Both writers boot from the same starting state.
    const starting = ["rec_seed"];
    const a = makeWriter(statePath);
    const b = makeWriter(statePath);
    // A accepts a write and saves.
    a.saveWholeSnapshot([...starting, "rec_from_a"]);
    // B — whose in-memory state never saw A's write — accepts its own
    // write and saves.
    b.saveWholeSnapshot([...starting, "rec_from_b"]);
    const onDisk = JSON.parse(fs.readFileSync(statePath, "utf-8"));
    assert.ok(onDisk.records.includes("rec_from_a"),
      "writer A's accepted record must survive writer B's save");
    assert.ok(onDisk.records.includes("rec_from_b"),
      "writer B's accepted record must survive in the final snapshot");
  });

  it("scenario 2: the read-your-write floor never moves backward when two writers stamp", () => {
    const statePath = path.join(dir, "concord_state.json");
    const a = makeWriter(statePath);
    const b = makeWriter(statePath);
    // A is a long-lived writer: its critical save stamps the floor at
    // a high seq (item 1's restart seeding keeps one lineage honest;
    // a second CONCURRENT writer is a different lineage entirely).
    a.setSeq(4999);
    const aSeq = a.stampCritical("2026-11-29T12:00:00.000Z");
    assert.equal(readCriticalStamp(criticalStampPathFor(statePath)).seq, aSeq);
    // B, a second writer with its own young seq space, stamps its own
    // critical save to the same sidecar.
    b.stampCritical("2026-11-29T12:00:01.000Z");
    const floor = readCriticalStamp(criticalStampPathFor(statePath));
    assert.ok(floor.seq >= aSeq,
      `the floor must never move backward (was ${aSeq}, now ${floor.seq})`);
  });
});
