// CB-1507 item 6, batch 36 — ROOT-SHAPE KEYS, FIRST GROUP:
// sentinel*, crisis*, mesh*, ghost*, companion*, seasonal*,
// cobuild* flip to record-backed persistence. These keys are
// fields of STATE itself: root Maps (entry records) and one
// root scalar ($root record). Same proof standard: the REAL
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

const PRIOR = ["calendarLens", "researchLens", "messageLens", "fitnessLens", "foodLens", "ecoLens", "threadLens", "agricultureLens", "bioLens", "chatLens", "educationLens", "projectsLens", "scienceLens", "srsLens", "hypothesisLens", "petsLens", "boardLens", "travelLens", "astronomyLens", "cookingLens", "oceanLens", "meditationLens", "philosophyLens", "geologyLens", "historyLens", "photographyLens", "poetryLens", "sportsLens", "forumLens", "galleryLens", "linguisticsLens", "animationLens", "goalsLens", "householdLens", "debateLens", "miningLens", "syncLens", "wellnessLens", "parentingLens", "forestryLens", "landscapingLens", "carpentryLens", "masonryLens", "plumbingLens", "electricalLens", "weldingLens", "hvacLens", "automotiveLens", "aviationLens", "atlasLens", "energyLens", "answersLens", "emergencyServicesLens", "codeLens", "physicsLens", "creatorLens", "graphLens", "engineeringLens", "analyticsLens", "defenseLens", "mlLens", "metalearningLens", "debugLens", "lockLens", "disputesLens", "classroomLens", "hrLens", "marketingLens", "diyLens", "eventsLens", "feedLens", "timelineLens", "newsLens", "podcastLens", "voiceLens", "realestateLens", "studioLens", "artLens", "fashionLens", "musicLens", "gameDesignLens", "legalLens", "lawLens", "mentalHealthLens", "pharmacyLens", "govLens", "healthLens", "insLens", "privacyLens", "adminLens", "auditLens", "securityLens", "commandCenterLens", "attentionLens", "groundingLens", "invariantLens", "collabLens", "reposLens", "docsLens", "databaseLens", "opsLens", "forgeLens", "forkLens", "labLens", "legacyLens", "fractalLens", "dailyLens", "metaLens", "platformLens", "productivityLens", "reasoningLens", "reflectionLens", "rootLens", "savedLens", "schemaLens", "sensorLens", "simLens", "spaceLens", "temporalLens", "toolsLens", "tradesLens", "understandingLens", "urbanPlanningLens", "voteLens", "worldLens", "systemLens", "tickLens", "queueLens", "observeLens", "cognitionLens", "councilLens", "creativeLens", "customLens", "ethicsLens", "neuroLens", "organLens", "paperLens", "quantumLens", "roboticsLens", "resonanceLens", "selfLens", "sandboxLens", "supplychainLens", "tournamentsLens", "transferLens", "worldmodelLens", "agentsLens", "allianceLens", "anonLens", "appMakerLens", "arLens", "artistryLens", "bridgeLens", "commonsenseLens", "criLens", "deitiesLens", "desertLens", "dtusLens", "experienceLens", "goddessLens", "kingdomsLens", "manufacturingLens", "materialsLens", "mentorshipLens", "metacognitionLens", "offlineLens", "psyopsLens", "sufferingLens", "ingestLens", "integrationsLens", "allLens", "affectMood", "conLens", "writingLens", "wellnessTherapy", "logisticsLens", "veterinaryLens", "consultingLens", "nonprofitLens", "homeImprovementLens", "environmentLens", "governmentLens", "dxPlatformLens", "eventTimelineLens", "expeditionJournalLens", "expertModeLens", "exportLens", "filmLens", "filmLensX", "importLens", "inferenceLens", "subWorldsLens", "uxSuite", "worldCreatorLens", "whiteboardLens"];
const BATCH36 = ["sentinelCases", "sentinelMonitors", "sentinelTimeline", "sentinelScanConfig", "sentinelQueries", "sentinelAlerts", "crisisPlaybookProgress", "crisisTeams", "crisisTimelines", "crisisAlertAcks", "crisisResources", "meshNodes", "meshMessages", "meshQueue", "meshSeq", "ghostHunts", "ghostHistory", "ghostRank", "companionNotifications", "companionPushPrefs", "_companionNotifSeq", "seasonalChallenges", "seasonalCompetitions", "cobuildSessions", "cobuildTasks", "cobuildAnnotations"];
const NAMED_OUT = ["socialLens", "logLens", "entityGraph", "craftingGrids", "predictionMarkets"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch36-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    sentinelCases: new Map([["u1", new Map([["case1", { title: "Anomaly", sev: 2 }]])]]),
    sentinelAlerts: new Map([["u1", [{ id: "al1", kind: "spike" }]]]),
    sentinelScanConfig: new Map([["u1", { interval: 60, enabled: true }]]),
    crisisTeams: new Map([["cr1", [{ id: "r1", responder: "u1", role: "lead" }]]]),
    crisisAlertAcks: new Map([["u1", new Set(["a1", "a2"])]]),
    crisisResources: new Map(),
    meshNodes: new Map([["u1", new Map([["n1", { label: "relay", up: true }]])]]),
    meshMessages: new Map([["u1", [{ id: "m1", text: "hi" }]]]),
    meshSeq: new Map([["u1", 41]]),
    ghostHunts: new Map([["u1", new Map([["h1", { site: "mill", done: false }]])]]),
    ghostRank: new Map([["u1", { wins: 2, losses: 1, xp: 40, essence: 3 }]]),
    companionNotifications: new Map([["n1", { userId: "u1", kind: "nudge", at: 5 }]]),
    companionPushPrefs: new Map([["u1", { push: true, quiet: false }]]),
    _companionNotifSeq: 123,
    seasonalChallenges: new Map([["u1", new Map([["ch1", { name: "Harvest", pct: 50 }]])]]),
    seasonalCompetitions: new Map(),
    cobuildSessions: new Map([["s1", { id: "s1", title: "Build", owner: "u1" }]]),
    cobuildTasks: new Map([["s1", new Map([["t1", { title: "Wire", done: true }]])]]),
    cobuildAnnotations: new Map(),
  };
}

describe("batch 36 flip set", () => {
  it("the flipped set is exactly batches 1–36, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH36].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-36 root key survives a restart identical, Maps restored as Maps", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of Object.keys(STATE)) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of Object.keys(STATE)) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of Object.keys(STATE)) {
      assert.deepEqual(fresh[key], STATE[key], `${key} round-trips identical`);
    }
    assert.ok(fresh.sentinelCases instanceof Map, "root Maps restored as Maps");
    assert.ok(fresh.sentinelCases.get("u1") instanceof Map, "nested root Maps restored");
    assert.ok(fresh.crisisAlertAcks.get("u1") instanceof Set, "Set values in root Maps restored as Sets");
    assert.equal(fresh._companionNotifSeq, 123, "the root scalar survives");
    // The remaining batch-36 keys not exercised above are flipped too.
    for (const key of BATCH36) assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} flipped`);
  });
  it("the named-out stores stay on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of NAMED_OUT) {
      assert.equal(reader.loadStore(key), null, `${key} stays snapshot-backed`);
      assert.equal(RECORD_BACKED_LENS_KEYS.has(key), false, `${key} unflipped`);
    }
  });
});
