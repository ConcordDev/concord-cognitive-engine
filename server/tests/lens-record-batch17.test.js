// CB-1507 item 6, batch 17 — insLens, privacyLens, adminLens,
// auditLens, securityLens flip to record-backed persistence,
// stacked on batches 1–16. Same proof standard: the REAL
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
  "classroomLens", "hrLens", "marketingLens", "diyLens", "eventsLens",
  "feedLens", "timelineLens", "newsLens", "podcastLens", "voiceLens",
  "realestateLens", "studioLens", "artLens", "fashionLens", "musicLens", "gameDesignLens",
  "legalLens", "lawLens", "mentalHealthLens", "pharmacyLens", "govLens", "healthLens"];
const BATCH17 = ["insLens", "privacyLens", "adminLens", "auditLens", "securityLens"];
const NAMED_OUT = ["whiteboardLens", "logisticsLens", "veterinaryLens", "consultingLens", "nonprofitLens", "homeImprovementLens", "socialLens"];
let dir, dbPath;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lensbatch17-"));
  dbPath = path.join(dir, "records.db");
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function liveState() {
  return {
    insLens: {
      policies: new Map([["u1", [{ id: "ip1", kind: "auto", premium: 120 }]]]),
      claims: new Map([["u1", [{ id: "ic1", policyId: "ip1", status: "open" }]]]),
      clients: new Map([["u1", new Map([["cl1", { name: "Jo", email: "j@x.y" }]])]]),
      payments: new Map(),
    },
    privacyLens: {
      dsars: new Map([["u1", new Map([["ds1", { kind: "export", status: "open" }]])]]),
      lensSharing: new Map([["u1", new Map([["music", { read: true, share: false }]])]]),
      accessLog: new Map([["u1", [{ at: 1, who: "u2", what: "view" }]]]),
      dpo: new Map(),
    },
    adminLens: {
      series: new Map([["cpu", [{ t: 1, v: 0.4 }]]]),
      tenants: new Map([["u1", { suspended: false, role: "member", quotaMb: 100 }]]),
      featureFlags: new Map([["ff1", { name: "beta", on: false }]]),
      logBuffer: [{ id: "lb1", t: 1, level: "info", source: "boot", message: "up" }],
    },
    auditLens: {
      controls: new Map([["u1", [{ id: "ac1", name: "MFA", status: "pass" }]]]),
      findings: new Map([["u1", [{ id: "af1", sev: "low", open: true }]]]),
      monitors: new Map(),
    },
    securityLens: {
      assets: new Map([["u1", [{ id: "sa1", host: "web-1", os: "linux" }]]]),
      vulns: new Map([["u1", [{ id: "sv1", cve: "CVE-1", sev: 7 }]]]),
      rules: new Map([["u1", [{ id: "sr1", name: "block", on: true }]]]),
      events: new Map(),
    },
  };
}

describe("batch 17 flip set", () => {
  it("the flipped set is exactly batches 1–17, no more", () => {
    assert.deepEqual([...RECORD_BACKED_LENS_KEYS].sort(), [...PRIOR, ...BATCH17].sort());
  });
});

describe("restart survival through the real serialize/hydrate pipeline", () => {
  it("each batch-17 store survives a restart identical, Maps restored as Maps", () => {
    const STATE = liveState();
    const serialized = serializeLensState(STATE);
    const writer = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of BATCH17) {
      assert.ok(RECORD_BACKED_LENS_KEYS.has(key), `${key} is flipped in this batch`);
      const res = writer.syncStore(key, serialized[key]);
      assert.deepEqual(res.conflicts, [], `${key} syncs clean`);
    }
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    const fresh = {};
    for (const key of BATCH17) {
      const loaded = reader.loadStore(key);
      assert.ok(loaded, `${key} is record-backed`);
      hydrateLensState(fresh, { [key]: joinSerializedStore(loaded.records, loaded.shape) });
    }
    for (const key of BATCH17) {
      assert.deepEqual(fresh[key], STATE[key], `${key} round-trips identical`);
      for (const field of Object.keys(STATE[key])) {
        if (STATE[key][field] instanceof Map) {
          assert.ok(fresh[key][field] instanceof Map, `${key}.${field} is a real Map again`);
        }
      }
    }
    assert.deepEqual(fresh.adminLens.logBuffer, STATE.adminLens.logBuffer, "the array field round-trips with the Maps");
  });
  it("the named-out stores stay on the snapshot", () => {
    const reader = createLensRecordStore(new DatabaseSync(dbPath));
    for (const key of NAMED_OUT) {
      assert.equal(reader.loadStore(key), null, `${key} stays snapshot-backed`);
      assert.equal(RECORD_BACKED_LENS_KEYS.has(key), false, `${key} unflipped`);
    }
  });
});
