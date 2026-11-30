// CB-1507 item 6, batch 11 — codeLens, physicsLens, creatorLens,
// graphLens, engineeringLens, analyticsLens flip to record-backed
// persistence, stacked on batches 1–10. Same proof standard: the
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
  "aviationLens", "atlasLens", "energyLens", "answersLens", "emergencyServicesLens"];
const BATCH11 = ["codeLens", "physicsLens", "creatorLens", "graphLens", "engineeringLens", "analyticsLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch11-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    codeLens: {
      projects: new Map([["u1", [{ id: "pj1", name: "engine" }]]]),
      files: new Map([["u1", new Map([["pj1", new Map([["src/a.js", { content: "x=1", size: 3 }]])]])]]),
      gitState: new Map([["u1", new Map([["pj1", { branch: "main", dirty: false }]])]]),
      seq: new Map([["u1", { proj: 2 }]]),
    },
    physicsLens: {
      scenes: new Map([["u1", new Map([["sc1", { gravity: 9.8, bodies: 3 }]])]]),
      shares: new Map([["sh1", { ownerId: "u1", scene: "sc1", createdAt: "2026-11-30" }]]),
    },
    creatorLens: {
      platforms: new Map([["u1", [{ id: "pf1", name: "Video", handle: "@x" }]]]),
      payouts: new Map([["u1", [{ id: "po1", amount: 120, method: "bank", status: "paid" }]]]),
      publishQueue: new Map(),
    },
    graphLens: {
      maps: new Map([["u1", [{ id: "gm1", title: "Web", nodes: 4 }]]]),
      filters: new Map([["u1", { kind: "all" }]]),
      lastConvergenceError: "solver timeout at step 3",
    },
    engineeringLens: {
      parts: new Map([["u1", [{ id: "pt1", name: "Bracket", material: "alu" }]]]),
      models: new Map([["u1", { mesh: 1200, bc: "fixed" }]]),
      workspaceLogs: new Map(),
    },
    analyticsLens: {
      events: new Map([["u1", [{ name: "click", at: 1, props: { x: 1 } }]]]),
      dashboards: new Map([["u1", [{ id: "db1", name: "Main", widgets: 3 }]]]),
      cohorts: new Map(),
    },
  };
}

describe("batch 11 flip set", () => {
  it("the flipped set is exactly batches 1–11, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH11].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-11 store survives a restart identical, Maps restored as Maps", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH11) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH11) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH11) {
      assert.deepEqual(fresh[key], STATE[key], `${key} round-trips identical`);
      for (const field of Object.keys(STATE[key])) {
        if (STATE[key][field] instanceof Map) {
          assert.ok(fresh[key][field] instanceof Map, `${key}.${field} is a real Map again`);
        }
      }
    }
    assert.ok(fresh.codeLens.files.get("u1").get("pj1") instanceof Map, "triple-nested Maps restore as Maps");
    assert.equal(fresh.graphLens.lastConvergenceError, "solver timeout at step 3", "the scalar field round-trips");
  });
  it("the named-out stores — whiteboard, logistics, veterinary, consulting — stay on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of ["whiteboardLens", "logisticsLens", "veterinaryLens", "consultingLens"]) {
      assert.equal(reader.loadStore(key), null, `${key} stays snapshot-backed`);
      assert.equal(RECORD_BACKED_LENS_KEYS.has(key), false, `${key} unflipped`);
    }
  });
});
