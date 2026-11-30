// CB-1507 item 6, batch 10 — aviationLens, atlasLens, energyLens,
// answersLens, emergencyServicesLens flip to record-backed
// persistence, stacked on batches 1–9. Same proof standard: the
// REAL serialize/hydrate pipeline, restart survival, deep equality.
// answersLens carries Sets as Map values; emergencyServicesLens
// carries a Set as a store field — both shapes are proven here or
// the store would have deferred.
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
  "masonryLens", "plumbingLens", "electricalLens", "weldingLens", "hvacLens", "automotiveLens"];
const BATCH10 = ["aviationLens", "atlasLens", "energyLens", "answersLens", "emergencyServicesLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch10-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    aviationLens: {
      plans: new Map([["u1", new Map([["pl1", { from: "KPOU", to: "KBOS", alt: 7500 }]])]]),
      logs: new Map([["u1", [{ date: "2026-11-30", hours: 1.4 }]]]),
    },
    atlasLens: {
      places: new Map([["u1", [{ id: "at1", name: "Beacon", lat: 41.7 }]]]),
      trips: new Map([["u1", [{ id: "tr1", name: "Hudson loop" }]]]),
      seq: new Map([["u1", { place: 2, list: 1, trip: 2 }]]),
    },
    energyLens: {
      devices: new Map([["u1", [{ id: "dv1", name: "Fridge", watts: 150 }]]]),
      readings: new Map([["u1", [{ at: 1, watts: 900 }]]]),
      touPlans: new Map(),
    },
    answersLens: {
      questions: new Map([["u1", [{ id: "q1", title: "Why?", votes: 3 }]]]),
      reputation: new Map([["u1", 42]]),
      voteLog: new Map([["u1", new Set(["question:q1", "answer:a2"])]]),
      watchedTags: new Map([["u1", new Set(["physics", "optics"])]]),
      notifications: new Map(),
    },
    emergencyServicesLens: {
      incidents: new Map([["org:o1", [{ id: "in1", kind: "fire", at: "2026-11-30" }]]]),
      units: new Map([["u1", [{ id: "un1", name: "Engine 1" }]]]),
      eventLog: new Map(),
      mutualAid: [{ from: "org:o1", to: "org:o2", at: "2026-11-01" }],
      mutualAidConsent: new Set(["org:o1", "org:o2"]),
    },
  };
}

describe("batch 10 flip set", () => {
  it("the flipped set is exactly batches 1–10, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH10].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-10 store survives a restart identical, Maps and Sets restored as Maps and Sets", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH10) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH10) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH10) {
      assert.deepEqual(fresh[key], STATE[key], `${key} round-trips identical`);
      for (const field of Object.keys(STATE[key])) {
        if (STATE[key][field] instanceof Map) assert.ok(fresh[key][field] instanceof Map, `${key}.${field} is a real Map again`);
        if (STATE[key][field] instanceof Set) assert.ok(fresh[key][field] instanceof Set, `${key}.${field} is a real Set again`);
      }
    }
    assert.ok(fresh.answersLens.voteLog.get("u1") instanceof Set, "Sets inside Map values restore as Sets");
    assert.deepEqual([...fresh.answersLens.watchedTags.get("u1")].sort(), ["optics", "physics"]);
    assert.ok(fresh.emergencyServicesLens.mutualAidConsent instanceof Set, "a Set store field restores as a Set");
  });
  it("the named-out stores — whiteboard, logistics, veterinary, consulting — stay on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of ["whiteboardLens", "logisticsLens", "veterinaryLens", "consultingLens"]) {
      assert.equal(reader.loadStore(key), null, `${key} stays snapshot-backed`);
      assert.equal(RECORD_BACKED_LENS_KEYS.has(key), false, `${key} unflipped`);
    }
  });
});
