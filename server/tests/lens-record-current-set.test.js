// CB-1507 item 6 — THE consolidated pin of record (desk ask,
// GB-1582). The core pin (lens-record-store.test.js) and the
// thirty-one per-batch pins (lens-record-batch<N>.test.js) each
// asserted "exactly batches 1–N flipped", so all of them fail on
// main by construction once the next batch lands. They are
// replaced by this one file: the lib-behaviour legs from the
// core pin (which never depended on the set), ONE exact-set
// assertion for the current flipped set, restart-survival legs
// for a representative spread of flipped shapes through the real
// serialize/hydrate pipeline, and the named-out stores pinned
// on the snapshot. From batch 32 on, each batch updates THIS
// file instead of adding a new one.
// The db stand-in is node:sqlite (same prepare/run/get/all
// surface the production better-sqlite3 handle exposes).
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { serializeLensState, hydrateLensState } from "../lib/lens-state-persistence.js";
import {
  RECORD_BACKED_LENS_KEYS,
  splitSerializedStore,
  joinSerializedStore,
  createLensRecordStore,
} from "../lib/lens-record-store.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const readSrc = (p) => fs.readFileSync(path.join(root, p), "utf8");

// The current flipped set: batches 1–40 (272 stores) — the
// FINAL fold (GB-1586), superseding PRs #2505 and #2509. The
// lens-key migration is complete; the only keys left on the
// snapshot are the three dispositioned in NAMED_OUT below.
const CURRENT_SET = ["calendarLens", "researchLens", "messageLens", "fitnessLens", "foodLens", "ecoLens", "threadLens", "agricultureLens", "bioLens", "chatLens", "educationLens", "projectsLens", "scienceLens", "srsLens", "hypothesisLens", "petsLens", "boardLens", "travelLens", "astronomyLens", "cookingLens", "oceanLens", "meditationLens", "philosophyLens", "geologyLens", "historyLens", "photographyLens", "poetryLens", "sportsLens", "forumLens", "galleryLens", "linguisticsLens", "animationLens", "goalsLens", "householdLens", "debateLens", "miningLens", "syncLens", "wellnessLens", "parentingLens", "forestryLens", "landscapingLens", "carpentryLens", "masonryLens", "plumbingLens", "electricalLens", "weldingLens", "hvacLens", "automotiveLens", "aviationLens", "atlasLens", "energyLens", "answersLens", "emergencyServicesLens", "codeLens", "physicsLens", "creatorLens", "graphLens", "engineeringLens", "analyticsLens", "defenseLens", "mlLens", "metalearningLens", "debugLens", "lockLens", "disputesLens", "classroomLens", "hrLens", "marketingLens", "diyLens", "eventsLens", "feedLens", "timelineLens", "newsLens", "podcastLens", "voiceLens", "realestateLens", "studioLens", "artLens", "fashionLens", "musicLens", "gameDesignLens", "legalLens", "lawLens", "mentalHealthLens", "pharmacyLens", "govLens", "healthLens", "insLens", "privacyLens", "adminLens", "auditLens", "securityLens", "commandCenterLens", "attentionLens", "groundingLens", "invariantLens", "collabLens", "reposLens", "docsLens", "databaseLens", "opsLens", "forgeLens", "forkLens", "labLens", "legacyLens", "fractalLens", "dailyLens", "metaLens", "platformLens", "productivityLens", "reasoningLens", "reflectionLens", "rootLens", "savedLens", "schemaLens", "sensorLens", "simLens", "spaceLens", "temporalLens", "toolsLens", "tradesLens", "understandingLens", "urbanPlanningLens", "voteLens", "worldLens", "systemLens", "tickLens", "queueLens", "observeLens", "cognitionLens", "councilLens", "creativeLens", "customLens", "ethicsLens", "neuroLens", "organLens", "paperLens", "quantumLens", "roboticsLens", "resonanceLens", "selfLens", "sandboxLens", "supplychainLens", "tournamentsLens", "transferLens", "worldmodelLens", "agentsLens", "allianceLens", "anonLens", "appMakerLens", "arLens", "artistryLens", "bridgeLens", "commonsenseLens", "criLens", "deitiesLens", "desertLens", "dtusLens", "experienceLens", "goddessLens", "kingdomsLens", "manufacturingLens", "materialsLens", "mentorshipLens", "metacognitionLens", "offlineLens", "psyopsLens", "sufferingLens", "ingestLens", "integrationsLens", "allLens", "affectMood", "conLens", "writingLens", "wellnessTherapy", "logisticsLens", "veterinaryLens", "consultingLens", "nonprofitLens", "homeImprovementLens", "environmentLens", "governmentLens", "dxPlatformLens", "eventTimelineLens", "expeditionJournalLens", "expertModeLens", "exportLens", "filmLens", "filmLensX", "importLens", "inferenceLens", "subWorldsLens", "uxSuite", "worldCreatorLens", "whiteboardLens", "sentinelCases", "sentinelMonitors", "sentinelTimeline", "sentinelScanConfig", "sentinelQueries", "sentinelAlerts", "crisisPlaybookProgress", "crisisTeams", "crisisTimelines", "crisisAlertAcks", "crisisResources", "meshNodes", "meshMessages", "meshQueue", "meshSeq", "ghostHunts", "ghostHistory", "ghostRank", "companionNotifications", "companionPushPrefs", "_companionNotifSeq", "seasonalChallenges", "seasonalCompetitions", "cobuildSessions", "cobuildTasks", "cobuildAnnotations", "craftingGrids", "craftingQueue", "craftingHistory", "craftingDiscoveries", "craftingFavorites", "playerProfiles", "profileVisitors", "_profileVisitorSeq", "mathCAS", "genesisSavedSearches", "digitalTwins", "districtSnapshots", "notaryRecords", "esignLinks", "chemStructures", "chemLabNotebook", "societyCharts", "standardsSaved", "dreamTags", "dreamInterpretations", "globalSavedViews", "_settings", "_personas", "_lawEnforcement", "game", "cognitiveReplay", "newsParity", "federation", "telecom", "codeQuality", "accountingLens", "cryptoLens", "financeLens", "marketsLens", "marketplaceLens", "retailLens", "billingLens", "blackMarketLens", "bountiesLens", "marketLens", "questmarketLens", "servicesLens", "sponsorshipLens", "walletLens", "predictionMarkets", "inheritPacts", "insAms", "serviceListings", "serviceOrders", "inheritanceEstates", "inheritanceNotices"];
const NAMED_OUT = ["socialLens", "logLens", "entityGraph"];

