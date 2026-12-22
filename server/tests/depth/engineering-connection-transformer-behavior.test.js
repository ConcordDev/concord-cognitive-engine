// tests/depth/engineering-connection-transformer-behavior.test.js
//
// REAL behavioral tests for the two new engineering macros that close the
// docs/WAVE4_INVENTORY.md row: `boltedConnection`/`transformerSizing` real
// AISC/ANSI math (server/lib/compute/engineering-compute.js) were previously
// unreachable at the macro layer — no registered macro called either
// function. `engineering.connectionCheck` and `engineering.transformerSizing`
// (server/domains/engineering.js) are thin passthroughs to those real
// functions; no math is re-derived here or in the macro layer.
//
// Expected bolt strengths are the published AISC Table 7-1 values.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { lensRun } from "./_harness.js";

describe("engineering — connectionCheck (real AISC bolted-connection shear)", () => {
  it("4× 3/4in A325 bolts, single shear: matches AISC Table 7-1", async () => {
    const r = await lensRun("engineering", "connectionCheck", {
      data: { boltDiameter: 0.75, boltGrade: "a325", numBolts: 4, loadType: "single" },
    });
    assert.equal(r.ok, true);
    // AISC Table 7-1, 3/4 in A325-N single shear: 11.9 kips ASD, 17.9 LRFD per bolt.
    assert.equal(r.result.perBoltKips.toFixed(1), "11.9");
    assert.equal(r.result.perBoltLrfdKips.toFixed(1), "17.9");
    assert.ok(Math.abs(r.result.value - 4 * r.result.perBoltKips) < 1e-9);
    assert.ok(r.result.warnings.some((w) => /Not checked or sealed/.test(w)));
    assert.equal(r.result.unit, "kips");
    assert.equal(r.result.formula, "Rn/Ω = Fnv·Ab·planes·n / 2.00 (AISC J3.6)");
    assert.equal(r.result.shearPlanes, 1);
    assert.ok(Math.abs(r.result.boltAreaSqIn - 0.44178646691106466) < 1e-9);
  });

  it("double shear doubles the per-bolt capacity (loadType: 'double')", async () => {
    const single = await lensRun("engineering", "connectionCheck", {
      data: { boltDiameter: 0.75, boltGrade: "a325", numBolts: 1, loadType: "single" },
    });
    const double = await lensRun("engineering", "connectionCheck", {
      data: { boltDiameter: 0.75, boltGrade: "a325", numBolts: 1, loadType: "double" },
    });
    assert.equal(single.ok, true);
    assert.equal(double.ok, true);
    assert.equal(double.result.shearPlanes, 2);
    assert.ok(Math.abs(double.result.value - single.result.value * 2) < 1e-9);
  });

  it("A490 bolts carry more shear than A307 bolts for the same geometry (Fnv 68 vs 27 ksi)", async () => {
    const a307 = await lensRun("engineering", "connectionCheck", {
      data: { boltDiameter: 0.5, boltGrade: "a307", numBolts: 2 },
    });
    const a490 = await lensRun("engineering", "connectionCheck", {
      data: { boltDiameter: 0.5, boltGrade: "a490", numBolts: 2 },
    });
    assert.equal(a307.ok, true);
    assert.equal(a490.ok, true);
    assert.ok(a490.result.value > a307.result.value);
    // 68/27, exact since both share the same area/planes/numBolts.
    assert.ok(Math.abs(a490.result.value / a307.result.value - 68 / 27) < 1e-9);
  });

  it("threads outside the shear plane: 3/4in A325-X and A490 match AISC Table 7-1", async () => {
    const per = async (boltGrade, threads) => (await lensRun("engineering", "connectionCheck", {
      data: { boltDiameter: 0.75, boltGrade, numBolts: 1, threads },
    })).result.perBoltKips.toFixed(1);
    assert.equal(await per("a325", "excluded"), "15.0");
    assert.equal(await per("a490", "included"), "15.0");
    assert.equal(await per("a490", "excluded"), "18.6");
  });

  it("refuses an unknown grade or half a bolt instead of guessing", async () => {
    const grade = await lensRun("engineering", "connectionCheck", { data: { boltDiameter: 0.75, boltGrade: "b7", numBolts: 1 } });
    assert.match(String(grade.result.error), /boltGrade/);
    const half = await lensRun("engineering", "connectionCheck", { data: { boltDiameter: 0.75, numBolts: 2.5 } });
    assert.match(String(half.result.error), /whole number/);
  });

  it("rejects a non-positive bolt diameter as an honest failure, never a fabricated success", async () => {
    const r = await lensRun("engineering", "connectionCheck", {
      data: { boltDiameter: 0, numBolts: 4 },
    });
    assert.equal(r.result.ok, false);
    assert.match(String(r.result.error), /positive values required/i);
  });

  it("rejects a non-numeric numBolts as an honest failure", async () => {
    const r = await lensRun("engineering", "connectionCheck", {
      data: { boltDiameter: 0.5, numBolts: "x" },
    });
    assert.equal(r.result.ok, false);
    assert.match(String(r.result.error), /numeric required/i);
  });

  it("rejects a missing boltDiameter entirely (undefined input)", async () => {
    const r = await lensRun("engineering", "connectionCheck", { data: { numBolts: 4 } });
    assert.equal(r.result.ok, false);
    assert.match(String(r.result.error), /numeric required/i);
  });
});

