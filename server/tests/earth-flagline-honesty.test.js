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

describe("forestry carbon credits — bought/retired log, no self-verify", () => {
  it("verify is refused outright", () => {
    const logged = call("forestry", "carbon-credit-log", ctxA, { projectName: "P", tonsCO2: 10, vintageYear: 2025, externalSerial: "EXT-123" });
    assert.equal(logged.ok, true);
    const v = call("forestry", "carbon-credit-verify", ctxA, { id: logged.result.credit.id, verifier: "Me Myself" });
    assert.equal(v.ok, false);
    assert.match(v.error, /does not verify/);
  });
  it("serial is exactly the user-typed external serial, never generated", () => {
    const withSerial = call("forestry", "carbon-credit-log", ctxA, { projectName: "P", tonsCO2: 10, vintageYear: 2025, registry: "Verra", externalSerial: "VCS-9988-XYZ" });
    assert.equal(withSerial.result.credit.serialNumber, "VCS-9988-XYZ");
    assert.equal(withSerial.result.credit.status, "bought");
    const without = call("forestry", "carbon-credit-issue", ctxA, { projectName: "Q", tonsCO2: 5, vintageYear: 2025, registry: "Verra" });
    assert.equal(without.result.credit.serialNumber, null);
    assert.equal(without.result.credit.status, "bought");
    assert.equal(without.result.credit.pricePerTon, null); // no $25 default
    assert.equal(without.result.credit.estimatedValue, null);
  });
  it("retire works from bought; list reports bought/retired, verified is 0", () => {
    const logged = call("forestry", "carbon-credit-log", ctxA, { projectName: "P", tonsCO2: 40, vintageYear: 2025, status: "bought", externalSerial: "EXT-1" });
    const retired = call("forestry", "carbon-credit-retire", ctxA, { id: logged.result.credit.id, retiredBy: "Acme" });
    assert.equal(retired.ok, true);
    assert.equal(retired.result.credit.status, "retired");
    const list = call("forestry", "carbon-credit-list", ctxA, {});
    assert.equal(list.result.retiredTons, 40);
    assert.equal(list.result.verifiedTons, 0);
  });
});

describe("environment carbon — one store", () => {
  it("emissions-log shows what activities-log (GHG desk) wrote", () => {
    const beforeLog = call("environment", "emissions-log", ctxA, {});
    assert.equal(beforeLog.result.count, 0);
    const logged = call("environment", "activities-log", ctxA, {
      factorKey: "electricity_kwh_new_york", amount: 12000, date: "2026-12-17", facility: "TEST HQ",
    });
    assert.equal(logged.ok, true, JSON.stringify(logged));
    const after = call("environment", "emissions-log", ctxA, {});
    assert.equal(after.result.count, 1);
    assert.ok(after.result.totalTonnes > 0);
    assert.equal(after.result.store, "ghg-activities");
    const desk = call("environment", "activities-list", ctxA, {});
    assert.equal(desk.result.total, after.result.count);
  });
});

describe("manifest tiers tell the truth over user records", () => {
  it("mining is REAL_WORKSPACE, environment REAL_LIVE", () => {
    const manifest = readFileSync(new URL("../../concord-frontend/lib/lenses/manifest.ts", import.meta.url), "utf8");
    const block = (domain) => {
      const i = manifest.indexOf(`domain: '${domain}'`);
      assert.ok(i >= 0, domain);
      return manifest.slice(i, i + 900);
    };
    assert.match(block("mining"), /dataTier: 'REAL_WORKSPACE'/);
    assert.doesNotMatch(block("mining"), /SIM_GRADE_A/);
    assert.match(block("environment"), /dataTier: 'REAL_LIVE'/);
  });
});
