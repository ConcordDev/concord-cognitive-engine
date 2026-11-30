// CB-1507 item 6, batch 34 — dxPlatformLens, eventTimelineLens,
// expeditionJournalLens, expertModeLens, exportLens, filmLens,
// filmLensX, importLens, inferenceLens, subWorldsLens, uxSuite,
// worldCreatorLens flip to record-backed persistence. Same proof
// standard: the REAL serialize/hydrate pipeline, restart
// survival, deep equality.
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
  "selfLens", "sandboxLens", "supplychainLens", "tournamentsLens", "transferLens", "worldmodelLens",
  "agentsLens", "allianceLens", "anonLens", "appMakerLens", "arLens", "artistryLens",
  "bridgeLens", "commonsenseLens", "criLens", "deitiesLens", "desertLens", "dtusLens",
  "experienceLens", "goddessLens", "kingdomsLens", "manufacturingLens", "materialsLens", "mentorshipLens",
  "metacognitionLens", "offlineLens", "psyopsLens", "sufferingLens", "ingestLens", "integrationsLens",
  "allLens", "affectMood", "conLens", "writingLens", "wellnessTherapy",
  "logisticsLens", "veterinaryLens", "consultingLens", "nonprofitLens", "homeImprovementLens", "environmentLens", "governmentLens"];
const BATCH34 = ["dxPlatformLens", "eventTimelineLens", "expeditionJournalLens", "expertModeLens", "exportLens", "filmLens", "filmLensX", "importLens", "inferenceLens", "subWorldsLens", "uxSuite", "worldCreatorLens"];
const NAMED_OUT = ["whiteboardLens", "socialLens", "logLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch34-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    dxPlatformLens: {
      codebases: new Map([["u1", new Map([["cb1", { name: "repo", lang: "js" }]])]]),
      analytics: new Map([["u1", { fires: [1, 2], outcomes: [] }]]),
    },
    eventTimelineLens: {
      views: new Map([["u1", [{ id: "v1", name: "Week", range: 7 }]]]),
    },
    expeditionJournalLens: {
      progress: new Map([["u1", new Map([["w1", new Map([["s1", { done: true, completedAt: "t" }]])]])]]),
      entries: new Map([["u1", [{ id: "je1", text: "Day 1" }]]]),
    },
    expertModeLens: {
      threads: new Map([["t1", { id: "t1", userId: "u1", title: "Q", turns: [] }]]),
      shares: new Map(),
    },
    exportLens: {
      schedules: new Map([["u1", [{ id: "xs1", cron: "daily" }]]]),
      cursors: new Map([["u1", { src: 123 }]]),
    },
    filmLens: {
      projects: new Map([["u1", [{ id: "fp1", title: "Short" }]]]),
      budget: new Map([["u1", [{ id: "fb1", line: "camera", amt: 500 }]]]),
      markers: new Map(),
    },
    filmLensX: {
      revisions: new Map([["u1", [{ id: "fr1", clip: "c1", note: "trim" }]]]),
      festivals: new Map([["u1", [{ id: "ff1", name: "Fest", status: "applied" }]]]),
    },
    importLens: {
      sessions: new Map([["u1", [{ id: "is1", rows: 40, ok: true }]]]),
      snapshots: new Map(),
    },
    inferenceLens: {
      kb: new Map([["u1", { facts: [{ f: "a" }], rules: [] }]]),
    },
    subWorldsLens: {
      worlds: new Map([["u1", [{ id: "sw1", name: "Vale" }]]]),
      favorites: new Map([["u1", new Set(["sw1"])]]),
    },
    uxSuite: {
      propOverrides: new Map([["u1", new Map([["Button", { size: "lg" }]])]]),
      favourites: new Map([["u1", new Set(["Button"])]]),
    },
    worldCreatorLens: {
      drafts: new Map([["u1", [{ id: "wd1", name: "Realm", step: 2 }]]]),
    },
  };
}

describe("batch 34 flip set", () => {
  it("the flipped set is exactly batches 1–34, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH34].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-34 store survives a restart identical, Maps restored as Maps", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH34) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH34) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH34) {
      assert.deepEqual(fresh[key], STATE[key], `${key} round-trips identical`);
      for (const field of Object.keys(STATE[key])) {
        assert.ok(fresh[key][field] instanceof Map, `${key}.${field} is a real Map again`);
      }
    }
    assert.ok(fresh.subWorldsLens.favorites.get("u1") instanceof Set, "Set values inside Maps restored as Sets");
    assert.ok(fresh.uxSuite.favourites.get("u1") instanceof Set, "uxSuite favourites Set restored");
  });
  it("the named-out stores stay on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of NAMED_OUT) {
      assert.equal(reader.loadStore(key), null, `${key} stays snapshot-backed`);
      assert.equal(RECORD_BACKED_LENS_KEYS.has(key), false, `${key} unflipped`);
    }
  });
});
