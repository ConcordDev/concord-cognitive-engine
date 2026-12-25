
// PF-P07 pin: budget evaluation of PerfProbe samples against the PF-02
// profile table (all four profiles). No samples = NOT MEASURED, never
// pass; Ultra budgets unset in plan = "unset", never invented. Fixture
// samples below are TEST data, labelled, not measurements.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";
import { PROFILES, evaluateBudgets, renderBudgetReport } from "./perf-budget.mjs";
import { parseLog, summarize } from "./perf-baseline.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const U = path.join(ROOT, "apps/concordia-living-world/unity-client/Assets/Concordia");
const read = (p) => fs.readFileSync(p, "utf8");
describe("PF-P07 perf budget probe (all profiles)", () => {
  it("profile table mirrors PF-02 QualityProfiles.cs, Ultra unset", () => {
    const cs = read(path.join(U, "Scripts/Aura/QualityProfiles.cs"));
    assert.match(cs, /Make\(QualityProfileId\.Web2, "Q-Web2", 1000f, 250f, 60f,\s+400, 30, 8/);
    assert.equal(PROFILES["Q-Web2"].maxRenderers, 400);
    assert.equal(PROFILES["Q-WebGPU"].maxLights, 16);
    assert.equal(PROFILES["Q-Desktop"].maxSkinned, 100);
    assert.equal(PROFILES["Q-Desktop-Ultra"].maxRenderers, null);
  });
  it("no samples: every profile NOT MEASURED, none passes", () => {
    const rows = evaluateBudgets([]);
    assert.equal(rows.length, 4);
    for (const r of rows) assert.equal(r.verdict, "not-measured");
    assert.match(renderBudgetReport(rows), /NOT MEASURED/);
  });
  it("TEST fixture samples: pass/fail per field, median-based", () => {
    // TEST data only — synthetic probe lines exercising the evaluator.
    const log = [
      "[PerfProbe] surface=chrome-m2 profile=Q-Web2 build=TEST fps=60 renderers=300 skinned=20 lights=6 drawCalls=250 heapBytes=1000000000",
      "[PerfProbe] surface=chrome-m2 profile=Q-Web2 build=TEST fps=58 renderers=500 skinned=20 lights=6 drawCalls=250 heapBytes=1000000000",
      "[PerfProbe] surface=desktop-player profile=Q-Desktop build=TEST fps=120 renderers=9000 skinned=50 lights=20 drawCalls=800 heapBytes=na",
      "[PerfProbe] surface=desktop-player profile=Q-Desktop-Ultra build=TEST fps=120 renderers=9000 skinned=50 lights=20 drawCalls=800 heapBytes=na",
    ].join("\n");
    const rows = evaluateBudgets(summarize(parseLog(log)).rows);
    const web2 = rows.find((r) => r.profile === "Q-Web2");
    assert.equal(web2.fields.renderers.median, 500); // upper median of [300,500]
    assert.equal(web2.fields.renderers.verdict, "fail"); // 500 > 400 budget
    assert.equal(web2.fields.lights.verdict, "pass");
    assert.equal(web2.verdict, "fail");
    const desk = rows.find((r) => r.profile === "Q-Desktop");
    assert.equal(desk.fields.renderers.verdict, "fail"); // 9000 > 3000
    assert.equal(desk.fields.heapBytes.verdict, "not-applicable"); // desktop heap n/a in PF-02
    const ultra = rows.find((r) => r.profile === "Q-Desktop-Ultra");
    assert.equal(ultra.verdict, "unset"); // plan budgets unset, never invented
    assert.equal(rows.find((r) => r.profile === "Q-WebGPU").verdict, "not-measured");
  });
  it("C# mirror present; reuses cf.perf.probe (no new flag)", () => {
    assert.match(read(path.join(U, "Scripts/Aura/PerfBudget.cs")), /Evaluate/);
    assert.match(read(path.join(ROOT, "server/lib/unity-bridge.js")), /'cf\.perf\.probe': false/);
  });
});
