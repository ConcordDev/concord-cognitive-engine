// Contract tests for server/domains/environment.js — pure-compute
// helpers plus real EPA Envirofacts + USGS Water Services + Open-Meteo AQI.

import { describe, it, before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import registerEnvironmentActions from "../domains/environment.js";
import { clearAtmosphereCache, setAtmosphereFetchForTests } from "../lib/keyless-atmosphere.js";
// A fixed day, so dates earlier "this year" or "this month" are always in the past.
mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-08-20T12:00:00Z") });


const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, artifactOrParams = {}, maybeParams) {
  const fn = ACTIONS.get(`environment.${name}`);
  if (!fn) throw new Error(`environment.${name} not registered`);
  const artifact = arguments.length === 4 ? artifactOrParams : { id: null, data: {}, meta: {} };
  const params = arguments.length === 4 ? (maybeParams || {}) : artifactOrParams;
  return fn(ctx, artifact, params);
}

before(() => { registerEnvironmentActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  globalThis.fetch = async () => { throw new Error("network disabled in tests"); };
  delete process.env.AIRNOW_API_KEY;
  delete process.env.EPA_AIRNOW_API_KEY;
  clearAtmosphereCache();
  setAtmosphereFetchForTests(null);
});

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };

describe("environment.populationTrend (pure)", () => {
  it("detects increasing trend", () => {
    const r = call("populationTrend", ctxA, {
      data: { surveyData: [{ date: "2024-01", count: 100 }, { date: "2026-01", count: 150 }] },
    }, {});
    assert.equal(r.result.trend, "increasing");
    assert.equal(r.result.changePercent, 50);
  });
});

describe("environment.epa-superfund-search", () => {
  it("rejects invalid state", async () => {
    assert.equal((await call("epa-superfund-search", ctxA, {})).ok, false);
    assert.equal((await call("epa-superfund-search", ctxA, { state: "X" })).ok, false);
  });

  it("hits Envirofacts + shapes site response", async () => {
    let capturedUrl = "";
    globalThis.fetch = async (url) => {
      capturedUrl = url;
      return {
        ok: true,
        json: async () => ([
          {
            // Successor table shape (sems.envirofacts_site via DMAP),
            // live-verified 2026-12-01 in the key-sweep phase 2 cure.
            site_id: "CAD980498077",
            name: "STRINGFELLOW",
            city_name: "GLEN AVON",
            fk_ref_state_code: "CA",
            zip_code: "92509",
            county_name: "RIVERSIDE",
            npl_status_name: "Final NPL",
            primary_latitude_decimal_val: "33.9963",
            primary_longitude_decimal_val: "-117.4750",
            federal_facility_ind: "N",
            fk_ref_region_code: "09",
          },
        ]),
      };
    };
    const r = await call("epa-superfund-search", ctxA, { state: "CA", city: "Glen Avon" });
    assert.equal(r.ok, true);
    assert.match(capturedUrl, /data\.epa\.gov\/dmapservice\/sems\.envirofacts_site\/fk_ref_state_code=CA/);
    assert.match(capturedUrl, /city_name=GLEN%20AVON/);
    assert.equal(r.result.sites[0].siteName, "STRINGFELLOW");
    assert.equal(r.result.sites[0].latitude, 33.9963);
    assert.equal(r.result.source, "epa-envirofacts-sems");
  });
});