let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensrecset-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });
const openStore = () => createLensRecordStore(new DatabaseSync(dbPath));

describe("split / join", () => {
  it("round-trips object stores, root Maps, root Sets and scalars", () => {
    const obj = { notesByUser: { __type: "Map", entries: [["u1", ["a"]]] }, count: 3 };
    assert.deepEqual(joinSerializedStore(splitSerializedStore(obj), "object"), obj);
    const rootMap = { __type: "Map", entries: [["k1", { v: 1 }], ["k2", { v: 2 }]] };
    assert.deepEqual(joinSerializedStore(splitSerializedStore(rootMap), "map"), rootMap);
    const rootSet = { __type: "Set", values: ["x", "y"] };
    assert.deepEqual(joinSerializedStore(splitSerializedStore(rootSet), "root"), rootSet);
    assert.equal(joinSerializedStore(splitSerializedStore(42), "root"), 42);
  });
  it("an empty root Map rejoins as a Map envelope, not a plain object", () => {
    const joined = joinSerializedStore(new Map(), "map");
    assert.equal(joined.__type, "Map");
    assert.deepEqual(joined.entries, []);
  });
});

describe("sync + restart survival (lib level)", () => {
  it("a synced store hydrates identical after a restart, versions carried", () => {
    const store = { fieldA: { __type: "Map", entries: [["u1", { n: 1 }]] }, fieldB: [1, 2, 3] };
    const s1 = openStore();
    const res = s1.syncStore("demoLens", store);
    assert.deepEqual(res.conflicts, []);
    assert.ok(res.written >= 2);
    const s2 = openStore();
    const loaded = s2.loadStore("demoLens");
    assert.ok(loaded, "the store is record-backed after its first sync");
    assert.deepEqual(joinSerializedStore(loaded.records, loaded.shape), store);
    const res2 = s2.syncStore("demoLens", store, loaded);
    assert.equal(res2.written, 0);
    assert.deepEqual(res2.conflicts, []);
  });
  it("a store that was never synced loads as null (the snapshot still rules it)", () => {
    assert.equal(openStore().loadStore("neverLens"), null);
    assert.equal(createLensRecordStore(null), null, "no db, no record store");
  });
  it("deleting every record leaves an authoritative empty store, not a resurrection", () => {
    const s1 = openStore();
    const r1 = s1.syncStore("demoLens", { only: 1 });
    const r2 = s1.syncStore("demoLens", {}, r1.base);
    assert.equal(r2.deleted, 1);
    const loaded = s1.loadStore("demoLens");
    assert.ok(loaded, "$meta keeps the emptied store authoritative");
    assert.deepEqual(joinSerializedStore(loaded.records, loaded.shape), {});
  });
});

