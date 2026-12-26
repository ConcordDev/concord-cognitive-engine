import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(path.isAbsolute(p) ? p : path.join(ROOT, p), "utf8");

import { downloadBudget, heapBudget, growthCheck, PF02_CAPS }
  from "../../server/lib/concordia-heap-download-budget.js";
const baseline = JSON.parse(read("docs/concordia/ASSET_BUDGET_BASELINE.json"));
const addr = JSON.parse(read("docs/concordia/ADDRESSABLES_CATALOG_SUMMARY.json"));
describe("PF-06 heap + download budget", () => {
  it("model computes from the real records; over-cap verdict is derived", () => {
    assert.equal(baseline.rows, 25823);
    assert.equal(addr.included + addr.excludedBlockedPending, 25823);
    const d = downloadBudget(addr);
    assert.equal(d.includedBytes, 4431492371);
    assert.equal(d.fitsInitialDownload, false);
    assert.ok(d.overCapMultiple > 50);
    assert.match(d.verdict, /exceeds initial-download cap/);
    assert.match(d.verdict, /not a measured download time/);
    const groupBytes = d.groups.reduce((s, g) => s + g.bytes, 0);
    assert.equal(groupBytes, addr.totalBytes);
    assert.equal(d.groups[0].name, "hubkit"); // largest group, derived
    assert.ok(Math.abs(d.groups.reduce((s, g) => s + g.shareOfIncluded, 0) - 1) < 1e-9);
  });
  it("heap is NOT MEASURED, never a fabricated number", () => {
    const h = heapBudget();
    assert.equal(h.status, "NOT MEASURED");
    assert.equal(h.measuredBytes, null);
    assert.equal(h.capBytes, PF02_CAPS.heapCapBytes);
    assert.match(read("docs/concordia/PERF_BASELINES.md"), /NOT MEASURED/);
  });
  it("growth check against the real baseline", () => {
    assert.equal(growthCheck(baseline, baseline.rows, baseline.totalBytes)
      .withinBudget, true);
    assert.equal(growthCheck(baseline, baseline.rows * 2, baseline.totalBytes)
      .withinBudget, false);
  });
  
  it("flag off pinned in C# defaults + hello advertisement", () => {
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ PerfHeapDownloadBudget, false \}/);
    assert.match(read("server/lib/unity-bridge.js"), /'cf\.perf\.heapDownloadBudget': false/);
  });
});