describe("environment.usgs-water-realtime", () => {
  it("rejects missing/bad siteCode", async () => {
    assert.equal((await call("usgs-water-realtime", ctxA, {})).ok, false);
    assert.equal((await call("usgs-water-realtime", ctxA, { siteCode: "abc" })).ok, false);
  });

  it("hits USGS Water + parses time-series shape", async () => {
    let capturedUrl = "";
    globalThis.fetch = async (url) => {
      capturedUrl = url;
      return {
        ok: true,
        json: async () => ({
          value: {
            queryInfo: { note: [{}, {}, {}, { value: "2026-05-16T17:42:00Z" }] },
            timeSeries: [
              {
                sourceInfo: {
                  siteName: "RUSSIAN R NR GUERNEVILLE CA",
                  siteCode: [{ value: "11467000" }],
                  geoLocation: { geogLocation: { latitude: 38.5093, longitude: -122.9277 } },
                },
                variable: {
                  variableName: "Streamflow, ft³/s",
                  variableDescription: "Discharge, cubic feet per second",
                  unit: { unitCode: "ft3/s" },
                  variableCode: [{ value: "00060" }],
                },
                values: [{ value: [{ value: "412.5", dateTime: "2026-05-16T17:30:00.000-07:00", qualifiers: ["P"] }] }],
              },
            ],
          },
        }),
      };
    };
    const r = await call("usgs-water-realtime", ctxA, { siteCode: "11467000" });
    assert.equal(r.ok, true);
    assert.match(capturedUrl, /waterservices\.usgs\.gov\/nwis\/iv/);
    assert.match(capturedUrl, /sites=11467000/);
    assert.match(capturedUrl, /parameterCd=00060,00065/);  // default streamflow + gauge
    assert.equal(r.result.readings.length, 1);
    assert.equal(r.result.readings[0].siteName, "RUSSIAN R NR GUERNEVILLE CA");
    assert.equal(r.result.readings[0].latestValue, 412.5);
    assert.equal(r.result.readings[0].pcode, "00060");
    assert.equal(r.result.source, "usgs-water-services");
  });

  it("supports custom pcodes", async () => {
    let capturedUrl = "";
    globalThis.fetch = async (url) => {
      capturedUrl = url;
      return { ok: true, json: async () => ({ value: { timeSeries: [] } }) };
    };
    await call("usgs-water-realtime", ctxA, { siteCode: "11467000", parameters: "00010,00045" });
    assert.match(capturedUrl, /parameterCd=00010,00045/);
  });
});

describe("environment.airnow-current", () => {
  it("rejects a missing place without calling a keyed API", async () => {
    const r = await call("airnow-current", ctxA, {});
    assert.equal(r.ok, false);
    assert.match(r.error, /zipCode/);
    assert.equal(r.reason, "missing_location");
  });

  it("geocodes a ZIP and returns Open-Meteo US AQI with no key", async () => {
    const urls = [];
    setAtmosphereFetchForTests(async (url) => {
      urls.push(String(url));
      if (String(url).includes("zippopotam.us/us/94110")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            places: [{ "place name": "San Francisco", "state abbreviation": "CA", latitude: "37.7509", longitude: "-122.4156" }],
          }),
        };
      }
      if (String(url).includes("air-quality-api.open-meteo.com")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            timezone_abbreviation: "PDT",
            current: {
              time: "2026-10-11T09:00",
              us_aqi: 42,
              pm2_5: 8.1,
              pm10: 12.4,
              ozone: 70,
              nitrogen_dioxide: 11,
              carbon_monoxide: 180,
            },
          }),
        };
      }
      return { ok: false, status: 500, json: async () => ({}) };
    });
    const r = await call("airnow-current", ctxA, { zipCode: "94110" });
    assert.equal(r.ok, true);
    assert.equal(r.result.source, "Open-Meteo");
    assert.match(r.result.sourceNote, /CAMS/);
    assert.equal(r.result.us_aqi, 42);
    assert.equal(r.result.observations[0].aqi, 42);
    assert.equal(r.result.observations[0].parameterName, "US AQI");
    assert.equal(r.result.observations[0].category, "Good");
    assert.equal(r.result.observations[0].pm2_5, 8.1);
    assert.equal(r.result.secondary, undefined);
    assert.ok(urls.some((u) => u.includes("zippopotam.us/us/94110")));
    assert.ok(urls.some((u) => u.includes("air-quality-api.open-meteo.com")));
    assert.equal(urls.some((u) => u.includes("airnow")), false);
  });
});

// ── Full-app parity (Watershed + Persefoni 2026 carbon accounting) ──

describe("environment.emission-factors-* (real EPA factors)", () => {
  it("list returns Scope 1/2/3 split with sources", () => {
    const r = call("emission-factors-list", ctxA, {});
    assert.equal(r.ok, true);
    assert.ok(r.result.factors.length >= 20);
    assert.ok(r.result.scopes.scope1 > 0);
    assert.ok(r.result.scopes.scope2 > 0);
    assert.ok(r.result.scopes.scope3 > 0);
    assert.match(r.result.source, /EPA/);
  });
  it("lookup returns single factor with EPA citation", () => {
    const r = call("emission-factors-lookup", ctxA, { key: "diesel_gallon" });
    assert.equal(r.ok, true);
    assert.equal(r.result.scope, 1);
    assert.equal(r.result.co2e, 10.243);
    assert.match(r.result.source, /EPA/);
  });
  it("rejects unknown factor key", () => {
    assert.equal(call("emission-factors-lookup", ctxA, { key: "unicorn_kg" }).ok, false);
  });
});

