// CB-1507 item 6, batch 29 — bridgeLens, commonsenseLens,
// criLens, deitiesLens, desertLens, dtusLens flip to
// record-backed persistence, stacked on batches 1–28. Same proof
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
  "agentsLens", "allianceLens", "anonLens", "appMakerLens", "arLens", "artistryLens"];
const BATCH29 = ["bridgeLens", "commonsenseLens", "criLens", "deitiesLens", "desertLens", "dtusLens"];
const NAMED_OUT = ["whiteboardLens", "logisticsLens", "veterinaryLens", "consultingLens", "nonprofitLens", "homeImprovementLens", "environmentLens", "socialLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch29-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    bridgeLens: {
      peers: new Map([["u1", [{ id: "bp1", name: "Peer A", kind: "api" }]]]),
      flows: new Map([["u1", [{ id: "bf1", peer: "bp1", ok: true }]]]),
      seq: 3,
    },
    commonsenseLens: {
      facts: new Map([["u1", new Map([["cf1", { text: "Water boils at 100C", conf: 0.9 }]])]]),
    },
    criLens: {
      snapshots: new Map([["u1", [{ at: 1, count: 4, scored: 3, avg: 0.7 }]]]),
      flags: new Map([["u1", new Map([["d1", { dtuId: "d1", score: 0.2, status: "open" }]])]]),
      baselines: new Map(),
    },
    deitiesLens: {
      deities: new Map([["dt1", { name: "Sol", domain: "sun" }]]),
      devotion: new Map([["u1::dt1", { level: 2, since: 1 }]]),
      blessings: new Map(),
    },
    desertLens: {
      routes: new Map([["u1", new Map([["dr1", { name: "Dune run", km: 12 }]])]]),
      kits: new Map([["u1", new Map([["dk1", { water: 2, shade: true }]])]]),
      wildlifeSightings: new Map(),
    },
    dtusLens: {
      views: new Map([["u1", [{ id: "dv1", name: "Recent", filter: "mine" }]]]),
      layers: new Map([["u1", new Map([["d1", { human: 1, core: 2, updatedAt: 3 }]])]]),
    },
  };
}

describe("batch 29 flip set", () => {
  it("the flipped set is exactly batches 1–29, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH29].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-29 store survives a restart identical, Maps restored as Maps", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH29) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH29) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH29) {
      assert.deepEqual(fresh[key], STATE[key], `${key} round-trips identical`);
      for (const field of Object.keys(STATE[key])) {
        if (STATE[key][field] instanceof Map) {
          assert.ok(fresh[key][field] instanceof Map, `${key}.${field} is a real Map again`);
        }
      }
    }
    assert.equal(fresh.bridgeLens.seq, 3, "the scalar field round-trips with the Maps");
  });
  it("the named-out stores stay on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of NAMED_OUT) {
      assert.equal(reader.loadStore(key), null, `${key} stays snapshot-backed`);
      assert.equal(RECORD_BACKED_LENS_KEYS.has(key), false, `${key} unflipped`);
    }
  });
});
