// PF-01 pin: parser/summarizer/report on TEST probe lines; empty input
// = honest NOT MEASURED for all required surfaces; na stays na; doc
// template carries NOT MEASURED + cited editor numbers labelled.
// No measurement is invented anywhere in this ticket.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseLog, summarize, renderReport, REQUIRED_SURFACES } from "./perf-baseline.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(p, "utf8");
describe("PF-01 measured baselines harness", () => {
  it("empty log -> all required surfaces NOT MEASURED", () => {
    const s = summarize(parseLog(""));
    assert.deepEqual(s.rows, []);
    assert.deepEqual(s.notMeasured, REQUIRED_SURFACES);
    assert.match(renderReport(s), /chrome-m2 \| — \| 0 \| NOT MEASURED/);
  });
  it("TEST probe lines parse; median per surface; na preserved", () => {
    const log = [
      "[PerfProbe] surface=chrome-m2 profile=Q-Web2 build=TEST fps=50.0 renderers=400 skinned=20 lights=8 drawCalls=500 heapBytes=1000",
      "[PerfProbe] surface=chrome-m2 profile=Q-Web2 build=TEST fps=60.0 renderers=380 skinned=24 lights=8 drawCalls=480 heapBytes=na",
      "[PerfProbe] surface=chrome-m2 profile=Q-Web2 build=TEST fps=55.0 renderers=390 skinned=22 lights=9 drawCalls=490 heapBytes=1200",
      "unrelated log noise",
    ].join("\n");
    const s = summarize(parseLog(log));
    assert.equal(s.rows.length, 1);
    assert.equal(s.rows[0].samples, 3);
    assert.equal(s.rows[0].fps, 55);
    assert.equal(s.rows[0].renderers, 390);
    assert.equal(s.rows[0].heapBytes, 1200); // median of measured only
    assert.deepEqual(s.notMeasured, ["chrome-windows", "desktop-player"]);
  });
  it("doc: NOT MEASURED template + cited numbers labelled, flag off", () => {
    const doc = read(path.join(ROOT, "docs/concordia/PERF_BASELINES.md"));
    assert.match(doc, /NOT MEASURED/);
    assert.match(doc, /cited, not measured here/);
    assert.match(doc, /4\.1 fps/);
    const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
    assert.match(read(path.join(U, "Scripts/Aura/ConcordiaFlags.cs")), /\{ PerfProbe, false \}/);
    assert.match(read(path.join(ROOT, "server/lib/unity-bridge.js")), /'cf\.perf\.probe': false/);
    assert.match(read(path.join(U, "Scripts/Aura/PerfProbe.cs")), /never defaulted|masquerade/);
  });
});