describe("environment.activities-* (Scope 1/2/3 ledger)", () => {
  it("log applies real factor and computes co2eKg/tonnes", () => {
    const r = call("activities-log", ctxA, { factorKey: "diesel_gallon", amount: 100, date: "2026-05-01", facility: "HQ" });
    assert.equal(r.ok, true);
    assert.equal(r.result.activity.scope, 1);
    // 100 gal × 10.243 kg/gal = 1024.3 kg = 1.0243 tonnes
    assert.ok(Math.abs(r.result.activity.co2eKg - 1024.3) < 0.01);
    assert.ok(Math.abs(r.result.activity.co2eTonnes - 1.0243) < 0.00001);
  });
  it("filters by scope and year", () => {
    call("activities-log", ctxA, { factorKey: "diesel_gallon", amount: 50, date: "2026-01-01" });
    call("activities-log", ctxA, { factorKey: "electricity_kwh_us_avg", amount: 5000, date: "2026-01-01" });
    call("activities-log", ctxA, { factorKey: "air_travel_long_haul_passenger_mile", amount: 10000, date: "2025-01-01" });
    assert.equal(call("activities-list", ctxA, { scope: 1 }).result.activities.length, 1);
    assert.equal(call("activities-list", ctxA, { scope: 2 }).result.activities.length, 1);
    assert.equal(call("activities-list", ctxA, { year: "2025" }).result.activities.length, 1);
  });
  it("rejects unknown factor and zero amount", () => {
    assert.equal(call("activities-log", ctxA, { factorKey: "nope", amount: 1 }).ok, false);
    assert.equal(call("activities-log", ctxA, { factorKey: "diesel_gallon", amount: 0 }).ok, false);
  });
});

describe("environment.suppliers-* (Scope 3 portal)", () => {
  it("add / invite / record disclosure cycle", () => {
    const a = call("suppliers-add", ctxA, { name: "Acme Manufacturing", email: "sustainability@acme.com", spendUsd: 500000 });
    assert.equal(a.ok, true);
    assert.equal(a.result.supplier.invitationStatus, "not_invited");
    const inv = call("suppliers-invite", ctxA, { id: a.result.supplier.id });
    assert.equal(inv.result.supplier.invitationStatus, "invited");
    assert.equal(inv.result.portalLink, null);
    const disc = call("suppliers-record-disclosure", ctxA, { id: a.result.supplier.id, co2eTonnes: 1240.5, year: "2026" });
    assert.equal(disc.result.supplier.invitationStatus, "responded");
    assert.equal(disc.result.supplier.reportedCo2eTonnes, 1240.5);
  });
  it("rejects negative tonnes", () => {
    const a = call("suppliers-add", ctxA, { name: "X", email: "x@x" });
    assert.equal(call("suppliers-record-disclosure", ctxA, { id: a.result.supplier.id, co2eTonnes: -1 }).ok, false);
  });
});

describe("environment.targets-* (SBTi-shape)", () => {
  it("create with framework + scopes + computed targetCo2eTonnes", () => {
    const r = call("targets-create", ctxA, { name: "2030 50%", baseYear: 2020, targetYear: 2030, baseCo2eTonnes: 1000, reductionPct: 50, scopes: [1, 2], framework: "sbti_1.5c" });
    assert.equal(r.ok, true);
    assert.equal(r.result.target.targetCo2eTonnes, 500);
    assert.equal(r.result.target.framework, "sbti_1.5c");
  });
  it("progress states like-for-like periods; no verdict without base-year data", () => {
    // Updated 2026-12-23 (Carbon Ice Core): the old handler compared a
    // partial current year against a user-entered full-year baseline
    // and always produced an on-track verdict. Now the comparison is
    // same-dates vs same-dates from logged activities, and onTrack is
    // null when there is no like-for-like base-period data.
    const t = call("targets-create", ctxA, { name: "T", baseYear: 2020, targetYear: 2030, baseCo2eTonnes: 1000, reductionPct: 50, scopes: [1] });
    const r = call("targets-progress", ctxA, { id: t.result.target.id });
    assert.equal(r.ok, true);
    assert.equal(r.result.onTrack, null);
    assert.equal(r.result.comparison.likeForLike, false);
    assert.match(r.result.comparison.currentPeriod, /year to date/);
    assert.ok(typeof r.result.gapToTarget === "number");
  });
});

