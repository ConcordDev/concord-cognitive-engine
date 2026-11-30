// CB-1507 item 6, batch 1 — calendarLens, researchLens, messageLens
// flip to record-backed persistence. The survival proof runs the REAL
// pipeline end to end: a live-shaped STATE (real Map instances, the
// shapes the domain files build) → serializeLensState → record sync →
// a fresh process's loadStore → join → hydrateLensState into a fresh
// STATE → the stores come back identical, Maps as Maps.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { serializeLensState, hydrateLensState } from "../lib/lens-state-persistence.js";
import {
  RECORD_BACKED_LENS_KEYS,
  createLensRecordStore,
  joinSerializedStore,
} from "../lib/lens-record-store.js";

const BATCH = ["calendarLens", "researchLens", "messageLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch1-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    calendarLens: {
      calendars: new Map([["u1", [{ id: "c1", name: "Work" }]]]),
      events: new Map([["u1", [{ id: "e1", cal: "c1", title: "Standup" }]]]),
      tasks: new Map([["u1", []]]),
      seq: new Map([["u1", { cal: 1, evt: 1, task: 0 }]]),
    },
    researchLens: {
      notes: new Map([["u1", new Map([["n1", { title: "Paper", body: "…" }]])]]),
      dailyByDate: new Map([["u1", new Map([["2026-11-30", "n1"]])]]),
    },
    messageLens: {
      saved: new Map([["u1", new Map([["m1", { threadId: "t1" }]])]]),
      reactions: new Map([["u1", new Map([["m1", new Map([["👍", 2]])]])]]),
      searchIdx: new Map([["u1", [{ messageId: "m1", threadId: "t1", body: "hi", sender: "u2", ts: 1 }]]]),
      voice: new Map(),
    },
    financeLens: { should: "stay on the snapshot in this batch" },
  };
}

describe("batch 1 flips exactly three stores", () => {
  it("RECORD_BACKED_LENS_KEYS is exactly the batch, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...BATCH].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each flipped store survives a restart identical, Maps restored as Maps", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    // Restart: fresh db handle, fresh STATE, hydrate from records only.
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH) {
      assert.deepEqual(fresh[key], STATE[key], `${key} round-trips identical`);
      for (const field of Object.keys(STATE[key])) {
        assert.ok(fresh[key][field] instanceof Map, `${key}.${field} is a real Map again`);
      }
    }
    // Nested Maps (research notes, message reactions) restore as Maps too.
    assert.ok(fresh.researchLens.notes.get("u1") instanceof Map);
    assert.ok(fresh.messageLens.reactions.get("u1").get("m1") instanceof Map);
  });
  it("a store outside the batch is untouched by the record layer", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    assert.equal(reader.loadStore("financeLens"), null, "financeLens stays on the snapshot");
  });
});
