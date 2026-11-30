// CB-1507 item 6, batch 9 — the trades group: masonryLens,
// plumbingLens, electricalLens, weldingLens, hvacLens,
// automotiveLens flip to record-backed persistence, stacked on
// batches 1–8. Same proof standard: the REAL serialize/hydrate
// pipeline, restart survival, deep equality. electricalLens is
// mixed-field (Maps + one scalar).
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
  "wellnessLens", "parentingLens", "forestryLens", "landscapingLens", "carpentryLens"];
const BATCH9 = ["masonryLens", "plumbingLens", "electricalLens", "weldingLens", "hvacLens", "automotiveLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch9-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    masonryLens: {
      takeoffs: new Map([["u1", [{ id: "to1", project: "Wall", yards: 12 }]]]),
      invoices: new Map([["u1", [{ id: "in1", total: 4200 }]]]),
      invoiceSeq: new Map([["u1", 3]]),
      clients: new Map(),
    },
    plumbingLens: {
      techs: new Map([["u1", [{ id: "tc1", name: "Jo" }]]]),
      dispatch: new Map([["u1", [{ id: "dp1", job: "Leak" }]]]),
      workflows: new Map([["dp1", { step: 2 }]]),
      priceBook: new Map(),
    },
    electricalLens: {
      panels: new Map([["u1", [{ id: "pn1", amps: 200, circuits: 40 }]]]),
      estimates: new Map([["u1", [{ id: "es1", total: 1800 }]]]),
      seq: 7,
    },
    weldingLens: {
      jobs: new Map([["u1", [{ id: "jb1", kind: "TIG" }]]]),
      wps: new Map([["u1", [{ id: "wp1", process: "GTAW" }]]]),
      portal: new Map([["tok1", { ownerId: "u1", kind: "job", refId: "jb1" }]]),
    },
    hvacLens: {
      technicians: new Map([["u1", [{ id: "hv1", name: "Al" }]]]),
      bookings: new Map([["u1", [{ id: "bk1", at: "2026-12-01" }]]]),
      payments: new Map([["u1", [{ id: "py1", amount: 250 }]]]),
      loads: new Map(),
    },
    automotiveLens: {
      vehicles: new Map([["u1", [{ id: "vh1", make: "Ford", year: 2019 }]]]),
      fuel: new Map([["u1", [{ at: "2026-11-30", gallons: 10 }]]]),
      trips: new Map([["u1", new Map([["tr1", { miles: 42 }]])]]),
      seq: new Map([["u1", { veh: 2 }]]),
    },
  };
}

describe("batch 9 flip set", () => {
  it("the flipped set is exactly batches 1–9, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH9].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-9 store survives a restart identical, Maps restored as Maps", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH9) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH9) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH9) {
      assert.deepEqual(fresh[key], STATE[key], `${key} round-trips identical`);
      for (const field of Object.keys(STATE[key])) {
        if (STATE[key][field] instanceof Map) {
          assert.ok(fresh[key][field] instanceof Map, `${key}.${field} is a real Map again`);
        }
      }
    }
    assert.equal(fresh.electricalLens.seq, 7, "the scalar field round-trips with the Maps");
  });
  it("the named-out stores — whiteboard, logistics, veterinary — stay on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of ["whiteboardLens", "logisticsLens", "veterinaryLens"]) {
      assert.equal(reader.loadStore(key), null, `${key} stays snapshot-backed`);
      assert.equal(RECORD_BACKED_LENS_KEYS.has(key), false, `${key} unflipped`);
    }
  });
});
