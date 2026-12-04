// server/domains/energy.js
//
// Pure-compute energy helpers (consumption, solar estimate, carbon
// footprint, grid status) plus real US Energy Information
// Administration (EIA) data. EIA API requires free API key (register
// at https://www.eia.gov/opendata/register.php); set EIA_API_KEY env.

const EIA_BASE = "https://api.eia.gov/v2";
// KEY-SWEEP (b): EIA refusals carry a JSON error description. Surface it
// with the status instead of collapsing every refusal into "eia unreachable".
async function eiaRefusal(r) {
  let detail = "";
  try {
    const body = await r.json();
    detail = String(body?.error || body?.message || "").trim();
  } catch { /* non-JSON refusal body — the status alone is the truth */ }
  return { ok: false, error: detail ? `eia ${r.status}: ${detail}` : `eia ${r.status}` };
}


// Fail-CLOSED numeric parse: returns a FINITE number or the fallback. Unlike
// `parseFloat(x) || d`, this never lets Infinity / -Infinity / NaN through
// (parseFloat("1e999") === Infinity, parseFloat("Infinity") === Infinity, and
// `Infinity || d` keeps Infinity because it is truthy), which would otherwise
// cascade into the output and serialize to JSON `null` — a blank calculator in
// production. Optional [min,max] clamp keeps physically-meaningful bounds.
function finiteNum(v, fallback = 0, min, max) {
  const n = typeof v === "number" ? v : parseFloat(v);
  if (!Number.isFinite(n)) return fallback;
  let out = n;
  if (typeof min === "number" && out < min) out = min;
  if (typeof max === "number" && out > max) out = max;
  return out;
}