describe("two writers, one db — the programme target at record level", () => {
  it("edits to DIFFERENT records merge; edits to the SAME record conflict loudly", () => {
    const a = openStore();
    const b = openStore();
    const start = { recA: "a0", recB: "b0" };
    const ra = a.syncStore("demoLens", start);
    const loadedB = b.loadStore("demoLens");
    const rb = b.syncStore("demoLens", { recA: "a0", recB: "b1" }, loadedB);
    assert.deepEqual(rb.conflicts, []);
    const ra2 = a.syncStore("demoLens", { recA: "a1", recB: "b0" }, ra.base);
    assert.deepEqual(ra2.conflicts, [], "A's untouched-by-B record still writes from A's base");
    const final = openStore().loadStore("demoLens");
    assert.deepEqual(joinSerializedStore(final.records, final.shape), { recA: "a1", recB: "b1" },
      "both writers' records survive — scenario 1 cured at record level");
    const base = openStore().loadStore("demoLens");
    const w1 = openStore().syncStore("demoLens", { recA: "first", recB: "b1" }, base);
    assert.deepEqual(w1.conflicts, []);
    const w2 = openStore().syncStore("demoLens", { recA: "second", recB: "b1" }, base);
    assert.equal(w2.conflicts.length, 1);
    assert.equal(w2.conflicts[0].recordId, "f:recA");
    const after = openStore().loadStore("demoLens");
    assert.equal(joinSerializedStore(after.records, after.shape).recA, "first",
      "the losing write never landed — no silent overwrite");
  });
});

describe("wiring (source pins)", () => {
  it("server.js carries the record-layer hooks", () => {
    const src = readSrc("server.js");
    assert.ok(src.includes("createLensRecordStore(db)"), "the store is built over the server db");
    assert.ok(src.includes("_syncLensRecords();"), "the savers sync records after landing");
    assert.ok(src.includes("lens_record_conflict"), "conflicts log at error level");
    assert.ok(src.includes("joinSerializedStore(loaded.records, loaded.shape)"), "hydrate prefers records");
  });
});

describe("the current flipped set", () => {
  it("RECORD_BACKED_LENS_KEYS is exactly the current set, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...CURRENT_SET].sort());
  });
  it("the named-out stores stay on the snapshot", () => {
    const reader = openStore();
    for (const key of NAMED_OUT) {
      assert.equal(reader.loadStore(key), null, `${key} stays snapshot-backed`);
      assert.equal(RECORD_BACKED_LENS_KEYS.has(key), false, `${key} unflipped`);
    }
  });
});