describe("environment.projects-* (reduction projects)", () => {
  it("create / update-status cycle", () => {
    const p = call("projects-create", ctxA, { name: "Solar rooftop", expectedReductionTonnesPerYear: 80, costUsd: 250000, paybackYears: 7 });
    assert.equal(p.ok, true);
    assert.equal(p.result.project.status, "proposed");
    const u = call("projects-update-status", ctxA, { id: p.result.project.id, status: "in_progress" });
    assert.equal(u.result.project.status, "in_progress");
  });
});

describe("environment.recs-* (renewable energy certificates)", () => {
  it("purchase / retire cycle with registry + serial", () => {
    const p = call("recs-purchase", ctxA, { mwh: 500, tech: "solar", registry: "WREGIS", vintage: "2026", pricePerMwhUsd: 3.5 });
    assert.equal(p.ok, true);
    assert.equal(p.result.rec.certificateNumber, "");
    assert.equal(p.result.rec.checkedByConcord, false); // record-only, not checked (was: verified:false)
    const r = call("recs-retire", ctxA, { id: p.result.rec.id, reason: "voluntary retirement recorded by user" }); // no market-based Scope 2 claim
    assert.equal(r.result.rec.status, "retired");
  });
  it("rejects double-retirement", () => {
    const p = call("recs-purchase", ctxA, { mwh: 100, tech: "wind" });
    call("recs-retire", ctxA, { id: p.result.rec.id });
    assert.equal(call("recs-retire", ctxA, { id: p.result.rec.id }).ok, false);
  });
});

describe("environment.offsets-* (carbon offsets)", () => {
  it("logs a self-reported purchase, never inventing a registry serial", () => {
    const p = call("offsets-purchase", ctxA, { tonnes: 100, project: "Brazil REDD+ Acre", kind: "forestry_redd", registry: "Verra_VCS", vintage: "2024", pricePerTonneUsd: 12 });
    assert.equal(p.ok, true);
    assert.equal(p.result.offset.serialNumber, "");
    assert.equal(p.result.offset.checkedByConcord, false); // record-only, not checked (was: verified:false)
    const q = call("offsets-purchase", ctxA, { tonnes: 5, serialNumber: " 1234-5678-VCU " });
    assert.equal(q.result.offset.serialNumber, "1234-5678-VCU");

    const r = call("offsets-retire", ctxA, { id: p.result.offset.id });
    assert.equal(r.result.offset.status, "retired");
  });
  it("rejects double-retirement", () => {
    const p = call("offsets-purchase", ctxA, { tonnes: 50, kind: "direct_air_capture" });
    call("offsets-retire", ctxA, { id: p.result.offset.id });
    assert.equal(call("offsets-retire", ctxA, { id: p.result.offset.id }).ok, false);
  });
});

describe("environment.epa-ejscreen + noaa-climate-stations (real APIs)", () => {
  it("ejscreen rejects missing coords", async () => {
    const r = await call("epa-ejscreen", ctxA, {});
    assert.equal(r.ok, false);
  });
  it("noaa returns config error when token missing", async () => {
    delete process.env.NOAA_CDO_TOKEN;
    const r = await call("noaa-climate-stations", ctxA, { lat: 42, lng: -71 });
    assert.equal(r.ok, false);
    assert.match(r.error, /NOAA_CDO_TOKEN/);
  });
});

describe("environment.dashboard-summary", () => {
  it("aggregates YTD scope 1/2/3 + suppliers + credits reported separately (never netted)", () => {
    const ctxC = { actor: { userId: "user_env_dash" }, userId: "user_env_dash" };
    const yr = new Date().getFullYear().toString();
    call("activities-log", ctxC, { factorKey: "diesel_gallon", amount: 100, date: `${yr}-01-01` });
    call("activities-log", ctxC, { factorKey: "electricity_kwh_us_avg", amount: 10000, date: `${yr}-01-01` });
    call("activities-log", ctxC, { factorKey: "air_travel_long_haul_passenger_mile", amount: 20000, date: `${yr}-01-01` });
    const sup = call("suppliers-add", ctxC, { name: "S", email: "s@x" });
    call("suppliers-invite", ctxC, { id: sup.result.supplier.id });
    call("suppliers-record-disclosure", ctxC, { id: sup.result.supplier.id, co2eTonnes: 50 });
    call("targets-create", ctxC, { name: "T", baseYear: 2020, targetYear: 2030, baseCo2eTonnes: 100, reductionPct: 50 });
    const off = call("offsets-purchase", ctxC, { tonnes: 5, kind: "direct_air_capture" });
    call("offsets-retire", ctxC, { id: off.result.offset.id });
    const d = call("dashboard-summary", ctxC, {});
    assert.equal(d.ok, true);
    assert.ok(d.result.ytdScope1 > 0);
    assert.ok(d.result.ytdScope2 > 0);
    assert.ok(d.result.ytdScope3 > 0);
    assert.equal(d.result.supplierResponseRate, 100);
    assert.equal(d.result.activeTargets, 1);
    // Updated 2026-12-23: credits are never subtracted — there is no
    // net figure; retirements this year are reported separately.
    assert.equal(d.result.creditsRetiredThisYearTonnes, 5);
    assert.equal("netEmissionsTonnes" in d.result, false);
    assert.match(d.result.creditsNote, /never subtracted/);
  });
});

