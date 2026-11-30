// CB-1507 item 6, batch 20 — forgeLens, forkLens, labLens,
// legacyLens, fractalLens flip to record-backed persistence,
// stacked on batches 1–19. Same proof standard: the REAL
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
  "collabLens", "reposLens", "docsLens", "databaseLens", "opsLens"];
const BATCH20 = ["forgeLens", "forkLens", "labLens", "legacyLens", "fractalLens"];
const NAMED_OUT = ["whiteboardLens", "logisticsLens", "veterinaryLens", "consultingLens", "nonprofitLens", "homeImprovementLens", "socialLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch20-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    forgeLens: {
      projects: new Map([["u1", { pj1: { id: "pj1", name: "Widget", v: 2 } }]]),
      shares: new Map([["tok1", { userId: "u1", projectId: "pj1", versionId: "v2" }]]),
      workbench: new Map(),
    },
    forkLens: {
      repos: new Map([["u1", [{ id: "fr1", name: "forked", from: "rp9" }]]]),
      feedSeen: new Set(["dtu_1", "dtu_2"]),
    },
    labLens: {
      notebook: new Map([["u1", [{ id: "ln1", title: "Assay", at: 1 }]]]),
      reagents: new Map([["u1", [{ id: "lr1", name: "Buffer", qty: 3 }]]]),
      orgNotebook: new Map([["org1", [{ id: "ln2", title: "Shared" }]]]),
      runs: new Map(),
    },
    legacyLens: {
      codebases: new Map([["u1", [{ id: "cb1", name: "old-app", lang: "cobol" }]]]),
      snapshots: new Map(),
    },
    fractalLens: {
      presets: new Map([["u1", [{ id: "fp1", name: "Fern", iter: 200 }]]]),
      renders: new Map([["u1", [{ id: "fr9", presetId: "fp1", w: 800 }]]]),
    },
  };
}

describe("batch 20 flip set", () => {
  it("the flipped set is exactly batches 1–20, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH20].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-20 store survives a restart identical, Maps and the Set restored as themselves", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH20) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH20) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH20) {
      assert.deepEqual(fresh[key], STATE[key], `${key} round-trips identical`);
      for (const field of Object.keys(STATE[key])) {
        if (STATE[key][field] instanceof Map) {
          assert.ok(fresh[key][field] instanceof Map, `${key}.${field} is a real Map again`);
        }
      }
    }
    assert.ok(fresh.forkLens.feedSeen instanceof Set, "the Set field is a real Set again");
    assert.deepEqual([...fresh.forkLens.feedSeen].sort(), ["dtu_1", "dtu_2"]);
  });
  it("the named-out stores stay on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of NAMED_OUT) {
      assert.equal(reader.loadStore(key), null, `${key} stays snapshot-backed`);
      assert.equal(RECORD_BACKED_LENS_KEYS.has(key), false, `${key} unflipped`);
    }
  });
});
