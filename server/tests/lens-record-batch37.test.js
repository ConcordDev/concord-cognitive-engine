// CB-1507 item 6, batch 37 — ROOT-SHAPE KEYS, SECOND GROUP:
// crafting*, profile roots, mathCAS, genesis, digitalTwins,
// district, notary, esign, chem, society, standards, dreams,
// global flip to record-backed persistence. These keys are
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

const PRIOR = ["calendarLens", "researchLens", "messageLens", "fitnessLens", "foodLens", "ecoLens", "threadLens", "agricultureLens", "bioLens", "chatLens", "educationLens", "projectsLens", "scienceLens", "srsLens", "hypothesisLens", "petsLens", "boardLens", "travelLens", "astronomyLens", "cookingLens", "oceanLens", "meditationLens", "philosophyLens", "geologyLens", "historyLens", "photographyLens", "poetryLens", "sportsLens", "forumLens", "galleryLens", "linguisticsLens", "animationLens", "goalsLens", "householdLens", "debateLens", "miningLens", "syncLens", "wellnessLens", "parentingLens", "forestryLens", "landscapingLens", "carpentryLens", "masonryLens", "plumbingLens", "electricalLens", "weldingLens", "hvacLens", "automotiveLens", "aviationLens", "atlasLens", "energyLens", "answersLens", "emergencyServicesLens", "codeLens", "physicsLens", "creatorLens", "graphLens", "engineeringLens", "analyticsLens", "defenseLens", "mlLens", "metalearningLens", "debugLens", "lockLens", "disputesLens", "classroomLens", "hrLens", "marketingLens", "diyLens", "eventsLens", "feedLens", "timelineLens", "newsLens", "podcastLens", "voiceLens", "realestateLens", "studioLens", "artLens", "fashionLens", "musicLens", "gameDesignLens", "legalLens", "lawLens", "mentalHealthLens", "pharmacyLens", "govLens", "healthLens", "insLens", "privacyLens", "adminLens", "auditLens", "securityLens", "commandCenterLens", "attentionLens", "groundingLens", "invariantLens", "collabLens", "reposLens", "docsLens", "databaseLens", "opsLens", "forgeLens", "forkLens", "labLens", "legacyLens", "fractalLens", "dailyLens", "metaLens", "platformLens", "productivityLens", "reasoningLens", "reflectionLens", "rootLens", "savedLens", "schemaLens", "sensorLens", "simLens", "spaceLens", "temporalLens", "toolsLens", "tradesLens", "understandingLens", "urbanPlanningLens", "voteLens", "worldLens", "systemLens", "tickLens", "queueLens", "observeLens", "cognitionLens", "councilLens", "creativeLens", "customLens", "ethicsLens", "neuroLens", "organLens", "paperLens", "quantumLens", "roboticsLens", "resonanceLens", "selfLens", "sandboxLens", "supplychainLens", "tournamentsLens", "transferLens", "worldmodelLens", "agentsLens", "allianceLens", "anonLens", "appMakerLens", "arLens", "artistryLens", "bridgeLens", "commonsenseLens", "criLens", "deitiesLens", "desertLens", "dtusLens", "experienceLens", "goddessLens", "kingdomsLens", "manufacturingLens", "materialsLens", "mentorshipLens", "metacognitionLens", "offlineLens", "psyopsLens", "sufferingLens", "ingestLens", "integrationsLens", "allLens", "affectMood", "conLens", "writingLens", "wellnessTherapy", "logisticsLens", "veterinaryLens", "consultingLens", "nonprofitLens", "homeImprovementLens", "environmentLens", "governmentLens", "dxPlatformLens", "eventTimelineLens", "expeditionJournalLens", "expertModeLens", "exportLens", "filmLens", "filmLensX", "importLens", "inferenceLens", "subWorldsLens", "uxSuite", "worldCreatorLens", "whiteboardLens", "sentinelCases", "sentinelMonitors", "sentinelTimeline", "sentinelScanConfig", "sentinelQueries", "sentinelAlerts", "crisisPlaybookProgress", "crisisTeams", "crisisTimelines", "crisisAlertAcks", "crisisResources", "meshNodes", "meshMessages", "meshQueue", "meshSeq", "ghostHunts", "ghostHistory", "ghostRank", "companionNotifications", "companionPushPrefs", "_companionNotifSeq", "seasonalChallenges", "seasonalCompetitions", "cobuildSessions", "cobuildTasks", "cobuildAnnotations"];
const BATCH37 = ["craftingGrids", "craftingQueue", "craftingHistory", "craftingDiscoveries", "craftingFavorites", "playerProfiles", "profileVisitors", "_profileVisitorSeq", "mathCAS", "genesisSavedSearches", "digitalTwins", "districtSnapshots", "notaryRecords", "esignLinks", "chemStructures", "chemLabNotebook", "societyCharts", "standardsSaved", "dreamTags", "dreamInterpretations", "globalSavedViews"];
const NAMED_OUT = ["socialLens", "logLens", "entityGraph", "_settings", "predictionMarkets"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch37-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    craftingGrids: new Map([["u1", [{ id: "g1", w: 4, h: 4, cells: [] }]]]),
    craftingQueue: new Map([["u1", new Map([["q1", { item: "ingot", qty: 2 }]])]]),
    craftingFavorites: new Map(),
    playerProfiles: new Map([["u1", { name: "Ace", level: 7, badges: ["b1"] }]]),
    profileVisitors: new Map([["u1", [{ visitor: "u2", at: 9 }]]]),
    _profileVisitorSeq: 88,
    mathCAS: new Map([["u1", { history: [{ expr: "x^2", at: 1 }] }]]),
    genesisSavedSearches: new Map([["u1", [{ id: "gs1", q: "fern" }]]]),
    digitalTwins: new Map([["u1", new Map([["tw1", { name: "Twin", state: { rpm: 40 } }]])]]),
    districtSnapshots: new Map([["d1", [{ at: 5, pop: 120 }]]]),
    notaryRecords: new Map([["u1", [{ id: "nr1", doc: "deed", at: 3 }]]]),
    esignLinks: new Map([["tok1", { docId: "d1", signer: "u1", used: false }]]),
    chemStructures: new Map([["u1", new Map([["st1", { smiles: "CCO", name: "ethanol" }]])]]),
    chemLabNotebook: new Map([["u1", [{ id: "nb1", text: "titration", at: 2 }]]]),
    societyCharts: new Map([["sh1", { kind: "bar", title: "Cohorts" }]]),
    standardsSaved: new Map([["u1", new Map([["sv1", { code: "ISO-1", note: "keep" }]])]]),
    dreamTags: new Map([["u1", new Map([["dr1", ["flying", "water"]]])]]),
    dreamInterpretations: new Map([["u1", new Map([["dr1", { text: "freedom", at: 4 }]])]]),
    globalSavedViews: new Map([["u1", [{ id: "gv1", name: "Overview", filters: {} }]]]),
    craftingHistory: new Map(),
    craftingDiscoveries: new Map([["u1", [{ id: "dc1", recipe: "r1" }]]]),
  };
}

describe("batch 37 flip set", () => {
  it("the flipped set is exactly batches 1–37, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH37].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-37 root key survives a restart identical, Maps restored as Maps", () => {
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
    assert.ok(fresh.craftingGrids instanceof Map, "root Maps restored as Maps");
    assert.ok(fresh.craftingQueue.get("u1") instanceof Map, "nested root Maps restored");
    assert.ok(fresh.digitalTwins.get("u1") instanceof Map, "twin Maps restored");
    assert.equal(fresh._profileVisitorSeq, 88, "the root scalar survives");
    // The remaining batch-36 keys not exercised above are flipped too.
    for (const key of BATCH37) assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} flipped`);
  });
  it("the named-out stores stay on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of NAMED_OUT) {
      assert.equal(reader.loadStore(key), null, `${key} stays snapshot-backed`);
      assert.equal(RECORD_BACKED_LENS_KEYS.has(key), false, `${key} unflipped`);
    }
  });
});