describe("engineering — transformerSizing (real ANSI kVA-ladder sizing)", () => {
  it("100kVA load at 480V 3-phase with default 1.25 growth: matches the real compute function's output exactly", async () => {
    const r = await lensRun("engineering", "transformerSizing", {
      data: { loadKva: 100, voltage: 480, phase: 3, powerFactor: 0.9, growthFactor: 1.25 },
    });
    assert.equal(r.ok, true);
    // required = 100*1.25 = 125 -> next ANSI standard size is 150 (not 112.5).
    assert.equal(r.result.value, 150);
    assert.equal(r.result.unit, "kVA");
    assert.equal(r.result.requiredKva, 125);
    assert.equal(r.result.selectedKva, 150);
    assert.ok(Math.abs(r.result.primaryAmps - 180.42195912175808) < 1e-9);
    assert.equal(r.result.powerFactor, 0.9);
  });

  it("100kVA single-phase picks 167, a size three-phase doesn't have", async () => {
    const r = await lensRun("engineering", "transformerSizing", { data: { loadKva: 100, voltage: 480, phase: 1 } });
    assert.equal(r.result.selectedKva, 167);
  });

  it("refuses a load past the largest standard size instead of returning one too small", async () => {
    const r = await lensRun("engineering", "transformerSizing", { data: { loadKva: 5000, voltage: 480, phase: 3 } });
    assert.match(String(r.result.error), /largest standard size/);
  });

  it("single-phase primaryAmps formula differs from 3-phase (no sqrt(3) factor)", async () => {
    const r = await lensRun("engineering", "transformerSizing", {
      data: { loadKva: 20, voltage: 240, phase: 1, growthFactor: 1 },
    });
    assert.equal(r.ok, true);
    // required=20 -> next single-phase standard is 25kVA. 25000/240 = 104.17 A.
    assert.equal(r.result.selectedKva, 25);
    assert.ok(Math.abs(r.result.primaryAmps - 25000 / 240) < 1e-9);
  });

  it("an exact ladder boundary selects that same size, not the next one up", async () => {
    const r = await lensRun("engineering", "transformerSizing", {
      data: { loadKva: 75, voltage: 480, phase: 3, growthFactor: 1 },
    });
    assert.equal(r.ok, true);
    assert.equal(r.result.requiredKva, 75);
    assert.equal(r.result.selectedKva, 75); // ladder includes 75 exactly
  });

  it("rejects a non-positive loadKva as an honest failure, never a fabricated success", async () => {
    const r = await lensRun("engineering", "transformerSizing", {
      data: { loadKva: -5, voltage: 480 },
    });
    assert.equal(r.result.ok, false);
    assert.match(String(r.result.error), /loadKva must be > 0/i);
  });

  it("rejects a missing voltage as an honest failure", async () => {
    const r = await lensRun("engineering", "transformerSizing", { data: { loadKva: 50 } });
    assert.equal(r.result.ok, false);
    assert.match(String(r.result.error), /voltage must be > 0/i);
  });
});
