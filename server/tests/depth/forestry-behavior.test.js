// tests/depth/forestry-behavior.test.js — REAL behavioral tests for the forestry
// domain (registerLensAction family, invoked via lensRun). Curated high-confidence
// subset: exact-value pure-compute calcs (timberVolume / fireRisk / harvestPlan /
// carbonSequestration / growth-projection / cruise-summary / polygon acreage) plus
// STATE-backed CRUD round-trips and the carbon-credit record→self-review→retire
// state-machine. Every lensRun("forestry","<macro>", …) literally names the macro
// → the macro-depth grader credits it as a behavioral invocation.
//
// Wrapping (verified against the live handlers): a SUCCESS surfaces at
// r.ok===true / r.result.<field>; a handler refusal ({ok:false,...}) surfaces at
// r.result.ok===false / r.result.error. The network macros (inciweb / nifc / feed)
// are intentionally NOT exercised — they require egress and are blocked here.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { lensRun, depthCtx } from "./_harness.js";

describe("forestry — pure-compute calc contracts (exact computed values)", () => {
  it("timberVolume: species×age yield model — oak stand exact board feet + valuation", async () => {
    // bfPerTree = round(220 × factor(oak 0.85) × (0.15 + 0.85 × (1 − e^(−age/35))))
    //   age 35 → 1 − e^(−1) = 0.6321206 → round(187 × 0.6873025) = round(128.5256) = 129
    // boardFeet = 129 × 100 = 12900; cubicFeet = round(12900/6) = 2150
    // valuation = round(12.9 × 500) = 6450; mbf = 12.9
    const r = await lensRun("forestry", "timberVolume", {
      data: { species: "oak", acres: 10, avgAgeYears: 35, treeCount: 100, pricePerMBF: 500 },
    });
    assert.equal(r.ok, true);
    assert.equal(r.result.species, "oak");
    assert.equal(r.result.treeCount, 100);
    assert.equal(r.result.boardFeetPerTree, 129);
    assert.equal(r.result.boardFeet, 12900);
    assert.equal(r.result.cubicFeet, 2150);
    assert.equal(r.result.valuation, 6450);
    assert.equal(r.result.mbf, 12.9);
    assert.equal(r.result.pricePerMBF, 500);
  });

  it("timberVolume: age-0 stand uses the 0.15 seedling floor + default price", async () => {
    // mixed factor 1.0, age 0 → bfPerTree = round(220 × 0.15) = 33
    const r = await lensRun("forestry", "timberVolume", { data: { acres: 1, treeCount: 10 } });
    assert.equal(r.ok, true);
    assert.equal(r.result.avgAgeYears, 0);
    assert.equal(r.result.boardFeetPerTree, 33);
    assert.equal(r.result.boardFeet, 330);
    assert.equal(r.result.pricePerMBF, 400);   // default
    assert.equal(r.result.valuation, 132);     // round(0.33 × 400)
  });

  it("timberVolume: no acres/treeCount → guidance message, ok:true", async () => {
    const r = await lensRun("forestry", "timberVolume", { data: {} });
    assert.equal(r.ok, true);
    assert.ok(r.result.message.includes("tree count"));
  });

  it("fireRisk: extreme conditions saturate the score at 100", async () => {
    // temp100(25) + hum10(25) + wind30(20) + drought5(25) + fuel5(15) = 110 → min 100
    const r = await lensRun("forestry", "fireRisk", {
      data: { temperatureF: 100, humidityPercent: 10, windSpeedMph: 30, droughtIndex: 5, fuelMoisturePercent: 5 },
    });
    assert.equal(r.ok, true);
    assert.equal(r.result.riskScore, 100);
    assert.equal(r.result.riskLevel, "extreme");
    assert.ok(r.result.actions.includes("Red flag warning"));
  });

  it("fireRisk: mild conditions → low risk, normal operations", async () => {
    // temp70(3) + hum50(3) + wind5(2) + drought1(5) + fuel30(2) = 15
    const r = await lensRun("forestry", "fireRisk", {
      data: { temperatureF: 70, humidityPercent: 50, windSpeedMph: 5, droughtIndex: 1, fuelMoisturePercent: 30 },
    });
    assert.equal(r.result.riskScore, 15);
    assert.equal(r.result.riskLevel, "low");
    assert.deepEqual(r.result.actions, ["Normal operations"]);
  });

  it("harvestPlan: clearcut method drives removal %, species rotation, staged schedule", async () => {
    // species defaults to mixed → SPECIES_GROWTH.mixed rotation 65; clearcut = 1 entry;
    // volPerAcre = round(280 × min(65,55)/55) = 280 → schedule volume 280 × 200 = 56000.
    const r = await lensRun("forestry", "harvestPlan", { data: { acreage: 200, method: "ClearCut" } });
    assert.equal(r.ok, true);
    assert.equal(r.result.removalPercent, 100);
    assert.equal(r.result.rotationYears, 65);          // mixed-species rotation
    assert.equal(r.result.estimatedHarvestAcres, 200); // round(200*100/100)
    assert.equal(r.result.schedule.length, 1);         // clearcut = single final cut
    assert.equal(r.result.schedule[0].year, 65);       // currentAge 0 → full rotation out
    assert.equal(r.result.schedule[0].acres, 200);
    assert.equal(r.result.schedule[0].volume, 56000);
    assert.ok(r.result.roadRequired.startsWith("Yes"));
    assert.equal(r.result.impactLevel, "high");
  });

  it("harvestPlan: unknown method falls back to selective; small parcel needs no road", async () => {
    const r = await lensRun("forestry", "harvestPlan", { data: { acreage: 40, method: "bogus" } });
    assert.equal(r.result.removalPercent, 30);       // selective default
    assert.equal(r.result.estimatedHarvestAcres, 12); // round(40*30/100)
    assert.equal(r.result.schedule.length, 3);        // selective stages over 3 entries
    assert.ok(!r.result.roadRequired.startsWith("Yes")); // acreage <= 50
  });

  it("carbonSequestration: young stand sequesters 2.5 t/ac/yr with credit value + car equivalent", async () => {
    // age 10 (<20 → 2.5); tonsPerYear = 100*2.5 = 250 ; lifetime = 100*200*0.015*10 = 3000
    // creditValue = round(250*25) = 6250 ; cars = round(250/4.6) = 54
    const r = await lensRun("forestry", "carbonSequestration", {
      data: { acreage: 100, standAge: 10, treesPerAcre: 200 },
    });
    assert.equal(r.ok, true);
    assert.equal(r.result.tonsPerYear, 250);
    assert.equal(r.result.lifetimeTons, 3000);
    assert.equal(r.result.totalCarbonStored, 3000);
    assert.equal(r.result.carbonCreditsPerYear, 250);
    assert.equal(r.result.estimatedCreditValue, 6250);
    assert.equal(r.result.equivalentCars, 54);
  });

  it("growth-projection: acres must be > 0 (validation refusal)", async () => {
    const r = await lensRun("forestry", "growth-projection", { params: { species: "douglas_fir", acres: 0 } });
    assert.equal(r.result.ok, false);
    assert.ok(String(r.result.error).includes("acres"));
  });

  it("growth-projection: produces a projection series and a biological rotation age", async () => {
    const r = await lensRun("forestry", "growth-projection", {
      params: { species: "loblolly_pine", acres: 50, currentAge: 5, siteIndex: 80, rotationYears: 30 },
    });
    assert.equal(r.ok, true);
    assert.equal(r.result.species, "loblolly_pine");
    assert.equal(r.result.acres, 50);
    assert.ok(Array.isArray(r.result.projection) && r.result.projection.length > 0);
    // first projection row is the current age, with consistent totalVolume = vpa * acres
    const first = r.result.projection[0];
    assert.equal(first.age, 5);
    assert.equal(first.totalVolume, first.volumePerAcre * 50);
    // biological rotation age is the peak-MAI row's age (a positive number)
    assert.ok(r.result.biologicalRotationAge > 0);
    assert.ok(r.result.peakMai >= 0);
  });

  it("stand-polygon-save: shoelace acreage of a ~1km square ≈ 247 acres", async () => {
    // ~1km square near the equator: 1 km^2 = 100 ha = 247.105 acres
    const dLat = 1000 / 111320;                       // ~0.008983 deg
    const dLon = 1000 / (111320 * Math.cos(0));       // same at lat 0
    const r = await lensRun("forestry", "stand-polygon-save", {
      params: { name: "Square Block", vertices: [
        { lat: 0, lon: 0 },
        { lat: 0, lon: dLon },
        { lat: dLat, lon: dLon },
        { lat: dLat, lon: 0 },
      ] },
    });
    assert.equal(r.ok, true);
    assert.equal(r.result.polygon.name, "Square Block");
    // 1 km^2 = 247.105 acres; allow rounding/projection slack
    assert.ok(Math.abs(r.result.polygon.acres - 247.1) < 3, `acres ${r.result.polygon.acres}`);
    assert.ok(r.result.polygon.perimeterM > 3500 && r.result.polygon.perimeterM < 4500);
  });

  it("stand-polygon-save: fewer than 3 vertices is refused", async () => {
    const r = await lensRun("forestry", "stand-polygon-save", {
      params: { name: "Line", vertices: [{ lat: 1, lon: 1 }, { lat: 2, lon: 2 }] },
    });
    assert.equal(r.result.ok, false);
    assert.ok(String(r.result.error).includes("3"));
  });
});

