// CB-1507 item 6, batch 8 — wellnessLens, parentingLens, forestryLens,
// landscapingLens, carpentryLens flip to record-backed persistence,
// stacked on batches 1–7. Same proof standard: the REAL
// serialize/hydrate pipeline, restart survival, deep equality.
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
  "photographyLens", "poetryLens", "sportsLens", "forumLens", "galleryLens", "linguisticsLens",
  "animationLens", "goalsLens", "householdLens", "debateLens", "miningLens", "syncLens"];
const BATCH8 = ["wellnessLens", "parentingLens", "forestryLens", "landscapingLens", "carpentryLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch8-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    wellnessLens: {
      metrics: new Map([["u1", [{ kind: "weight", value: 80, at: "2026-11-30" }]]]),
      habits: new Map([["u1", [{ id: "hb1", name: "Read" }]]]),
      checkins: new Map([["u1", new Map([["hb1", new Map([["2026-11-30", true]])]])]]),
      seq: new Map([["u1", { habit: 2 }]]),
    },
    parentingLens: {
      children: new Map([["u1", [{ id: "kd1", name: "Kid", born: "2025-01-01" }]]]),
      feeds: new Map([["u1", [{ at: "2026-11-30T08:00", ml: 120 }]]]),
      milestones: new Map([["u1", [{ name: "First steps", at: "2026-11-01" }]]]),
      shareCodes: new Map(),
    },
    forestryLens: {
      stands: new Map([["u1", [{ id: "st1", name: "North 40", acres: 40 }]]]),
      carbonCredits: new Map([["u1", [{ year: 2026, tonnes: 12.5 }]]]),
      cruises: new Map(),
    },
    landscapingLens: {
      beds: new Map([["u1", [{ id: "bd1", name: "Front bed", plants: ["hosta"] }]]]),
      proposals: new Map([["u1", [{ id: "pr1", client: "Ng", total: 900 }]]]),
      healthDiary: new Map(),
    },
    carpentryLens: {
      photoLogs: new Map([["u1", [{ id: "pl1", jobId: "jb1", note: "framing done" }]]]),
      crew: new Map([["u1", [{ id: "cr1", name: "Sam", role: "lead" }]]]),
      activeTimers: new Map([["u1", new Map([["jb1", 1730000000000]])]]),
    },
  };
}

describe("batch 8 flip set", () => {
  it("the flipped set is exactly batches 1–8, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH8].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-8 store survives a restart identical, Maps restored as Maps", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH8) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH8) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH8) {
      assert.deepEqual(fresh[key], STATE[key], `${key} round-trips identical`);
      for (const field of Object.keys(STATE[key])) {
        assert.ok(fresh[key][field] instanceof Map, `${key}.${field} is a real Map again`);
      }
    }
    assert.ok(fresh.wellnessLens.checkins.get("u1").get("hb1") instanceof Map, "triple-nested Maps restore as Maps");
  });
  it("the named-out stores — whiteboard, logistics, veterinary — stay on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of ["whiteboardLens", "logisticsLens", "veterinaryLens"]) {
      assert.equal(reader.loadStore(key), null, `${key} stays snapshot-backed`);
      assert.equal(RECORD_BACKED_LENS_KEYS.has(key), false, `${key} unflipped`);
    }
  });
});
