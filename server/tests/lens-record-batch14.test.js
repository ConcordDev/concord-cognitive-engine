// CB-1507 item 6, batch 14 — feedLens, timelineLens, newsLens,
// podcastLens, voiceLens flip to record-backed persistence,
// stacked on batches 1–13. Same proof standard: the REAL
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
  "classroomLens", "hrLens", "marketingLens", "diyLens", "eventsLens"];
const BATCH14 = ["feedLens", "timelineLens", "newsLens", "podcastLens", "voiceLens"];
const NAMED_OUT = ["whiteboardLens", "logisticsLens", "veterinaryLens", "consultingLens", "nonprofitLens", "homeImprovementLens", "socialLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch14-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    feedLens: {
      interactions: new Map([["u1", new Map([["u2", { likes: 3, replies: 1, views: 9 }]])]]),
      polls: new Map([["u1", new Map([["po1", { question: "Best?", options: [{ id: "o1", label: "A", votes: ["u3"] }] }]])]]),
      controls: new Map([["u1", { mutedWords: ["spam"], blockedUsers: [], sensitiveMedia: "blur" }]]),
      lists: new Map(),
    },
    timelineLens: {
      posts: new Map([["u1", [{ id: "tp1", body: "hello", at: 1 }]]]),
      reactions: new Map([["tp1", [{ userId: "u2", kind: "like" }]]]),
      profiles: new Map([["u1", { bio: "hi", cover: null }]]),
      reports: [{ postId: "tp9", reason: "spam", by: "u3" }],
    },
    newsLens: {
      articles: new Map([["u1", [{ id: "na1", title: "Storm", source: "wire" }]]]),
      followedTopics: new Map([["u1", ["weather", "tech"]]]),
      readState: new Map(),
    },
    podcastLens: {
      shows: new Map([["u1", [{ id: "sh1", title: "Deep", eps: 12 }]]]),
      playback: new Map([["u1", new Map([["ep1", { at: 300, done: false }]])]]),
      transcripts: new Map([["u1", [{ epId: "ep1", text: "…" }]]]),
      queue: new Map(),
    },
    voiceLens: {
      recordings: new Map([["u1", [{ id: "vr1", secs: 42, name: "memo" }]]]),
      shares: new Map([["vr1", { recordingId: "vr1", token: "t1", expires: 9 }]]),
      meetings: new Map(),
    },
  };
}

describe("batch 14 flip set", () => {
  it("the flipped set is exactly batches 1–14, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH14].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-14 store survives a restart identical, Maps restored as Maps", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH14) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH14) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH14) {
      assert.deepEqual(fresh[key], STATE[key], `${key} round-trips identical`);
      for (const field of Object.keys(STATE[key])) {
        if (STATE[key][field] instanceof Map) {
          assert.ok(fresh[key][field] instanceof Map, `${key}.${field} is a real Map again`);
        }
      }
    }
    assert.deepEqual(fresh.timelineLens.reports, STATE.timelineLens.reports, "the array field round-trips with the Maps");
  });
  it("the named-out stores stay on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of NAMED_OUT) {
      assert.equal(reader.loadStore(key), null, `${key} stays snapshot-backed`);
      assert.equal(RECORD_BACKED_LENS_KEYS.has(key), false, `${key} unflipped`);
    }
  });
});