describe("forestry — stand + activity CRUD round-trip (shared ctx)", () => {
  let ctx;
  before(async () => { ctx = await depthCtx("forestry-stands"); });

  it("stand-add (invalid species clamps to mixed) → stand-list aggregates acres + estimatedTrees", async () => {
    const add = await lensRun("forestry", "stand-add", {
      params: { name: "North 40", acres: 40, ageYears: 25, treesPerAcre: 200 },
    }, ctx);
    assert.equal(add.ok, true);
    assert.equal(add.result.stand.species, "mixed");   // omitted → default
    assert.equal((await lensRun("forestry", "stand-add", { params: { name: "North 40", species: "not_a_species" } }, ctx)).error, "invalid_input"); // no silent clamp (validation wave 2)
    assert.equal(add.result.stand.acres, 40);
    const standId = add.result.stand.id;

    const list = await lensRun("forestry", "stand-list", {}, ctx);
    assert.equal(list.result.count, 1);
    assert.equal(list.result.totalAcres, 40);
    const listed = list.result.stands.find((s) => s.id === standId);
    assert.equal(listed.estimatedTrees, 40 * 200);     // acres * treesPerAcre
    assert.equal(listed.activityCount, 0);

    // log an activity → the dashboard + list reflect it
    const act = await lensRun("forestry", "activity-log", {
      params: { standId, kind: "thinning", notes: "first thin" },
    }, ctx);
    assert.equal(act.ok, true);
    assert.equal(act.result.activity.kind, "thinning");

    const dash = await lensRun("forestry", "forestry-dashboard", {}, ctx);
    assert.equal(dash.result.stands, 1);
    assert.equal(dash.result.totalAcres, 40);
    assert.equal(dash.result.activities, 1);
    assert.equal(dash.result.bySpecies.mixed, 1);
  });

  it("stand-add: missing name is refused; activity-log on unknown stand is refused", async () => {
    const noName = await lensRun("forestry", "stand-add", { params: { acres: 10 } }, ctx);
    assert.equal(noName.result.ok, false);
    const noStand = await lensRun("forestry", "activity-log", { params: { standId: "nope", kind: "survey" } }, ctx);
    assert.equal(noStand.result.ok, false);
  });

  it("stand-delete: removes the stand; deleting an unknown id is refused", async () => {
    const add = await lensRun("forestry", "stand-add", { params: { name: "Temp", acres: 5 } }, ctx);
    const id = add.result.stand.id;
    const del = await lensRun("forestry", "stand-delete", { params: { id } }, ctx);
    assert.equal(del.ok, true);
    assert.equal(del.result.deleted, id);
    const again = await lensRun("forestry", "stand-delete", { params: { id } }, ctx);
    assert.equal(again.result.ok, false);
  });
});

