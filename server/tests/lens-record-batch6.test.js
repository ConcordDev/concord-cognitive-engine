// CB-1507 item 6, batch 6 — photographyLens, poetryLens, sportsLens,
// forumLens, galleryLens, linguisticsLens flip to record-backed
// persistence, stacked on batches 1–5. Same proof standard: the
// REAL serialize/hydrate pipeline, restart survival, deep equality.
// forumLens is the first mixed-field store (Maps + one array field).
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
  "srsLens", "hypothesisLens", "petsLens", "boardLens", "travelLens", "astronomyLens",
  "cookingLens", "oceanLens", "meditationLens", "philosophyLens", "geologyLens", "historyLens"];
const BATCH6 = ["photographyLens", "poetryLens", "sportsLens", "forumLens", "galleryLens", "linguisticsLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch6-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    photographyLens: {
      photos: new Map([["u1", [{ id: "ph1", name: "Dune", w: 6000 }]]]),
      albums: new Map([["u1", [{ id: "al1", name: "Desert" }]]]),
      presets: new Map(),
      toneCurves: new Map([["u1", [{ id: "tc1", points: [[0, 0], [255, 240]] }]]]),
    },
    poetryLens: {
      poems: new Map([["u1", [{ id: "po1", title: "Ode", lines: 12 }]]]),
      favorites: new Map([["u1", ["po9"]]]),
      recordings: new Map(),
    },
    sportsLens: {
      teams: new Map([["u1", [{ id: "tm1", name: "Rovers" }]]]),
      predictions: new Map([["u1", [{ gameId: "g1", pick: "home" }]]]),
      brackets: new Map([["u1", new Map([["r1", "tm1"]])]]),
      watchlist: new Map(),
    },
    forumLens: {
      categories: new Map([["cat1", { name: "General" }]]),
      topics: new Map([["u1", [{ id: "tp1", title: "Hello" }]]]),
      posts: new Map([["u1", [{ id: "ps1", topicId: "tp1", body: "First" }]]]),
      foldedIds: ["tp0", "tp00"],
      saves: new Map(),
    },
    galleryLens: {
      collections: new Map([["u1", [{ id: "gc1", name: "Light" }]]]),
      exhibits: new Map([["u1", new Map([["ex1", { title: "Show" }]])]]),
      viewHistory: new Map(),
    },
    linguisticsLens: {
      words: new Map([["u1", [{ word: "serendipity", lang: "en" }]]]),
      progress: new Map([["u1", { points: 120, streak: 3 }]]),
      decks: new Map(),
    },
  };
}

describe("batch 6 flip set", () => {
  it("the flipped set is exactly batches 1–6, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH6].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-6 store survives a restart identical, Maps restored as Maps", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH6) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH6) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH6) {
      assert.deepEqual(fresh[key], STATE[key], `${key} round-trips identical`);
      for (const field of Object.keys(STATE[key])) {
        if (STATE[key][field] instanceof Map) {
          assert.ok(fresh[key][field] instanceof Map, `${key}.${field} is a real Map again`);
        }
      }
    }
    assert.deepEqual(fresh.forumLens.foldedIds, ["tp0", "tp00"], "the array field round-trips with the Maps");
    assert.ok(fresh.sportsLens.brackets.get("u1") instanceof Map, "nested Maps restore as Maps");
  });
  it("whiteboardLens — still named out — stays on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    assert.equal(reader.loadStore("whiteboardLens"), null);
    assert.equal(RECORD_BACKED_LENS_KEYS.has("whiteboardLens"), false);
  });
});
