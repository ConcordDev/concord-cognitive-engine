// ConKay Phase 3 lane B pins: physics/geometry screening (physics.js).
// Hand-computed expectations; every result must carry its screening
// label, and OCC geometry must be NOT_COMPUTED with the honest reason
// whether the engine is present or not.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  rainflowLite, fatigueScreening, toleranceStack, dfmChecks,
  modalScreening, occPresence, geometryDescriptor, DFM_DEFAULT_RULES,
} from "../lib/conkay/phase3/physics.js";

const approx = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

// ------------------------------------------------------------- fatigue ---

test("rainflow-lite: turning-point range counting, labelled not ASTM", () => {
  const r = rainflowLite([0, 10, 0, 10, 0]);
  assert.equal(r.ok, true);
  assert.match(r.method, /not ASTM/);
  assert.equal(r.screening, true);
  assert.deepEqual(r.reversals, [0, 10, 0, 10, 0]);
  assert.equal(r.cycles.length, 1);
  assert.equal(r.cycles[0].range, 10);
  assert.equal(r.cycles[0].count, 2); // 4 half cycles
  // Monotonic history: one half cycle of the full range.
  const mono = rainflowLite([0, 1, 2, 3]);
  assert.deepEqual(mono.cycles.map((c) => [c.range, c.count]), [[3, 0.5]]);
  assert.equal(rainflowLite([1]).ok, false);
  assert.equal(rainflowLite([0, Number.NaN]).ok, false);
});