// ── Feature-parity backlog (carbon footprint dashboard + reporting) ──

describe("environment.footprint-breakdown", () => {
  it("rolls up Scope 1/2/3, category and monthly series", () => {
    const ctx = { actor: { userId: "user_fp" }, userId: "user_fp" };
    const yr = new Date().getFullYear().toString();
    call("activities-log", ctx, { factorKey: "diesel_gallon", amount: 100, date: `${yr}-01-15`, category: "Fleet" });
    call("activities-log", ctx, { factorKey: "electricity_kwh_us_avg", amount: 10000, date: `${yr}-02-10`, category: "Buildings" });
    call("activities-log", ctx, { factorKey: "air_travel_long_haul_passenger_mile", amount: 5000, date: `${yr}-02-20`, category: "Travel" });
    const r = call("footprint-breakdown", ctx, { year: yr });
    assert.equal(r.ok, true);
    assert.ok(r.result.byScope.scope1 > 0);
    assert.ok(r.result.byScope.scope2 > 0);
    assert.ok(r.result.byScope.scope3 > 0);
    assert.equal(r.result.scopeShare.scope1 + r.result.scopeShare.scope2 + r.result.scopeShare.scope3 <= 100, true);
    assert.ok(r.result.byCategory.length >= 3);
    assert.equal(r.result.byMonth.length, 2);
    assert.equal(r.result.activityCount, 3);
  });
});

describe("environment.emissions-trend", () => {
  it("builds per-year actuals with target trajectory overlay", () => {
    const ctx = { actor: { userId: "user_tr" }, userId: "user_tr" };
    call("activities-log", ctx, { factorKey: "diesel_gallon", amount: 200, date: "2024-03-01" });
    call("activities-log", ctx, { factorKey: "diesel_gallon", amount: 150, date: "2025-03-01" });
    const t = call("targets-create", ctx, { name: "T", baseYear: 2024, targetYear: 2030, baseCo2eTonnes: 2, reductionPct: 50, scopes: [1] });
    const r = call("emissions-trend", ctx, { targetId: t.result.target.id });
    assert.equal(r.ok, true);
    assert.equal(r.result.hasTarget, true);
    const row2024 = r.result.series.find(s => s.year === "2024");
    assert.ok(row2024.actual > 0);
    assert.ok(row2024.trajectory != null);
    const row2030 = r.result.series.find(s => s.year === "2030");
    assert.ok(Math.abs(row2030.trajectory - 1) < 0.1);
  });
  it("works with no target", () => {
    const ctx = { actor: { userId: "user_tr2" }, userId: "user_tr2" };
    call("activities-log", ctx, { factorKey: "diesel_gallon", amount: 10, date: "2026-01-01" });
    const r = call("emissions-trend", ctx, {});
    assert.equal(r.ok, true);
    assert.equal(r.result.hasTarget, false);
  });
});

describe("environment.inventory-report", () => {
  it("generates a GHG-Protocol structured inventory with scope sections", () => {
    const ctx = { actor: { userId: "user_inv" }, userId: "user_inv" };
    const yr = new Date().getFullYear().toString();
    call("activities-log", ctx, { factorKey: "natural_gas_therm", amount: 1000, date: `${yr}-01-01`, facility: "Plant A" });
    call("activities-log", ctx, { factorKey: "electricity_kwh_california", amount: 50000, date: `${yr}-01-01` });
    const r = call("inventory-report", ctx, { year: yr, organization: "Acme Co", framework: "CDP" });
    assert.equal(r.ok, true);
    assert.equal(r.result.report.framework, "CDP");
    assert.equal(r.result.report.organization, "Acme Co");
    assert.ok(r.result.report.scopes.scope1.totalTonnes > 0);
    assert.ok(r.result.report.scopes.scope2.totalTonnes > 0);
    assert.equal(r.result.report.scopes.scope1.lineItems.length, 1);
    assert.ok(r.result.report.summary.grossEmissionsTonnes > 0);
    assert.match(r.result.report.methodology, /eGRID2023/); // methodology names factor editions per line item
  });
});

