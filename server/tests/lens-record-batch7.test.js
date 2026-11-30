// CB-1507 item 6, batch 7 — animationLens, goalsLens, householdLens,
// debateLens, miningLens, syncLens flip to record-backed
// persistence, stacked on batches 1–6. Same proof standard: the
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
  "srsLens", "hypothesisLens", "petsLens", "boardLens", "travelLens", "astronomyLens",
  "cookingLens", "oceanLens", "meditationLens", "philosophyLens", "geologyLens", "historyLens",
  "photographyLens", "poetryLens", "sportsLens", "forumLens", "galleryLens", "linguisticsLens"];
const BATCH7 = ["animationLens", "goalsLens", "householdLens", "debateLens", "miningLens", "syncLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch7-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    animationLens: {
      projects: new Map([["u1", new Map([["ap1", { title: "Bounce", frames: [{ n: 1, strokes: [[0, 0, 5, 5]] }] }]])]]),
    },
    goalsLens: {
      objectives: new Map([["u1", [{ id: "ob1", title: "Ship v1", progress: 40 }]]]),
      checkins: new Map([["u1", [{ objectiveId: "ob1", at: "2026-11-30", note: "on track" }]]]),
      trash: new Map([["u1", [{ id: "ob0", title: "Old" }]]]),
      seq: new Map([["u1", { obj: 2, chk: 1 }]]),
    },
    householdLens: {
      rooms: new Map([["u1", [{ id: "rm1", name: "Kitchen" }]]]),
      tasks: new Map([["u1", [{ id: "tk1", title: "Mop", roomId: "rm1" }]]]),
      vacation: new Map([["u1", null]]),
      meals: new Map(),
    },
    debateLens: {
      debates: new Map([["u1", [{ id: "db1", motion: "This house would…" }]]]),
      shared: new Map([["tok1", { ownerId: "u1", debateId: "db1" }]]),
    },
    miningLens: {
      sites: new Map([["u1", [{ id: "mn1", name: "Claim 9", kind: "placer" }]]]),
    },
    syncLens: {
      devices: new Map([["u1", new Map([["dv1", { name: "Phone", lastSeen: 1 }]])]]),
      logs: new Map([["u1", [{ at: 1, what: "push" }]]]),
      conflicts: new Map(),
      seq: new Map([["u1", 2]]),
    },
  };
}

describe("batch 7 flip set", () => {
  it("the flipped set is exactly batches 1–7, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH7].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-7 store survives a restart identical, Maps restored as Maps", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH7) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH7) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH7) {
      assert.deepEqual(fresh[key], STATE[key], `${key} round-trips identical`);
      for (const field of Object.keys(STATE[key])) {
        assert.ok(fresh[key][field] instanceof Map, `${key}.${field} is a real Map again`);
      }
    }
    assert.ok(fresh.animationLens.projects.get("u1") instanceof Map, "nested Maps restore as Maps");
    assert.equal(fresh.householdLens.vacation.get("u1"), null, "null values inside a Map field survive");
  });
  it("whiteboardLens and logisticsLens — both named out — stay on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    assert.equal(reader.loadStore("whiteboardLens"), null);
    assert.equal(reader.loadStore("logisticsLens"), null);
    assert.equal(RECORD_BACKED_LENS_KEYS.has("logisticsLens"), false);
  });
});