describe("restart survival through the real serialize/hydrate pipeline (representative shapes)", () => {
  it("flipped stores of every shape family survive a restart identical", () => {
    const STATE = {
      // plain object store (batch 1)
      calendarLens: {
        calendars: new Map([["u1", [{ id: "c1", name: "Work" }]]]),
        events: new Map([["u1", [{ id: "e1", title: "Standup", at: 9 }]]]),
        seq: new Map(),
      },
      // Map fields + a scalar field (batch 9)
      electricalLens: {
        jobs: new Map([["u1", [{ id: "j1", kind: "panel", done: false }]]]),
        seq: 7,
      },
      // Set held as a store field + an array field (batch 10)
      emergencyServicesLens: {
        agencies: new Map([["u1", [{ id: "a1", name: "Engine 1" }]]]),
        mutualAid: [{ id: "m1", with: "county", active: true }],
        mutualAidConsent: new Set(["u1", "u2"]),
      },
      // Maps whose values are Maps (batch 30)
      goddessLens: {
        reactions: new Map([["dsp1", new Map([["u1", { kind: "amen", at: 1 }]])]]),
        subscriptions: new Map(),
      },
      // Map fields + an array field (batch 14)
      timelineLens: {
        posts: new Map([["u1", [{ id: "p1", text: "hello" }]]]),
        reports: [{ id: "r1", post: "p1", reason: "spam" }],
      },
      // root-Map store (batch 32)
      allLens: new Map([["u1", { seen: 3, lastAt: 5 }]]),
      // lazy-helper Map fields (batch 33)
      logisticsLens: {
        shipments: new Map([["u1", [{ id: "sh1", origin: "A" }]]]),
        tenders: new Map(),
      },
      // Maps whose values are Maps, initializer-verified (batch 34)
      dxPlatformLens: {
        codebases: new Map([["u1", new Map([["cb1", { name: "repo" }]])]]),
        analytics: new Map([["u1", { fires: [1], outcomes: [] }]]),
      },
      // loop-initialized Map fields (batch 34)
      filmLens: {
        projects: new Map([["u1", [{ id: "fp1", title: "Short" }]]]),
        markers: new Map(),
      },
      // Sets nested inside plain record objects (batch 35)
      whiteboardLens: {
        boards: new Map([["u1", [{ id: "b1", participants: new Set(["u1", "u2"]) }]]]),
        votes: new Map(),
      },
      // root Map with nested Map + Set values (batch 36)
      meshNodes: new Map([["n1", { id: "n1", peers: new Set(["n2"]), meta: new Map([["k", 1]]) }]]),
      // root plain object of Map fields (batch 38)
      _settings: {
        prefs: new Map([["u1", { theme: "dark" }]]),
        security: new Map(),
      },
      // money-adjacent lens store (batch 39)
      marketplaceLens: {
        listings: new Map([["u1", [{ id: "li1", title: "Vase", price: 30 }]]]),
        orders: new Map([["u1", [{ id: "or1", total: 30, status: "paid" }]]]),
        seq: new Map(),
      },
      // root money object + root Map (batch 40)
      predictionMarkets: {
        markets: new Map([["m1", { id: "m1", question: "Rain?", pool: 120 }]]),
        positions: new Map([["p1", { id: "p1", marketId: "m1", shares: 10 }]]),
        seq: 7,
      },
      serviceOrders: new Map([["so1", { id: "so1", status: "open", total: 40 }]]),
    };
    const serialized = serializeLensState(STATE);
    const writer = openStore();
    for (const key of Object.keys(STATE)) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = openStore();
    const fresh = {};
    for (const key of Object.keys(STATE)) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of Object.keys(STATE)) {
      assert.deepEqual(fresh[key], STATE[key], `${key} round-trips identical`);
    }
    assert.ok(fresh.calendarLens.calendars instanceof Map, "Maps restored as Maps");
    assert.ok(fresh.emergencyServicesLens.mutualAidConsent instanceof Set, "a Set field restored as a Set");
    assert.ok(fresh.goddessLens.reactions.get("dsp1") instanceof Map, "nested Maps restored as Maps");
    assert.ok(fresh.allLens instanceof Map, "a root-Map store restored as a Map");
    assert.ok(fresh.dxPlatformLens.codebases.get("u1") instanceof Map, "batch-34 nested Maps restored as Maps");
    assert.ok(fresh.whiteboardLens.boards.get("u1")[0].participants instanceof Set, "batch-35 nested Sets restored as Sets");
    assert.ok(fresh.meshNodes.get("n1").peers instanceof Set, "batch-36 root-Map Set values restored");
    assert.ok(fresh._settings.prefs instanceof Map, "batch-38 root-object fields restored as Maps");
    assert.deepEqual(fresh.predictionMarkets.positions.get("p1"), { id: "p1", marketId: "m1", shares: 10 }, "batch-40 money records intact");
  });
});