test("Miner sum over block spectrum with stated allowables (hand-checked)", () => {
  const r = fatigueScreening({
    blocks: [
      { stressRange: "100 MPa", cycles: 100000, allowableCycles: 1000000, source: "fixture curve" },
      { stressRange: "200 MPa", cycles: 10000, allowableCycles: 20000, source: "fixture curve" },
    ],
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.screening, true);
  assert.ok(approx(r.damage, 0.1 + 0.5));
  assert.equal(r.status, "PASS");
  assert.ok(approx(r.spectraToFailure, 1 / 0.6));
  assert.equal(r.governingBlock.stressRangeMPa, 200);
  // Repeats push it over 1 → FAIL.
  const fail = fatigueScreening({
    blocks: [{ stressRange: "200 MPa", cycles: 10000, allowableCycles: 20000, source: "fixture" }],
    requiredRepeats: 3,
  });
  assert.equal(fail.status, "FAIL");
  assert.ok(approx(fail.damage, 1.5));
});

test("Basquin S-N path; source required; bare stress refused", () => {
  // N = 1e12 · 100^-3 = 1e6 at 100 MPa.
  const r = fatigueScreening({
    blocks: [{ stressRange: "100 MPa", cycles: 500000 }],
    sn: { C: 1e12, m: 3, source: "fixture S-N, welded steel detail" },
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(approx(r.blocks[0].allowableCycles, 1e6));
  assert.ok(approx(r.damage, 0.5));
  assert.match(r.assumptions.join(" "), /fixture S-N/);
  assert.equal(fatigueScreening({ blocks: [{ stressRange: "100 MPa", cycles: 1 }],
    sn: { C: 1e12, m: 3 } }).ok, false); // no source
  assert.equal(fatigueScreening({ blocks: [{ stressRange: 100, cycles: 1 }],
    sn: { C: 1e12, m: 3, source: "x" } }).ok, false); // bare number
  assert.equal(fatigueScreening({ blocks: [{ stressRange: "100 MPa", cycles: 1 }] }).ok, false); // no life basis
});

// ---------------------------------------------------------- tolerances ---

test("tolerance stack worst-case + RSS (hand-checked), spec verdicts", () => {
  const r = toleranceStack({
    contributors: [
      { name: "housing", nominal: 10, tol: 0.1 },
      { name: "shaft", nominal: 20, tol: 0.2 },
      { name: "shim", nominal: 5, tol: 0.05, coefficient: -1 },
    ],
    spec: { min: 24.6, max: 25.4 },
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(approx(r.nominal, 25));
  assert.ok(approx(r.worstCase.min, 24.65));
  assert.ok(approx(r.worstCase.max, 25.35));
  assert.ok(approx(r.rss.halfWidth, Math.sqrt(0.0525)));
  assert.equal(r.status, "PASS");
  assert.match(r.assumptions.join(" "), /±3σ/);

  // Worst case busts, RSS fits → WARN (a capability bet, named as such).
  const warn = toleranceStack({
    contributors: [{ name: "a", nominal: 10, tol: 0.3 }, { name: "b", nominal: 10, tol: 0.3 }],
    spec: { min: 19.5, max: 20.5 },
  });
  assert.equal(warn.status, "WARN");
  assert.equal(warn.worstCaseInSpec, false);
  assert.equal(warn.rssInSpec, true);
  // Both bust → FAIL. Asymmetric tolerances stack directionally.
  const fail = toleranceStack({
    contributors: [{ name: "a", nominal: 10, tolPlus: 0.5, tolMinus: 0.1 }],
    spec: { min: 9.8, max: 10.2 },
  });
  assert.equal(fail.status, "FAIL");
  assert.ok(approx(fail.worstCase.max, 10.5));
  assert.ok(approx(fail.worstCase.min, 9.9));
  assert.equal(toleranceStack({ contributors: [{ name: "a", nominal: 1 }] }).ok, false); // no tol
});

// ----------------------------------------------------------------- DFM ---

test("DFM checks: min wall, hole edge ratio, bend radius, labelled rules", () => {
  const r = dfmChecks({
    process: "FDM printing (stated)",
    wallThickness: "1.2 mm", minWall: "0.8 mm",
    holes: [{ diameter: "10 mm", edgeDistance: "20 mm" }, { diameter: "10 mm", edgeDistance: "12 mm" }],
    bend: { radius: "3 mm", thickness: "2 mm" },
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.screening, true);
  const byCheck = Object.fromEntries(r.checks.map((c) => [c.check, c.status]));
  assert.equal(byCheck["minimum wall"], "PASS");
  assert.equal(byCheck["hole 0 edge distance"], "PASS"); // 2.0d ≥ 1.5d
  assert.equal(byCheck["hole 1 edge distance"], "FAIL"); // 1.2d < 1.5d
  assert.equal(byCheck["bend radius vs thickness"], "PASS"); // 1.5t ≥ 1t
  assert.equal(r.status, "FAIL");
  assert.match(r.note, /shop rules/);
  assert.equal(DFM_DEFAULT_RULES.minWall, null); // no invented universal minimum

  // minWall must be stated; rule overrides need a source.
  assert.equal(dfmChecks({ wallThickness: "1 mm" }).ok, false);
  assert.equal(dfmChecks({ holes: [{ diameter: "10 mm", edgeDistance: "20 mm" }],
    rules: { holeEdgeRatio: 2.5 } }).ok, false);
  const overridden = dfmChecks({ holes: [{ diameter: "10 mm", edgeDistance: "20 mm" }],
    rules: { holeEdgeRatio: 2.5, source: "shop standard SS-7" } });
  assert.equal(overridden.checks[0].status, "FAIL"); // 2.0d < 2.5d under stated rule
  assert.equal(dfmChecks({}).ok, false); // nothing to check
  assert.equal(dfmChecks({ wallThickness: 2, minWall: "1 mm" }).ok, false); // bare number
});

// --------------------------------------------------------------- modal ---

test("beam modal screening vs hand computation, end conditions ordered", () => {
  // Cantilever 1 m, 50×10 mm steel: I=4.1667e-9 m^4, A=5e-4 m^2,
  // f1 = 1.875^2/(2π)·sqrt(210e9·I/(7850·A)) ≈ 8.36 Hz.
  const cant = modalScreening({ kind: "beam", endCondition: "cantilever",
    length: "1 m", width: "50 mm", thickness: "10 mm",
    youngsModulus: "210 GPa", density: "7850 kg/m3" });
  assert.equal(cant.ok, true, JSON.stringify(cant));
  assert.equal(cant.screening, true);
  assert.ok(approx(cant.frequencyHz, 8.36, 0.01), String(cant.frequencyHz));
  const ss = modalScreening({ kind: "beam", endCondition: "simply-supported",
    length: "1 m", width: "50 mm", thickness: "10 mm",
    youngsModulus: "210 GPa", density: "7850 kg/m3" });
  const cc = modalScreening({ kind: "beam", endCondition: "clamped-clamped",
    length: "1 m", width: "50 mm", thickness: "10 mm",
    youngsModulus: "210 GPa", density: "7850 kg/m3" });
  assert.ok(cant.frequencyHz < ss.frequencyHz && ss.frequencyHz < cc.frequencyHz);
  assert.match(cant.reference, /Euler-Bernoulli/);
  // Stated I/A path agrees with the rectangular section.
  const stated = modalScreening({ kind: "beam", endCondition: "cantilever", length: "1 m",
    secondMoment: "4.1667e-9 m^4", area: "500 mm^2",
    youngsModulus: "210 GPa", density: "7850 kg/m3" });
  assert.equal(stated.ok, true, JSON.stringify(stated));
  assert.ok(approx(stated.frequencyHz, cant.frequencyHz, 0.001));
  assert.equal(modalScreening({ kind: "beam", endCondition: "glued", length: "1 m",
    width: "50 mm", thickness: "10 mm", youngsModulus: "210 GPa", density: "7850 kg/m3" }).ok, false);
  assert.equal(modalScreening({ kind: "beam", length: 1, width: "50 mm", thickness: "10 mm",
    youngsModulus: "210 GPa", density: "7850 kg/m3" }).ok, false); // bare length
});

test("plate modal screening vs hand computation", () => {
  // 500×400×5 mm steel, ν=0.3: D≈2404 N·m, f11 ≈ 126 Hz.
  const r = modalScreening({ kind: "plate", length: "500 mm", width: "400 mm", thickness: "5 mm",
    youngsModulus: "210 GPa", density: "7850 kg/m3", poisson: 0.3 });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(approx(r.frequencyHz, 126, 0.01), String(r.frequencyHz));
  assert.deepEqual(r.mode, { m: 1, n: 1 });
  const higher = modalScreening({ kind: "plate", length: "500 mm", width: "400 mm", thickness: "5 mm",
    youngsModulus: "210 GPa", density: "7850 kg/m3", modeM: 2, modeN: 1 });
  assert.ok(higher.frequencyHz > r.frequencyHz);
  assert.equal(modalScreening({ kind: "plate", length: "500 mm", width: "400 mm", thickness: "5 mm",
    youngsModulus: "210 GPa", density: "7850 kg/m3", poisson: 0.9 }).ok, false);
});

// ------------------------------------------------------------ OCC seam ---

test("OCC descriptor: absent engine is NOT_COMPUTED engine_unavailable, nothing faked", () => {
  const absent = geometryDescriptor(
    { op: "boolean", kind: "cut", operands: ["bracket", "hole-tool"] },
    { env: {}, exists: () => false });
  assert.equal(absent.ok, true);
  assert.equal(absent.status, "NOT_COMPUTED");
  assert.match(absent.reason, /engine_unavailable:occ/);
  assert.equal(absent.engine.present, false);
  assert.equal(absent.engine.exists, false);
  assert.equal(absent.engine.verified, false);
  assert.equal(absent.descriptorValid, true);
  assert.equal("volume" in absent, false);
});

test("OCC descriptor: existing path is unverified existence, still NOT_COMPUTED", () => {
  const present = geometryDescriptor(
    { op: "sweep", profile: "sketch:profile-1", path: "sketch:path-1" },
    { env: { CONKAY_ENGINE_OCC_BIN: "/fake/occ/bin/python" }, exists: (p) => p === "/fake/occ/bin/python" });
  assert.equal(present.status, "NOT_COMPUTED");
  // Existence is not presence: only a health probe verifies an engine.
  assert.equal(present.engine.present, false);
  assert.equal(present.engine.exists, true);
  assert.equal(present.engine.verified, false);
  assert.equal(present.engine.status, "unverified");
  assert.equal(present.engine.via, "CONKAY_ENGINE_OCC_BIN");
  assert.match(present.reason, /engine_unverified:occ/);
  // Changed on purpose (final pass): sweep/boolean kernel ops are now
  // wired via geometry.compute (occ-geometry.js); the descriptor stays
  // descriptor-only and points there instead of claiming unwired.
  assert.match(present.reason, /descriptor_only|geometry\.compute/);
  assert.equal("volume" in present, false);
});

test("OCC descriptor: /etc/passwd as the OCC bin is unverified, never present", () => {
  const r = geometryDescriptor(
    { op: "boolean", kind: "union", operands: ["a", "b"] },
    { env: { CONKAY_ENGINE_OCC_BIN: "/etc/passwd" }, exists: (p) => p === "/etc/passwd" });
  assert.equal(r.status, "NOT_COMPUTED");
  assert.equal(r.engine.present, false);
  assert.equal(r.engine.exists, true);
  assert.equal(r.engine.verified, false);
  assert.match(r.reason, /engine_unverified:occ.*existence only, unverified/);
  assert.equal("volume" in r, false);
});

test("OCC descriptor validation and presence probe order", () => {
  assert.equal(geometryDescriptor({ op: "boolean", kind: "xor", operands: ["a", "b"] },
    { env: {}, exists: () => false }).ok, false);
  assert.equal(geometryDescriptor({ op: "sweep", profile: "p" },
    { env: {}, exists: () => false }).ok, false); // no path
  assert.equal(geometryDescriptor({ op: "boolean", kind: "union", operands: ["a"] },
    { env: {}, exists: () => false }).ok, false);
  const probe = occPresence({ env: { CONKAY_OCC_PYTHON: "/venv/bin/python" },
    exists: (p) => p === "/venv/bin/python" });
  assert.deepEqual([probe.present, probe.exists, probe.verified, probe.via],
    [false, true, false, "CONKAY_OCC_PYTHON"]);
  // Real environment probe: existence depends on the host, but this
  // module never probe-verifies, so present/verified stay false.
  const real = occPresence();
  assert.equal(real.present, false);
  assert.equal(real.verified, false);
  assert.equal(typeof real.exists, "boolean");
});

// ------------------------------------------------- adversarial pins ---

test("fatigue: non-finite/absurd inputs refuse, never damage-0 PASS", () => {
  // C = 1e308 previously: allowable Infinity, damage 0, PASS.
  const huge = fatigueScreening({
    blocks: [{ stressRange: "100 MPa", cycles: 1000 }],
    sn: { C: 1e308, m: 3, source: "fixture" },
  });
  assert.equal(huge.ok, false, JSON.stringify(huge));
  assert.match(huge.message, /sn\.C/);
  // Computed allowable overflow/cap: C and m inside caps, stress tiny.
  const overflow = fatigueScreening({
    blocks: [{ stressRange: "0.001 MPa", cycles: 1 }],
    sn: { C: 1e30, m: 30, source: "fixture" },
  });
  assert.equal(overflow.ok, false, JSON.stringify(overflow));
  assert.match(overflow.message, /allowableCycles/);
  // Non-finite SI stress, absurd cycles / repeats / exponent.
  assert.equal(fatigueScreening({ blocks: [{ stressRange: "1e308 MPa", cycles: 1 }],
    sn: { C: 1e12, m: 3, source: "x" } }).ok, false);
  assert.equal(fatigueScreening({ blocks: [{ stressRange: "100 MPa", cycles: 1e308 }],
    sn: { C: 1e12, m: 3, source: "x" } }).ok, false);
  assert.equal(fatigueScreening({ blocks: [{ stressRange: "100 MPa", cycles: 1 }],
    sn: { C: 1e12, m: 1e9, source: "x" } }).ok, false);
  assert.equal(fatigueScreening({
    blocks: [{ stressRange: "100 MPa", cycles: 1, allowableCycles: 10, source: "x" }],
    requiredRepeats: 1e308,
  }).ok, false);
});

test("modal: tiny length / huge mode / absurd frequency refuse, never Infinity Hz", () => {
  const beam = { kind: "beam", endCondition: "cantilever", width: "50 mm", thickness: "10 mm",
    youngsModulus: "210 GPa", density: "7850 kg/m3" };
  const tiny = modalScreening({ ...beam, length: "1e-200 m" });
  assert.equal(tiny.ok, false, JSON.stringify(tiny));
  assert.match(tiny.message, /length/);
  const plate = { kind: "plate", length: "500 mm", width: "400 mm", thickness: "5 mm",
    youngsModulus: "210 GPa", density: "7850 kg/m3" };
  assert.equal(modalScreening({ ...plate, modeM: 1e9 }).ok, false);
  assert.match(modalScreening({ ...plate, modeM: 1e9 }).message, /modeM/);
  assert.equal(modalScreening({ ...plate, modeN: 101 }).ok, false);
  // Inside dimension caps but frequency beyond the screening cap.
  const absurdFreq = modalScreening({ ...beam, length: "1e-9 m", width: "1e-9 m", thickness: "1e-9 m" });
  assert.equal(absurdFreq.ok, false, JSON.stringify(absurdFreq));
  // Absurd material constants refuse.
  assert.equal(modalScreening({ ...beam, length: "1 m", youngsModulus: "1e308 GPa" }).ok, false);
  assert.equal(modalScreening({ ...beam, length: "1 m", density: "1e9 kg/m3" }).ok, false);
  // A sane result is always finite.
  const sane = modalScreening({ ...beam, length: "1 m" });
  assert.equal(sane.ok, true);
  assert.ok(Number.isFinite(sane.frequencyHz) && Number.isFinite(sane.periodS));
});

test("tolerance: no spec is INFO not PASS; asymmetric RSS is centre-shifted; unit validated", () => {
  const noSpec = toleranceStack({ contributors: [{ name: "a", nominal: 10, tol: 0.1 }] });
  assert.equal(noSpec.ok, true);
  assert.equal(noSpec.status, "INFO");
  assert.notEqual(noSpec.status, "PASS");
  assert.match(noSpec.assumptions.join(" "), /no spec window stated/);

  // +0.5/-0.1 band: centre 10.2, half-width 0.3 → RSS [9.9, 10.5],
  // not centred on nominal 10 ([9.7, 10.3] was the mis-centred bug).
  const asym = toleranceStack({
    contributors: [{ name: "a", nominal: 10, tolPlus: 0.5, tolMinus: 0.1 }],
  });
  assert.ok(approx(asym.rss.centre, 10.2), JSON.stringify(asym.rss));
  assert.ok(approx(asym.rss.centreShift, 0.2));
  assert.ok(approx(asym.rss.min, 9.9));
  assert.ok(approx(asym.rss.max, 10.5));
  assert.ok(approx(asym.worstCase.min, 9.9));
  assert.ok(approx(asym.worstCase.max, 10.5));
  // A subtracting contributor shifts the centre the other way.
  const sub = toleranceStack({
    contributors: [
      { name: "a", nominal: 20, tol: 0 },
      { name: "b", nominal: 10, tolPlus: 0.5, tolMinus: 0.1, coefficient: -1 },
    ],
  });
  assert.ok(approx(sub.nominal, 10));
  assert.ok(approx(sub.rss.centre, 9.8), JSON.stringify(sub.rss));
  // Spec verdict uses the shifted RSS window.
  const judged = toleranceStack({
    contributors: [{ name: "a", nominal: 10, tolPlus: 0.5, tolMinus: 0.1 }],
    spec: { min: 9.65, max: 10.45 }, // mis-centred RSS [9.7,10.3] would fit (WARN)
  });
  assert.equal(judged.rssInSpec, false); // shifted RSS max 10.5 busts 10.45
  assert.equal(judged.status, "FAIL");

  // Unit label is validated: unknown, control characters, wrong dim.
  for (const unit of ["furlongs", "furlongs\ninjected", "mm\nevil", "mm\r", "kg", ""]) {
    const r = toleranceStack({ contributors: [{ name: "a", nominal: 1, tol: 0.1 }], unit });
    assert.equal(r.ok, false, JSON.stringify(unit));
  }
  assert.equal(toleranceStack({ contributors: [{ name: "a", nominal: 1, tol: 0.1 }], unit: "in" }).ok, true);
  // Overflowed stack refuses instead of PASS/INFO on Infinity.
  assert.equal(toleranceStack({
    contributors: [{ name: "a", nominal: 1e308, tol: 1e308 }],
  }).ok, false);
});
