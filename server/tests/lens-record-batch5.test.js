// CB-1507 item 6, batch 5 — cookingLens, oceanLens, meditationLens,
// philosophyLens, geologyLens, historyLens flip to record-backed
// persistence, stacked on batches 1–4. Same proof standard: the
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
  "agricultureLens", "bioLens", "chatLens", "educationLens", "projectsLens", "scienceLens",
  "srsLens", "hypothesisLens", "petsLens", "boardLens", "travelLens", "astronomyLens"];
const BATCH5 = ["cookingLens", "oceanLens", "meditationLens", "philosophyLens", "geologyLens", "historyLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch5-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    cookingLens: {
      recipes: new Map([["u1", [{ id: "r1", title: "Miso soup", mins: 15 }]]]),
      mealPlan: new Map([["u1", new Map([["2026-12-01|lunch", { recipeId: "r1", servings: 2 }]])]]),
      shopping: new Map([["u1", [{ name: "tofu", qty: 1 }]]]),
      seq: new Map([["u1", { rec: 2, col: 1 }]]),
    },
    oceanLens: {
      spots: new Map([["u1", [{ id: "sp1", name: "The Wedge", kind: "surf" }]]]),
      sessions: new Map([["u1", [{ spotId: "sp1", at: "2026-11-30", swell: 4 }]]]),
    },
    meditationLens: {
      sessions: new Map([["u1", [{ id: "m1", minutes: 10, at: "2026-11-30" }]]]),
      moods: new Map([["u1", [{ at: "2026-11-30", mood: "calm" }]]]),
    },
    philosophyLens: {
      channels: new Map([["u1", [{ id: "ch1", name: "Stoics" }]]]),
      debates: new Map([["u1", [{ id: "db1", topic: "Free will" }]]]),
      references: new Map(),
    },
    geologyLens: {
      observations: new Map([["u1", [{ id: "ob1", name: "Basalt outcrop", kind: "outcrop" }]]]),
    },
    historyLens: {
      timelines: new Map([["u1", [{ id: "tl1", name: "Rome", from: -753, to: 476 }]]]),
      figures: new Map([["u1", [{ id: "fg1", name: "Augustus" }]]]),
    },
  };
}

describe("batch 5 flip set", () => {
  it("the flipped set is exactly batches 1–5, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH5].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-5 store survives a restart identical, Maps restored as Maps", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH5) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH5) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH5) {
      assert.deepEqual(fresh[key], STATE[key], `${key} round-trips identical`);
      for (const field of Object.keys(STATE[key])) {
        assert.ok(fresh[key][field] instanceof Map, `${key}.${field} is a real Map again`);
      }
    }
    assert.ok(fresh.cookingLens.mealPlan.get("u1") instanceof Map, "nested Maps restore as Maps");
  });
  it("whiteboardLens — still named out — stays on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    assert.equal(reader.loadStore("whiteboardLens"), null);
    assert.equal(RECORD_BACKED_LENS_KEYS.has("whiteboardLens"), false);
  });
});
