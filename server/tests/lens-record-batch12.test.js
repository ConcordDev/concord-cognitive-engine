// CB-1507 item 6, batch 12 — defenseLens, mlLens, metalearningLens,
// debugLens, lockLens, disputesLens flip to record-backed
// persistence, stacked on batches 1–11. Same proof standard: the
// REAL serialize/hydrate pipeline, restart survival, deep equality.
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
  "codeLens", "physicsLens", "creatorLens", "graphLens", "engineeringLens", "analyticsLens"];
const BATCH12 = ["defenseLens", "mlLens", "metalearningLens", "debugLens", "lockLens", "disputesLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch12-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    defenseLens: {
      assets: new Map([["u1", new Map([["as1", { name: "Depot", kind: "base" }]])]]),
      threats: new Map([["u1", new Map([["th1", { level: 2, kind: "probe" }]])]]),
      comms: new Map(),
    },
    mlLens: {
      experiments: new Map([["u1", [{ id: "ex1", model: "m", acc: 0.9 }]]]),
      datasets: new Map([["u1", [{ id: "ds1", rows: 500 }]]]),
      spaces: new Map(),
    },
    metalearningLens: {
      cards: new Map([["u1", [{ id: "cd1", front: "Q", due: "2026-12-01" }]]]),
      plans: new Map([["u1", [{ id: "pl1", name: "Sprint" }]]]),
      journal: new Map(),
    },
    debugLens: {
      issues: new Map([["u1", [{ id: "is1", title: "Crash", count: 3 }]]]),
      alertRules: new Map([["u1", [{ id: "ar1", metric: "err", gt: 5 }]]]),
      ingestKeys: new Map([["u1", [{ id: "ik1", label: "ci", createdAt: "2026-11-01" }]]]),
      monitors: new Map(),
    },
    lockLens: {
      traces: new Map([["u1", [{ id: "tr1", kind: "acquire", at: 1 }]]]),
    },
    disputesLens: {
      casesById: new Map([["cs1", { id: "cs1", kind: "refund", status: "open" }]]),
      publicIds: new Map([["op1", "u1"]]),
      userPublicIds: new Map([["u1", "op1"]]),
      seq: 4,
    },
  };
}

describe("batch 12 flip set", () => {
  it("the flipped set is exactly batches 1–12, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH12].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-12 store survives a restart identical, Maps restored as Maps", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH12) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH12) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH12) {
      assert.deepEqual(fresh[key], STATE[key], `${key} round-trips identical`);
      for (const field of Object.keys(STATE[key])) {
        if (STATE[key][field] instanceof Map) {
          assert.ok(fresh[key][field] instanceof Map, `${key}.${field} is a real Map again`);
        }
      }
    }
    assert.equal(fresh.disputesLens.seq, 4, "the scalar field round-trips with the Maps");
  });
  it("the named-out stores — whiteboard, logistics, veterinary, consulting — stay on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of ["whiteboardLens", "logisticsLens", "veterinaryLens", "consultingLens"]) {
      assert.equal(reader.loadStore(key), null, `${key} stays snapshot-backed`);
      assert.equal(RECORD_BACKED_LENS_KEYS.has(key), false, `${key} unflipped`);
    }
  });
});
