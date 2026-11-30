// CB-1507 item 6, batch 13 — classroomLens, hrLens, marketingLens,
// diyLens, eventsLens flip to record-backed persistence, stacked
// on batches 1–12. Same proof standard: the REAL serialize/hydrate
// pipeline, restart survival, deep equality.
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
  "animationLens", "goalsLens", "householdLens", "debateLens", "miningLens", "syncLens",
  "wellnessLens", "parentingLens", "forestryLens", "landscapingLens", "carpentryLens",
  "masonryLens", "plumbingLens", "electricalLens", "weldingLens", "hvacLens", "automotiveLens",
  "aviationLens", "atlasLens", "energyLens", "answersLens", "emergencyServicesLens",
  "codeLens", "physicsLens", "creatorLens", "graphLens", "engineeringLens", "analyticsLens",
  "defenseLens", "mlLens", "metalearningLens", "debugLens", "lockLens", "disputesLens"];
const BATCH13 = ["classroomLens", "hrLens", "marketingLens", "diyLens", "eventsLens"];
const NAMED_OUT = ["whiteboardLens", "logisticsLens", "veterinaryLens", "consultingLens", "nonprofitLens", "homeImprovementLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch13-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    classroomLens: {
      assignments: new Map([["u1", [{ id: "as1", title: "Essay", due: "2026-12-05" }]]]),
      grades: new Map([["u1", new Map([["as1", { score: 92 }]])]]),
      quizzes: new Map(),
    },
    hrLens: {
      employees: new Map([["u1", [{ id: "em1", name: "Jo", role: "tech" }]]]),
      payRuns: new Map([["u1", [{ id: "pr1", period: "2026-11", total: 5000 }]]]),
      i9Records: new Map([["u1", [{ employeeId: "em1", verified: true }]]]),
      timeclock: new Map(),
    },
    marketingLens: {
      campaigns: new Map([["u1", [{ id: "cp1", name: "Launch", budget: 300 }]]]),
      leads: new Map([["u1", [{ id: "ld1", email: "a@b.c", score: 7 }]]]),
      emailSends: new Map([["u1", [{ campaignId: "cp1", sent: 40, failed: 1 }]]]),
      seoAudits: new Map(),
    },
    diyLens: {
      projects: new Map([["u1", [{ id: "dy1", title: "Shelf", steps: 5 }]]]),
      published: new Map([["dy1", { project: { id: "dy1" }, owner: "u1" }]]),
    },
    eventsLens: {
      events: new Map([["u1", [{ id: "ev1", name: "Meetup", at: "2026-12-10", rsvps: 12 }]]]),
    },
  };
}

describe("batch 13 flip set", () => {
  it("the flipped set is exactly batches 1–13, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH13].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-13 store survives a restart identical, Maps restored as Maps", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH13) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH13) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH13) {
      assert.deepEqual(fresh[key], STATE[key], `${key} round-trips identical`);
      for (const field of Object.keys(STATE[key])) {
        assert.ok(fresh[key][field] instanceof Map, `${key}.${field} is a real Map again`);
      }
    }
  });
  it("the named-out stores stay on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of NAMED_OUT) {
      assert.equal(reader.loadStore(key), null, `${key} stays snapshot-backed`);
      assert.equal(RECORD_BACKED_LENS_KEYS.has(key), false, `${key} unflipped`);
    }
  });
});
