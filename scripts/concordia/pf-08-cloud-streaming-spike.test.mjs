import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { cloudStreamingCostModel, cloudStreamingDecisionBrief,
  PLAN_ESTIMATES } from "../../server/lib/concordia-cloud-streaming-spike.js";
describe("PF-08 cloud streaming spike", () => {
  it("plan estimates labelled with source, ranges not points", () => {
    assert.deepEqual(PLAN_ESTIMATES.mbpsPerUser, { low: 5, high: 15 });
    assert.equal(PLAN_ESTIMATES.gpuHourUsd, 8);
    assert.match(PLAN_ESTIMATES.source, /DEPLOYMENT_TOPOLOGY/);
    assert.match(PLAN_ESTIMATES.basis, /plan-estimate/);
    // source doc really carries these estimates
    const doc = read("docs/DEPLOYMENT_TOPOLOGY.md");
    assert.match(doc, /5–15 Mbps/);
    assert.match(doc, /\$8\/hr\/GPU/);
  });
  it("cost model: bandwidth range, GPU math only with caller inputs", () => {
    const m = cloudStreamingCostModel({ concurrentUsers: 100 });
    assert.deepEqual(m.bandwidthMbps, { low: 500, high: 1500 });
    assert.equal(m.gpus, null);
    assert.match(m.missingInputs[0], /usersPerGpu/);
    const m2 = cloudStreamingCostModel({ concurrentUsers: 100,
      usersPerGpu: 4, hoursPerMonth: 100 });
    assert.equal(m2.gpus, 25);
    assert.equal(m2.monthlyGpuUsd, 25 * 8 * 100);
    assert.equal(cloudStreamingCostModel({}).ok, false);
    assert.equal(cloudStreamingCostModel(
      { concurrentUsers: 0 }).ok, false);
  });
  it("brief: Q17 undecided, plan recommends no, zero claims/spend", () => {
    const b = cloudStreamingDecisionBrief({ concurrentUsers: 10 });
    assert.match(b.q17Status, /undecided/);
    assert.match(b.planRecommendation, /^no/);
    assert.equal(b.prototypeClaimed, false);
    assert.equal(b.externalCallsMade, false);
    assert.equal(b.spendIncurredUsd, 0);
    assert.equal(b.model.spendIncurredUsd, 0);
  });

  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ PerfCloudStreamingSpike, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.perf\.cloudStreamingSpike': false/);
  });
});
