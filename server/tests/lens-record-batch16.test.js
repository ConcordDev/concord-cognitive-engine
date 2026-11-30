// CB-1507 item 6, batch 16 — legalLens, lawLens, mentalHealthLens,
// pharmacyLens, govLens, healthLens flip to record-backed
// persistence, stacked on batches 1–15. Same proof standard: the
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
  "photographyLens", "poetryLens", "sportsLens", "forumLens", "galleryLens", "linguisticsLens",
  "animationLens", "goalsLens", "householdLens", "debateLens", "miningLens", "syncLens",
  "wellnessLens", "parentingLens", "forestryLens", "landscapingLens", "carpentryLens",
  "masonryLens", "plumbingLens", "electricalLens", "weldingLens", "hvacLens", "automotiveLens",
  "aviationLens", "atlasLens", "energyLens", "answersLens", "emergencyServicesLens",
  "codeLens", "physicsLens", "creatorLens", "graphLens", "engineeringLens", "analyticsLens",
  "defenseLens", "mlLens", "metalearningLens", "debugLens", "lockLens", "disputesLens",
  "classroomLens", "hrLens", "marketingLens", "diyLens", "eventsLens",
  "feedLens", "timelineLens", "newsLens", "podcastLens", "voiceLens",
  "realestateLens", "studioLens", "artLens", "fashionLens", "musicLens", "gameDesignLens"];
const BATCH16 = ["legalLens", "lawLens", "mentalHealthLens", "pharmacyLens", "govLens", "healthLens"];
const NAMED_OUT = ["whiteboardLens", "logisticsLens", "veterinaryLens", "consultingLens", "nonprofitLens", "homeImprovementLens", "socialLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch16-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    legalLens: {
      cases: new Map([["u1", [{ id: "lc1", title: "Smith v.", status: "open" }]]]),
      trustTxns: new Map([["u1", [{ id: "tt1", acct: "ta1", amt: 500, kind: "deposit" }]]]),
      esignEnv: new Map([["u1", new Map([["en1", { status: "sent" }]])]]),
      seq: new Map([["u1", { matter: 2 }]]),
    },
    lawLens: {
      contracts: new Map([["u1", [{ id: "ct1", title: "NDA", parties: 2 }]]]),
      searchAlerts: new Map(),
    },
    mentalHealthLens: {
      sessions: new Map([["u1", [{ id: "ms1", at: "2026-11-30", kind: "cbt" }]]]),
      moods: new Map([["u1", [{ at: "2026-11-30", score: 6 }]]]),
      safetyPlan: new Map([["u1", { steps: ["call", "breathe"] }]]),
      worksheets: new Map(),
    },
    pharmacyLens: {
      medications: new Map([["u1", [{ id: "md1", name: "Med", dose: "10mg" }]]]),
      doses: new Map([["u1", [{ medId: "md1", at: "2026-11-30T08:00", taken: true }]]]),
      autoReorder: new Map(),
    },
    govLens: {
      foiaRequests: new Map([["u1", [{ id: "fq1", agency: "City", status: "pending" }]]]),
    },
    healthLens: {
      medications: new Map([["u1", [{ id: "hm1", name: "Med" }]]]),
      records: new Map([["u1", [{ id: "hr1", kind: "lab", at: "2026-11-01" }]]]),
      doseLog: new Map(),
    },
  };
}

describe("batch 16 flip set", () => {
  it("the flipped set is exactly batches 1–16, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH16].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-16 store survives a restart identical, Maps restored as Maps", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH16) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH16) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH16) {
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
