// CB-1507 item 6, batch 15 — realestateLens, studioLens, artLens,
// fashionLens, musicLens, gameDesignLens flip to record-backed
// persistence, stacked on batches 1–14. Same proof standard: the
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
  "codeLens", "physicsLens", "creatorLens", "graphLens", "engineeringLens", "analyticsLens",
  "defenseLens", "mlLens", "metalearningLens", "debugLens", "lockLens", "disputesLens",
  "classroomLens", "hrLens", "marketingLens", "diyLens", "eventsLens",
  "feedLens", "timelineLens", "newsLens", "podcastLens", "voiceLens"];
const BATCH15 = ["realestateLens", "studioLens", "artLens", "fashionLens", "musicLens", "gameDesignLens"];
const NAMED_OUT = ["whiteboardLens", "logisticsLens", "veterinaryLens", "consultingLens", "nonprofitLens", "homeImprovementLens", "socialLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch15-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    realestateLens: {
      searches: new Map([["u1", new Map([["ss1", { city: "Poughkeepsie", beds: 3 }]])]]),
    },
    studioLens: {
      projects: new Map([["u1", new Map([["sp1", { title: "EP", bpm: 120, tracks: 4 }]])]]),
    },
    artLens: {
      artworks: new Map([["u1", [{ id: "aw1", title: "Study", medium: "ink" }]]]),
      palettes: new Map([["u1", [{ name: "dusk", colors: ["#123", "#456"] }]]]),
      brushPresets: new Map(),
    },
    fashionLens: {
      items: new Map([["u1", [{ id: "fi1", name: "Coat", cat: "outer" }]]]),
      outfits: new Map([["u1", [{ id: "of1", items: ["fi1"] }]]]),
      communityPosts: [{ id: "cp1", by: "u2", likes: 5 }],
      wishlist: new Map(),
    },
    musicLens: {
      tracks: new Map([["u1", [{ id: "mt1", title: "Song", secs: 200 }]]]),
      playlists: new Map([["u1", new Map([["pl1", { name: "Mix", tracks: ["mt1"] }]])]]),
      jamRegistry: new Map([["jm1", { host: "u1", open: true }]]),
      artistProfiles: new Map(),
    },
    gameDesignLens: {
      games: new Map([["u1", [{ id: "gd1", title: "Quest", genre: "rpg" }]]]),
      mechanics: new Map([["u1", [{ id: "mc1", name: "Dash", cost: 2 }]]]),
      narrativeNodes: new Map([["u1", new Map([["nn1", { text: "Start", choices: 2 }]])]]),
      playtestSessions: new Map(),
    },
  };
}

describe("batch 15 flip set", () => {
  it("the flipped set is exactly batches 1–15, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH15].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-15 store survives a restart identical, Maps restored as Maps", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH15) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH15) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH15) {
      assert.deepEqual(fresh[key], STATE[key], `${key} round-trips identical`);
      for (const field of Object.keys(STATE[key])) {
        if (STATE[key][field] instanceof Map) {
          assert.ok(fresh[key][field] instanceof Map, `${key}.${field} is a real Map again`);
        }
      }
    }
    assert.deepEqual(fresh.fashionLens.communityPosts, STATE.fashionLens.communityPosts, "the array field round-trips with the Maps");
  });
  it("the named-out stores stay on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of NAMED_OUT) {
      assert.equal(reader.loadStore(key), null, `${key} stays snapshot-backed`);
      assert.equal(RECORD_BACKED_LENS_KEYS.has(key), false, `${key} unflipped`);
    }
  });
});
