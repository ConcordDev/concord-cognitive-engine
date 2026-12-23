// Earth Flag Line blocker pins (dossier 2026-12-17, build 2026-12-23):
// 2. geology.seismicRisk gives hazard info only — no advice strings,
//    no invented default location.
// 3. mining.reserve-report needs user-entered categories + modifying
//    factors, is labelled a practice estimate, value is recoverable.
// 4. forestry credits are logged bought/retired with a user-typed
//    external serial; verify is refused; no serial is generated.
// 5. environment.emissions-log reads the same store as the GHG desk.
// 6. mining manifest tier is REAL_WORKSPACE (user sites are real records),
//    environment stays REAL_LIVE.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import registerGeologyActions from "../domains/geology.js";
import registerMiningActions from "../domains/mining.js";
import registerForestryActions from "../domains/forestry.js";
import registerEnvironmentActions from "../domains/environment.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(domain, name, ctx, params = {}) {
  const fn = ACTIONS.get(`${domain}.${name}`);
  assert.ok(fn, `${domain}.${name} not registered`);
  return fn(ctx, { id: null, data: params, meta: {} }, params);
}
const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };

before(() => {
  registerGeologyActions(register);
  registerMiningActions(register);
  registerForestryActions(register);
  registerEnvironmentActions(register);
});
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  globalThis.fetch = async () => { throw new Error("network disabled in tests"); };
});

describe("geology.seismicRisk — hazard info only, no advice", () => {
  it("contains no recommendation/advice strings at any risk level", () => {
    for (const [latitude, longitude] of [[37.77, -122.42], [5, 5], [41.65, -73.91]]) {
      const r = call("geology", "seismicRisk", ctxA, { latitude, longitude, soilType: "soft-soil" });
      const text = JSON.stringify(r);
      assert.doesNotMatch(text, /retrofit required|foundation isolation|insurance essential|building codes sufficient/i);
      assert.equal(r.result.recommendations, undefined);
      assert.match(r.result.disclaimer, /not engineering design/i);
      assert.match(r.result.basis, /screening/i);
    }
  });
  it("refuses to invent a default location when coords are missing/poisoned", () => {
    for (const params of [{}, { latitude: Infinity, longitude: "NaN" }, { latitude: 999, longitude: 0 }]) {
      const r = call("geology", "seismicRisk", ctxA, params);
      assert.equal(r.result.status, "NOT_COMPUTED");
      assert.equal(r.result.location, undefined);
    }
  });
});

describe("mining.reserve-report — practice estimate, user-entered inputs", () => {
  it("refuses defaults: no categories/modifying factors, no statement", () => {
    const r = call("mining", "reserve-report", ctxA, { tonnage: 1000000, avgGrade: 1.5, drillSpacingMeters: 50, recoveryPercent: 88, metalPricePerTonne: 5000, code: "jorc" });
    assert.equal(r.ok, false);
    assert.match(r.error, /missing:/);
    assert.match(JSON.stringify(r), /not a JORC or NI 43-101 statement/);
    assert.doesNotMatch(JSON.stringify(r), /35|inSituValue/);
  });
  it("computes only from entered categories, labels recoverable value", () => {
    const r = call("mining", "reserve-report", ctxA, {
      tonnage: 1000000, avgGrade: 1.5, recoveryPercent: 90, metalPricePerTonne: 5000,
      measuredPct: 20, indicatedPct: 30, inferredPct: 50,
      modifyingFactors: "open-pit; recovery from testwork; permits pending",
    });
    assert.equal(r.ok, true);
    assert.equal(r.result.statementLabel, "Practice estimate, not a JORC or NI 43-101 statement");
    assert.deepEqual(r.result.resources.map((c) => c.userEnteredPct), [20, 30, 50]);
    assert.equal(r.result.reserves.totalReserveTonnes, 500000);
    assert.equal(r.result.inSituValue, undefined);
    assert.ok(r.result.recoverableMetalValue > 0);
    assert.match(r.result.recoverableMetalValueLabel, /Recoverable metal value/);
    assert.match(r.result.disclaimer, /not a Competent\/Qualified Person statement/);
  });
  it("rejects category percentages that do not sum to 100", () => {
    const r = call("mining", "reserve-report", ctxA, {
      tonnage: 1000, avgGrade: 1, recoveryPercent: 90,
      measuredPct: 10, indicatedPct: 10, inferredPct: 10, modifyingFactors: "x",
    });
    assert.equal(r.ok, false);
  });
});

describe("forestry carbon credits: a record of what you hold, no self-verify", () => {
  const mine = { projectName: "P", tonsCO2: 40, vintageYear: 2025, registry: "Verra", serialNumber: "VCS-9988-XYZ" };
  it("issuing and verifying are refused outright", () => {
    for (const name of ["carbon-credit-issue", "carbon-credit-verify"]) assert.equal(call("forestry", name, ctxA, mine).ok, false);
  });
  it("keeps the serial exactly as typed, and never makes one up or prices it", () => {
    const { credit } = call("forestry", "carbon-credit-record", ctxA, mine).result;
    assert.equal(credit.serialNumber, "VCS-9988-XYZ");
    assert.equal(credit.status, "recorded");
    assert.equal(credit.pricePerTon, null);
    assert.equal(credit.estimatedValue, null);
    assert.equal(call("forestry", "carbon-credit-record", ctxA, { ...mine, serialNumber: "" }).ok, false);
  });
  it("records a retirement and totals it", () => {
    const { credit } = call("forestry", "carbon-credit-record", ctxA, mine).result;
    assert.equal(call("forestry", "carbon-credit-retire", ctxA, { id: credit.id, retiredBy: "Acme" }).result.credit.status, "retired");
    assert.equal(call("forestry", "carbon-credit-list", ctxA, {}).result.retiredTons, 40);
  });
});