// Two-writer scenario 1 at entry grain: a Map-valued field of an
// object store splits one record per entry, so two writers adding
// different entries to the same field never meet on one record.
describe("per-entry Map fields (two-writer scenario 1)", () => {
  it("a Map field splits per entry and round-trips, an emptied Map included", () => {
    const store = { byUser: { __type: "Map", entries: [["u1", { n: 1 }], ["u2", { n: 2 }]] }, empty: { __type: "Map", entries: [] }, count: 3 };
    const recs = splitSerializedStore(store);
    assert.ok(recs.has(`m:${JSON.stringify(["byUser", "u1"])}`));
    assert.ok(recs.has(`m:${JSON.stringify(["byUser", "u2"])}`));
    assert.ok(recs.has("mf:empty"));
    assert.ok(!recs.has("f:byUser"), "a Map field is not one whole-field record");
    assert.ok(recs.has("f:count"));
    assert.deepEqual(joinSerializedStore(recs, "object"), store);
  });

  it("two writers adding different entries to the same Map field both survive", () => {
    const seed = { byUser: { __type: "Map", entries: [["seed", { n: 0 }]] } };
    const a = openStore();
    const b = openStore();
    const baseA = a.syncStore("twoLens", seed).base;
    const baseB = b.loadStore("twoLens");
    const resA = a.syncStore("twoLens", { byUser: { __type: "Map", entries: [["seed", { n: 0 }], ["alice", { n: 1 }]] } }, baseA);
    const resB = b.syncStore("twoLens", { byUser: { __type: "Map", entries: [["seed", { n: 0 }], ["bob", { n: 2 }]] } }, baseB);
    assert.deepEqual(resA.conflicts, []);
    assert.deepEqual(resB.conflicts, []);
    const loaded = openStore().loadStore("twoLens");
    const joined = joinSerializedStore(loaded.records, loaded.shape);
    const keys = joined.byUser.entries.map(([k]) => k).sort();
    assert.deepEqual(keys, ["alice", "bob", "seed"]);
  });

  it("the same entry changed two ways is still a reported conflict, never overwritten", () => {
    const a = openStore();
    const b = openStore();
    const baseA = a.syncStore("clashLens", { byUser: { __type: "Map", entries: [["u1", { n: 0 }]] } }).base;
    const baseB = b.loadStore("clashLens");
    a.syncStore("clashLens", { byUser: { __type: "Map", entries: [["u1", { n: 1 }]] } }, baseA);
    const resB = b.syncStore("clashLens", { byUser: { __type: "Map", entries: [["u1", { n: 2 }]] } }, baseB);
    assert.equal(resB.conflicts.length, 1);
    const loaded = openStore().loadStore("clashLens");
    assert.deepEqual(joinSerializedStore(loaded.records, loaded.shape).byUser.entries, [["u1", { n: 1 }]]);
  });

  it("two writers landing the identical value is not a conflict", () => {
    const a = openStore();
    const b = openStore();
    const baseA = a.syncStore("sameLens", { count: 1 }).base;
    const baseB = b.loadStore("sameLens");
    a.syncStore("sameLens", { count: 2 }, baseA);
    const resB = b.syncStore("sameLens", { count: 2 }, baseB);
    assert.deepEqual(resB.conflicts, []);
  });

  it("a legacy whole-field Map record loads, and the first sync migrates it per entry", () => {
    const db = new DatabaseSync(dbPath);
    const s = createLensRecordStore(db); // creates the table
    const legacy = { __type: "Map", entries: [["u1", { n: 1 }]] };
    const at = new Date().toISOString();
    db.prepare("INSERT INTO lens_records (store_key, record_id, data, version, updated_at) VALUES (?, ?, ?, 1, ?)").run("oldLens", "f:byUser", JSON.stringify(legacy), at);
    db.prepare("INSERT INTO lens_records (store_key, record_id, data, version, updated_at) VALUES (?, ?, ?, 1, ?)").run("oldLens", "$meta", JSON.stringify({ shape: "object" }), at);
    const loaded = s.loadStore("oldLens");
    const store = joinSerializedStore(loaded.records, loaded.shape);
    assert.deepEqual(store, { byUser: legacy });
    const res = s.syncStore("oldLens", store, loaded);
    assert.deepEqual(res.conflicts, []);
    assert.equal(res.deleted, 1, "the legacy whole-field record is retired");
    const ids = db.prepare("SELECT record_id FROM lens_records WHERE store_key = ?").all("oldLens").map((r) => r.record_id).sort();
    assert.deepEqual(ids, ["$meta", `m:${JSON.stringify(["byUser", "u1"])}`, "mf:byUser"].sort());
    assert.deepEqual(joinSerializedStore(s.loadStore("oldLens").records, "object"), { byUser: legacy });
  });

  it("a non-owner under the save guard still syncs record-backed stores; a replica never does", () => {
    const src = readSrc("server.js");
    const fn = src.slice(src.indexOf("function _syncLensRecords()"));
    assert.match(fn.slice(0, 300), /if \(READ_REPLICA\) return;/);
    for (const saver of ["shutdown_save_skipped_not_owner", "state_save_skipped_not_owner\", { saver: \"async\" }", "state_save_skipped_not_owner\", { saver: \"sync\" }"]) {
      const at = src.indexOf(saver);
      assert.ok(at > 0, `non-owner branch present: ${saver}`);
      assert.match(src.slice(at, at + 400), /_syncLensRecords\(\);/, `non-owner branch syncs records: ${saver}`);
    }
  });
});