import { guardAnonWrites } from "../lib/lens-authz.js";
import { badNumber, readingOrNull } from "../lib/finite-input.js";
import { eiaRetailPrice } from "../lib/sourced-inputs.js";
import { notComputed } from "../lib/lens-inputs.js";
export default function registerEnergyActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  const consumptionAnalysisSync = (ctx, artifact, _params) => {
    const readings = Array.isArray(artifact.data?.readings) ? artifact.data.readings : [];
    if (readings.length === 0) return { ok: true, result: { message: "Add energy readings (kWh) to analyze consumption." } };
    // Clamp each reading to a finite, non-negative kWh. Poisoned entries
    // (Infinity / NaN / "1e999") collapse to 0 rather than corrupting the sum.
    const values = readings.map((r) => finiteNum(r?.kWh ?? r?.value, 0, 0));
    const total = values.reduce((s, v) => s + v, 0);
    const avg = values.length > 0 ? total / values.length : 0;
    const peak = values.length > 0 ? Math.max(...values) : 0;
    const costPerKWh = finiteNum(artifact.data?.costPerKWh, 0.12, 0);
    const peakToAvgRatio = avg > 0 ? Math.round((peak / avg) * 100) / 100 : 0;
    return { ok: true, result: { totalKWh: Math.round(total * 10) / 10, avgKWh: Math.round(avg * 10) / 10, peakKWh: Math.round(peak * 10) / 10, readingCount: values.length, estimatedCost: Math.round(total * costPerKWh * 100) / 100, costPerKWh, peakToAvgRatio, savingsOpportunity: peak > avg * 2 ? "Significant peak reduction possible" : "Consumption is relatively stable" } };
  };
  // costPerKWh used to default to $0.12 silently. Now: caller's rate, else
  // opt-in EIA state average (params.state / data.state), else cost NOT_COMPUTED.
  registerLensAction("energy", "consumptionAnalysis", (ctx, artifact, params = {}) => {
    const d = artifact?.data || {};
    const state = d.state || params.state;
    if (d.costPerKWh != null || !state) {
      const r = consumptionAnalysisSync(ctx, artifact, params);
      if (d.costPerKWh == null && r?.ok && r.result && "estimatedCost" in r.result) return { ...r, result: { ...r.result, estimatedCost: null, costPerKWh: null, missingInputs: ["costPerKWh"], costNote: "Pass costPerKWh, or state (2-letter) to use the EIA average retail price." } };
      return r;
    }
    return (async () => {
      const src = await eiaRetailPrice(state, d.sector || params.sector || "RES");
      if (!src.ok) { const r = consumptionAnalysisSync(ctx, artifact, params); return r?.ok && r.result && "estimatedCost" in r.result ? { ...r, result: { ...r.result, estimatedCost: null, costPerKWh: null, missingInputs: ["costPerKWh"], costNote: src.reason } } : r; }
      const r = consumptionAnalysisSync(ctx, { ...artifact, data: { ...d, costPerKWh: src.value } }, params);
      return r?.ok ? { ...r, result: { ...r.result, costProvenance: src.provenance } } : r;
    })();
  });
  registerLensAction("energy", "solarEstimate", (ctx, artifact, _params) => {
    const data = artifact.data || {};
    // A missing or non-finite site reading is not a 1,000 sq ft house with
    // 5 peak sun hours and 900 kWh/month. Out-of-range values are refused
    // rather than clamped into a quote.
    const siteReading = (v, min, max) => {
      if (v == null || v === "") return null;
      const n = typeof v === "number" ? v : parseFloat(v);
      if (!Number.isFinite(n) || n < min || n > max) return null;
      return n;
    };
    const roofSqFt = siteReading(data.roofAreaSqFt, 100, 1_000_000);
    const sunHours = siteReading(data.peakSunHours, 0.1, 24);
    const usageKWh = siteReading(data.monthlyUsageKWh, 1, 10_000_000);
    const unavailable = [];
    if (roofSqFt == null) unavailable.push("roofAreaSqFt");
    if (sunHours == null) unavailable.push("peakSunHours");
    if (usageKWh == null) unavailable.push("monthlyUsageKWh");
    // Annual savings use this assumed retail rate. It is returned on the
    // result so the surface can name it. It is not the account rate.
    const assumedSavingsUsdPerKwh = 0.12;
    const blank = {
      roofArea: null, maxPanels: null, systemSizeKW: null, monthlyProductionKWh: null,
      coveragePercent: null, estimatedCost: null, afterTaxCredit: null, annualSavings: null,
      savingsRateUsdPerKwh: null,
      paybackYears: null, recommendation: null,
    };
    if (unavailable.length) {
      return { ok: true, result: { ...blank, reason: "not_recorded", unavailable } };
    }
    const panelWatts = 400;
    const panelSqFt = 18;
    const maxPanels = Math.floor(roofSqFt * 0.7 / panelSqFt);
    const systemKW = maxPanels * panelWatts / 1000;
    const monthlyProduction = systemKW * sunHours * 30 * 0.8;
    const coveragePercent = Math.round((monthlyProduction / usageKWh) * 100);
    const costEstimate = Math.round(systemKW * 2800);
    const annualSavings = Math.round(Math.min(monthlyProduction, usageKWh) * 12 * assumedSavingsUsdPerKwh);
    const paybackYears = annualSavings > 0 ? Math.round((costEstimate * 0.7) / annualSavings * 10) / 10 : 0; // 30% tax credit
    return { ok: true, result: { roofArea: roofSqFt, maxPanels, systemSizeKW: Math.round(systemKW * 10) / 10, monthlyProductionKWh: Math.round(monthlyProduction), coveragePercent, estimatedCost: costEstimate, afterTaxCredit: Math.round(costEstimate * 0.7), annualSavings, savingsRateUsdPerKwh: assumedSavingsUsdPerKwh, paybackYears, recommendation: coveragePercent >= 100 ? "Solar can cover 100% of usage" : `Solar can cover ${coveragePercent}% of usage`, reason: null, unavailable: [] } };
  });
  registerLensAction("energy", "carbonFootprint", (ctx, artifact, _params) => {
    const data = artifact.data || {};
    // A missing, blank, or non-finite reading is not zero use. Values outside
    // [0, 1e12] are refused rather than clamped into a tonnage. 1e12 is far
    // above any real consumption and stays under the point where an emission
    // factor would overflow to Infinity. An explicit 0 is a recorded zero.
    const MAX_CONSUMPTION = 1e12;
    const recordedUse = (v) => {
      if (v == null || v === "") return null;
      const n = typeof v === "number" ? v : parseFloat(v);
      if (!Number.isFinite(n) || n < 0 || n > MAX_CONSUMPTION) return null;
      return n;
    };
    const sources = [
      { key: "electricityKWh", name: "electricity", factor: 0.000417 },
      { key: "naturalGasTherms", name: "naturalGas", factor: 0.0053 },
      { key: "gasolineGallons", name: "transportation", factor: 0.00887 },
      { key: "flightMiles", name: "flights", factor: 0.000255 },
    ];
    const tons = {};
    const missing = [];
    for (const source of sources) {
      const amount = recordedUse(data[source.key]);
      if (amount == null) {
        missing.push(source.key);
        tons[source.name] = null;
      } else {
        tons[source.name] = amount * source.factor;
      }
    }
    if (missing.length === sources.length) {
      return notComputed(missing, "Not computed: no recorded electricity, gas, gasoline, or flight miles.");
    }
    const round3 = (n) => Math.round(n * 1000) / 1000;
    const breakdown = {
      electricity: tons.electricity == null ? null : round3(tons.electricity),
      naturalGas: tons.naturalGas == null ? null : round3(tons.naturalGas),
      transportation: tons.transportation == null ? null : round3(tons.transportation),
      flights: tons.flights == null ? null : round3(tons.flights),
    };
    const total = Object.values(tons).reduce((sum, n) => sum + (n == null ? 0 : n), 0);
    const complete = missing.length === 0;
    const usAvg = 16; // tons per capita, only comparable when every source was recorded
    const ranked = sources
      .filter((source) => tons[source.name] != null)
      .sort((a, b) => tons[b.name] - tons[a.name]);
    let reductionTips = [];
    if (tons.electricity != null && (tons.naturalGas == null || tons.electricity > tons.naturalGas)) {
      reductionTips = ["Switch to renewable energy provider", "Improve insulation", "LED lighting"];
    } else if (tons.naturalGas != null) {
      reductionTips = ["Improve heating efficiency", "Seal air leaks", "Smart thermostat"];
    }
    return {
      ok: true,
      result: {
        breakdown,
        totalMetricTons: round3(total),
        annualEstimate: Math.round(total * 12 * 100) / 100,
        vsUSAverage: complete ? `${Math.round((total * 12 / usAvg) * 100)}% of US average` : null,
        topSource: ranked.length ? ranked[0].name : null,
        reductionTips,
        missingInputs: missing,
        partial: !complete,
        ...(complete ? {} : { message: `Recorded sources only. Not recorded: ${missing.join(", ")}. US average comparison needs every source.` }),
      },
    };
  });
  /**
   * eia-electricity-rates — Real average retail electricity price by
   * state (cents/kWh). Pulled from EIA's seriesId
   * ELEC.PRICE.{STATE}-RES.M (residential, monthly).
   * Requires EIA_API_KEY env (free at eia.gov/opendata/register.php).
   * params: { state: "CA"|"TX"|..., sector?: "RES"|"COM"|"IND" }
   */
  registerLensAction("energy", "eia-electricity-rates", async (_ctx, _artifact, params = {}) => {
    const state = String(params.state || "").toUpperCase().trim();
    const sector = String(params.sector || "RES").toUpperCase();
    if (!state) return { ok: false, error: "state required (2-letter code)" };
    if (!/^[A-Z]{2}$/.test(state)) return { ok: false, error: "state must be 2-letter code (e.g. CA, TX)" };
    if (!["RES", "COM", "IND", "TRA", "ALL"].includes(sector)) {
      return { ok: false, error: "sector must be one of: RES (residential), COM (commercial), IND (industrial), TRA (transport), ALL" };
    }
    const apiKey = process.env.EIA_API_KEY;
    if (!apiKey) {
      return { ok: false, error: "EIA_API_KEY env required (free at https://www.eia.gov/opendata/register.php)" };
    }
    try {
      const url = `${EIA_BASE}/electricity/retail-sales/data/?api_key=${encodeURIComponent(apiKey)}&frequency=monthly&data[0]=price&facets[stateid][]=${state}&facets[sectorid][]=${sector}&sort[0][column]=period&sort[0][direction]=desc&offset=0&length=12`;
      const r = await fetch(url);
      if (!r.ok) {
        if (r.status === 403) return { ok: false, error: "EIA API key invalid or quota exceeded" };
        return eiaRefusal(r);
      }
      const data = await r.json();
      const rows = data?.response?.data || [];
      const series = rows.map((row) => ({
        period: row.period,
        state: row.stateDescription,
        sector: row.sectorName,
        priceCentsPerKwh: parseFloat(row.price),
      }));
      const latest = series[0];
      const yearAgo = series[11];
      return {
        ok: true,
        result: {
          state, sector,
          latest: latest ? { period: latest.period, priceCentsPerKwh: latest.priceCentsPerKwh } : null,
          yearOverYearChangePct: latest && yearAgo && yearAgo.priceCentsPerKwh > 0
            ? Math.round(((latest.priceCentsPerKwh - yearAgo.priceCentsPerKwh) / yearAgo.priceCentsPerKwh) * 1000) / 10
            : null,
          monthlySeries: series,
          source: "eia-electricity-retail-sales",
        },
      };
    } catch (e) {
      return { ok: false, error: `eia unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  /**
   * eia-generation-mix — Real generation source mix by region (coal,
   * natural gas, nuclear, hydro, solar, wind, etc.). Latest monthly
   * data from EIA seriesId ELEC.GEN.*.M.
   * params: { region?: "US"|"CAL"|"TEX"|"NY"|... (regionId from EIA) }
   * result.mix[]: { fuel, mwh, sharePct }. sharePct is that fuel's
   * percent of latest-period generation, one decimal. The Rates panel
   * formats sharePct. There is no field named pct.
   *
   * EN-F1: the v2 rows name their fields `fueltypeid` and
   * `fuelTypeDescription` — the handler used to read
   * `fueltypeDescription`/`fueltype`, which exist on no real row, so
   * every row fell into the "Other" bucket and the mix rendered as a
   * single "Other: 100.0%" row. The rows also mix rollups with
   * leaves: ALL (the total), FOS (fossil fuels) and REN (renewables)
   * are aggregates of the same generation, and BIT/SUB/LIG are coal
   * ranks already inside COW — summing every row double-counts. The
   * mix is the partition set below, shared against EIA's own ALL
   * total; HPS (pumped storage) is storage, not a generation source,
   * and stays out of the partition.
   */
  const MIX_PARTITION = ["COW", "NG", "NUC", "HYC", "WND", "SUN", "GEO", "BIO", "PEL", "PC", "ORW", "OTH"];
  const MIX_RENEWABLE_IDS = new Set(["SUN", "WND", "HYC", "GEO", "BIO", "ORW"]);
  registerLensAction("energy", "eia-generation-mix", async (_ctx, _artifact, params = {}) => {
    const region = String(params.region || "US").toUpperCase().trim();
    const apiKey = process.env.EIA_API_KEY;
    if (!apiKey) {
      return { ok: false, error: "EIA_API_KEY env required (free at https://www.eia.gov/opendata/register.php)" };
    }
    try {
      const url = `${EIA_BASE}/electricity/electric-power-operational-data/data/?api_key=${encodeURIComponent(apiKey)}&frequency=monthly&data[0]=generation&facets[location][]=${region}&facets[sectorid][]=99&sort[0][column]=period&sort[0][direction]=desc&offset=0&length=100`;
      const r = await fetch(url);
      if (!r.ok) {
        if (r.status === 403) return { ok: false, error: "EIA API key invalid or quota exceeded" };
        return eiaRefusal(r);
      }
      const data = await r.json();
      const rows = data?.response?.data || [];
      if (rows.length === 0) {
        return { ok: true, result: { region, mix: [], totalMWh: 0, source: "eia-electric-power-operational" } };
      }
      // Group by fuel type from the latest period.
      const latestPeriod = rows[0]?.period;
      const latestRows = rows.filter((r) => r.period === latestPeriod);
      const byFuel = new Map();
      let allTotal = 0;
      let partitionTotal = 0;
      for (const row of latestRows) {
        const id = String(row.fueltypeid || "").toUpperCase();
        const gen = parseFloat(row.generation) || 0;
        if (id === "ALL") { allTotal = gen; continue; }
        if (!MIX_PARTITION.includes(id)) continue;
        const desc = String(row.fuelTypeDescription || id).trim();
        const fuel = desc.charAt(0).toUpperCase() + desc.slice(1);
        const entry = byFuel.get(id) || { fuel, mwh: 0 };
        entry.mwh += gen;
        byFuel.set(id, entry);
        partitionTotal += gen;
      }
      const totalMWh = allTotal > 0 ? allTotal : partitionTotal;
      const mixWithIds = [...byFuel.entries()]
        .map(([id, e]) => ({
          id,
          fuel: e.fuel,
          mwh: Math.round(e.mwh),
          sharePct: totalMWh > 0 ? Math.round((e.mwh / totalMWh) * 1000) / 10 : 0,
        }))
        .sort((a, b) => b.mwh - a.mwh);
      const renewableShare = mixWithIds
        .filter((m) => MIX_RENEWABLE_IDS.has(m.id))
        .reduce((s, m) => s + m.sharePct, 0);
      return {
        ok: true,
        result: {
          region, latestPeriod,
          mix: mixWithIds.map(({ id, ...rest }) => rest), totalMWh,
          renewableSharePct: Math.round(renewableShare * 10) / 10,
          source: "eia-electric-power-operational",
        },
      };
    } catch (e) {
      return { ok: false, error: `eia unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  registerLensAction("energy", "gridStatus", (ctx, artifact, _params) => {
    const data = artifact.data || {};
    // A blank or non-finite reading is not zero, and a missing frequency is
    // not 60 Hz. Out-of-range values are refused rather than clamped into the
    // snapshot. Explicit 0 stays 0. The 60 Hz nominal is used only to judge a
    // frequency the caller actually sent.
    const recorded = (v, min, max) => {
      if (v == null || v === "") return null;
      const n = typeof v === "number" ? v : parseFloat(v);
      if (!Number.isFinite(n) || n < min || n > max) return null;
      return n;
    };
    const demandMW = recorded(data.currentDemandMW, 0, 100_000_000);
    const capacityMW = recorded(data.totalCapacityMW, 0, 100_000_000);
    const renewablePercent = recorded(data.renewablePercent, 0, 100);
    const frequency = recorded(data.gridFrequencyHz, 0, 1000);
    const unavailable = [];
    if (demandMW == null) unavailable.push("currentDemandMW");
    if (capacityMW == null) unavailable.push("totalCapacityMW");
    if (renewablePercent == null) unavailable.push("renewablePercent");
    if (frequency == null) unavailable.push("gridFrequencyHz");
    const utilization = demandMW != null && capacityMW != null && capacityMW > 0
      ? Math.round((demandMW / capacityMW) * 100)
      : null;
    const status = utilization == null ? null
      : utilization > 90 ? "critical-load"
      : utilization > 75 ? "high-load"
      : utilization > 50 ? "normal"
      : "low-load";
    return {
      ok: true,
      result: {
        currentDemand: demandMW == null ? null : `${demandMW} MW`,
        totalCapacity: capacityMW == null ? null : `${capacityMW} MW`,
        utilization,
        renewableShare: renewablePercent == null ? null : `${renewablePercent}%`,
        gridFrequency: frequency == null ? null : `${frequency} Hz`,
        frequencyStable: frequency == null ? null : Math.abs(frequency - 60) < 0.05,
        status,
        reserves: demandMW != null && capacityMW != null ? `${Math.round(capacityMW - demandMW)} MW available` : null,
        reason: unavailable.length ? "not_recorded" : null,
        unavailable,
        ...(unavailable.length ? { message: `Not recorded: ${unavailable.join(", ")}.` } : {}),
      },
    };
  });

  // ─── Sense 2026 parity — home energy monitor ────────────────────────
  // Tracked devices, energy readings, monitored solar, utility rates,
  // bill estimation, savings goals and usage analytics.

  function getEnergyState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.energyLens) STATE.energyLens = {};
    const s = STATE.energyLens;
    for (const k of ["devices", "readings", "solar", "rates", "goals", "alerts"]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
    return s;
  }
  function saveEnergyState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const enId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const enNow = () => new Date().toISOString();
  const enAid = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const enListB = (map, k) => { if (!map.has(k)) map.set(k, []); return map.get(k); };
  const enNum = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  const enClean = (v, max = 200) => String(v == null ? "" : v).trim().slice(0, max);
  const enDay = (v) => enClean(v, 10).slice(0, 10);
  const findDevice = (s, userId, id) => (s.devices.get(userId) || []).find((d) => d.id === id) || null;
  const EN_DAY = 86400000;
  // No silent $/kWh fallback (was 0.17). The rate comes from rate-set: either the
  // caller's utility rate, or (opt-in, fetchEia + state) the EIA state average
  // retail price, stored with provenance. Without one, money fields are null.
  const RATE_NOTE = "No utility rate on file: call rate-set with ratePerKwh, or with fetchEia:true and state (2-letter) for the EIA average retail price.";
  const enCost = (kwh, rate) => (rate == null ? null : Math.round(kwh * rate * 100) / 100);
  const rateMissing = (rate) => (rate == null ? { missingInputs: ["ratePerKwh"], rateNote: RATE_NOTE } : {});

  const DEVICE_CATEGORIES = ["meter", "hvac", "appliance", "lighting", "electronics", "ev_charger", "water_heater", "kitchen", "laundry", "other"];

  function userRate(s, userId) {
    const r = s.rates.get(userId);
    return r && r.ratePerKwh > 0 ? r.ratePerKwh : null;
  }

  // ── Devices ─────────────────────────────────────────────────────────
  registerLensAction("energy", "device-add", (ctx, _a, params = {}) => {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = enClean(params.name, 80);
    if (!name) return { ok: false, error: "device name required", message: "Device name is required." };
    const wattage = params.wattage === undefined || params.wattage === null || params.wattage === ""
      ? 0
      : readingOrNull(params.wattage, { min: 0, max: 1_000_000, fallback: null });
    if (wattage === null) return badNumber("wattage", "must be a number from 0 to 1000000");
    const device = {
      id: enId("dev"), name,
      category: DEVICE_CATEGORIES.includes(String(params.category).toLowerCase())
        ? String(params.category).toLowerCase() : "appliance",
      wattage: Math.round(wattage),
      alwaysOn: params.alwaysOn === true,
      createdAt: enNow(),
    };
    enListB(s.devices, enAid(ctx)).push(device);
    saveEnergyState();
    return { ok: true, result: { device } };
  });

  registerLensAction("energy", "device-list", (ctx, _a, _params = {}) => {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = enAid(ctx);
    const readings = s.readings.get(userId) || [];
    // FIX-energy-001: a meter's live samples integrate to kWh too (see
    // liveKwhBetween) — reported beside totalKwh, which stays the
    // logged-readings total it has always been.
    ensureLiveState(s);
    const liveByDevice = new Map();
    for (const x of s.livePower.get(userId) || []) {
      if (!x.deviceId) continue;
      if (!liveByDevice.has(x.deviceId)) liveByDevice.set(x.deviceId, []);
      liveByDevice.get(x.deviceId).push(x);
    }
    const devices = (s.devices.get(userId) || []).map((d) => {
      const dr = readings.filter((r) => r.deviceId === d.id);
      const series = (liveByDevice.get(d.id) || []).slice().sort((a, b) => a.ts - b.ts);
      return {
        ...d,
        totalKwh: Math.round(dr.reduce((a, r) => a + r.kwh, 0) * 100) / 100,
        liveKwh: liveKwhBetween(series),
        readingCount: dr.length,
      };
    });
    return { ok: true, result: { devices, count: devices.length } };
  });

  registerLensAction("energy", "device-update", (ctx, _a, params = {}) => {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const device = findDevice(s, enAid(ctx), params.id);
    if (!device) return { ok: false, error: "device not found" };
    if (params.name != null) { const n = enClean(params.name, 80); if (n) device.name = n; }
    if (params.wattage != null && params.wattage !== "") {
      const wattage = readingOrNull(params.wattage, { min: 0, max: 1_000_000, fallback: null });
      if (wattage === null) return badNumber("wattage", "must be a number from 0 to 1000000");
      device.wattage = Math.round(wattage);
    }
    if (params.alwaysOn != null) device.alwaysOn = params.alwaysOn === true;
    if (params.category != null && DEVICE_CATEGORIES.includes(String(params.category).toLowerCase())) {
      device.category = String(params.category).toLowerCase();
    }
    saveEnergyState();
    return { ok: true, result: { device } };
  });

  registerLensAction("energy", "device-delete", (ctx, _a, params = {}) => {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = enAid(ctx);
    const arr = s.devices.get(userId) || [];
    const i = arr.findIndex((d) => d.id === params.id);
    if (i < 0) return { ok: false, error: "device not found" };
    arr.splice(i, 1);
    s.readings.set(userId, (s.readings.get(userId) || []).filter((r) => r.deviceId !== params.id));
    saveEnergyState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Energy readings ─────────────────────────────────────────────────
  registerLensAction("energy", "reading-log", (ctx, _a, params = {}) => {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = enAid(ctx);
    const kwh = enNum(params.kwh);
    if (kwh <= 0) return { ok: false, error: "kwh must be > 0" };
    let deviceId = null, deviceName = "Whole home";
    if (params.deviceId) {
      const d = findDevice(s, userId, params.deviceId);
      if (!d) return { ok: false, error: "device not found" };
      deviceId = d.id; deviceName = d.name;
    }
    let hour = null;
    if (params.hour != null) {
      const h = Math.round(enNum(params.hour));
      if (h >= 0 && h <= 23) hour = h;
    }
    const reading = {
      id: enId("rd"), deviceId, deviceName,
      kwh: Math.round(kwh * 1000) / 1000,
      date: enDay(params.date) || enDay(enNow()),
      hour,
      cost: enCost(kwh, userRate(s, userId)),
      createdAt: enNow(),
    };
    enListB(s.readings, userId).push(reading);
    saveEnergyState();
    return { ok: true, result: { reading } };
  });

  registerLensAction("energy", "reading-history", (ctx, _a, params = {}) => {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = enAid(ctx);
    const days = Math.max(1, Math.min(365, Math.round(enNum(params.days, 30))));
    const cutoff = Date.now() - days * EN_DAY;
    let readings = (s.readings.get(userId) || [])
      .filter((r) => new Date(r.date).getTime() >= cutoff);
    if (params.deviceId) readings = readings.filter((r) => r.deviceId === params.deviceId);
    const byDay = {};
    for (const r of readings) {
      if (!byDay[r.date]) byDay[r.date] = { date: r.date, kwh: 0, cost: 0 };
      byDay[r.date].kwh = Math.round((byDay[r.date].kwh + r.kwh) * 1000) / 1000;
      byDay[r.date].cost = Math.round((byDay[r.date].cost + r.cost) * 100) / 100;
    }
    const series = Object.values(byDay).sort((a, b) => a.date.localeCompare(b.date));
    return {
      ok: true,
      result: {
        series,
        totalKwh: Math.round(readings.reduce((a, r) => a + r.kwh, 0) * 1000) / 1000,
        totalCost: Math.round(readings.reduce((a, r) => a + r.cost, 0) * 100) / 100,
        days,
      },
    };
  });

  // ── Solar production ────────────────────────────────────────────────
  registerLensAction("energy", "solar-log", (ctx, _a, params = {}) => {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = enAid(ctx);
    const kwh = enNum(params.kwh);
    if (kwh < 0) return { ok: false, error: "kwh must be >= 0" };
    const entry = {
      id: enId("sol"), kwh: Math.round(kwh * 1000) / 1000,
      date: enDay(params.date) || enDay(enNow()),
      value: enCost(kwh, userRate(s, userId)),
      createdAt: enNow(),
    };
    enListB(s.solar, userId).push(entry);
    saveEnergyState();
    return { ok: true, result: { entry } };
  });

  registerLensAction("energy", "solar-summary", (ctx, _a, params = {}) => {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = enAid(ctx);
    const days = Math.max(1, Math.min(365, Math.round(enNum(params.days, 30))));
    const cutoff = Date.now() - days * EN_DAY;
    const entries = (s.solar.get(userId) || []).filter((e) => new Date(e.date).getTime() >= cutoff);
    const produced = entries.reduce((a, e) => a + e.kwh, 0);
    const consumed = (s.readings.get(userId) || [])
      .filter((r) => new Date(r.date).getTime() >= cutoff)
      .reduce((a, r) => a + r.kwh, 0);
    return {
      ok: true,
      result: {
        days,
        producedKwh: Math.round(produced * 1000) / 1000,
        consumedKwh: Math.round(consumed * 1000) / 1000,
        offsetPct: consumed > 0 ? Math.round((produced / consumed) * 100) : 0,
        savings: Math.round(entries.reduce((a, e) => a + e.value, 0) * 100) / 100,
        series: entries.slice().sort((a, b) => a.date.localeCompare(b.date)),
      },
    };
  });

  // ── Utility rate ────────────────────────────────────────────────────
  registerLensAction("energy", "rate-set", (ctx, _a, params = {}) => {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (params.fetchEia && params.ratePerKwh == null) {
      const st = enClean(params.state, 2).toUpperCase();
      if (!/^[A-Z]{2}$/.test(st)) return notComputed(["state"], "fetchEia needs a 2-letter state code.");
      return (async () => {
        const src = await eiaRetailPrice(st, params.sector || "RES");
        if (!src.ok) return notComputed(["ratePerKwh"], `EIA retail price unavailable (${src.reason}); pass ratePerKwh.`);
        const rate = { ratePerKwh: Math.round(src.value * 10000) / 10000, utility: null, plan: `EIA ${st} average retail`, provenance: src.provenance, updatedAt: enNow() };
        s.rates.set(enAid(ctx), rate); saveEnergyState();
        return { ok: true, result: { rate } };
      })();
    }
    const ratePerKwh = enNum(params.ratePerKwh);
    if (ratePerKwh <= 0) return { ok: false, error: "ratePerKwh must be > 0" };
    const rate = {
      ratePerKwh: Math.round(ratePerKwh * 10000) / 10000,
      utility: enClean(params.utility, 80) || null,
      plan: enClean(params.plan, 80) || null,
      updatedAt: enNow(),
    };
    s.rates.set(enAid(ctx), rate);
    saveEnergyState();
    return { ok: true, result: { rate } };
  });

  registerLensAction("energy", "rate-get", (ctx, _a, _params = {}) => {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const rate = s.rates.get(enAid(ctx));
    return {
      ok: true,
      result: {
        rate: rate || { ratePerKwh: null, utility: null, plan: null },
        ...(rate ? {} : { missingInputs: ["ratePerKwh"], rateNote: RATE_NOTE }),
        isDefault: !rate,
      },
    };
  });

  // ── Bill estimate ───────────────────────────────────────────────────
  registerLensAction("energy", "bill-estimate", (ctx, _a, params = {}) => {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = enAid(ctx);
    const month = enClean(params.month, 7) || enDay(enNow()).slice(0, 7);
    const readings = (s.readings.get(userId) || []).filter((r) => String(r.date).startsWith(month));
    const solar = (s.solar.get(userId) || []).filter((e) => String(e.date).startsWith(month));
    const consumedKwh = readings.reduce((a, r) => a + r.kwh, 0);
    const solarKwh = solar.reduce((a, e) => a + e.kwh, 0);
    const netKwh = Math.max(0, consumedKwh - solarKwh);
    const rate = userRate(s, userId);
    return {
      ok: true,
      result: {
        month,
        consumedKwh: Math.round(consumedKwh * 100) / 100,
        solarKwh: Math.round(solarKwh * 100) / 100,
        netKwh: Math.round(netKwh * 100) / 100,
        ratePerKwh: rate,
        ...rateMissing(rate),
        estimatedBill: enCost(netKwh, rate),
        grossBill: enCost(consumedKwh, rate),
        solarSavings: enCost(Math.min(consumedKwh, solarKwh), rate),
      },
    };
  });

  // ── Savings goals ───────────────────────────────────────────────────
  registerLensAction("energy", "goal-set", (ctx, _a, params = {}) => {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const targetKwh = enNum(params.targetKwh);
    if (targetKwh <= 0) return { ok: false, error: "targetKwh must be > 0" };
    const goal = {
      id: enId("goal"),
      label: enClean(params.label, 80) || "Monthly usage goal",
      targetKwh: Math.round(targetKwh * 100) / 100,
      period: ["week", "month"].includes(params.period) ? params.period : "month",
      createdAt: enNow(),
    };
    enListB(s.goals, enAid(ctx)).push(goal);
    saveEnergyState();
    return { ok: true, result: { goal } };
  });

  registerLensAction("energy", "goal-list", (ctx, _a, _params = {}) => {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = enAid(ctx);
    const readings = s.readings.get(userId) || [];
    const now = new Date();
    const goals = (s.goals.get(userId) || []).map((g) => {
      let start;
      if (g.period === "week") {
        const d = new Date(now); const dow = (d.getDay() + 6) % 7;
        d.setDate(d.getDate() - dow); d.setHours(0, 0, 0, 0); start = d.getTime();
      } else {
        const d = new Date(now); d.setDate(1); d.setHours(0, 0, 0, 0); start = d.getTime();
      }
      const used = readings
        .filter((r) => new Date(r.date).getTime() >= start)
        .reduce((a, r) => a + r.kwh, 0);
      return {
        ...g,
        usedKwh: Math.round(used * 100) / 100,
        pct: Math.round((used / g.targetKwh) * 100),
        overBudget: used > g.targetKwh,
      };
    });
    return { ok: true, result: { goals, count: goals.length } };
  });

  registerLensAction("energy", "goal-delete", (ctx, _a, params = {}) => {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.goals.get(enAid(ctx)) || [];
    const i = arr.findIndex((g) => g.id === params.id);
    if (i < 0) return { ok: false, error: "goal not found" };
    arr.splice(i, 1);
    saveEnergyState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Usage analytics ─────────────────────────────────────────────────
  registerLensAction("energy", "usage-breakdown", (ctx, _a, params = {}) => {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = enAid(ctx);
    const days = Math.max(1, Math.min(365, Math.round(enNum(params.days, 30))));
    const cutoff = Date.now() - days * EN_DAY;
    const readings = (s.readings.get(userId) || []).filter((r) => new Date(r.date).getTime() >= cutoff);
    const devices = new Map((s.devices.get(userId) || []).map((d) => [d.id, d]));
    const byCategory = {};
    let total = 0, untracked = 0;
    for (const r of readings) {
      total += r.kwh;
      if (r.deviceId && devices.has(r.deviceId)) {
        const cat = devices.get(r.deviceId).category;
        byCategory[cat] = Math.round(((byCategory[cat] || 0) + r.kwh) * 1000) / 1000;
      } else {
        untracked = Math.round((untracked + r.kwh) * 1000) / 1000;
      }
    }
    const breakdown = Object.entries(byCategory)
      .map(([category, kwh]) => ({ category, kwh, pct: total > 0 ? Math.round((kwh / total) * 100) : 0 }))
      .sort((a, b) => b.kwh - a.kwh);
    return {
      ok: true,
      result: { breakdown, totalKwh: Math.round(total * 1000) / 1000, untrackedKwh: untracked, days },
    };
  });

  registerLensAction("energy", "top-consumers", (ctx, _a, params = {}) => {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = enAid(ctx);
    const days = Math.max(1, Math.min(365, Math.round(enNum(params.days, 30))));
    const cutoff = Date.now() - days * EN_DAY;
    const readings = (s.readings.get(userId) || []).filter((r) => new Date(r.date).getTime() >= cutoff);
    const byDevice = new Map();
    for (const r of readings) {
      if (!r.deviceId) continue;
      const cur = byDevice.get(r.deviceId) || { deviceId: r.deviceId, name: r.deviceName, kwh: 0, cost: 0 };
      cur.kwh = Math.round((cur.kwh + r.kwh) * 1000) / 1000;
      cur.cost = Math.round((cur.cost + r.cost) * 100) / 100;
      byDevice.set(r.deviceId, cur);
    }
    const ranked = [...byDevice.values()].sort((a, b) => b.kwh - a.kwh).slice(0, 10);
    return { ok: true, result: { devices: ranked, days } };
  });

  registerLensAction("energy", "energy-dashboard", (ctx, _a, _params = {}) => {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = enAid(ctx);
    const month = enDay(enNow()).slice(0, 7);
    const monthReadings = (s.readings.get(userId) || []).filter((r) => String(r.date).startsWith(month));
    const monthSolar = (s.solar.get(userId) || []).filter((e) => String(e.date).startsWith(month));
    const consumedKwh = monthReadings.reduce((a, r) => a + r.kwh, 0);
    const solarKwh = monthSolar.reduce((a, e) => a + e.kwh, 0);
    const rate = userRate(s, userId);
    return {
      ok: true,
      result: {
        devices: (s.devices.get(userId) || []).length,
        monthKwh: Math.round(consumedKwh * 100) / 100,
        monthCost: enCost(Math.max(0, consumedKwh - solarKwh), rate),
        solarKwh: Math.round(solarKwh * 100) / 100,
        solarOffsetPct: consumedKwh > 0 ? Math.round((solarKwh / consumedKwh) * 100) : 0,
        ratePerKwh: rate,
        ...rateMissing(rate),
        goals: (s.goals.get(userId) || []).length,
      },
    };
  });

  // ─── Sense/Span 2026 parity backlog ─────────────────────────────────
  // Real-time wattage stream, per-device disaggregation, cost projection,
  // time-of-use modeling, solar self-consumption/export, usage alerts,
  // and month-over-month historical comparison. Every value is computed
  // from user-entered devices/readings/solar/rate — no synthetic curves.

  function ensureLiveState(s) {
    for (const k of ["livePower", "touPlans"]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
  }

  // FIX-energy-001: the energy under a wattage series. A live sample is
  // an instantaneous reading, so the energy it represents accrues across
  // the interval to the next sample of the SAME meter — trapezoidal
  // integration ((w1 + w2) / 2 × Δt). A lone sample accrues nothing yet;
  // samples were previously never integrated at all, so submitted
  // wattage fed the Now/Peak/Avg tiles but no kWh figure anywhere.
  // Series must be one meter's samples, sorted by ts.
  function liveKwhBetween(series) {
    let kwh = 0;
    for (let i = 1; i < series.length; i++) {
      const dtH = (series[i].ts - series[i - 1].ts) / 3600000;
      if (dtH > 0) kwh += ((series[i - 1].watts + series[i].watts) / 2) * dtH / 1000;
    }
    return Math.round(kwh * 1000) / 1000;
  }

  // ── Real-time consumption stream ────────────────────────────────────
  // A "live sample" is a user-submitted instantaneous wattage reading
  // (from a smart meter / clamp / plug). The macro keeps a rolling
  // window per user so the UI can render a Sense-style live graph.
  registerLensAction("energy", "live-sample", (ctx, _a, params = {}) => {
  try {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    ensureLiveState(s);
    const watts = enNum(params.watts);
    if (!(watts >= 0)) return { ok: false, error: "watts must be >= 0" };
    const userId = enAid(ctx);
    let deviceId = null, deviceName = "Whole home";
    if (params.deviceId) {
      const d = findDevice(s, userId, params.deviceId);
      if (!d) return { ok: false, error: "device not found" };
      deviceId = d.id; deviceName = d.name;
    }
    const sample = {
      id: enId("lp"),
      watts: Math.round(watts),
      deviceId, deviceName,
      at: enNow(),
      ts: Date.now(),
    };
    const arr = enListB(s.livePower, userId);
    arr.push(sample);
    // Keep a rolling window: last 240 samples, max 6h old.
    const minTs = Date.now() - 6 * 3600 * 1000;
    let trimmed = arr.filter((x) => x.ts >= minTs);
    if (trimmed.length > 240) trimmed = trimmed.slice(trimmed.length - 240);
    s.livePower.set(userId, trimmed);
    saveEnergyState();
    return { ok: true, result: { sample } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("energy", "live-stream", (ctx, _a, params = {}) => {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    ensureLiveState(s);
    const userId = enAid(ctx);
    const deviceId = enClean(params.deviceId, 80) || null;
    if (deviceId && !findDevice(s, userId, deviceId)) {
      return { ok: false, error: "device not found" };
    }
    const minutes = Math.max(1, Math.min(360, Math.round(enNum(params.minutes, 60))));
    const cutoff = Date.now() - minutes * 60000;
    const samples = (s.livePower.get(userId) || [])
      .filter((x) => x.ts >= cutoff && (!deviceId || x.deviceId === deviceId))
      .sort((a, b) => a.ts - b.ts);
    const wattValues = samples.map((x) => x.watts);
    const current = wattValues.length ? wattValues[wattValues.length - 1] : 0;
    const peak = wattValues.length ? Math.max(...wattValues) : 0;
    const avg = wattValues.length ? Math.round(wattValues.reduce((a, v) => a + v, 0) / wattValues.length) : 0;
    const kwh = liveKwhBetween(samples);
    return {
      ok: true,
      result: {
        samples: samples.map((x) => ({ id: x.id, watts: x.watts, at: x.at, deviceName: x.deviceName })),
        current, peak, avgWatts: avg,
        count: samples.length,
        kwh,
        cost: enCost(kwh, userRate(s, userId)),
        minutes,
      },
    };
  });

  // ── Per-device disaggregation ───────────────────────────────────────
  // Attributes a window's whole-home consumption across tracked devices.
  // Uses real per-device readings; the remainder of whole-home readings
  // is split by each device's nameplate wattage weight (real input),
  // mirroring Sense's "always-on / unknown" attribution.
  registerLensAction("energy", "disaggregate", (ctx, _a, params = {}) => {
  try {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = enAid(ctx);
    const days = Math.max(1, Math.min(365, Math.round(enNum(params.days, 30))));
    const cutoff = Date.now() - days * EN_DAY;
    const readings = (s.readings.get(userId) || []).filter((r) => new Date(r.date).getTime() >= cutoff);
    const devices = s.devices.get(userId) || [];
    if (devices.length === 0) {
      return { ok: true, result: { devices: [], totalKwh: 0, attributedKwh: 0, unattributedKwh: 0, wholeHomeKwh: 0, days } };
    }
    const directByDevice = new Map();
    let wholeHomeKwh = 0, total = 0;
    for (const r of readings) {
      total += r.kwh;
      if (r.deviceId) {
        directByDevice.set(r.deviceId, Math.round(((directByDevice.get(r.deviceId) || 0) + r.kwh) * 1000) / 1000);
      } else {
        wholeHomeKwh += r.kwh;
      }
    }
    // Split whole-home consumption by nameplate-wattage weight.
    const totalWattage = devices.reduce((a, d) => a + (d.wattage || 0), 0);
    const rows = devices.map((d) => {
      const direct = directByDevice.get(d.id) || 0;
      const weight = totalWattage > 0 ? (d.wattage || 0) / totalWattage : (1 / devices.length);
      const estimated = Math.round(wholeHomeKwh * weight * 1000) / 1000;
      const attributed = Math.round((direct + estimated) * 1000) / 1000;
      return {
        deviceId: d.id, name: d.name, category: d.category,
        directKwh: direct,
        estimatedKwh: estimated,
        attributedKwh: attributed,
        pct: total > 0 ? Math.round((attributed / total) * 1000) / 10 : 0,
        method: direct > 0 ? (estimated > 0 ? "metered+estimated" : "metered") : "estimated",
      };
    }).sort((a, b) => b.attributedKwh - a.attributedKwh);
    const attributed = Math.round(rows.reduce((a, r) => a + r.attributedKwh, 0) * 1000) / 1000;
    return {
      ok: true,
      result: {
        devices: rows,
        totalKwh: Math.round(total * 1000) / 1000,
        attributedKwh: attributed,
        unattributedKwh: Math.round(Math.max(0, total - attributed) * 1000) / 1000,
        wholeHomeKwh: Math.round(wholeHomeKwh * 1000) / 1000,
        days,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Cost projection ─────────────────────────────────────────────────
  // Projects the full-month bill from readings logged so far this month,
  // extrapolating the run-rate across the remaining days.
  registerLensAction("energy", "cost-projection", (ctx, _a, params = {}) => {
  try {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = enAid(ctx);
    const now = new Date();
    const month = enClean(params.month, 7) || enDay(enNow()).slice(0, 7);
    const isCurrentMonth = month === enDay(enNow()).slice(0, 7);
    const readings = (s.readings.get(userId) || []).filter((r) => String(r.date).startsWith(month));
    const solar = (s.solar.get(userId) || []).filter((e) => String(e.date).startsWith(month));
    if (readings.length === 0) {
      return { ok: true, result: { month, hasData: false, message: "Log readings this month to project the bill." } };
    }
    const consumed = readings.reduce((a, r) => a + r.kwh, 0);
    const solarKwh = solar.reduce((a, e) => a + e.kwh, 0);
    const rate = userRate(s, userId);
    // Days the readings span (distinct dates with data).
    const distinctDays = new Set(readings.map((r) => r.date)).size;
    const [y, m] = month.split("-").map(Number);
    const daysInMonth = new Date(y, m, 0).getDate();
    const daysElapsed = isCurrentMonth ? now.getDate() : daysInMonth;
    const dailyRate = distinctDays > 0 ? consumed / distinctDays : 0;
    const dailySolar = distinctDays > 0 ? solarKwh / distinctDays : 0;
    const projectedConsumed = Math.round(dailyRate * daysInMonth * 100) / 100;
    const projectedSolar = Math.round(dailySolar * daysInMonth * 100) / 100;
    const projectedNet = Math.max(0, projectedConsumed - projectedSolar);
    return {
      ok: true,
      result: {
        month, hasData: true, isCurrentMonth,
        loggedKwh: Math.round(consumed * 100) / 100,
        loggedSolarKwh: Math.round(solarKwh * 100) / 100,
        distinctDays, daysInMonth, daysElapsed,
        dailyAvgKwh: Math.round(dailyRate * 100) / 100,
        projectedKwh: projectedConsumed,
        projectedSolarKwh: projectedSolar,
        projectedNetKwh: Math.round(projectedNet * 100) / 100,
        ratePerKwh: rate,
        ...rateMissing(rate),
        billSoFar: enCost(Math.max(0, consumed - solarKwh), rate),
        projectedBill: enCost(projectedNet, rate),
        confidence: distinctDays >= 7 ? "high" : distinctDays >= 3 ? "medium" : "low",
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Time-of-use rate modeling ───────────────────────────────────────
  // Stores a user-defined TOU plan (peak / off-peak / shoulder rates +
  // peak hour windows) and computes a peak/off-peak cost breakdown from
  // readings that carry an `hour` field.
  registerLensAction("energy", "tou-set", (ctx, _a, params = {}) => {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    ensureLiveState(s);
    const peakRate = enNum(params.peakRate);
    const offPeakRate = enNum(params.offPeakRate);
    if (!(peakRate > 0) || !(offPeakRate > 0)) {
      return { ok: false, error: "peakRate and offPeakRate must be > 0" };
    }
    const shoulderRate = enNum(params.shoulderRate, 0);
    let peakStart = Math.round(enNum(params.peakStartHour, 16));
    let peakEnd = Math.round(enNum(params.peakEndHour, 21));
    peakStart = Math.max(0, Math.min(23, peakStart));
    peakEnd = Math.max(0, Math.min(24, peakEnd));
    if (peakEnd <= peakStart) return { ok: false, error: "peakEndHour must be after peakStartHour" };
    const plan = {
      peakRate: Math.round(peakRate * 10000) / 10000,
      offPeakRate: Math.round(offPeakRate * 10000) / 10000,
      shoulderRate: shoulderRate > 0 ? Math.round(shoulderRate * 10000) / 10000 : null,
      peakStartHour: peakStart,
      peakEndHour: peakEnd,
      shoulderStartHour: params.shoulderStartHour != null
        ? Math.max(0, Math.min(23, Math.round(enNum(params.shoulderStartHour)))) : null,
      shoulderEndHour: params.shoulderEndHour != null
        ? Math.max(0, Math.min(24, Math.round(enNum(params.shoulderEndHour)))) : null,
      utility: enClean(params.utility, 80) || null,
      updatedAt: enNow(),
    };
    s.touPlans.set(enAid(ctx), plan);
    saveEnergyState();
    return { ok: true, result: { plan } };
  });

  registerLensAction("energy", "tou-get", (ctx, _a, _params = {}) => {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    ensureLiveState(s);
    const plan = s.touPlans.get(enAid(ctx)) || null;
    return { ok: true, result: { plan, configured: !!plan } };
  });

  registerLensAction("energy", "tou-breakdown", (ctx, _a, params = {}) => {
  try {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    ensureLiveState(s);
    const userId = enAid(ctx);
    const plan = s.touPlans.get(userId);
    if (!plan) return { ok: false, error: "no time-of-use plan set — call tou-set first" };
    const days = Math.max(1, Math.min(365, Math.round(enNum(params.days, 30))));
    const cutoff = Date.now() - days * EN_DAY;
    const readings = (s.readings.get(userId) || []).filter((r) => new Date(r.date).getTime() >= cutoff);
    const inShoulder = (h) =>
      plan.shoulderRate != null && plan.shoulderStartHour != null && plan.shoulderEndHour != null &&
      h >= plan.shoulderStartHour && h < plan.shoulderEndHour;
    const inPeak = (h) => h >= plan.peakStartHour && h < plan.peakEndHour;
    let peakKwh = 0, offPeakKwh = 0, shoulderKwh = 0, untimedKwh = 0;
    for (const r of readings) {
      const h = r.hour;
      if (h == null || !Number.isFinite(h)) { untimedKwh += r.kwh; continue; }
      if (inPeak(h)) peakKwh += r.kwh;
      else if (inShoulder(h)) shoulderKwh += r.kwh;
      else offPeakKwh += r.kwh;
    }
    const round = (v) => Math.round(v * 1000) / 1000;
    const cost = (kwh, rate) => enCost(kwh, rate);
    const peakCost = cost(peakKwh, plan.peakRate);
    const offPeakCost = cost(offPeakKwh, plan.offPeakRate);
    const shoulderCost = plan.shoulderRate != null ? cost(shoulderKwh, plan.shoulderRate) : 0;
    const untimedCost = cost(untimedKwh, plan.offPeakRate);
    const flatRate = userRate(s, userId);
    const totalKwh = peakKwh + offPeakKwh + shoulderKwh + untimedKwh;
    const flatCost = enCost(totalKwh, flatRate);
    const touCost = peakCost + offPeakCost + shoulderCost + untimedCost;
    return {
      ok: true,
      result: {
        days,
        peak: { kwh: round(peakKwh), cost: peakCost, rate: plan.peakRate },
        offPeak: { kwh: round(offPeakKwh), cost: offPeakCost, rate: plan.offPeakRate },
        shoulder: plan.shoulderRate != null
          ? { kwh: round(shoulderKwh), cost: shoulderCost, rate: plan.shoulderRate } : null,
        untimedKwh: round(untimedKwh),
        totalKwh: round(totalKwh),
        touCost: Math.round(touCost * 100) / 100,
        flatRateCost: flatCost,
        savingsVsFlat: flatCost === null ? null : Math.round((flatCost - touCost) * 100) / 100,
        ...rateMissing(flatRate),
        peakSharePct: totalKwh > 0 ? Math.round((peakKwh / totalKwh) * 1000) / 10 : 0,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Cheapest-window advisor ─────────────────────────────────────────
  // "When should I run this?" — given a shiftable load (kWh over a
  // contiguous duration) and a REAL time-of-day rate signal, finds the
  // cheapest contiguous window in the 24h day to run it. Deterministic
  // math over real inputs only:
  //   1. an explicit `hourlyRates` array (24 numbers, $/kWh) the caller
  //      supplies directly, OR
  //   2. an inline TOU schedule passed in this same call
  //      (peakRate/offPeakRate/[shoulderRate]/peak[/shoulder]Start/EndHour
  //      — the same shape `tou-set` persists), OR
  //   3. the user's already-saved TOU plan (`tou-set`/`tou-get`).
  // A flat/EIA average rate alone (no time-of-day variation) can never
  // produce a "cheapest window" — there is nothing to optimize against —
  // so that case returns an HONEST no-data state, never a fabricated
  // recommendation. This macro is advisory-only: it computes cost math,
  // it does not (and cannot) switch any real device. Live hardware
  // control (a CT-clamp / smart-plug that actually runs the load in the
  // recommended window) needs real device hardware talking to a
  // home-automation integration and is intentionally NOT built here —
  // deferred/external, out of scope for this advisor.
  function buildHourlyRatesFromTouPlan(plan) {
    const inPeak = (h) => h >= plan.peakStartHour && h < plan.peakEndHour;
    const inShoulder = (h) =>
      plan.shoulderRate != null && plan.shoulderStartHour != null && plan.shoulderEndHour != null &&
      h >= plan.shoulderStartHour && h < plan.shoulderEndHour;
    const rates = new Array(24);
    for (let h = 0; h < 24; h++) {
      rates[h] = inPeak(h) ? plan.peakRate : inShoulder(h) ? plan.shoulderRate : plan.offPeakRate;
    }
    return rates;
  }
  // Builds an ephemeral (non-persisted) TOU plan from inline params —
  // same validation shape as `tou-set` — for a one-off advisor call
  // that doesn't require a prior `tou-set`.
  function buildTouPlanFromParams(params) {
    const peakRate = enNum(params.peakRate);
    const offPeakRate = enNum(params.offPeakRate);
    if (!(peakRate > 0) || !(offPeakRate > 0)) return null;
    const shoulderRate = enNum(params.shoulderRate, 0);
    let peakStart = Math.round(enNum(params.peakStartHour, 16));
    let peakEnd = Math.round(enNum(params.peakEndHour, 21));
    peakStart = Math.max(0, Math.min(23, peakStart));
    peakEnd = Math.max(0, Math.min(24, peakEnd));
    if (peakEnd <= peakStart) return null;
    return {
      peakRate: Math.round(peakRate * 10000) / 10000,
      offPeakRate: Math.round(offPeakRate * 10000) / 10000,
      shoulderRate: shoulderRate > 0 ? Math.round(shoulderRate * 10000) / 10000 : null,
      peakStartHour: peakStart,
      peakEndHour: peakEnd,
      shoulderStartHour: params.shoulderStartHour != null
        ? Math.max(0, Math.min(23, Math.round(enNum(params.shoulderStartHour)))) : null,
      shoulderEndHour: params.shoulderEndHour != null
        ? Math.max(0, Math.min(24, Math.round(enNum(params.shoulderEndHour)))) : null,
    };
  }
  registerLensAction("energy", "cheapest-window", (ctx, _a, params = {}) => {
  try {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    ensureLiveState(s);
    const userId = enAid(ctx);
    const kWh = enNum(params.kWh ?? params.kwh);
    if (!(kWh > 0)) return { ok: false, error: "kWh must be > 0" };
    const durationHours = Math.round(enNum(params.durationHours, 0));
    if (!(durationHours >= 1 && durationHours <= 24)) {
      return { ok: false, error: "durationHours must be an integer between 1 and 24" };
    }

    let hourlyRates = null;
    let source = null;

    if (params.hourlyRates != null) {
      const arr = params.hourlyRates;
      const valid = Array.isArray(arr) && arr.length === 24 &&
        arr.every((v) => Number.isFinite(Number(v)) && Number(v) >= 0);
      if (!valid) {
        return { ok: false, error: "hourlyRates must be an array of 24 non-negative numbers ($/kWh), one per hour of day (0-23)" };
      }
      hourlyRates = arr.map((v) => Number(v));
      source = "explicit-hourly-rates";
    } else if (params.peakRate != null || params.offPeakRate != null) {
      const plan = buildTouPlanFromParams(params);
      if (!plan) {
        return { ok: false, error: "peakRate and offPeakRate must both be > 0, and peakEndHour must be after peakStartHour" };
      }
      hourlyRates = buildHourlyRatesFromTouPlan(plan);
      source = "tou-schedule-param";
    } else {
      const stored = s.touPlans.get(userId);
      if (stored) {
        hourlyRates = buildHourlyRatesFromTouPlan(stored);
        source = "tou-schedule-stored";
      }
    }

    if (!hourlyRates) {
      // Honest no-data state — never fabricate a recommendation. A flat
      // rate (even a real EIA-sourced one) has no time-of-day variation,
      // so it cannot produce a cheapest window; say so explicitly.
      const refRate = params.referenceRatePerKwh != null
        ? enNum(params.referenceRatePerKwh)
        : (s.rates.get(userId)?.ratePerKwh || null);
      return {
        ok: true,
        result: {
          hasData: false,
          message: refRate
            ? `No time-of-use schedule found. Your on-file rate is $${refRate}/kWh, but it doesn't vary by time of day, so there is no cheapest window to compute. Enter your utility's peak/off-peak schedule (tou-set) or an hourlyRates array to get a real recommendation.`
            : "No rate data available. Enter your utility's time-of-use schedule (tou-set / peakRate+offPeakRate) or an hourlyRates array to compute the cheapest window.",
        },
      };
    }

    // Spread the load's kWh evenly across durationHours, sum the
    // real per-hour rate × per-hour kWh for every possible (wrapping)
    // contiguous start hour, then pick the min/max. Pure deterministic
    // math over the rate inputs resolved above — no randomness.
    const kwhPerHour = kWh / durationHours;
    const windows = [];
    for (let start = 0; start < 24; start++) {
      const hours = [];
      let cost = 0;
      for (let i = 0; i < durationHours; i++) {
        const h = (start + i) % 24;
        hours.push(h);
        cost += kwhPerHour * hourlyRates[h];
      }
      windows.push({
        startHour: start,
        endHour: (start + durationHours) % 24,
        hours,
        cost: Math.round(cost * 10000) / 10000,
      });
    }
    let cheapest = windows[0];
    let worst = windows[0];
    for (const w of windows) {
      if (w.cost < cheapest.cost) cheapest = w;
      if (w.cost > worst.cost) worst = w;
    }
    const currentHour = new Date().getHours();
    const currentWindow = windows.find((w) => w.startHour === currentHour) || null;
    const savingsVsWorst = Math.round((worst.cost - cheapest.cost) * 100) / 100;
    const savingsPctVsWorst = worst.cost > 0 ? Math.round((savingsVsWorst / worst.cost) * 1000) / 10 : 0;
    const savingsVsRunningNow = currentWindow ? Math.round((currentWindow.cost - cheapest.cost) * 100) / 100 : null;

    return {
      ok: true,
      result: {
        hasData: true,
        source,
        kWh: Math.round(kWh * 1000) / 1000,
        durationHours,
        kwhPerHour: Math.round(kwhPerHour * 1000) / 1000,
        hourlyRates: hourlyRates.map((r) => Math.round(r * 10000) / 10000),
        cheapestWindow: cheapest,
        worstWindow: worst,
        currentWindow,
        savingsVsWorst,
        savingsPctVsWorst,
        savingsVsRunningNow,
        allWindows: windows,
        // Advisory-only, by design: no hardware control. Actually running
        // the load in this window needs a real smart-plug/CT-clamp
        // integration — genuinely external, not built here.
        hardwareControl: { available: false, reason: "requires real smart-plug / CT-clamp hardware — advisory only" },
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Solar self-consumption vs export ────────────────────────────────
  // Splits solar production into the share consumed on-site versus
  // exported to the grid, and values the resulting savings vs export
  // credit. Per-day matched against that day's consumption.
  registerLensAction("energy", "solar-self-consumption", (ctx, _a, params = {}) => {
  try {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = enAid(ctx);
    const days = Math.max(1, Math.min(365, Math.round(enNum(params.days, 30))));
    const cutoff = Date.now() - days * EN_DAY;
    const solar = (s.solar.get(userId) || []).filter((e) => new Date(e.date).getTime() >= cutoff);
    const readings = (s.readings.get(userId) || []).filter((r) => new Date(r.date).getTime() >= cutoff);
    if (solar.length === 0) {
      return { ok: true, result: { hasData: false, days, message: "Log solar production to track self-consumption." } };
    }
    const rate = userRate(s, userId);
    // Export credit defaults to the retail rate unless caller overrides
    // with a real net-metering / export tariff value.
    const exportRate = params.exportRate != null && enNum(params.exportRate) >= 0
      ? Math.round(enNum(params.exportRate) * 10000) / 10000 : rate;
    const consumedByDay = {};
    for (const r of readings) consumedByDay[r.date] = (consumedByDay[r.date] || 0) + r.kwh;
    const series = [];
    let totalProduced = 0, totalSelf = 0, totalExport = 0;
    for (const e of solar) {
      const dayConsumption = consumedByDay[e.date] || 0;
      const self = Math.min(e.kwh, dayConsumption);
      const exported = Math.max(0, e.kwh - self);
      totalProduced += e.kwh; totalSelf += self; totalExport += exported;
      series.push({
        date: e.date,
        producedKwh: Math.round(e.kwh * 1000) / 1000,
        selfConsumedKwh: Math.round(self * 1000) / 1000,
        exportedKwh: Math.round(exported * 1000) / 1000,
      });
    }
    series.sort((a, b) => a.date.localeCompare(b.date));
    const selfSavings = enCost(totalSelf, rate);
    const exportCredit = enCost(totalExport, exportRate);
    return {
      ok: true,
      result: {
        hasData: true, days,
        producedKwh: Math.round(totalProduced * 1000) / 1000,
        selfConsumedKwh: Math.round(totalSelf * 1000) / 1000,
        exportedKwh: Math.round(totalExport * 1000) / 1000,
        selfConsumptionPct: totalProduced > 0 ? Math.round((totalSelf / totalProduced) * 1000) / 10 : 0,
        ratePerKwh: rate,
        ...rateMissing(rate),
        exportRate,
        selfConsumptionSavings: selfSavings,
        exportCredit,
        totalSolarValue: selfSavings === null || exportCredit === null ? null : Math.round((selfSavings + exportCredit) * 100) / 100,
        series,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Usage alerts ────────────────────────────────────────────────────
  // Detects anomalies entirely from real logged data: a usage spike vs
  // the recent baseline, an always-on device with no recent reading,
  // and goals over budget. No synthetic triggers.
  registerLensAction("energy", "usage-alerts", (ctx, _a, _params = {}) => {
  try {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = enAid(ctx);
    const alerts = [];
    const readings = (s.readings.get(userId) || []).slice();
    const byDay = {};
    for (const r of readings) byDay[r.date] = (byDay[r.date] || 0) + r.kwh;
    const dayKeys = Object.keys(byDay).sort();
    // Spike detection: latest day vs the trailing 7-day average.
    if (dayKeys.length >= 4) {
      const latestDay = dayKeys[dayKeys.length - 1];
      const latest = byDay[latestDay];
      const prior = dayKeys.slice(Math.max(0, dayKeys.length - 8), dayKeys.length - 1).map((d) => byDay[d]);
      const baseline = prior.reduce((a, v) => a + v, 0) / prior.length;
      if (baseline > 0 && latest > baseline * 1.5) {
        alerts.push({
          kind: "usage_spike", severity: latest > baseline * 2 ? "high" : "medium",
          message: `${latestDay} used ${Math.round(latest * 10) / 10} kWh — ${Math.round((latest / baseline - 1) * 100)}% above your recent ${Math.round(baseline * 10) / 10} kWh/day average.`,
          date: latestDay,
        });
      }
    }
    // Always-on devices with no reading in the last 7 days.
    const cutoff7 = Date.now() - 7 * EN_DAY;
    const recentDeviceIds = new Set(
      readings.filter((r) => r.deviceId && new Date(r.date).getTime() >= cutoff7).map((r) => r.deviceId),
    );
    for (const d of s.devices.get(userId) || []) {
      if (d.alwaysOn && !recentDeviceIds.has(d.id)) {
        alerts.push({
          kind: "device_idle", severity: "low",
          message: `${d.name} is marked always-on but has no reading in the last 7 days. Verify it isn't left running or log a reading.`,
          deviceId: d.id,
        });
      }
    }
    // Goals over budget.
    const now = new Date();
    for (const g of s.goals.get(userId) || []) {
      let start;
      if (g.period === "week") {
        const dd = new Date(now); const dow = (dd.getDay() + 6) % 7;
        dd.setDate(dd.getDate() - dow); dd.setHours(0, 0, 0, 0); start = dd.getTime();
      } else {
        const dd = new Date(now); dd.setDate(1); dd.setHours(0, 0, 0, 0); start = dd.getTime();
      }
      const used = readings.filter((r) => new Date(r.date).getTime() >= start).reduce((a, r) => a + r.kwh, 0);
      if (used > g.targetKwh) {
        alerts.push({
          kind: "goal_exceeded", severity: "high",
          message: `Goal "${g.label}" is over budget: ${Math.round(used * 10) / 10} of ${g.targetKwh} kWh this ${g.period}.`,
          goalId: g.id,
        });
      }
    }
    const severityRank = { high: 0, medium: 1, low: 2 };
    alerts.sort((a, b) => severityRank[a.severity] - severityRank[b.severity]);
    return {
      ok: true,
      result: {
        alerts,
        count: alerts.length,
        highCount: alerts.filter((a) => a.severity === "high").length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Historical comparison (this month vs last) ──────────────────────
  registerLensAction("energy", "month-comparison", (ctx, _a, params = {}) => {
  try {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = enAid(ctx);
    const baseMonth = enClean(params.month, 7) || enDay(enNow()).slice(0, 7);
    const [by, bm] = baseMonth.split("-").map(Number);
    if (!by || !bm) return { ok: false, error: "month must be YYYY-MM" };
    const prevDate = new Date(by, bm - 2, 1);
    const prevMonth = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, "0")}`;
    const rate = userRate(s, userId);
    const monthStats = (month) => {
      const readings = (s.readings.get(userId) || []).filter((r) => String(r.date).startsWith(month));
      const solar = (s.solar.get(userId) || []).filter((e) => String(e.date).startsWith(month));
      const consumed = readings.reduce((a, r) => a + r.kwh, 0);
      const solarKwh = solar.reduce((a, e) => a + e.kwh, 0);
      const byDay = {};
      for (const r of readings) byDay[r.date] = (byDay[r.date] || 0) + r.kwh;
      const days = Object.keys(byDay).length;
      return {
        month,
        consumedKwh: Math.round(consumed * 100) / 100,
        solarKwh: Math.round(solarKwh * 100) / 100,
        netKwh: Math.round(Math.max(0, consumed - solarKwh) * 100) / 100,
        cost: enCost(Math.max(0, consumed - solarKwh), rate),
        readingDays: days,
        dailyAvgKwh: days > 0 ? Math.round((consumed / days) * 100) / 100 : 0,
        dailySeries: Object.entries(byDay).map(([date, kwh]) => ({ date, kwh: Math.round(kwh * 1000) / 1000 }))
          .sort((a, b) => a.date.localeCompare(b.date)),
      };
    };
    const current = monthStats(baseMonth);
    const previous = monthStats(prevMonth);
    const delta = (cur, prev) => {
      const abs = Math.round((cur - prev) * 100) / 100;
      const pct = prev > 0 ? Math.round(((cur - prev) / prev) * 1000) / 10 : null;
      return { abs, pct, direction: abs > 0 ? "up" : abs < 0 ? "down" : "flat" };
    };
    return {
      ok: true,
      result: {
        current, previous,
        change: {
          consumed: delta(current.consumedKwh, previous.consumedKwh),
          cost: delta(current.cost, previous.cost),
          solar: delta(current.solarKwh, previous.solarKwh),
        },
        hasData: current.readingDays > 0 || previous.readingDays > 0,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // feed — ingest real GB electricity carbon-intensity + generation mix
  // from the National Grid ESO Carbon Intensity API. Free, no key.
  registerLensAction("energy", "feed", async (ctx, _a, params = {}) => {
    const s = getEnergyState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.feedSeen instanceof Set)) s.feedSeen = new Set();
    const limit = Math.max(1, Math.min(20, Math.round(Number(params.limit) || 8)));
    try {
      const r = await fetch("https://api.carbonintensity.org.uk/intensity/date");
      if (!r.ok) return { ok: false, error: `carbonintensity ${r.status}` };
      const data = await r.json();
      const periods = (Array.isArray(data?.data) ? data.data : []).slice(0, limit);
      let ingested = 0, skipped = 0; const dtuIds = [];
      for (const p of periods) {
        const id = `ci_${p.from}`;
        if (s.feedSeen.has(id)) { skipped++; continue; }
        const actual = p.intensity?.actual ?? p.intensity?.forecast;
        const title = `Grid carbon intensity: ${p.from} (${p.intensity?.index || "?"})`;
        const res = await ctx.macro.run("dtu", "create", {
          title,
          creti: `${title}\n\nCarbon intensity: ${actual} gCO2/kWh\nIndex: ${p.intensity?.index}\nForecast: ${p.intensity?.forecast} gCO2/kWh\nSource: National Grid ESO Carbon Intensity API`,
          tags: ["energy", "feed", "carbon-intensity", "grid"],
          source: "carbonintensity-feed",
          visibility: "public", visibilityScope: "global", // public external feed (lib/public-feed-sources.js)
          meta: { from: p.from, to: p.to, intensity: actual, index: p.intensity?.index },
        });
        if (res?.ok && res.dtu) { ingested++; dtuIds.push(res.dtu.id); s.feedSeen.add(id); }
      }
      saveEnergyState();
      return { ok: true, result: { ingested, skipped, source: "uk-carbon-intensity", dtuIds } };
    } catch (e) {
      return { ok: false, error: `carbonintensity unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });
}
