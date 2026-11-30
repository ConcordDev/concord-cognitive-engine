// CB-1507 item 6, batch 24 — worldLens, systemLens, tickLens,
// queueLens, observeLens flip to record-backed persistence,
// stacked on batches 1–23. Same proof standard: the REAL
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
  "animationLens", "goalsLens", "householdLens", "debateLens", "miningLens", "syncLens",
  "wellnessLens", "parentingLens", "forestryLens", "landscapingLens", "carpentryLens",
  "masonryLens", "plumbingLens", "electricalLens", "weldingLens", "hvacLens", "automotiveLens",
  "aviationLens", "atlasLens", "energyLens", "answersLens", "emergencyServicesLens",
  "codeLens", "physicsLens", "creatorLens", "graphLens", "engineeringLens", "analyticsLens",
  "defenseLens", "mlLens", "metalearningLens", "debugLens", "lockLens", "disputesLens",
  "classroomLens", "hrLens", "marketingLens", "diyLens", "eventsLens",
  "feedLens", "timelineLens", "newsLens", "podcastLens", "voiceLens",
  "realestateLens", "studioLens", "artLens", "fashionLens", "musicLens", "gameDesignLens",
  "legalLens", "lawLens", "mentalHealthLens", "pharmacyLens", "govLens", "healthLens",
  "insLens", "privacyLens", "adminLens", "auditLens", "securityLens",
  "commandCenterLens", "attentionLens", "groundingLens", "invariantLens",
  "collabLens", "reposLens", "docsLens", "databaseLens", "opsLens",
  "forgeLens", "forkLens", "labLens", "legacyLens", "fractalLens",
  "dailyLens", "metaLens", "platformLens", "productivityLens", "reasoningLens", "reflectionLens",
  "rootLens", "savedLens", "schemaLens", "sensorLens", "simLens", "spaceLens",
  "temporalLens", "toolsLens", "tradesLens", "understandingLens", "urbanPlanningLens", "voteLens"];
const BATCH24 = ["worldLens", "systemLens", "tickLens", "queueLens", "observeLens"];
const NAMED_OUT = ["whiteboardLens", "logisticsLens", "veterinaryLens", "consultingLens", "nonprofitLens", "homeImprovementLens", "socialLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch24-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    worldLens: {
      shareCache: new Map([["w1", { title: "Isle", by: "u1" }]]),
      voiceRooms: new Map([["w1:c1", new Set(["u1", "u2"])]]),
      pinnedQuests: new Map([["u1", [{ questId: "q1" }]]]),
      voicePeers: new Map(),
    },
    systemLens: {
      ackedAlerts: new Map([["u1", new Map([["a1", { at: 1, note: "seen" }]])]]),
      dashboards: new Map([["u1", [{ id: "db1", panels: 3 }]]]),
      metricSamples: [{ t: 1, cpu: 0.3 }],
      traces: [{ id: "tr1", ms: 12 }],
    },
    tickLens: {
      samples: new Map([["u1", [{ t: 1, v: 2 }]]]),
      config: new Map([["u1", { hz: 4 }]]),
      alerts: new Map(),
    },
    queueLens: {
      jobs: new Map([["u1", new Map([["j1", { kind: "email", done: false }]])]]),
      queues: new Map([["u1", new Map([["main", { paused: false, concurrency: 2 }]])]]),
      throughput: new Map(),
    },
    observeLens: {
      metrics: new Map([["u1", new Map([["lat", [{ ts: 1, value: 9, tags: {} }]]])]]),
      logs: new Map([["u1", [{ id: "lg1", msg: "boot" }]]]),
      oncall: new Map(),
    },
  };
}

describe("batch 24 flip set", () => {
  it("the flipped set is exactly batches 1–24, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH24].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-24 store survives a restart identical, Maps and Sets restored as themselves", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH24) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH24) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH24) {
      assert.deepEqual(fresh[key], STATE[key], `${key} round-trips identical`);
      for (const field of Object.keys(STATE[key])) {
        if (STATE[key][field] instanceof Map) {
          assert.ok(fresh[key][field] instanceof Map, `${key}.${field} is a real Map again`);
        }
      }
    }
    assert.ok(fresh.worldLens.voiceRooms.get("w1:c1") instanceof Set, "Sets as Map values are real Sets again");
    assert.deepEqual(fresh.systemLens.metricSamples, STATE.systemLens.metricSamples, "the array fields round-trip with the Maps");
  });
  it("the named-out stores stay on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of NAMED_OUT) {
      assert.equal(reader.loadStore(key), null, `${key} stays snapshot-backed`);
      assert.equal(RECORD_BACKED_LENS_KEYS.has(key), false, `${key} unflipped`);
    }
  });
});
