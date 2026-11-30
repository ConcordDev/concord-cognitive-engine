// CB-1507 item 6, batch 19 — collabLens, reposLens, docsLens,
// databaseLens, opsLens flip to record-backed persistence,
// stacked on batches 1–18. Same proof standard: the REAL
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
  "commandCenterLens", "attentionLens", "groundingLens", "invariantLens"];
const BATCH19 = ["collabLens", "reposLens", "docsLens", "databaseLens", "opsLens"];
const NAMED_OUT = ["whiteboardLens", "logisticsLens", "veterinaryLens", "consultingLens", "nonprofitLens", "homeImprovementLens", "socialLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch19-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    collabLens: {
      documents: new Map([["doc1", { id: "doc1", title: "Spec", ownerId: "u1", ops: [] }]]),
      presence: new Map([["doc1", new Map([["u1", { userId: "u1", cursor: 4 }]])]]),
      roomMembers: new Map([["rm1", new Map([["u2", { id: "m1", status: "pending" }]])]]),
      rooms: new Map(),
    },
    reposLens: {
      repos: new Map([["u1", [{ id: "rp1", name: "engine", stars: 3 }]]]),
    },
    docsLens: {
      pages: new Map([["u1", [{ id: "pg1", title: "Notes", blocks: 2 }]]]),
      snapshots: new Map([["pg1", [{ at: 1, html: "<p>x</p>" }]]]),
      comments: new Map(),
    },
    databaseLens: {
      schemas: new Map([["u1", [{ id: "sc1", name: "app", tables: 4 }]]]),
      connections: new Map([["u1", [{ id: "cn1", kind: "sqlite", name: "local" }]]]),
      history: new Map(),
    },
    opsLens: {
      incidents: new Map([["u1", [{ id: "oi1", title: "Outage", sev: 2 }]]]),
      services: new Map([["u1", [{ id: "os1", name: "api", up: true }]]]),
      seq: new Map([["u1", { inc: 1, svc: 1 }]]),
      alerts: new Map(),
    },
  };
}

describe("batch 19 flip set", () => {
  it("the flipped set is exactly batches 1–19, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH19].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-19 store survives a restart identical, Maps restored as Maps", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH19) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH19) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH19) {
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
