// CB-1507 item 6, batch 35 — whiteboardLens flips to
// record-backed persistence. COERCION-AWARE: board objects carry
// participants as a Set nested inside a plain record object.
// The pin asserts the record-backed round-trip is deep-equal
// to the plain-envelope round-trip (today's production
// behaviour), that participants revive as real Sets on both
// paths, and that the domain's read-normalization outcome
// (has/add/delete/size) works on the record-backed result.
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
  "forgeLens", "forkLens", "labLens", "legacyLens", "fractalLens",
  "dailyLens", "metaLens", "platformLens", "productivityLens", "reasoningLens", "reflectionLens",
  "rootLens", "savedLens", "schemaLens", "sensorLens", "simLens", "spaceLens",
  "temporalLens", "toolsLens", "tradesLens", "understandingLens", "urbanPlanningLens", "voteLens",
  "worldLens", "systemLens", "tickLens", "queueLens", "observeLens",
  "cognitionLens", "councilLens", "creativeLens", "customLens", "ethicsLens",
  "neuroLens", "organLens", "paperLens", "quantumLens", "roboticsLens", "resonanceLens",
  "selfLens", "sandboxLens", "supplychainLens", "tournamentsLens", "transferLens", "worldmodelLens",
  "agentsLens", "allianceLens", "anonLens", "appMakerLens", "arLens", "artistryLens",
  "bridgeLens", "commonsenseLens", "criLens", "deitiesLens", "desertLens", "dtusLens",
  "experienceLens", "goddessLens", "kingdomsLens", "manufacturingLens", "materialsLens", "mentorshipLens",
  "metacognitionLens", "offlineLens", "psyopsLens", "sufferingLens", "ingestLens", "integrationsLens",
  "allLens", "affectMood", "conLens", "writingLens", "wellnessTherapy",
  "logisticsLens", "veterinaryLens", "consultingLens", "nonprofitLens", "homeImprovementLens", "environmentLens", "governmentLens",
  "dxPlatformLens", "eventTimelineLens", "expeditionJournalLens", "expertModeLens", "exportLens", "filmLens", "filmLensX", "importLens", "inferenceLens", "subWorldsLens", "uxSuite", "worldCreatorLens"];
const BATCH35 = ["whiteboardLens"];
const NAMED_OUT = ["socialLens", "logLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch35-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    whiteboardLens: {
      boards: new Map([["u1", new Map([["b1", {
        id: "b1", title: "Plan", ownerId: "u1",
        participants: new Set(["u1", "u2"]),
        scene: { elements: [{ id: "e1", kind: "rect" }] },
      }]])]]),
      votes: new Map([["u1", new Map([["b1", new Map([["e1", new Set(["u2"])]])]])]]),
      sharedBoards: new Map([["b1", {
        id: "b1", title: "Plan", ownerId: "u1",
        participants: new Set(["u1", "u2"]),
        scene: { elements: [] },
      }]]),
      sharedVotes: new Map([["b1", new Map([["e1", new Set(["u2", "u3"])]])]]),
      timers: new Map([["b1", { endsAt: 999, durationSec: 60, label: "Focus" }]]),
    },
  };
}

// The domain's read normalization, verbatim in behaviour:
// a Set stays; anything else is rebuilt into one.
function wbParticipants(b) {
  if (!b) return new Set();
  if (b.participants instanceof Set) return b.participants;
  let arr = [];
  if (Array.isArray(b.participants)) arr = b.participants;
  else if (b.participants && typeof b.participants === "object") arr = Object.keys(b.participants);
  b.participants = new Set(arr.filter(Boolean).map(String));
  return b.participants;
}

describe("batch 35 flip set", () => {
  it("the flipped set is exactly batches 1–35, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH35].sort());
  });
});

describe("whiteboard restart survival, coercion-aware", () => {
  it("record path is deep-equal to the envelope path, nested Sets real on both", () => {
    const STATE = liveState();
    // Path A: today's production behaviour — envelope only.
    const envOnly = {};
    hydrateLensState(envOnly, serializeLensState(STATE));
    // Path B: record-backed.
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    assert.ok(RECORD_BACKED_LENS_KEYS.has("whiteboardLens"), "flipped in this batch");
    const res = writer.syncStore("whiteboardLens", serialized.whiteboardLens);
    assert.deepEqual(res.conflicts, [], "syncs clean");
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const loaded = reader.loadStore("whiteboardLens");
    assert.ok(loaded, "record-backed");
    const viaRecords = {};
    hydrateLensState(viaRecords, { whiteboardLens: joinSerializedStore(loaded.records, loaded.shape) });
    // Deep equality across the two paths, Maps and Sets included.
    assert.deepEqual(viaRecords.whiteboardLens, envOnly.whiteboardLens, "record path identical to envelope path");
    assert.deepEqual(viaRecords.whiteboardLens, STATE.whiteboardLens, "and identical to the live state");
    // The nested Sets are real Sets, and the domain's
    // normalization outcome works on the record-backed result.
    const board = viaRecords.whiteboardLens.sharedBoards.get("b1");
    assert.ok(board.participants instanceof Set, "sharedBoards participants is a real Set");
    const mine = viaRecords.whiteboardLens.boards.get("u1").get("b1");
    assert.ok(mine.participants instanceof Set, "boards participants is a real Set");
    const parts = wbParticipants(board);
    assert.equal(parts.has("u2"), true);
    parts.add("u9");
    assert.equal(parts.size, 3);
    parts.delete("u9");
    assert.equal(parts.size, 2);
    assert.ok(viaRecords.whiteboardLens.votes.get("u1").get("b1").get("e1") instanceof Set, "votes leaf is a real Set");
    assert.ok(viaRecords.whiteboardLens.sharedVotes.get("b1").get("e1") instanceof Set, "sharedVotes leaf is a real Set");
  });
  it("the named-out stores stay on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of NAMED_OUT) {
      assert.equal(reader.loadStore(key), null, `${key} stays snapshot-backed`);
      assert.equal(RECORD_BACKED_LENS_KEYS.has(key), false, `${key} unflipped`);
    }
  });
});
