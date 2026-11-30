// CB-1507 item 6, batch 33 — THE LAZY-CENSUS GROUP:
// logisticsLens, veterinaryLens, consultingLens, nonprofitLens,
// homeImprovementLens, environmentLens, governmentLens flip to
// record-backed persistence. Each field set was censused from
// call sites (helper + literals + dynamic sites resolved).
// Same proof standard: the REAL serialize/hydrate pipeline,
// restart survival, deep equality.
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
  "allLens", "affectMood", "conLens", "writingLens", "wellnessTherapy"];
const BATCH33 = ["logisticsLens", "veterinaryLens", "consultingLens", "nonprofitLens", "homeImprovementLens", "environmentLens", "governmentLens"];
const NAMED_OUT = ["whiteboardLens", "socialLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch33-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    logisticsLens: {
      shipments: new Map([["u1", [{ id: "sh1", origin: "A", destination: "B" }]]]),
      carriers: new Map([["u1", [{ id: "ca1", name: "Fast" }]]]),
      tenders: new Map(),
    },
    veterinaryLens: {
      patients: new Map([["u1", [{ id: "vp1", name: "Rex", species: "dog" }]]]),
      invoices: new Map([["u1", [{ id: "vi1", patientId: "vp1", total: 40 }]]]),
    },
    consultingLens: {
      engagements: new Map([["u1", [{ id: "ce1", client: "Acme", status: "active" }]]]),
      proposals: new Map([["u1", [{ id: "cp1", title: "Audit" }]]]),
    },
    nonprofitLens: {
      campaigns: new Map([["u1", [{ id: "nc1", name: "Drive", goal: 1000 }]]]),
      donors: new Map([["u1", [{ id: "nd1", name: "Jo", total: 50 }]]]),
    },
    homeImprovementLens: {
      boards: new Map([["u1", [{ id: "hb1", name: "Kitchen" }]]]),
      pros: new Map(),
    },
    environmentLens: {
      projects: new Map([["u1", [{ id: "ep1", name: "Trees", co2: 12 }]]]),
      offsets: new Map([["u1", [{ id: "eo1", tonnes: 2 }]]]),
    },
    governmentLens: {
      permits: new Map([["u1", [{ id: "gp1", kind: "build", status: "open" }]]]),
      serviceRequests: new Map([["u1", [{ id: "gs1", kind: "pothole" }]]]),
      fines: new Map(),
    },
  };
}

describe("batch 33 flip set", () => {
  it("the flipped set is exactly batches 1–33, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH33].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-33 store survives a restart identical, Maps restored as Maps", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH33) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH33) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH33) {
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
