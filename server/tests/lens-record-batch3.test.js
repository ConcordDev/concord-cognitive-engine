// CB-1507 item 6, batch 3 — agricultureLens, bioLens, chatLens,
// educationLens, projectsLens, scienceLens flip to record-backed
// persistence, stacked on batches 1–2. Same proof standard: the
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

const PRIOR = ["calendarLens", "researchLens", "messageLens", "fitnessLens", "foodLens", "ecoLens", "threadLens"];
const BATCH3 = ["agricultureLens", "bioLens", "chatLens", "educationLens", "projectsLens", "scienceLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch3-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    agricultureLens: {
      fields: new Map([["u1", new Map([["f1", { name: "North 40", acres: 40 }]])]]),
      scouts: new Map([["u1", [{ fieldId: "f1", note: "aphids" }]]]),
      rotations: new Map(),
    },
    bioLens: {
      sequences: new Map([["u1", new Map([["s1", { name: "insulin", dna: "ATGGCT" }]])]]),
    },
    chatLens: {
      projects: new Map([["u1", [{ id: "p1", name: "Thesis" }]]]),
      prompts: new Map([["u1", [{ id: "pr1", text: "Summarize" }]]]),
      memory: new Map(),
      canvasDocs: new Map([["u1", new Map([["c1", { title: "Draft" }]])]]),
    },
    educationLens: {
      decks: new Map([["u1", [{ id: "dk1", name: "Spanish" }]]]),
      cards: new Map([["u1", [{ id: "cd1", front: "hola", back: "hello" }]]]),
      courses: new Map([["course1", { title: "Algebra", global: true }]]),
      bench: new Map([["u1", { lastScore: 91 }]]),
    },
    projectsLens: {
      projects: new Map([["u1", [{ id: "pj1", name: "Launch" }]]]),
      tasks: new Map([["u1", new Map([["t1", { title: "Ship it", done: false }]])]]),
      sprints: new Map(),
      wip: new Map([["u1", 3]]),
    },
    scienceLens: {
      datasets: new Map([["u1", new Map([["ds1", { name: "Temps", rows: 120 }]])]]),
    },
  };
}

describe("batch 3 flip set", () => {
  it("the flipped set is exactly batches 1–3, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH3].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-3 store survives a restart identical, Maps restored as Maps", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH3) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH3) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH3) {
      assert.deepEqual(fresh[key], STATE[key], `${key} round-trips identical`);
      for (const field of Object.keys(STATE[key])) {
        assert.ok(fresh[key][field] instanceof Map, `${key}.${field} is a real Map again`);
      }
    }
    assert.ok(fresh.agricultureLens.fields.get("u1") instanceof Map, "nested Maps restore as Maps");
    assert.equal(fresh.educationLens.courses.get("course1")?.global, true, "the global catalog field survives");
  });
  it("whiteboardLens — still named out — stays on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    assert.equal(reader.loadStore("whiteboardLens"), null);
    assert.equal(RECORD_BACKED_LENS_KEYS.has("whiteboardLens"), false);
  });
});
