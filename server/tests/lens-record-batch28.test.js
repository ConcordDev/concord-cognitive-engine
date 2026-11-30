// CB-1507 item 6, batch 28 — agentsLens, allianceLens, anonLens,
// appMakerLens, arLens, artistryLens flip to record-backed
// persistence, stacked on batches 1–27. Same proof standard: the
// REAL serialize/hydrate pipeline, restart survival, deep
// equality.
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
  "neuroLens", "organLens", "paperLens", "quantumLens", "roboticsLens", "resonanceLens",
  "selfLens", "sandboxLens", "supplychainLens", "tournamentsLens", "transferLens", "worldmodelLens"];
const BATCH28 = ["agentsLens", "allianceLens", "anonLens", "appMakerLens", "arLens", "artistryLens"];
const NAMED_OUT = ["whiteboardLens", "logisticsLens", "veterinaryLens", "consultingLens", "nonprofitLens", "homeImprovementLens", "environmentLens", "socialLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch28-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    agentsLens: {
      runs: new Map([["u1", [{ id: "rn1", agent: "a1", status: "done" }]]]),
      threads: new Map([["u1", new Map([["a1", { msgs: 3 }]])]]),
      templateInstalls: new Map(),
    },
    allianceLens: {
      alliances: new Map([["al1", { name: "Pact", members: 4 }]]),
      messages: new Map([["ch1", [{ userId: "u1", text: "hi", at: 1 }]]]),
      seq: 9,
    },
    anonLens: {
      identities: new Map([["u1", { alias: "fox", key: "k" }]]),
      userConvs: new Map([["u1", new Set(["cv1", "cv2"])]]),
      budgets: new Map(),
    },
    appMakerLens: {
      projects: new Map([["u1", [{ id: "ap1", name: "App", screens: 2 }]]]),
      questGraphs: new Map([["u1", [{ id: "qg1", nodes: 3 }]]]),
    },
    arLens: {
      scenes: new Map([["u1", new Map([["sc1", { name: "Room", anchors: 2 }]])]]),
      captures: new Map([["u1", new Map([["cp1", { at: 1, kind: "photo" }]])]]),
    },
    artistryLens: {
      projects: new Map([["u1", [{ id: "at1", title: "Piece", medium: "ink" }]]]),
      follows: new Map([["u1", ["u2"]]]),
      dmThreads: new Map(),
    },
  };
}

describe("batch 28 flip set", () => {
  it("the flipped set is exactly batches 1–28, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH28].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-28 store survives a restart identical, Maps and Sets restored as themselves", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH28) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH28) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH28) {
      assert.deepEqual(fresh[key], STATE[key], `${key} round-trips identical`);
      for (const field of Object.keys(STATE[key])) {
        if (STATE[key][field] instanceof Map) {
          assert.ok(fresh[key][field] instanceof Map, `${key}.${field} is a real Map again`);
        }
      }
    }
    assert.ok(fresh.anonLens.userConvs.get("u1") instanceof Set, "Sets as Map values are real Sets again");
    assert.equal(fresh.allianceLens.seq, 9, "the scalar field round-trips with the Maps");
  });
  it("the named-out stores stay on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of NAMED_OUT) {
      assert.equal(reader.loadStore(key), null, `${key} stays snapshot-backed`);
      assert.equal(RECORD_BACKED_LENS_KEYS.has(key), false, `${key} unflipped`);
    }
  });
});