describe("environment.activities-import", () => {
  it("bulk-imports valid rows and reports invalid ones", () => {
    const ctx = { actor: { userId: "user_imp" }, userId: "user_imp" };
    const r = call("activities-import", ctx, {
      batchLabel: "Q1 utility bills",
      rows: [
        { factorKey: "natural_gas_therm", amount: 500, date: "2026-01-31", facility: "HQ" },
        { factorKey: "electricity_kwh_us_avg", amount: 8000, date: "2026-02-28" },
        { factorKey: "bogus_key", amount: 10, date: "2026-01-01" },
        { factorKey: "diesel_gallon", amount: -5, date: "2026-01-01" },
        { factorKey: "diesel_gallon", amount: 5, date: "bad-date" },
      ],
    });
    assert.equal(r.ok, true);
    assert.equal(r.result.importedCount, 2);
    assert.equal(r.result.errorCount, 3);
    assert.equal(r.result.rowsReceived, 5);
    assert.ok(r.result.totalTonnesImported > 0);
    assert.equal(r.result.imported[0].importBatch, "Q1 utility bills");
    const list = call("activities-list", ctx, {});
    assert.equal(list.result.total, 2);
  });
  it("rejects empty rows array", () => {
    assert.equal(call("activities-import", { userId: "u" }, { rows: [] }).ok, false);
  });
});

describe("environment.scenario-model", () => {
  it("projects business-as-usual vs with-projects over a horizon", () => {
    const ctx = { actor: { userId: "user_sc" }, userId: "user_sc" };
    const r = call("scenario-model", ctx, {
      baselineTonnes: 1000,
      baseYear: 2026,
      horizonYears: 5,
      annualGrowthPct: 2,
      reductions: [{ name: "Solar", annualReductionTonnes: 100, startYear: 2027 }],
    });
    assert.equal(r.ok, true);
    assert.equal(r.result.projection.length, 6);
    assert.equal(r.result.baselineTonnes, 1000);
    const final = r.result.projection[5];
    assert.ok(final.businessAsUsual > 1000);
    assert.ok(final.withProjects < final.businessAsUsual);
    assert.ok(r.result.totalAvoidedTonnes > 0);
    assert.ok(r.result.finalYearReductionPct > 0);
  });
  it("uses logged activity year-total when no baseline supplied", () => {
    const ctx = { actor: { userId: "user_sc2" }, userId: "user_sc2" };
    call("activities-log", ctx, { factorKey: "diesel_gallon", amount: 100, date: "2026-01-01" });
    const r = call("scenario-model", ctx, { baseYear: 2026, horizonYears: 2 });
    assert.equal(r.ok, true);
    assert.ok(r.result.baselineTonnes > 0);
  });
});

describe("environment.activity-set-verification + audit-trail", () => {
  it("transitions self-review status and records audit events", () => {
    // Updated 2026-12-23: self-verification was relabelled self-review.
    // Legacy "verified" input is accepted as an alias and stored as
    // self_reviewed — Concord does not verify records.
    const ctx = { actor: { userId: "user_ver" }, userId: "user_ver" };
    const a = call("activities-log", ctx, { factorKey: "diesel_gallon", amount: 50, date: "2026-01-01" });
    assert.equal(a.result.activity.reviewStatus, "not_reviewed");
    const v = call("activity-set-verification", ctx, { id: a.result.activity.id, status: "verified", note: "Matches invoice" });
    assert.equal(v.ok, true);
    assert.equal(v.result.activity.reviewStatus, "self_reviewed");
    assert.equal(v.result.activity.auditTrail.length, 1);
    const trail = call("audit-trail", ctx, {});
    assert.equal(trail.ok, true);
    assert.equal(trail.result.statusRollup.self_reviewed, 1);
    assert.ok(trail.result.eventCount >= 2);
  });
  it("rejects invalid status and missing activity", () => {
    const ctx = { actor: { userId: "user_ver2" }, userId: "user_ver2" };
    assert.equal(call("activity-set-verification", ctx, { id: "x", status: "bad" }).ok, false);
    assert.equal(call("activity-set-verification", ctx, { id: "missing", status: "verified" }).ok, false);
  });
});
