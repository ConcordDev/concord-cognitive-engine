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
  it("carries the union: 16 tests (12 reconciled + 2 P0-21 + 2 P0-24), aura's four additions present, none of main's lost", () => {
    assert.equal(tests.length, 16);
    for (const t of ["PlayerQuestAndSkillSections_RoundTripThroughJson", "RestoredSections_KeepTheirLiveState", "SectionsNeverRestored_AreWrittenBackAsLoaded", "WithoutALoadedSave_LiveCaptureIsUntouched"])
      assert.ok(tests.includes(t), t);
    assert.match(cs, /using System\.Collections\.Generic;/);
    assert.match(cs, /static PersistencePayload SavedProgress\(\)/);
  });
});

describe("P0-21 server-first strip (structural; EditMode run is proof-blocked-runner)", () => {
  const svc = fs.readFileSync(path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia/Scripts/GameplayCore/Persistence/ConcordiaPersistenceService.cs"), "utf8");
  it("capture strips behind cf.save.serverFirst default off; restore skips server sections", () => {
    assert.match(svc, /SaveServerFirst, false\)/);
    assert.match(svc, /StripServerOwnedSections\(envelope\.payload\)/);
    assert.match(svc, /envelope\.saveAuthority = "server-first"/);
    assert.match(svc, /envelope\.saveAuthority = "local"/);
    assert.match(svc, /RestorePlayer\(envelope\.payload\.player, restoreKit: !serverFirst\)/);
    assert.match(svc, /if \(!serverFirst\)\s*\{\s*RestoreQuestState/);
    for (const t of ["ServerFirstStrip_OmitsQuestsSkillsKitNpcsFactions_KeepsLocal",
                     "Capture_FlagOffIsLocal_FlagOnIsServerFirstWithMarker"])
      assert.ok(tests.includes(t), t);
  });
});

describe("P0-24 staged restore (structural)", () => {
  const svc = fs.readFileSync(path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia/Scripts/GameplayCore/Persistence/ConcordiaPersistenceService.cs"), "utf8");
  it("one subsystem per step, durations + 2x-median budget reported", () => {
    assert.match(svc, /class StagedRestore/);
    assert.match(svc, /public string RestoreNextStep\(\)/);
    assert.match(svc, /OverBudgetSteps/);
    assert.match(svc, /BeginStagedRestore/);
    for (const t of ["StagedRestore_OneSubsystemPerStep_LocalOnlyUnderServerFirst",
                     "StagedRestore_FlagOffStagesLegacyFullSet"])
      assert.ok(tests.includes(t), t);
  });
});
