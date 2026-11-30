// CB-1507 item 6, batch 27 — selfLens, sandboxLens,
// supplychainLens, tournamentsLens, transferLens, worldmodelLens
// flip to record-backed persistence, stacked on batches 1–26.
// Same proof standard: the REAL serialize/hydrate pipeline,
// restart survival, deep equality.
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
  "temporalLens", "toolsLens", "tradesLens", "understandingLens", "urbanPlanningLens", "voteLens",
  "worldLens", "systemLens", "tickLens", "queueLens", "observeLens",
  "cognitionLens", "councilLens", "creativeLens", "customLens", "ethicsLens",
  "neuroLens", "organLens", "paperLens", "quantumLens", "roboticsLens", "resonanceLens"];
const BATCH27 = ["selfLens", "sandboxLens", "supplychainLens", "tournamentsLens", "transferLens", "worldmodelLens"];
const NAMED_OUT = ["whiteboardLens", "logisticsLens", "veterinaryLens", "consultingLens", "nonprofitLens", "homeImprovementLens", "environmentLens", "socialLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch27-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    selfLens: {
      readings: new Map([["u1", [{ id: "sr1", metric: "sleep", v: 7 }]]]),
      goals: new Map([["u1", new Map([["sleep", { target: 8 }]])]]),
      layouts: new Map([["u1", ["tileA", "tileB"]]]),
    },
    sandboxLens: {
      loadouts: new Map([["u1", [{ id: "lo1", name: "Test rig", slots: 3 }]]]),
      replays: new Map([["u1", [{ id: "rp1", frames: 20 }]]]),
      telemetry: new Map(),
    },
    supplychainLens: {
      shipments: new Map([["u1", [{ id: "sh1", from: "A", to: "B", qty: 5 }]]]),
      network: new Map([["u1", { nodes: [{ id: "n1" }], edges: [] }]]),
      workOrders: new Map(),
    },
    tournamentsLens: {
      tournaments: new Map([["u1", [{ id: "tn1", name: "Cup", size: 8, rounds: 3 }]]]),
    },
    transferLens: {
      connectors: new Map([["u1", new Map([["cn1", { kind: "csv", host: "x" }]])]]),
      pipelines: new Map([["u1", new Map([["pl1", { from: "cn1", steps: 2 }]])]]),
      runs: new Map(),
    },
    worldmodelLens: {
      entities: new Map([["u1", new Map([["en1", { type: "city", name: "X" }]])]]),
      relations: new Map([["u1", new Map([["rl1", { from: "en1", to: "en2", kind: "near" }]])]]),
      ingest: new Map(),
    },
  };
}

describe("batch 27 flip set", () => {
  it("the flipped set is exactly batches 1–27, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH27].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-27 store survives a restart identical, Maps restored as Maps", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH27) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH27) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH27) {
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