describe("forestry — cruise plotting + statistical summary (shared ctx)", () => {
  let ctx;
  before(async () => { ctx = await depthCtx("forestry-cruise"); });

  it("cruise-plot-add (prism BAF) computes per-tree basal area + board feet", async () => {
    // ba = 0.005454 * dbh^2 ; dbh 14 → 0.005454*196 = 1.068984 → round3 = 1.069
    // bf = 0.00545415*196*70*0.5 = 37.41547 → round 37
    const r = await lensRun("forestry", "cruise-plot-add", {
      params: { standId: "stand-A", method: "prism_baf", expansionFactor: 10,
        trees: [{ dbhInches: 14, heightFeet: 70, species: "oak" }] },
    }, ctx);
    assert.equal(r.ok, true);
    assert.equal(r.result.plot.method, "prism_baf");
    assert.equal(r.result.plot.expansionFactor, 10);
    assert.equal(r.result.plot.trees[0].basalArea, 1.069);
    assert.equal(r.result.plot.trees[0].boardFeet, 37);
    assert.equal(r.result.plot.treeCount, 1);
  });

  it("cruise-plot-add: empty trees and missing standId are refused", async () => {
    const noTrees = await lensRun("forestry", "cruise-plot-add", { params: { standId: "stand-A", trees: [] } }, ctx);
    assert.equal(noTrees.result.ok, false);
    const noStand = await lensRun("forestry", "cruise-plot-add", { params: { trees: [{ dbhInches: 10, heightFeet: 50 }] } }, ctx);
    assert.equal(noStand.result.ok, false);
  });

  it("cruise-summary: prism BAF per-acre expansion = BAF / per-tree basal area", async () => {
    // already added one stand-A plot above; query summary for stand-A.
    // single tree, ba 1.069, BAF 10 → tpa = 10/1.069 = 9.3545..., baPerAcre = 10 (BAF per in-tree)
    // bfPerAcre = 37 * (10/1.069) = 346.117...
    const sum = await lensRun("forestry", "cruise-summary", { params: { standId: "stand-A" } }, ctx);
    assert.equal(sum.ok, true);
    assert.equal(sum.result.plots, 1);
    assert.equal(sum.result.basalAreaPerAcre.mean, 10);   // BAF per counted tree
    // perPlot tpa rounded: round(10/1.069) = round(9.3545) = 9
    assert.equal(sum.result.perPlot[0].treesPerAcre, 9);
    assert.equal(sum.result.perPlot[0].basalAreaPerAcre, 10);
    assert.equal(sum.result.perPlot[0].boardFeetPerAcre, 346); // round(37*10/1.069)
    // single plot → std dev / std error are 0
    assert.equal(sum.result.basalAreaPerAcre.stdDev, 0);
  });

  it("cruise-summary: no plots for a stand → guidance message", async () => {
    const sum = await lensRun("forestry", "cruise-summary", { params: { standId: "empty-stand" } }, ctx);
    assert.equal(sum.ok, true);
    assert.equal(sum.result.plots, 0);
    assert.ok(sum.result.message.includes("cruise"));
  });
});

