import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { createRun, tickRun, recordWaveClear, extractRun }
  from "../../server/lib/concordia-horde-extraction.js";
describe("AD-A30 horde/extraction runs", () => {
  const mk = () => createRun({ durationMs: 60000, nowMs: 1000,
    extractionZone: { x: 10, z: 0, radiusM: 5 } }).run;
  it("caller duration/zone required; timer expiry fails the run", () => {
    assert.equal(createRun({}).reason, "duration-required");
    assert.equal(createRun({ durationMs: 1000 }).reason,
      "extraction-zone-required");
    const run = mk();
    assert.equal(tickRun(run, 31000).remainingMs, 30000);
    assert.equal(tickRun(run, 61001).status, "failed-timeout");
    assert.equal(extractRun(run, { position: { x: 10, z: 0 },
      nowMs: 2000 }).ok, false);
  });
  it("waves server-only; extraction distance/deadline; Sparks intent only", () => {
    const run = mk();
    assert.equal(recordWaveClear(run, {}).reason, "client-claim-refused");
    assert.equal(recordWaveClear(run, { serverEvent: true }).wavesCleared, 1);
    const outside = extractRun(run, { position: { x: 30, z: 0 }, nowMs: 2000 });
    assert.equal(outside.reason, "outside-extraction-zone");
    assert.equal(outside.distanceM, 20);
    assert.equal(extractRun(run, { position: { x: 10, z: 0 }, nowMs: 2000,
      rewardOrigin: "user_dtu_sale" }).ccMoved, 0);
    assert.equal(run.status, "active");
    const ok = extractRun(run, { position: { x: 13, z: 4 }, nowMs: 2000,
      rewardSparks: 25 });
    assert.equal(ok.ok, true); assert.equal(ok.distanceM, 5);
    assert.equal(ok.rewardIntent.currency, "sparks");
    assert.equal(ok.rewardIntent.sparksMoved, 0);
    assert.equal(ok.rewardIntent.ccMoved, 0);
    assert.match(ok.rewardIntent.settleVia, /awardRewardSparks/);
    const late = mk();
    assert.equal(extractRun(late, { position: { x: 10, z: 0 },
      nowMs: 999999 }).reason, "deadline-passed");
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ PlayHordeExtraction, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.play\.hordeExtraction': false/);
  });
});
