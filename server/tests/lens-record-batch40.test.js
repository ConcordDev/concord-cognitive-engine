// CB-1507 item 6, batch 40 — ROOT MONEY KEYS + INHERITANCE PAIR:
// predictionMarkets, inheritPacts, insAms,
// serviceListings, serviceOrders, inheritanceEstates,
// inheritanceNotices flip — the lens-key migration closes to record-backed persistence. These keys are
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

const PRIOR = ["calendarLens", "researchLens", "messageLens", "fitnessLens", "foodLens", "ecoLens", "threadLens", "agricultureLens", "bioLens", "chatLens", "educationLens", "projectsLens", "scienceLens", "srsLens", "hypothesisLens", "petsLens", "boardLens", "travelLens", "astronomyLens", "cookingLens", "oceanLens", "meditationLens", "philosophyLens", "geologyLens", "historyLens", "photographyLens", "poetryLens", "sportsLens", "forumLens", "galleryLens", "linguisticsLens", "animationLens", "goalsLens", "householdLens", "debateLens", "miningLens", "syncLens", "wellnessLens", "parentingLens", "forestryLens", "landscapingLens", "carpentryLens", "masonryLens", "plumbingLens", "electricalLens", "weldingLens", "hvacLens", "automotiveLens", "aviationLens", "atlasLens", "energyLens", "answersLens", "emergencyServicesLens", "codeLens", "physicsLens", "creatorLens", "graphLens", "engineeringLens", "analyticsLens", "defenseLens", "mlLens", "metalearningLens", "debugLens", "lockLens", "disputesLens", "classroomLens", "hrLens", "marketingLens", "diyLens", "eventsLens", "feedLens", "timelineLens", "newsLens", "podcastLens", "voiceLens", "realestateLens", "studioLens", "artLens", "fashionLens", "musicLens", "gameDesignLens", "legalLens", "lawLens", "mentalHealthLens", "pharmacyLens", "govLens", "healthLens", "insLens", "privacyLens", "adminLens", "auditLens", "securityLens", "commandCenterLens", "attentionLens", "groundingLens", "invariantLens", "collabLens", "reposLens", "docsLens", "databaseLens", "opsLens", "forgeLens", "forkLens", "labLens", "legacyLens", "fractalLens", "dailyLens", "metaLens", "platformLens", "productivityLens", "reasoningLens", "reflectionLens", "rootLens", "savedLens", "schemaLens", "sensorLens", "simLens", "spaceLens", "temporalLens", "toolsLens", "tradesLens", "understandingLens", "urbanPlanningLens", "voteLens", "worldLens", "systemLens", "tickLens", "queueLens", "observeLens", "cognitionLens", "councilLens", "creativeLens", "customLens", "ethicsLens", "neuroLens", "organLens", "paperLens", "quantumLens", "roboticsLens", "resonanceLens", "selfLens", "sandboxLens", "supplychainLens", "tournamentsLens", "transferLens", "worldmodelLens", "agentsLens", "allianceLens", "anonLens", "appMakerLens", "arLens", "artistryLens", "bridgeLens", "commonsenseLens", "criLens", "deitiesLens", "desertLens", "dtusLens", "experienceLens", "goddessLens", "kingdomsLens", "manufacturingLens", "materialsLens", "mentorshipLens", "metacognitionLens", "offlineLens", "psyopsLens", "sufferingLens", "ingestLens", "integrationsLens", "allLens", "affectMood", "conLens", "writingLens", "wellnessTherapy", "logisticsLens", "veterinaryLens", "consultingLens", "nonprofitLens", "homeImprovementLens", "environmentLens", "governmentLens", "dxPlatformLens", "eventTimelineLens", "expeditionJournalLens", "expertModeLens", "exportLens", "filmLens", "filmLensX", "importLens", "inferenceLens", "subWorldsLens", "uxSuite", "worldCreatorLens", "whiteboardLens", "sentinelCases", "sentinelMonitors", "sentinelTimeline", "sentinelScanConfig", "sentinelQueries", "sentinelAlerts", "crisisPlaybookProgress", "crisisTeams", "crisisTimelines", "crisisAlertAcks", "crisisResources", "meshNodes", "meshMessages", "meshQueue", "meshSeq", "ghostHunts", "ghostHistory", "ghostRank", "companionNotifications", "companionPushPrefs", "_companionNotifSeq", "seasonalChallenges", "seasonalCompetitions", "cobuildSessions", "cobuildTasks", "cobuildAnnotations", "craftingGrids", "craftingQueue", "craftingHistory", "craftingDiscoveries", "craftingFavorites", "playerProfiles", "profileVisitors", "_profileVisitorSeq", "mathCAS", "genesisSavedSearches", "digitalTwins", "districtSnapshots", "notaryRecords", "esignLinks", "chemStructures", "chemLabNotebook", "societyCharts", "standardsSaved", "dreamTags", "dreamInterpretations", "globalSavedViews", "_settings", "_personas", "_lawEnforcement", "game", "cognitiveReplay", "newsParity", "federation", "telecom", "codeQuality", "accountingLens", "cryptoLens", "financeLens", "marketsLens", "marketplaceLens", "retailLens", "billingLens", "blackMarketLens", "bountiesLens", "marketLens", "questmarketLens", "servicesLens", "sponsorshipLens", "walletLens"];
const BATCH40 = ["predictionMarkets", "inheritPacts", "insAms", "serviceListings", "serviceOrders", "inheritanceEstates", "inheritanceNotices"];
const NAMED_OUT = ["socialLens", "logLens", "entityGraph"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch40-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    predictionMarkets: {
      markets: new Map([["m1", { id: "m1", question: "Rain Friday?", pool: 120, resolved: false }]]),
      positions: new Map([["p1", { id: "p1", marketId: "m1", userId: "u1", side: "yes", shares: 10 }]]),
      orders: new Map([["o1", { id: "o1", marketId: "m1", userId: "u2", price: 0.6, qty: 5 }]]),
      seq: 7,
    },
    inheritPacts: {
      pacts: new Map([["u1", [{ id: "pct1", heir: "u2", kind: "will", active: true }]]]),
      payouts: new Map([["u2", [{ id: "pay1", pactId: "pct0", amount: 0, at: 4 }]]]),
    },
    insAms: {
      carriers: new Map([["c1", { id: "c1", name: "Mutual", rating: "A" }]]),
      fnol: new Map([["u1", [{ id: "fn1", claim: "fender", at: 2 }]]]),
      statements: new Map(),
      certificates: new Map(),
      renewalPipeline: new Map(),
      envelopes: new Map(),
    },
    serviceListings: new Map([["sl1", { id: "sl1", title: "Tutoring", price: 40, provider: "u1" }]]),
    serviceOrders: new Map([["so1", { id: "so1", listingId: "sl1", buyer: "u2", status: "open", total: 40 }]]),
    inheritanceEstates: new Map([["u1", { userId: "u1", heirs: ["u2"], plan: "split" }]]),
    inheritanceNotices: new Map([["u2", [{ id: "nt1", from: "u1", kind: "named", at: 6 }]]]),
  };
}