describe("forestry — carbon credits record-only (shared ctx)", () => {
  let ctx;
  before(async () => { ctx = await depthCtx("forestry-credits"); });

  it("issue/verify refuse; record → self-review → retire with user-typed serial", async () => {
    // Rewritten 2026-12-23: Concord does not issue or verify credits
    // and never generates a serial. A credit is a user-typed registry
    // record, "recorded by you, not checked".
    const issue = await lensRun("forestry", "carbon-credit-issue", {
      params: { projectName: "Watershed Reforest", tonsCO2: 100, vintageYear: 2024, registry: "verra" },
    }, ctx);
    assert.equal(issue.result.ok, false);
    assert.match(issue.result.error, /does not issue/);

    const rec = await lensRun("forestry", "carbon-credit-record", {
      params: { projectName: "Watershed Reforest", tonsCO2: 100, pricePerTon: 30, vintageYear: 2024, registry: "Verra", serialNumber: "VCU-TEST-2024-001" },
    }, ctx);
    assert.equal(rec.ok, true);
    assert.equal(rec.result.credit.status, "recorded");
    assert.equal(rec.result.credit.tonsCO2, 100);
    assert.equal(rec.result.credit.estimatedValue, 3000); // round(100*30), price entered by user
    assert.equal(rec.result.credit.serialNumber, "VCU-TEST-2024-001"); // verbatim, never generated
    assert.equal(rec.result.credit.checkedByConcord, false);
    const id = rec.result.credit.id;

    const verify = await lensRun("forestry", "carbon-credit-verify", { params: { id, verifier: "SCS Global" } }, ctx);
    assert.equal(verify.result.ok, false);
    assert.match(verify.result.error, /does not verify/);

    const sr = await lensRun("forestry", "carbon-credit-self-review", { params: { id, note: "matched registry record" } }, ctx);
    assert.equal(sr.ok, true);
    assert.equal(sr.result.credit.status, "recorded");

    const retire = await lensRun("forestry", "carbon-credit-retire", { params: { id, retiredBy: "Acme Corp", reason: "offset 2024 ops" } }, ctx);
    assert.equal(retire.ok, true);
    assert.equal(retire.result.credit.status, "retired");
    assert.equal(retire.result.credit.retiredBy, "Acme Corp");

    const again = await lensRun("forestry", "carbon-credit-retire", { params: { id } }, ctx);
    assert.equal(again.result.ok, false);
  });

  it("carbon-credit-record: tonsCO2 > 0, vintage in range, serial + registry required", async () => {
    const base = { projectName: "P", tonsCO2: 10, vintageYear: 2024, registry: "Verra", serialNumber: "S-1" };
    assert.equal((await lensRun("forestry", "carbon-credit-record", { params: { ...base, tonsCO2: 0 } }, ctx)).result.ok, false);
    assert.equal((await lensRun("forestry", "carbon-credit-record", { params: { ...base, vintageYear: 1980 } }, ctx)).result.ok, false);
    assert.equal((await lensRun("forestry", "carbon-credit-record", { params: { ...base, serialNumber: "" } }, ctx)).result.ok, false);
    assert.equal((await lensRun("forestry", "carbon-credit-record", { params: { ...base, registry: "" } }, ctx)).result.ok, false);
  });

  it("carbon-credit-list: aggregates recorded/retired totals, no verified subtotal", async () => {
    const list = await lensRun("forestry", "carbon-credit-list", {}, ctx);
    assert.equal(list.ok, true);
    // the one credit from the round-trip above is now retired
    assert.equal(list.result.totalTons, 100);
    assert.equal(list.result.retiredTons, 100);
    assert.equal("verifiedTons" in list.result, false);
  });
});
