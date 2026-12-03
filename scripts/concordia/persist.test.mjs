// ConcordiaPersistenceTests reconciliation pin (P0-10 remainder, seated
// at B5 by name 2026-12-03).
//
// MODEL STATED ON ITS FACE: content assertions against the checked-out
// tree. The reconciliation's evidence (the two versions' diff: two
// insertion-only hunks, nothing modified or removed) was measured from
// the refs at build time; this pin guards the landed outcome in the
// tree: the file carries the union of both versions' tests — all of
// main's originals plus aura's four section round-trip tests — and the
// using the additions need.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const cs = fs.readFileSync(path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia/Tests/EditMode/ConcordiaPersistenceTests.cs"), "utf8");
const tests = [...cs.matchAll(/\[Test\]\s*\n\s*public void (\w+)/g)].map((m) => m[1]);

describe("ConcordiaPersistenceTests reconciliation", () => {
  it("carries the union: 12 tests, aura's four additions present, none of main's lost", () => {
    assert.equal(tests.length, 12);
    for (const t of ["PlayerQuestAndSkillSections_RoundTripThroughJson", "RestoredSections_KeepTheirLiveState", "SectionsNeverRestored_AreWrittenBackAsLoaded", "WithoutALoadedSave_LiveCaptureIsUntouched"])
      assert.ok(tests.includes(t), t);
    assert.match(cs, /using System\.Collections\.Generic;/);
    assert.match(cs, /static PersistencePayload SavedProgress\(\)/);
  });
});