describe("batch 40 flip set", () => {
  it("the flipped set is exactly batches 1–40, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH40].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-40 store survives a restart identical, Maps restored as Maps", () => {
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
    assert.ok(fresh.predictionMarkets.markets instanceof Map, "market Maps restored");
    assert.deepEqual(fresh.predictionMarkets.positions.get("p1"), { id: "p1", marketId: "m1", userId: "u1", side: "yes", shares: 10 }, "position record intact");
    assert.equal(fresh.predictionMarkets.seq, 7, "the prediction seq scalar survives");
    assert.deepEqual(fresh.serviceOrders.get("so1"), { id: "so1", listingId: "sl1", buyer: "u2", status: "open", total: 40 }, "service order intact");
    assert.deepEqual(fresh.inheritanceEstates.get("u1"), { userId: "u1", heirs: ["u2"], plan: "split" }, "estate record intact");
    // The remaining batch-36 keys not exercised above are flipped too.
    for (const key of BATCH40) assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} flipped`);
  });
  it("the named-out stores stay on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of NAMED_OUT) {
      assert.equal(reader.loadStore(key), null, `${key} stays snapshot-backed`);
      assert.equal(RECORD_BACKED_LENS_KEYS.has(key), false, `${key} unflipped`);
    }
  });
});
