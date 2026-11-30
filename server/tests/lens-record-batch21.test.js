// CB-1507 item 6, batch 21 — dailyLens, metaLens, platformLens,
// productivityLens, reasoningLens, reflectionLens flip to
// record-backed persistence, stacked on batches 1–20. Same proof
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
  "forgeLens", "forkLens", "labLens", "legacyLens", "fractalLens"];
const BATCH21 = ["dailyLens", "metaLens", "platformLens", "productivityLens", "reasoningLens", "reflectionLens"];
const NAMED_OUT = ["whiteboardLens", "logisticsLens", "veterinaryLens", "consultingLens", "nonprofitLens", "homeImprovementLens", "socialLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch21-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    dailyLens: {
      journals: new Map([["u1", [{ id: "dj1", title: "Nov", entries: 4 }]]]),
      habits: new Map([["u1", [{ id: "dh1", name: "Run", streak: 3 }]]]),
      locks: new Map([["u1", { hash: "h1", hint: "pet" }]]),
      checkins: new Map(),
    },
    metaLens: {
      services: new Map([["u1", new Map([["sv1", { name: "api", port: 5050 }]])]]),
      deploys: new Map([["u1", [{ id: "dp1", at: 1, ok: true }]]]),
      seq: new Map([["u1", { svc: 1, dep: 1, alt: 0 }]]),
      metrics: new Map(),
    },
    platformLens: {
      deployments: new Map([["u1", [{ id: "pd1", app: "web", v: "1.2" }]]]),
      envs: new Map([["u1", [{ id: "pe1", name: "prod" }]]]),
      audit: new Map(),
    },
    productivityLens: {
      tasks: new Map([["u1", [{ id: "pt1", title: "Ship", done: false }]]]),
      projects: new Map([["u1", new Map([["pp1", { name: "Launch" }]])]]),
      filters: new Map([["u1", [{ id: "pf1", q: "tag:x" }]]]),
      reminders: new Map(),
    },
    reasoningLens: {
      maps: new Map([["u1", new Map([["rm1", { title: "Case", nodes: 5 }]])]]),
    },
    reflectionLens: {
      journals: new Map([["u1", [{ id: "rj1", at: "2026-11-30", mood: 7 }]]]),
      entries: new Map([["u1", [{ id: "re1", text: "today", tags: ["a"] }]]]),
      exports: new Map(),
    },
  };
}

describe("batch 21 flip set", () => {
  it("the flipped set is exactly batches 1–21, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH21].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-21 store survives a restart identical, Maps restored as Maps", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH21) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH21) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH21) {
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
