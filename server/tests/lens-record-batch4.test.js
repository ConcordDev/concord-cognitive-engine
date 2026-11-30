// CB-1507 item 6, batch 4 — srsLens, hypothesisLens, petsLens,
// boardLens, travelLens, astronomyLens flip to record-backed
// persistence, stacked on batches 1–3. Same proof standard: the
// REAL serialize/hydrate pipeline, restart survival, deep equality.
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

const PRIOR = ["calendarLens", "researchLens", "messageLens", "fitnessLens", "foodLens", "ecoLens", "threadLens",
  "agricultureLens", "bioLens", "chatLens", "educationLens", "projectsLens", "scienceLens"];
const BATCH4 = ["srsLens", "hypothesisLens", "petsLens", "boardLens", "travelLens", "astronomyLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch4-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    srsLens: {
      decks: new Map([["u1", [{ id: "d1", name: "Kanji" }]]]),
      cards: new Map([["u1", [{ id: "c1", front: "水", back: "water" }]]]),
      reviewLog: new Map([["u1", [{ cardId: "c1", grade: 4 }]]]),
      undoLog: new Map(),
    },
    hypothesisLens: {
      datasets: new Map([["u1", new Map([["ds1", { name: "Trial A" }]])]]),
      analyses: new Map([["u1", new Map([["a1", { p: 0.03 }]])]]),
      registry: new Map(),
    },
    petsLens: {
      pets: new Map([["u1", [{ id: "p1", name: "Miso", species: "cat" }]]]),
      vaccines: new Map([["u1", [{ petId: "p1", name: "rabies", at: "2026-01-01" }]]]),
      expenses: new Map([["u1", [{ petId: "p1", cents: 4200, what: "checkup" }]]]),
      reminders: new Map(),
    },
    boardLens: {
      boards: new Map([["u1", [{ id: "b1", name: "Roadmap" }]]]),
    },
    travelLens: {
      trips: new Map([["u1", [{ id: "t1", name: "Kyoto", days: 5 }]]]),
      bookings: new Map([["u1", [{ id: "bk1", kind: "hotel", ref: "H123" }]]]),
      savedPlaces: new Map([["u1", ["pl1", "pl2"]]]),
      loyaltyPointsLog: new Map(),
    },
    astronomyLens: {
      targets: new Map([["u1", [{ id: "tg1", name: "M42", type: "nebula" }]]]),
      observations: new Map([["u1", [{ targetId: "tg1", seeing: "good" }]]]),
      equipment: new Map(),
    },
  };
}

describe("batch 4 flip set", () => {
  it("the flipped set is exactly batches 1–4, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH4].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-4 store survives a restart identical, Maps restored as Maps", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH4) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH4) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH4) {
      assert.deepEqual(fresh[key], STATE[key], `${key} round-trips identical`);
      for (const field of Object.keys(STATE[key])) {
        assert.ok(fresh[key][field] instanceof Map, `${key}.${field} is a real Map again`);
      }
    }
    assert.ok(fresh.hypothesisLens.datasets.get("u1") instanceof Map, "nested Maps restore as Maps");
  });
  it("whiteboardLens — still named out — stays on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    assert.equal(reader.loadStore("whiteboardLens"), null);
    assert.equal(RECORD_BACKED_LENS_KEYS.has("whiteboardLens"), false);
  });
});
