import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { detectWebGpu, probeWebGpuAdapter, spikeReport }
  from "../../server/lib/concordia-webgpu-spike.js";
describe("PF-04 WebGPU spike", () => {
  it("absent WebGPU falls back to Q-Web2 without throwing", async () => {
    assert.deepEqual(detectWebGpu({}).profile, "Q-Web2");
    assert.equal(detectWebGpu({ navigator: {} }).fallback, true);
    assert.equal((await probeWebGpuAdapter({})).webgpu, false);
    const noAdapter = await probeWebGpuAdapter({ navigator: { gpu: {
      requestAdapter: async () => null } } }); // TEST fake env
    assert.equal(noAdapter.profile, "Q-Web2");
    const failing = await probeWebGpuAdapter({ navigator: { gpu: {
      requestAdapter: async () => { throw new Error("TEST boom"); } } } });
    assert.match(failing.reason, /requestAdapter failed/);
    assert.equal(failing.fallback, true);
  });
  it("adapter success selects Q-WebGPU; report invents no perf", async () => {
    const ok = await probeWebGpuAdapter({ navigator: { gpu: {
      requestAdapter: async () => ({ info: { vendor: "TEST" } }) } } });
    assert.equal(ok.webgpu, true); assert.equal(ok.profile, "Q-WebGPU");
    const report = spikeReport(ok);
    assert.equal(report.perf.fps, "NOT MEASURED");
    assert.equal(report.perf.frameMs, "NOT MEASURED");
    assert.match(report.proof, /proof-blocked-editor\/runner/);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ PerfWebgpuSpike, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.perf\.webgpuSpike': false/);
  });
});
