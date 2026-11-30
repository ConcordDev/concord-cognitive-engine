// CB-1507 item 6, batch 39 — MONEY-ADJACENT LENS STORES:
// accounting, crypto, finance, markets, marketplace,
// retail, billing, blackMarket, bounties, market,
// questmarket, services, sponsorship, wallet flip to record-backed persistence. These keys are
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

const PRIOR = ["calendarLens", "researchLens", "messageLens", "fitnessLens", "foodLens", "ecoLens", "threadLens", "agricultureLens", "bioLens", "chatLens", "educationLens", "projectsLens", "scienceLens", "srsLens", "hypothesisLens", "petsLens", "boardLens", "travelLens", "astronomyLens", "cookingLens", "oceanLens", "meditationLens", "philosophyLens", "geologyLens", "historyLens", "photographyLens", "poetryLens", "sportsLens", "forumLens", "galleryLens", "linguisticsLens", "animationLens", "goalsLens", "householdLens", "debateLens", "miningLens", "syncLens", "wellnessLens", "parentingLens", "forestryLens", "landscapingLens", "carpentryLens", "masonryLens", "plumbingLens", "electricalLens", "weldingLens", "hvacLens", "automotiveLens", "aviationLens", "atlasLens", "energyLens", "answersLens", "emergencyServicesLens", "codeLens", "physicsLens", "creatorLens", "graphLens", "engineeringLens", "analyticsLens", "defenseLens", "mlLens", "metalearningLens", "debugLens", "lockLens", "disputesLens", "classroomLens", "hrLens", "marketingLens", "diyLens", "eventsLens", "feedLens", "timelineLens", "newsLens", "podcastLens", "voiceLens", "realestateLens", "studioLens", "artLens", "fashionLens", "musicLens", "gameDesignLens", "legalLens", "lawLens", "mentalHealthLens", "pharmacyLens", "govLens", "healthLens", "insLens", "privacyLens", "adminLens", "auditLens", "securityLens", "commandCenterLens", "attentionLens", "groundingLens", "invariantLens", "collabLens", "reposLens", "docsLens", "databaseLens", "opsLens", "forgeLens", "forkLens", "labLens", "legacyLens", "fractalLens", "dailyLens", "metaLens", "platformLens", "productivityLens", "reasoningLens", "reflectionLens", "rootLens", "savedLens", "schemaLens", "sensorLens", "simLens", "spaceLens", "temporalLens", "toolsLens", "tradesLens", "understandingLens", "urbanPlanningLens", "voteLens", "worldLens", "systemLens", "tickLens", "queueLens", "observeLens", "cognitionLens", "councilLens", "creativeLens", "customLens", "ethicsLens", "neuroLens", "organLens", "paperLens", "quantumLens", "roboticsLens", "resonanceLens", "selfLens", "sandboxLens", "supplychainLens", "tournamentsLens", "transferLens", "worldmodelLens", "agentsLens", "allianceLens", "anonLens", "appMakerLens", "arLens", "artistryLens", "bridgeLens", "commonsenseLens", "criLens", "deitiesLens", "desertLens", "dtusLens", "experienceLens", "goddessLens", "kingdomsLens", "manufacturingLens", "materialsLens", "mentorshipLens", "metacognitionLens", "offlineLens", "psyopsLens", "sufferingLens", "ingestLens", "integrationsLens", "allLens", "affectMood", "conLens", "writingLens", "wellnessTherapy", "logisticsLens", "veterinaryLens", "consultingLens", "nonprofitLens", "homeImprovementLens", "environmentLens", "governmentLens", "dxPlatformLens", "eventTimelineLens", "expeditionJournalLens", "expertModeLens", "exportLens", "filmLens", "filmLensX", "importLens", "inferenceLens", "subWorldsLens", "uxSuite", "worldCreatorLens", "whiteboardLens", "sentinelCases", "sentinelMonitors", "sentinelTimeline", "sentinelScanConfig", "sentinelQueries", "sentinelAlerts", "crisisPlaybookProgress", "crisisTeams", "crisisTimelines", "crisisAlertAcks", "crisisResources", "meshNodes", "meshMessages", "meshQueue", "meshSeq", "ghostHunts", "ghostHistory", "ghostRank", "companionNotifications", "companionPushPrefs", "_companionNotifSeq", "seasonalChallenges", "seasonalCompetitions", "cobuildSessions", "cobuildTasks", "cobuildAnnotations", "craftingGrids", "craftingQueue", "craftingHistory", "craftingDiscoveries", "craftingFavorites", "playerProfiles", "profileVisitors", "_profileVisitorSeq", "mathCAS", "genesisSavedSearches", "digitalTwins", "districtSnapshots", "notaryRecords", "esignLinks", "chemStructures", "chemLabNotebook", "societyCharts", "standardsSaved", "dreamTags", "dreamInterpretations", "globalSavedViews", "_settings", "_personas", "_lawEnforcement", "game", "cognitiveReplay", "newsParity", "federation", "telecom", "codeQuality"];
const BATCH39 = ["accountingLens", "cryptoLens", "financeLens", "marketsLens", "marketplaceLens", "retailLens", "billingLens", "blackMarketLens", "bountiesLens", "marketLens", "questmarketLens", "servicesLens", "sponsorshipLens", "walletLens"];
const NAMED_OUT = ["socialLens", "logLens", "entityGraph", "predictionMarkets", "inheritPacts", "serviceListings"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch39-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    accountingLens: {
      coa: new Map([["u1", new Map([["a1", { name: "Cash", type: "asset" }]])]]),
      journal: new Map([["u1", [{ id: "je1", memo: "open", lines: [] }]]]),
      invoices: new Map([["u1", [{ id: "inv1", total: 250, status: "open" }]]]),
      seq: new Map([["u1", { je: 2, inv: 2 }]]),
    },
    cryptoLens: {
      priceAlerts: [{ id: "pa1", symbol: "BTC", above: 50000 }],
      holdings: new Map([["u1", [{ symbol: "ETH", qty: 2, cost: 3000 }]]]),
      watchlist: new Map([["u1", new Set(["BTC", "ETH"])]]),
      wallets: new Map(),
    },
    financeLens: {
      envelopes: new Map([["u1", [{ id: "env1", name: "Food", cap: 400 }]]]),
      monthlyIncome: new Map([["u1", 5200]]),
      holdings: new Map(),
    },
    marketsLens: {
      alerts: new Map([["u1", [{ id: "ma1", symbol: "ACME", pct: 5 }]]]),
    },
    marketplaceLens: {
      shops: new Map([["u1", { id: "sh1", name: "Stall", owner: "u1" }]]),
      listings: new Map([["u1", [{ id: "li1", title: "Vase", price: 30 }]]]),
      orders: new Map([["u1", [{ id: "or1", total: 30, status: "paid" }]]]),
      seq: new Map(),
    },
    retailLens: {
      products: new Map([["u1", new Map([["sku1", { name: "Mug", price: 12 }]])]]),
      carts: new Map([["u1", new Map([["ct1", { items: ["sku1"] }]])]]),
      orders: new Map(),
    },
    billingLens: {
      plans: new Map([["u1", [{ id: "pl1", name: "Pro", price: 20 }]]]),
      invoices: new Map([["u1", [{ id: "bi1", total: 20, status: "sent" }]]]),
      dunning: new Map(),
    },
    blackMarketLens: {
      auctions: new Map([["u1", [{ id: "au1", item: "intercept", bid: 90 }]]]),
      rep: new Map([["u1", { score: 12, purchases: 3, lastTradeAt: 5 }]]),
      seq: new Map(),
    },
    bountiesLens: {
      bounties: new Map([["bo1", { id: "bo1", title: "Fix", reward: 50, owner: "u1" }]]),
      byOwner: new Map([["u1", new Set(["bo1"])]]),
      earnings: new Map([["u1", 125]]),
      resolved: new Map([["u1", 2]]),
    },
    marketLens: {
      competitors: new Map([["u1", [{ id: "cp1", name: "Rival", price: 9 }]]]),
    },
    questmarketLens: {
      quests: new Map([["q1", { id: "q1", title: "Slay", reward: 40 }]]),
      wallets: new Map([["u1", { balance: 80, escrowed: 15 }]]),
      ledger: [{ id: "le1", kind: "escrow", amount: 15, at: 3 }],
      guilds: new Map(),
    },
    servicesLens: {
      bookings: new Map([["u1", [{ id: "bk1", when: "Mon", price: 60 }]]]),
      payments: new Map([["u1", [{ id: "py1", amount: 60, method: "card" }]]]),
      profiles: new Map(),
    },
    sponsorshipLens: {
      tiers: new Map([["u1", [{ id: "ti1", name: "Fan", price: 5 }]]]),
      payouts: new Map([["u1", [{ id: "po1", amount: 5, at: 2 }]]]),
      seq: 4,
      messages: new Map(),
    },
    walletLens: {
      requests: new Map([["u1", [{ id: "rq1", amount: 25, to: "u2", status: "open" }]]]),
      splits: new Map([["u1", [{ id: "sp1", total: 90, shares: 3 }]]]),
      cards: new Map(),
    },
  };
}

describe("batch 39 flip set", () => {
  it("the flipped set is exactly batches 1–39, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH39].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-39 store survives a restart identical, Maps restored as Maps", () => {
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
    assert.ok(fresh.accountingLens.coa.get("u1") instanceof Map, "nested account Maps restored");
    assert.ok(fresh.cryptoLens.watchlist.get("u1") instanceof Set, "watchlist Set restored");
    assert.ok(fresh.bountiesLens.byOwner.get("u1") instanceof Set, "byOwner Set restored");
    assert.deepEqual(fresh.questmarketLens.wallets.get("u1"), { balance: 80, escrowed: 15 }, "quest wallet figures intact");
    assert.equal(fresh.sponsorshipLens.seq, 4, "the scalar seq field survives");
    // The remaining batch-36 keys not exercised above are flipped too.
    for (const key of BATCH39) assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} flipped`);
  });
  it("the named-out stores stay on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of NAMED_OUT) {
      assert.equal(reader.loadStore(key), null, `${key} stays snapshot-backed`);
      assert.equal(RECORD_BACKED_LENS_KEYS.has(key), false, `${key} unflipped`);
    }
  });
});
