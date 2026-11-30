// CB-1507 item 6, batch 38 — ROOT PLAIN OBJECTS:
// _settings, _personas, _lawEnforcement, game,
// cognitiveReplay, newsParity, federation, telecom,
// codeQuality flip to record-backed persistence. These keys are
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

const PRIOR = ["calendarLens", "researchLens", "messageLens", "fitnessLens", "foodLens", "ecoLens", "threadLens", "agricultureLens", "bioLens", "chatLens", "educationLens", "projectsLens", "scienceLens", "srsLens", "hypothesisLens", "petsLens", "boardLens", "travelLens", "astronomyLens", "cookingLens", "oceanLens", "meditationLens", "philosophyLens", "geologyLens", "historyLens", "photographyLens", "poetryLens", "sportsLens", "forumLens", "galleryLens", "linguisticsLens", "animationLens", "goalsLens", "householdLens", "debateLens", "miningLens", "syncLens", "wellnessLens", "parentingLens", "forestryLens", "landscapingLens", "carpentryLens", "masonryLens", "plumbingLens", "electricalLens", "weldingLens", "hvacLens", "automotiveLens", "aviationLens", "atlasLens", "energyLens", "answersLens", "emergencyServicesLens", "codeLens", "physicsLens", "creatorLens", "graphLens", "engineeringLens", "analyticsLens", "defenseLens", "mlLens", "metalearningLens", "debugLens", "lockLens", "disputesLens", "classroomLens", "hrLens", "marketingLens", "diyLens", "eventsLens", "feedLens", "timelineLens", "newsLens", "podcastLens", "voiceLens", "realestateLens", "studioLens", "artLens", "fashionLens", "musicLens", "gameDesignLens", "legalLens", "lawLens", "mentalHealthLens", "pharmacyLens", "govLens", "healthLens", "insLens", "privacyLens", "adminLens", "auditLens", "securityLens", "commandCenterLens", "attentionLens", "groundingLens", "invariantLens", "collabLens", "reposLens", "docsLens", "databaseLens", "opsLens", "forgeLens", "forkLens", "labLens", "legacyLens", "fractalLens", "dailyLens", "metaLens", "platformLens", "productivityLens", "reasoningLens", "reflectionLens", "rootLens", "savedLens", "schemaLens", "sensorLens", "simLens", "spaceLens", "temporalLens", "toolsLens", "tradesLens", "understandingLens", "urbanPlanningLens", "voteLens", "worldLens", "systemLens", "tickLens", "queueLens", "observeLens", "cognitionLens", "councilLens", "creativeLens", "customLens", "ethicsLens", "neuroLens", "organLens", "paperLens", "quantumLens", "roboticsLens", "resonanceLens", "selfLens", "sandboxLens", "supplychainLens", "tournamentsLens", "transferLens", "worldmodelLens", "agentsLens", "allianceLens", "anonLens", "appMakerLens", "arLens", "artistryLens", "bridgeLens", "commonsenseLens", "criLens", "deitiesLens", "desertLens", "dtusLens", "experienceLens", "goddessLens", "kingdomsLens", "manufacturingLens", "materialsLens", "mentorshipLens", "metacognitionLens", "offlineLens", "psyopsLens", "sufferingLens", "ingestLens", "integrationsLens", "allLens", "affectMood", "conLens", "writingLens", "wellnessTherapy", "logisticsLens", "veterinaryLens", "consultingLens", "nonprofitLens", "homeImprovementLens", "environmentLens", "governmentLens", "dxPlatformLens", "eventTimelineLens", "expeditionJournalLens", "expertModeLens", "exportLens", "filmLens", "filmLensX", "importLens", "inferenceLens", "subWorldsLens", "uxSuite", "worldCreatorLens", "whiteboardLens", "sentinelCases", "sentinelMonitors", "sentinelTimeline", "sentinelScanConfig", "sentinelQueries", "sentinelAlerts", "crisisPlaybookProgress", "crisisTeams", "crisisTimelines", "crisisAlertAcks", "crisisResources", "meshNodes", "meshMessages", "meshQueue", "meshSeq", "ghostHunts", "ghostHistory", "ghostRank", "companionNotifications", "companionPushPrefs", "_companionNotifSeq", "seasonalChallenges", "seasonalCompetitions", "cobuildSessions", "cobuildTasks", "cobuildAnnotations", "craftingGrids", "craftingQueue", "craftingHistory", "craftingDiscoveries", "craftingFavorites", "playerProfiles", "profileVisitors", "_profileVisitorSeq", "mathCAS", "genesisSavedSearches", "digitalTwins", "districtSnapshots", "notaryRecords", "esignLinks", "chemStructures", "chemLabNotebook", "societyCharts", "standardsSaved", "dreamTags", "dreamInterpretations", "globalSavedViews"];
const BATCH38 = ["_settings", "_personas", "_lawEnforcement", "game", "cognitiveReplay", "newsParity", "federation", "telecom", "codeQuality"];
const NAMED_OUT = ["socialLens", "logLens", "entityGraph", "accountingLens", "predictionMarkets"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch38-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    _settings: {
      prefs: new Map([["u1", { theme: "dark", font: 14 }]]),
      security: new Map([["u1", { twoFactorEnabled: false, lastPasswordChange: 5, recoveryCodesIssued: 0 }]]),
      snapshots: new Map(),
    },
    _personas: {
      personas: new Map([["p1", { id: "p1", name: "Sage", userId: "u1" }]]),
      chats: new Map([["c1", { personaId: "p1", userId: "u1", turns: [] }]]),
      ratings: new Map(),
    },
    _lawEnforcement: {
      cases: new Map([["u1", new Map([["cs1", { title: "Noise", status: "open" }]])]]),
      officers: new Map([["u1", [{ id: "of1", name: "Reyes", badge: "12" }]]]),
      warrants: new Map(),
    },
    game: {
      tasks: new Map([["u1", new Map([["t1", { title: "Gather", done: false }]])]]),
      progress: new Map([["u1", { xp: 120, level: 3, gold: 45, streak: 2 }]]),
      xpLog: new Map([["u1", [{ at: 1, xp: 10, gold: 2 }]]]),
    },
    cognitiveReplay: {
      snapshots: new Map([["u1", [{ id: "sn1", at: 7 }]]]),
      moments: new Map(),
    },
    newsParity: {
      alertSubs: new Map([["u1", { topics: ["tech"], level: "all" }]]),
      digestSchedule: new Map([["u1", { hour: 8, days: [1, 3] }]]),
      offline: new Map(),
      alertFeed: new Map(),
    },
    federation: {
      access: new Map([["u1", { "peer.example": { policy: "allow", addedAt: 1 } }]]),
      trustHistory: new Map([["u1", { "peer.example": [{ at: 1, score: 90 }] }]]),
      metrics: new Map(),
    },
    telecom: {
      towers: new Map([["u1", [{ id: "tw1", band: "n78" }]]]),
      seq: new Map([["u1", { tower: 2, spec: 1, out: 1, dt: 1 }]]),
      outages: new Map(),
    },
    codeQuality: {
      scans: new Map([["u1", [{ id: "sc1", score: 88 }]]]),
      issues: new Map([["u1", new Map([["is1", { rule: "no-var", line: 4 }]])]]),
      gates: new Map(),
    },
  };
}

describe("batch 38 flip set", () => {
  it("the flipped set is exactly batches 1–38, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH38].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-38 root object survives a restart identical, Maps restored as Maps", () => {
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
    assert.ok(fresh._settings.prefs instanceof Map, "object-store fields restored as Maps");
    assert.ok(fresh._lawEnforcement.cases.get("u1") instanceof Map, "nested bucket Maps restored");
    assert.ok(fresh.codeQuality.issues.get("u1") instanceof Map, "issue Maps restored");
    assert.deepEqual(fresh.game.progress.get("u1"), { xp: 120, level: 3, gold: 45, streak: 2 }, "game points record intact");
    // The remaining batch-36 keys not exercised above are flipped too.
    for (const key of BATCH38) assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} flipped`);
  });
  it("the named-out stores stay on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of NAMED_OUT) {
      assert.equal(reader.loadStore(key), null, `${key} stays snapshot-backed`);
      assert.equal(RECORD_BACKED_LENS_KEYS.has(key), false, `${key} unflipped`);
    }
  });
});
