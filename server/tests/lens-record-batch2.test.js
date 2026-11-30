// CB-1507 item 6, batch 2 — fitnessLens, foodLens, ecoLens,
// threadLens flip to record-backed persistence, stacked on batch 1.
// Same proof standard as batch 1: the REAL serialize/hydrate
// pipeline, live-shaped stores, restart survival, deep equality.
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

const BATCH1 = ["calendarLens", "researchLens", "messageLens"];
const BATCH2 = ["fitnessLens", "foodLens", "ecoLens", "threadLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch2-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    fitnessLens: {
      workouts: new Map([["u1", [{ id: "w1", kind: "run", km: 5 }]]]),
      goals: new Map([["u1", [{ id: "g1", target: "10k" }]]]),
      gear: new Map(),
      hrvSamples: new Map([["u1", [{ t: 1, ms: 62 }]]]),
    },
    foodLens: {
      pantry: new Map([["u1", [{ name: "rice", qty: 2 }]]]),
      recipes: new Map([["u1", new Map([["r1", { title: "Soup" }]])]]),
      reservations: new Map([["u1", [{ id: "res1", at: "19:00" }]]]),
      wasteLog: new Map(),
    },
    ecoLens: {
      biodiversity: new Map([["u1", [{ species: "oak", at: "park" }]]]),
      actionLog: new Map([["u1", []]]),
      savedLocations: new Map([["u1", [{ name: "River" }]]]),
    },
    threadLens: {
      drafts: new Map([["u1", [{ id: "d1", text: "hello world", platform: "x" }]]]),
    },
  };
}

describe("batch 2 flip set", () => {
  it("the flipped set is exactly batches 1 + 2, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...BATCH1, ...BATCH2].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-2 store survives a restart identical, Maps restored as Maps", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH2) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH2) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH2) {
      assert.deepEqual(fresh[key], STATE[key], `${key} round-trips identical`);
      for (const field of Object.keys(STATE[key])) {
        assert.ok(fresh[key][field] instanceof Map, `${key}.${field} is a real Map again`);
      }
    }
    assert.ok(fresh.foodLens.recipes.get("u1") instanceof Map, "nested Maps restore as Maps");
  });
  it("whiteboardLens — named out of this batch — stays on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    assert.equal(reader.loadStore("whiteboardLens"), null);
    assert.equal(RECORD_BACKED_LENS_KEYS.has("whiteboardLens"), false);
  });
});
