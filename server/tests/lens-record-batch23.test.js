// CB-1507 item 6, batch 23 — temporalLens, toolsLens, tradesLens,
// understandingLens, urbanPlanningLens, voteLens flip to
// record-backed persistence, stacked on batches 1–22. Same proof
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
  "rootLens", "savedLens", "schemaLens", "sensorLens", "simLens", "spaceLens"];
const BATCH23 = ["temporalLens", "toolsLens", "tradesLens", "understandingLens", "urbanPlanningLens", "voteLens"];
const NAMED_OUT = ["whiteboardLens", "logisticsLens", "veterinaryLens", "consultingLens", "nonprofitLens", "homeImprovementLens", "socialLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch23-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    temporalLens: {
      datasets: new Map([["u1", [{ id: "td1", name: "Series", points: 40 }]]]),
    },
    toolsLens: {
      searchHistory: new Map([["u1", [{ q: "json", at: 1 }]]]),
      compileHistory: new Map([["u1", [{ lang: "ts", ok: true }]]]),
      envelopes: new Map([["u1", [{ id: "te1", kind: "calc" }]]]),
      seq: new Map([["u1", { search: 2 }]]),
    },
    tradesLens: {
      jobs: new Map([["u1", new Map([["tj1", { title: "Deck", status: "open" }]])]]),
      customers: new Map([["u1", new Map([["tc1", { name: "Jo" }]])]]),
      contracts: new Map(),
      seq: new Map([["u1", { job: 1, invoice: 1 }]]),
    },
    understandingLens: {
      notes: new Map([["u1", new Map([["un1", { text: "idea", tags: [] }]])]]),
      links: new Map([["u1", [{ from: "un1", to: "un2", kind: "ref" }]]]),
    },
    urbanPlanningLens: {
      scenarios: new Map([["u1", [{ id: "up1", name: "Growth", year: 2030 }]]]),
      parcels: new Map([["u1", [{ id: "up2", zone: "R1", area: 500 }]]]),
      stops: new Map(),
    },
    voteLens: {
      polls: new Map([["u1", [{ id: "vp1", q: "Fund?", options: 2 }]]]),
      ballots: new Map([["vp1", [{ userId: "u2", choice: 1 }]]]),
      receipts: new Map(),
    },
  };
}

describe("batch 23 flip set", () => {
  it("the flipped set is exactly batches 1–23, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH23].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-23 store survives a restart identical, Maps restored as Maps", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH23) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH23) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH23) {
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
