// server/domains/environment.js
//
// Pure-compute environmental helpers (population trend, compliance,
// trail condition, diversion rate) plus real EPA Envirofacts,
// USGS Water Services, and Open-Meteo air quality (no key).

import { readFileSync } from "node:fs";
import path from "node:path";
import { guardAnonWrites } from "../lib/lens-authz.js";
import { loadAirQuality, nwsHeaders } from "../lib/keyless-atmosphere.js";
import { placeNow } from "../lib/place-now.js";

const EPA_ENVIROFACTS = "https://data.epa.gov/dmapservice";
const USGS_WATER = "https://waterservices.usgs.gov/nwis";

// EPA's own tables, extracted once and committed: the Emission Factors
// Hub and the eGRID subregion rates with EPA's ZIP code lookup.
const carbonData = (name) => JSON.parse(readFileSync(path.join(import.meta.dirname, `../../content/carbon/${name}`), "utf8"));
const EPA_HUB = carbonData("epa-factors-2025.json");
const EGRID = carbonData("egrid2023.json");
const EGRID_EDITION = "EPA eGRID2023 rev2 (2023 data, released 2025-06-12)";


export default function registerEnvironmentActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  registerLensAction("environment", "populationTrend", (_ctx, artifact, _params) => {
    const surveys = artifact.data?.surveyData || [];
    if (surveys.length < 2) return { ok: true, result: { trend: 'insufficient_data', surveys: surveys.length } };
    const sorted = [...surveys].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    const first = sorted[0].count || 0;
    const last = sorted[sorted.length - 1].count || 0;
    const change = first > 0 ? ((last - first) / first) * 100 : 0;
    const trend = change > 5 ? 'increasing' : change < -5 ? 'declining' : 'stable';
    return { ok: true, result: { species: artifact.title, trend, changePercent: Math.round(change * 10) / 10, firstCount: first, lastCount: last, dataPoints: surveys.length } };
  });

  registerLensAction("environment", "complianceCheck", (_ctx, artifact, params) => {
    const parameters = artifact.data?.parameters || [];
    const thresholds = params.thresholds || artifact.data?.thresholds || {};
    const results = parameters.map(p => {
      const threshold = thresholds[p.name] || p.threshold;
      const compliant = threshold ? p.value <= threshold.max && p.value >= (threshold.min || 0) : true;
      return { parameter: p.name, value: p.value, unit: p.unit, threshold, compliant };
    });
    const allCompliant = results.every(r => r.compliant);
    return { ok: true, result: { siteId: artifact.id, results, overallCompliant: allCompliant, violations: results.filter(r => !r.compliant).length, checkedAt: new Date().toISOString() } };
  });

  registerLensAction("environment", "trailCondition", (_ctx, artifact, _params) => {
    const trails = artifact.data?.trails || [artifact.data];
    const prioritized = trails.map(t => {
      const condition = t.condition || 3;
      const usage = t.usage || 'medium';
      const usageScore = usage === 'high' ? 3 : usage === 'medium' ? 2 : 1;
      const priority = (5 - condition) * usageScore;
      return { name: t.name || artifact.title, condition, usage, priorityScore: priority, maintenanceNeeded: t.maintenanceNeeded || '' };
    }).sort((a, b) => b.priorityScore - a.priorityScore);
    return { ok: true, result: { prioritized, total: prioritized.length } };
  });

  registerLensAction("environment", "diversionRate", (_ctx, artifact, params) => {
    const totalWaste = artifact.data?.totalVolume || params.totalWaste || 0;
    const diverted = artifact.data?.divertedVolume || params.diverted || 0;
    const rate = totalWaste > 0 ? Math.round((diverted / totalWaste) * 100) : 0;
    const byStream = artifact.data?.streams || [];
    return { ok: true, result: { diversionRate: rate, totalWaste, diverted, landfilled: totalWaste - diverted, streams: byStream, target: params.target || 50, meetsTarget: rate >= (params.target || 50) } };
  });

  /**
   * epa-superfund-search — Real EPA Superfund site lookup via
   * Envirofacts. Free, no API key. Searches by state + optional city.
   * params: { state: "CA"|"TX"|..., city?: string, limit?: 1-100 }
   */
  registerLensAction("environment", "epa-superfund-search", async (_ctx, _artifact, params = {}) => {
    const state = String(params.state || "").toUpperCase().trim();
    if (!state) return { ok: false, error: "state required (2-letter code)" };
    if (!/^[A-Z]{2}$/.test(state)) return { ok: false, error: "state must be 2-letter code" };
    const city = params.city ? String(params.city).trim() : null;
    const limit = Math.max(1, Math.min(100, Number(params.limit) || 25));
    // Envirofacts SEMS via the DMAP service (key-sweep phase 2 cure,
    // 2026-12-01): the efservice path grammar is refused by data.epa.gov's
    // parser (HTTP 500) and the SEMS.SEMS_NPL_VW table is gone. The live
    // successor is sems.envirofacts_site on /dmapservice — one
    // column=value path segment per condition, rows as 1:N, /json —
    // verified live against the real service (state and city filters,
    // full column set) before this change was written.
    const cityFilter = city ? `/city_name=${encodeURIComponent(city.toUpperCase())}` : "";
    const url = `${EPA_ENVIROFACTS}/sems.envirofacts_site/fk_ref_state_code=${state}${cityFilter}/1:${limit}/json`;
    try {
      const r = await fetch(url);
      if (!r.ok) {
        // A refusal is not unreachability (key-sweep phase 2, 2026-12-01:
        // data.epa.gov's parser refuses this URL grammar with HTTP 500 and
        // its own explanation) — carry the service's error text, the same
        // discipline as the sweep's other (b) fixes. Only a transport throw
        // reaches the catch below and keeps the "unreachable" wording.
        let detail = "";
        try {
          const t = await r.text();
          try { detail = String(JSON.parse(t)?.error || ""); } catch (_e) { detail = t; }
        } catch (_e) { /* body unreadable — the status alone is reported */ }
        detail = detail.replace(/\s+/g, " ").trim().slice(0, 200);
        return { ok: false, error: `epa envirofacts refused (HTTP ${r.status})${detail ? `: ${detail}` : ""}` };
      }
      const data = await r.json();
      const arr = Array.isArray(data) ? data : [];
      const sites = arr.map((s) => ({
        siteId: s.site_id,
        siteName: s.name,
        city: s.city_name,
        state: s.fk_ref_state_code,
        zipCode: s.zip_code,
        county: s.county_name,
        npListStatus: s.npl_status_name,
        latitude: s.primary_latitude_decimal_val ? Number(s.primary_latitude_decimal_val) : null,
        longitude: s.primary_longitude_decimal_val ? Number(s.primary_longitude_decimal_val) : null,
        federalFacility: s.federal_facility_ind === "Y",
        epaRegion: s.fk_ref_region_code,
      }));
      return {
        ok: true,
        result: {
          state, city, count: sites.length, sites,
          source: "epa-envirofacts-sems",
        },
      };
    } catch (e) {
      return { ok: false, error: `epa envirofacts unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  /**
   * place-now: weather, air, nearest river gauges, earthquakes and tides for
   * one point, each with its source and reading time (lib/place-now.js).
   *   input: { latitude, longitude, radiusKm }
   */
  registerLensAction("environment", "place-now", async (_ctx, _artifact, params = {}) => placeNow(params));

  /**
   * usgs-water-realtime — Real-time USGS streamflow / gauge height /
   * water temperature for a given site. Free, no API key.
   *
   * params: { siteCode: USGS gauge ID (e.g. "11407150" = Russian River CA),
   *           parameters?: comma-separated USGS pcodes (default streamflow + gauge height) }
   *
   * Common pcodes:
   *   00060 = Discharge (cfs)
   *   00065 = Gage height (ft)
   *   00010 = Water temperature (°C)
   *   00045 = Precipitation (in)
   */
  registerLensAction("environment", "usgs-water-realtime", async (_ctx, _artifact, params = {}) => {
    const siteCode = String(params.siteCode || "").trim();
    if (!siteCode) return { ok: false, error: "siteCode required (USGS gauge ID, e.g. 11407150)" };
    if (!/^\d{8,15}$/.test(siteCode)) return { ok: false, error: "siteCode must be 8-15 digits" };
    const parameterCd = String(params.parameters || "00060,00065").trim();
    const url = `${USGS_WATER}/iv/?format=json&sites=${siteCode}&parameterCd=${parameterCd}&siteStatus=all`;
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`usgs water ${r.status}`);
      const data = await r.json();
      const series = data?.value?.timeSeries || [];
      const readings = series.map((s) => {
        const v = s.values?.[0]?.value?.[0];
        return {
          siteName: s.sourceInfo?.siteName,
          siteCode: s.sourceInfo?.siteCode?.[0]?.value,
          latitude: s.sourceInfo?.geoLocation?.geogLocation?.latitude,
          longitude: s.sourceInfo?.geoLocation?.geogLocation?.longitude,
          variableName: s.variable?.variableName,
          variableDescription: s.variable?.variableDescription,
          unit: s.variable?.unit?.unitCode,
          pcode: s.variable?.variableCode?.[0]?.value,
          latestValue: v?.value != null ? parseFloat(v.value) : null,
          latestDateTime: v?.dateTime,
          qualifiers: v?.qualifiers,
        };
      });
      return {
        ok: true,
        result: {
          siteCode, readings, count: readings.length,
          queryDateTime: data?.value?.queryInfo?.note?.[3]?.value,
          source: "usgs-water-services",
        },
      };
    } catch (e) {
      return { ok: false, error: `usgs water unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  /**
   * airnow-current — current US AQI + PM2.5/PM10/ozone/NO2/CO.
   * Open-Meteo Air Quality (CAMS model, no key). The macro name is kept
   * so existing panels keep calling it. A valid AIRNOW_API_KEY or
   * EPA_AIRNOW_API_KEY attaches EPA monitor rows as result.secondary
   * and never replaces the model reading.
   * params: { zipCode?: 5-digit, latitude?, longitude? }
   */
  registerLensAction("environment", "airnow-current", async (_ctx, _artifact, params = {}) => {
    const payload = await loadAirQuality(params || {});
    if (!payload.ok) {
      return { ok: false, error: payload.error || payload.reason, reason: payload.reason };
    }
    const { ok: _ok, ...result } = payload;
    return { ok: true, result };
  });

  // ─── Full-app parity: Watershed + Persefoni carbon accounting ──────

  function uidEnv(p) { return `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }
  function envActor(ctx) { return ctx?.actor?.userId || ctx?.userId || "anon"; }
  function ensureEnvState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.environmentLens) STATE.environmentLens = {};
    return STATE.environmentLens;
  }
  function saveEnvState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  function ensureEnvBucket(state, key, userId) {
    if (!state[key]) state[key] = new Map();
    if (!state[key].has(userId)) state[key].set(userId, []);
    return state[key].get(userId);
  }

  // ── Carbon honesty helpers (Ice Core, 2026-12-23) ─────────────
  const round2 = (n) => Math.round(n * 100) / 100;
  const todayStr = () => new Date().toISOString().slice(0, 10);
  // Real calendar date, YYYY-MM-DD. Future dates are nonsense for a
  // logged activity / recorded purchase / retirement, so reject them.
  function validPastDate(value) {
    const v = String(value || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
    const d = new Date(`${v}T00:00:00Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) return null;
    if (v > todayStr()) return null;
    return v;
  }
  function validVintageYear(value) {
    const y = Number(value);
    if (!Number.isInteger(y) || y < 1990 || y > new Date().getFullYear()) return null;
    return y;
  }
  // Review state: the user reviews their own records. Legacy rows may
  // carry verificationStatus "verified"/"unverified" from the old desk;
  // they read back as self_reviewed/not_reviewed — Concord never
  // verified anything, so the word must not survive a read.
  function reviewStatusOf(a) {
    if (a.reviewStatus) return a.reviewStatus;
    const legacy = a.verificationStatus;
    if (legacy === "verified") return "self_reviewed";
    if (legacy === "in_review") return "in_review";
    if (legacy === "rejected") return "rejected";
    return "not_reviewed";
  }
  function normalizeActivity(a) {
    const { verificationStatus: _legacy, verifier: _v, verifiedAt: _va, ...rest } = a;
    return { ...rest, status: a.status || "active", reviewStatus: reviewStatusOf(a) };
  }
  // Counted in totals: active records only. Corrected originals and
  // voided records stay in the list/audit (drill mark) but never count.
  const isCounted = (a) => !a.status || a.status === "active";
  const counted = (list) => list.filter(isCounted);
  const CREDITS_NOTE = "Gross emissions only. Credits are reported separately and never subtracted.";
  const RECORD_ONLY_NOTE = "Recorded by you, not checked. This records a purchase made elsewhere — Concord does not buy credits and no money moves here.";

  /**
   * Emission factors, kg CO2e per unit. Fuels, refrigerants, steam,
   * travel, freight and waste come from the EPA Emission Factors Hub
   * (CO2 + CH4 x 28 + N2O x 265, the AR5 values the Hub uses).
   * Electricity is the eGRID total output rate of each subregion.
   * Three subregions keep the keys rows were already saved under.
   */
  const GRID_KEYS = { CAMX: "electricity_kwh_california", ERCT: "electricity_kwh_texas", NYUP: "electricity_kwh_new_york" };
  const GRID_NAMES = {
    AKGD: "Alaska grid", AKMS: "Alaska, outside the main grid", AZNM: "Southwest", CAMX: "California", ERCT: "Texas (ERCOT)",
    FRCC: "Florida", HIMS: "Hawaii, outside Oahu", HIOA: "Oahu", MROE: "Eastern Wisconsin", MROW: "Upper Midwest",
    NEWE: "New England", NWPP: "Northwest", NYCW: "New York City and Westchester", NYLI: "Long Island", NYUP: "Upstate New York",
    PRMS: "Puerto Rico", RFCE: "Mid-Atlantic", RFCM: "Michigan", RFCW: "Ohio Valley", RMPA: "Rockies", SPNO: "Kansas and western Missouri",
    SPSO: "Southern Plains", SRMV: "Lower Mississippi Valley", SRMW: "Illinois and eastern Missouri", SRSO: "Southeast", SRTV: "Tennessee Valley", SRVC: "Virginia and Carolinas",
  };
  const gridKey = (code) => GRID_KEYS[code] || `electricity_kwh_${code.toLowerCase()}`;
  const EMISSION_FACTORS = Object.fromEntries([
    ["electricity_kwh_us_avg", {
      co2e: 0.34967, unit: "kWh", scope: 2, group: "electricity", label: "Electricity, US average",
      source: "EPA eGRID2023, US total output rate 770.9 lb CO2e/MWh", edition: EGRID_EDITION,
    }],
    ...Object.entries(EGRID.rates).map(([code, [name, kgPerMwh]]) => [gridKey(code), {
      co2e: Math.round(kgPerMwh * 100) / 100000, unit: "kWh", scope: 2, group: "electricity", grid: code,
      label: `Electricity, ${GRID_NAMES[code]} (${code})`,
      source: `EPA eGRID2023, ${code} (${name}) total output rate ${kgPerMwh} kg CO2e/MWh`, edition: EGRID_EDITION,
    }]),
    ...EPA_HUB.factors.map(({ key, ...f }) => [key, { ...f, edition: EPA_HUB.edition }]),
  ]);

  // Read-only: only adding a factor makes someone a shelf for them.
  const customFactorsOf = (s, userId) => s.customFactors?.get?.(userId) || [];
  function resolveFactor(s, userId, key) {
    if (Object.hasOwn(EMISSION_FACTORS, key)) return EMISSION_FACTORS[key];
    return customFactorsOf(s, userId).find((f) => f.key === key && !f.removedAt) || null;
  }
  function unknownFactor(key) {
    const why = Object.hasOwn(EPA_HUB.retired, key) ? EPA_HUB.retired[key] : "See the Factors list for every key.";
    return `unknown factor key '${key}'. ${why}`;
  }
  const enrichFactor = (key, f) => ({ key, ...f });

  // Which grid serves a ZIP code, from EPA's own table. A ZIP on a
  // border lists every grid that serves part of it; the bill decides.
  function gridsForZip(zip) {
    let end = 0;
    for (let i = 0; i < EGRID.runs.length; i += 3) {
      const start = end + EGRID.runs[i];
      if (zip < start) return [];
      end = start + EGRID.runs[i + 1];
      if (zip <= end) return EGRID.sets[EGRID.runs[i + 2]];
    }
    return [];
  }

  registerLensAction("environment", "grid-by-zip", (_ctx, _a, params = {}) => {
    const zip = String(params.zip || "").trim().slice(0, 5);
    if (!/^\d{5}$/.test(zip)) return { ok: false, error: "Enter a five-digit US ZIP code." };
    const grids = gridsForZip(Number(zip));
    if (grids.length === 0) return { ok: false, error: `EPA's table has no grid for ZIP ${zip}. Check it, or use the US average.` };
    return {
      ok: true,
      result: {
        zip,
        grids: grids.map((code) => enrichFactor(gridKey(code), EMISSION_FACTORS[gridKey(code)])),
        needsChoice: grids.length > 1,
        source: EGRID.source,
      },
    };
  });

  // A factor the person brings: a supplier's figure, another country's
  // grid, a spend-based rate. It needs a source, and it is always
  // shown as theirs, never as EPA's.
  registerLensAction("environment", "custom-factors-add", (ctx, _a, params = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const label = String(params.label || "").trim().slice(0, 120);
    const unit = String(params.unit || "").trim().slice(0, 30);
    const source = String(params.source || "").trim().slice(0, 300);
    const co2e = Number(params.co2e);
    const scope = Number(params.scope);
    if (!label || !unit) return { ok: false, error: "Give the factor a name and a unit." };
    if (!Number.isFinite(co2e) || co2e <= 0) return { ok: false, error: "kg CO2e per unit must be more than 0." };
    if (![1, 2, 3].includes(scope)) return { ok: false, error: "Scope must be 1, 2 or 3." };
    if (!source) return { ok: false, error: "Say where the factor comes from. A reviewer will ask." };
    if (customFactorsOf(s, userId).filter((f) => !f.removedAt).length >= 200) return { ok: false, error: "You can keep up to 200 of your own factors." };
    const factor = {
      key: uidEnv("own"), co2e, unit, scope, group: "own", label, source,
      edition: String(params.edition || "").trim().slice(0, 60) || "Entered by you, not checked",
      own: true, addedAt: new Date().toISOString(),
    };
    ensureEnvBucket(s, "customFactors", userId).push(factor);
    saveEnvState();
    return { ok: true, result: { factor } };
  });

  // Records keep the factor they were saved with, so removing one only
  // takes it off the list.
  registerLensAction("environment", "custom-factors-remove", (ctx, _a, params = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const factor = customFactorsOf(s, envActor(ctx)).find((f) => f.key === String(params.key || "") && !f.removedAt);
    if (!factor) return { ok: false, error: "That factor is not one of yours." };
    factor.removedAt = new Date().toISOString();
    saveEnvState();
    return { ok: true, result: { key: factor.key, removed: true } };
  });

  registerLensAction("environment", "emission-factors-list", (ctx, _a, _p = {}) => {
    const s = ensureEnvState();
    const own = s ? customFactorsOf(s, envActor(ctx)).filter((f) => !f.removedAt) : [];
    const factors = [...Object.entries(EMISSION_FACTORS).map(([key, f]) => enrichFactor(key, f)), ...own];
    const inScope = (n) => factors.filter((f) => f.scope === n).length;
    return {
      ok: true,
      result: {
        factors,
        source: `${EPA_HUB.edition} and ${EGRID_EDITION}`,
        provenance: "These are EPA's published tables, stored with Concord. They change when EPA publishes a new edition and Concord adds it.",
        links: { hub: EPA_HUB.url, grid: EGRID.url },
        scopes: { scope1: inScope(1), scope2: inScope(2), scope3: inScope(3) },
      },
    };
  });

  registerLensAction("environment", "emission-factors-lookup", (ctx, _a, params = {}) => {
    const key = String(params.key || "");
    const s = ensureEnvState();
    const factor = s ? resolveFactor(s, envActor(ctx), key) : EMISSION_FACTORS[key];
    if (!factor) return { ok: false, error: unknownFactor(key) };
    return { ok: true, result: enrichFactor(key, factor) };
  });

  // ── Emissions activities (Scope 1/2/3 line items) ───────────

  registerLensAction("environment", "activities-list", (ctx, _a, params = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const scope = params.scope ? Number(params.scope) : null;
    const year = params.year ? String(params.year) : null;
    const all = ensureEnvBucket(s, "activities", userId);
    let activities = all;
    if (scope) activities = activities.filter(a => a.scope === scope);
    if (year) activities = activities.filter(a => String(a.date || "").slice(0, 4) === year);
    return { ok: true, result: { activities: activities.slice().reverse().map(normalizeActivity), total: all.length } };
  });

  // The emissions log IS the GHG activities bucket — one store. The
  // Earth lens design (emissions-log) and the Carbon desk read/write
  // this same bucket; there is no second carbon ledger to disagree.
  registerLensAction("environment", "emissions-log", (ctx, _a, params = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const year = params.year ? String(params.year) : null;
    const all = s.activities?.get?.(userId) || [];
    const scoped = year ? all.filter(a => String(a.date || "").slice(0, 4) === year) : all;
    return {
      ok: true,
      result: {
        entries: scoped.slice().reverse().map(normalizeActivity),
        total: scoped.length,
        grossTonnes: round2(counted(scoped).reduce((t, a) => t + (Number(a.co2eTonnes) || 0), 0)),
        source: "Same GHG activities bucket the Carbon desk writes — one store, no second ledger.",
        creditsNote: CREDITS_NOTE,
      },
    };
  });

  const round5 = (n) => Math.round(n * 1e5) / 1e5;
  function buildActivity(params, factorKey, factor, amount, date) {
    const co2eKg = amount * factor.co2e;
    return {
      id: uidEnv("act"), factorKey, amount, unit: factor.unit, scope: factor.scope,
      label: String(params.label || "").trim().slice(0, 160) || factor.label,
      co2eKg: round2(co2eKg),
      // Five places, so a few kilograms still count. Totals are rounded, rows are not.
      co2eTonnes: round5(co2eKg / 1000),
      date,
      period: params.period || null,
      facility: String(params.facility || "").trim().slice(0, 120),
      supplierId: params.supplierId ? String(params.supplierId) : null,
      category: String(params.category || factor.group || "").slice(0, 60),
      notes: String(params.notes || "").slice(0, 1000),
      // Where the amount came from, as the person chose it. Never assumed.
      evidenceSource: String(params.evidenceSource || "user-entered").slice(0, 60),
      sourceRef: params.sourceRef ? String(params.sourceRef).slice(0, 120) : null,
      factor: { co2ePerUnit: factor.co2e, unit: factor.unit, source: factor.source, edition: factor.edition, own: Boolean(factor.own) },
      source: factor.source,
      status: "active",
      reviewStatus: "not_reviewed",
      loggedAt: new Date().toISOString(),
    };
  }

  // A bill that crosses New Year belongs to two inventories, so its
  // amount is shared out by days. Inside one year it stays one record.
  const DAY_MS = 86_400_000;
  function splitByYear(start, end, amount) {
    const from = Date.parse(`${start}T00:00:00Z`), to = Date.parse(`${end}T00:00:00Z`);
    const totalDays = (to - from) / DAY_MS + 1;
    const parts = [];
    for (let y = Number(start.slice(0, 4)); y <= Number(end.slice(0, 4)); y++) {
      const a = Math.max(from, Date.UTC(y, 0, 1)), b = Math.min(to, Date.UTC(y, 11, 31));
      const days = (b - a) / DAY_MS + 1;
      parts.push({ start: new Date(a).toISOString().slice(0, 10), end: new Date(b).toISOString().slice(0, 10), days, totalDays, amount: amount * days / totalDays });
    }
    return parts;
  }

  // Reads one entry from a form, an agent or an import row. Returns the
  // records it makes, or the reason it was refused.
  function recordsFrom(s, userId, params) {
    const factorKey = String(params.factorKey || "");
    const amount = Number(params.amount);
    const factor = resolveFactor(s, userId, factorKey);
    if (!factor) return { error: unknownFactor(factorKey) };
    if (!Number.isFinite(amount) || amount <= 0) return { error: "amount must be > 0" };
    if (params.periodStart || params.periodEnd) {
      const start = validPastDate(params.periodStart), end = validPastDate(params.periodEnd);
      if (!start || !end) return { error: "a bill period needs two real dates (YYYY-MM-DD), not in the future" };
      if (start > end) return { error: "the bill period ends before it starts" };
      if (Number(end.slice(0, 4)) - Number(start.slice(0, 4)) > 5) return { error: "a bill period can cover five years at most" };
      return {
        records: splitByYear(start, end, amount).map(({ amount: part, ...period }) =>
          buildActivity({ ...params, period }, factorKey, factor, Math.round(part * 1000) / 1000, period.end)),
      };
    }
    const date = validPastDate(params.date || todayStr());
    if (!date) return { error: "date must be a real calendar date (YYYY-MM-DD) and not in the future" };
    return { records: [buildActivity({ ...params, period: null }, factorKey, factor, amount, date)] };
  }

  registerLensAction("environment", "activities-log", (ctx, _a, params = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const { records, error } = recordsFrom(s, userId, params);
    if (error) return { ok: false, error };
    const list = ensureEnvBucket(s, "activities", userId);
    if (params.sourceRef && list.some((a) => isCounted(a) && a.sourceRef === String(params.sourceRef))) {
      return { ok: false, error: "That bill is already in your inventory." };
    }
    list.push(...records);
    saveEnvState();
    const saved = records.map(normalizeActivity);
    return { ok: true, result: { activity: saved[saved.length - 1], activities: saved, split: saved.length > 1 } };
  });

  // Energy, fuel and travel spending the person already keeps in
  // Finance. The money is known; the kWh or gallons are on the bill, so
  // this points at what to log and never guesses an amount.
  const BILL_HINTS = [
    [/electric|power & light|energy|pg&e|con ?ed|\bpse&g\b|duke|edison/i, "electricity_kwh_us_avg"],
    [/natural gas|gas co|national grid|gas utility/i, "natural_gas_therm"],
    [/shell|chevron|exxon|\bbp\b|sunoco|gasoline|fuel/i, "gasoline_gallon"],
    [/propane|amerigas/i, "propane_gallon"],
    [/airline|delta air|united air|american air|southwest air|jetblue/i, "air_travel_medium_haul_passenger_mile"],
    [/waste|garbage|refuse|trash/i, "waste_mixed_landfilled"],
  ];
  registerLensAction("environment", "carbon-bills-to-log", (ctx) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const read = (name, field) => {
      const r = globalThis.__concordLensActions?.get?.(`finance.${name}`)?.(ctx, { data: {} }, { limit: 500 });
      return r?.ok && Array.isArray(r.result?.[field]) ? r.result[field] : [];
    };
    const logged = new Set((s.activities?.get?.(envActor(ctx)) || []).filter(isCounted).map((a) => a.sourceRef).filter(Boolean));
    const seen = [
      ...read("transactions-list", "transactions").map((t) => ({ ref: `finance:${t.id}`, name: String(t.description || t.merchant || ""), date: String(t.date || "").slice(0, 10), usd: Math.abs(Number(t.amount) || 0) })),
      // A repeating bill is one row in Finance, so each payment of it is its own bill here.
      ...read("bills-list", "bills").filter((b) => b.lastPaidAt).map((b) => ({ ref: `finance:${b.id}:${String(b.lastPaidAt).slice(0, 10)}`, name: String(b.name || ""), date: String(b.lastPaidAt).slice(0, 10), usd: Math.abs(Number(b.amount) || 0) })),
    ];
    const bills = seen.flatMap((b) => {
      const hint = BILL_HINTS.find(([re]) => re.test(b.name));
      if (!hint || logged.has(b.ref) || !validPastDate(b.date)) return [];
      return [{ ...b, suggestedFactorKey: hint[1], unit: EMISSION_FACTORS[hint[1]].unit }];
    }).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 50);
    return { ok: true, result: { bills, note: "From your own Finance records. Add the amount used from each bill." } };
  });

  registerLensAction("environment", "carbon-bill-reminder", (ctx, _a, params = {}) => {
    const create = globalThis.__concordLensActions?.get?.("calendar.events-create");
    if (typeof create !== "function") return { ok: false, error: "Calendar is not available right now." };
    const day = Math.max(1, Math.min(28, Math.round(Number(params.dayOfMonth)) || 5));
    const now = new Date();
    const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + (now.getUTCDate() >= day ? 1 : 0), day)).toISOString().slice(0, 10);
    const what = String(params.what || "").trim().slice(0, 80) || "energy bills";
    return create(ctx, { data: {} }, {
      title: `Log ${what} in Carbon`, start: first, end: first, allDay: true,
      description: "Open Carbon and add the amounts from this month's bills: /lenses/carbon",
      recurrence: { freq: "monthly" },
    });
  });

  // Correction = a new linked record superseding the original. The
  // original stays, marked corrected (the drill mark), excluded from
  // totals; it never vanishes and is never edited in place.
  registerLensAction("environment", "activities-correct", (ctx, _a, params = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const list = ensureEnvBucket(s, "activities", userId);
    const original = list.find(a => a.id === String(params.id || ""));
    if (!original) return { ok: false, error: "activity not found" };
    if (!isCounted(original)) return { ok: false, error: `this record is already ${original.status} — correct the live record instead` };
    const factorKey = String(params.factorKey || original.factorKey);
    const amount = params.amount != null ? Number(params.amount) : original.amount;
    // A record whose factor has since left the list can still be corrected with the factor it was saved with.
    const kept = factorKey === original.factorKey && original.factor
      ? { co2e: original.factor.co2ePerUnit, unit: original.unit, scope: original.scope, label: original.label, source: original.factor.source, edition: original.factor.edition, own: original.factor.own }
      : null;
    const factor = resolveFactor(s, userId, factorKey) || kept;
    if (!factor) return { ok: false, error: unknownFactor(factorKey) };
    if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "amount must be > 0" };
    const date = validPastDate(params.date || original.date);
    if (!date) return { ok: false, error: "date must be a real calendar date (YYYY-MM-DD) and not in the future" };
    const correction = buildActivity(
      { ...original, ...params, period: date === original.date ? original.period : null, sourceRef: original.sourceRef, label: params.label || original.label, evidenceSource: params.evidenceSource || original.evidenceSource },
      factorKey, factor, amount, date,
    );
    correction.supersedesId = original.id;
    correction.correctionReason = String(params.reason || "").slice(0, 300);
    original.status = "corrected";
    original.correctedById = correction.id;
    original.correctedAt = new Date().toISOString();
    if (!Array.isArray(original.auditTrail)) original.auditTrail = [];
    original.auditTrail.push({
      at: original.correctedAt, action: "corrected", from: "active", to: "corrected",
      note: correction.correctionReason || null, correctionId: correction.id,
    });
    correction.auditTrail = [{
      at: correction.loggedAt, action: "correction_logged", from: null, to: "active",
      note: correction.correctionReason || null, supersedesId: original.id,
    }];
    list.push(correction);
    saveEnvState();
    return { ok: true, result: { activity: normalizeActivity(correction), original: normalizeActivity(original) } };
  });

  // Delete voids: the record is kept (list + audit), marked void with
  // a reason, and excluded from totals. Nothing vanishes silently.
  registerLensAction("environment", "activities-delete", (ctx, _a, params = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const id = String(params.id || "");
    const list = ensureEnvBucket(s, "activities", userId);
    const activity = list.find(a => a.id === id);
    if (!activity) return { ok: false, error: "activity not found" };
    if (activity.status === "void") return { ok: false, error: "activity already void" };
    activity.status = "void";
    activity.voidedAt = new Date().toISOString();
    activity.voidReason = String(params.reason || "").slice(0, 300);
    if (!Array.isArray(activity.auditTrail)) activity.auditTrail = [];
    activity.auditTrail.push({ at: activity.voidedAt, action: "voided", from: "active", to: "void", note: activity.voidReason || null });
    saveEnvState();
    return { ok: true, result: { id, voided: true, activity: normalizeActivity(activity) } };
  });

  // ── Suppliers + Scope 3 invitations (Persefoni-style portal) ───

  registerLensAction("environment", "suppliers-list", (ctx, _a, _p = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const suppliers = ensureEnvBucket(s, "suppliers", userId);
    return { ok: true, result: { suppliers } };
  });

  registerLensAction("environment", "suppliers-add", (ctx, _a, params = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const name = String(params.name || "").trim();
    const email = String(params.email || "").trim();
    if (!name || !email) return { ok: false, error: "name and email required" };
    const supplier = {
      id: uidEnv("sup"), name, email,
      contactName: String(params.contactName || ""),
      spendUsd: Math.max(0, Number(params.spendUsd) || 0),
      categoryCode: String(params.categoryCode || ""),
      invitationStatus: "not_invited",
      reportedCo2eTonnes: null,
      lastReportedAt: null,
      createdAt: new Date().toISOString(),
    };
    ensureEnvBucket(s, "suppliers", userId).push(supplier);
    saveEnvState();
    return { ok: true, result: { supplier } };
  });

  registerLensAction("environment", "suppliers-invite", (ctx, _a, params = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const id = String(params.id || "");
    const sup = ensureEnvBucket(s, "suppliers", userId).find(x => x.id === id);
    if (!sup) return { ok: false, error: "supplier not found" };
    // Concord has no supplier-facing portal and sends no invitation; this
    // records that the operator invited the supplier themselves.
    sup.invitationStatus = "invited";
    sup.invitedAt = new Date().toISOString();
    saveEnvState();
    return { ok: true, result: { supplier: sup, portalLink: null, note: "Invitation recorded. Contact the supplier directly and record their disclosure here when it arrives." } };
  });

  registerLensAction("environment", "suppliers-record-disclosure", (ctx, _a, params = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const id = String(params.id || "");
    const tonnes = Number(params.co2eTonnes);
    const yearNum = validVintageYear(params.year || new Date().getFullYear());
    if (!yearNum) return { ok: false, error: "year must be a real year, not in the future" };
    const year = String(yearNum);
    if (!Number.isFinite(tonnes) || tonnes < 0) return { ok: false, error: "co2eTonnes must be >= 0" };
    const sup = ensureEnvBucket(s, "suppliers", userId).find(x => x.id === id);
    if (!sup) return { ok: false, error: "supplier not found" };
    sup.invitationStatus = "responded";
    sup.reportedCo2eTonnes = Math.round(tonnes * 100) / 100;
    sup.reportingYear = year;
    sup.lastReportedAt = new Date().toISOString();
    saveEnvState();
    return { ok: true, result: { supplier: sup } };
  });

  // ── Decarbonization targets (SBTi-style) ────────────────────

  registerLensAction("environment", "targets-list", (ctx, _a, _p = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const targets = ensureEnvBucket(s, "targets", userId);
    return { ok: true, result: { targets } };
  });

  registerLensAction("environment", "targets-create", (ctx, _a, params = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const name = String(params.name || "").trim();
    const baseYear = Math.max(2000, Math.min(2099, Number(params.baseYear) || 2020));
    const targetYear = Math.max(baseYear + 1, Math.min(2100, Number(params.targetYear) || 2030));
    const baseCo2eTonnes = Math.max(0, Number(params.baseCo2eTonnes) || 0);
    const reductionPct = Math.max(0, Math.min(100, Number(params.reductionPct) || 50));
    const scopes = Array.isArray(params.scopes) ? params.scopes.map(Number).filter(n => [1, 2, 3].includes(n)) : [1, 2];
    if (!name) return { ok: false, error: "name required" };
    const target = {
      id: uidEnv("tgt"), name,
      baseYear, targetYear, baseCo2eTonnes, reductionPct, scopes,
      targetCo2eTonnes: Math.round(baseCo2eTonnes * (1 - reductionPct / 100) * 100) / 100,
      framework: ["sbti_1.5c", "sbti_well_below_2c", "net_zero_2050", "custom"].includes(params.framework) ? params.framework : "custom",
      status: "active",
      createdAt: new Date().toISOString(),
    };
    ensureEnvBucket(s, "targets", userId).push(target);
    saveEnvState();
    return { ok: true, result: { target } };
  });

  registerLensAction("environment", "targets-progress", (ctx, _a, params = {}) => {
  try {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const id = String(params.id || "");
    const target = ensureEnvBucket(s, "targets", userId).find(t => t.id === id);
    if (!target) return { ok: false, error: "target not found" };
    const activities = counted(ensureEnvBucket(s, "activities", userId))
      .filter(a => target.scopes.includes(a.scope));
    const now = new Date();
    const currentYear = now.getFullYear();
    const mmdd = todayStr().slice(5);
    // Like-for-like only: Jan 1–today this year vs Jan 1–same date in
    // the base year, from the user's own logged activities. The
    // user-entered full-year baseline is never compared against a
    // partial year to manufacture an on-track verdict.
    const periodTotal = (year) => activities
      .filter(a => String(a.date || "") >= `${year}-01-01` && String(a.date || "") <= `${year}-${mmdd}`)
      .reduce((sum, a) => sum + (Number(a.co2eTonnes) || 0), 0);
    const currentEmissions = periodTotal(currentYear);
    const basePeriodEmissions = periodTotal(target.baseYear);
    const baseHasData = activities.some(a => String(a.date || "").slice(0, 4) === String(target.baseYear));
    const likeForLike = baseHasData && basePeriodEmissions > 0;
    const reductionAchieved = likeForLike
      ? ((basePeriodEmissions - currentEmissions) / basePeriodEmissions) * 100 : null;
    const yearsElapsed = currentYear - target.baseYear;
    const yearsTotal = target.targetYear - target.baseYear;
    const expectedReduction = yearsTotal > 0 ? (target.reductionPct * yearsElapsed) / yearsTotal : null;
    return {
      ok: true,
      result: {
        target,
        currentEmissions: round2(currentEmissions),
        basePeriodEmissions: likeForLike ? round2(basePeriodEmissions) : null,
        reductionAchievedPct: reductionAchieved == null ? null : Math.round(reductionAchieved * 10) / 10,
        expectedReductionPct: expectedReduction == null ? null : Math.round(expectedReduction * 10) / 10,
        onTrack: reductionAchieved == null || expectedReduction == null ? null : reductionAchieved >= expectedReduction,
        gapToTarget: round2(currentEmissions - target.targetCo2eTonnes),
        comparison: {
          likeForLike,
          currentPeriod: `${currentYear}-01-01 to ${todayStr()} (year to date)`,
          basePeriod: `${target.baseYear}-01-01 to ${target.baseYear}-${mmdd} (same dates, base year)`,
          note: likeForLike
            ? "Same-length periods from your logged activities."
            : `No logged activities in base year ${target.baseYear}, so there is no like-for-like comparison yet. Your entered full-year baseline (${target.baseCo2eTonnes} t) is not compared against a partial year.`,
        },
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Reduction projects ──────────────────────────────────────

  registerLensAction("environment", "projects-list", (ctx, _a, _p = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const projects = ensureEnvBucket(s, "projects", userId);
    return { ok: true, result: { projects } };
  });

  registerLensAction("environment", "projects-create", (ctx, _a, params = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "name required" };
    if (params.startDate && !validPastDate(params.startDate)) return { ok: false, error: "startDate must be a real calendar date (YYYY-MM-DD) and not in the future" };
    const project = {
      id: uidEnv("prj"), name,
      description: String(params.description || ""),
      expectedReductionTonnesPerYear: Math.max(0, Number(params.expectedReductionTonnesPerYear) || 0),
      costUsd: Math.max(0, Number(params.costUsd) || 0),
      paybackYears: Number(params.paybackYears) || null,
      status: "proposed",
      startDate: params.startDate ? validPastDate(params.startDate) : null,
      actualReductionTonnes: 0,
      createdAt: new Date().toISOString(),
    };
    ensureEnvBucket(s, "projects", userId).push(project);
    saveEnvState();
    return { ok: true, result: { project } };
  });

  registerLensAction("environment", "projects-update-status", (ctx, _a, params = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const id = String(params.id || "");
    const status = String(params.status || "");
    if (!["proposed", "approved", "in_progress", "completed", "cancelled"].includes(status)) {
      return { ok: false, error: "invalid status" };
    }
    const project = ensureEnvBucket(s, "projects", userId).find(p => p.id === id);
    if (!project) return { ok: false, error: "project not found" };
    project.status = status;
    if (status === "completed") project.completedAt = new Date().toISOString();
    if (params.actualReductionTonnes != null) project.actualReductionTonnes = Number(params.actualReductionTonnes);
    saveEnvState();
    return { ok: true, result: { project } };
  });

  // ── Renewable Energy Certificates (RECs) ────────────────────

  registerLensAction("environment", "recs-list", (ctx, _a, _p = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const recs = ensureEnvBucket(s, "recs", userId);
    return { ok: true, result: { recs } };
  });

  // Record-only: records a REC purchase made elsewhere. Concord does
  // not buy RECs, move money, or check the certificate. RECs are
  // reported alongside Scope 2: retired ones lower the market-based
  // Scope 2 total only (see scope2Totals), never gross emissions.
  registerLensAction("environment", "recs-purchase", (ctx, _a, params = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const mwh = Math.max(0, Number(params.mwh) || 0);
    if (mwh <= 0) return { ok: false, error: "mwh must be > 0" };
    const vintage = validVintageYear(params.vintage || new Date().getFullYear());
    if (!vintage) return { ok: false, error: "vintage must be a real year, not in the future" };
    const purchaseDate = params.purchaseDate ? validPastDate(params.purchaseDate) : null;
    if (params.purchaseDate && !purchaseDate) return { ok: false, error: "purchaseDate must be a real calendar date (YYYY-MM-DD) and not in the future" };
    const rec = {
      id: uidEnv("rec"), mwh,
      tech: ["solar", "wind", "hydro", "biomass", "geothermal"].includes(params.tech) ? params.tech : "solar",
      vintage: String(vintage),
      registry: ["WREGIS", "M-RETS", "PJM-GATS", "NEPOOL-GIS", "ERCOT", "NAR"].includes(params.registry) ? params.registry : "WREGIS",
      // Certificate number is user-supplied from the tracking-registry record; never invented.
      certificateNumber: String(params.certificateNumber || "").trim().slice(0, 80),
      checkedByConcord: false,
      provenance: "recorded by you, not checked",
      pricePerMwhUsd: Math.max(0, Number(params.pricePerMwhUsd) || 0),
      status: "recorded",
      retiredAt: null,
      purchaseDate,
      recordedAt: new Date().toISOString(),
    };
    ensureEnvBucket(s, "recs", userId).push(rec);
    saveEnvState();
    return { ok: true, result: { rec, note: RECORD_ONLY_NOTE } };
  });

  registerLensAction("environment", "recs-retire", (ctx, _a, params = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const id = String(params.id || "");
    const rec = ensureEnvBucket(s, "recs", userId).find(r => r.id === id);
    if (!rec) return { ok: false, error: "REC not found" };
    if (rec.status === "retired") return { ok: false, error: "REC already retired" };
    const retireDate = params.retireDate ? validPastDate(params.retireDate) : todayStr();
    if (!retireDate) return { ok: false, error: "retireDate must be a real calendar date (YYYY-MM-DD) and not in the future" };
    rec.status = "retired";
    rec.retiredAt = retireDate;
    rec.retirementReason = String(params.reason || "voluntary");
    saveEnvState();
    return { ok: true, result: { rec, note: "Retirement recorded by you, not checked. It lowers the market-based Scope 2 total for that year and leaves gross emissions alone." } };
  });

  // ── Carbon offsets ──────────────────────────────────────────

  registerLensAction("environment", "offsets-list", (ctx, _a, _p = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const offsets = ensureEnvBucket(s, "offsets", userId);
    return { ok: true, result: { offsets } };
  });

  // Record-only: records an offset purchase the user made elsewhere.
  // Concord does not buy credits, contact a registry, check the
  // serial, or move money. Serial is whatever the user typed from
  // their registry record; it is never generated here.
  registerLensAction("environment", "offsets-purchase", (ctx, _a, params = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const tonnes = Math.max(0, Number(params.tonnes) || 0);
    if (tonnes <= 0) return { ok: false, error: "tonnes must be > 0" };
    const vintage = validVintageYear(params.vintage || new Date().getFullYear());
    if (!vintage) return { ok: false, error: "vintage must be a real year, not in the future" };
    const purchaseDate = params.purchaseDate ? validPastDate(params.purchaseDate) : null;
    if (params.purchaseDate && !purchaseDate) return { ok: false, error: "purchaseDate must be a real calendar date (YYYY-MM-DD) and not in the future" };
    const offset = {
      id: uidEnv("off"), tonnes,
      project: String(params.project || "").trim(),
      kind: ["forestry_redd", "afforestation", "direct_air_capture", "biochar", "soil_carbon", "renewable_energy", "methane_capture", "cookstoves"].includes(params.kind) ? params.kind : "forestry_redd",
      registry: ["Verra_VCS", "Gold_Standard", "Climate_Action_Reserve", "American_Carbon_Registry", "Puro_earth"].includes(params.registry) ? params.registry : "Verra_VCS",
      vintage: String(vintage),
      pricePerTonneUsd: Math.max(0, Number(params.pricePerTonneUsd) || 0),
      serialNumber: String(params.serialNumber || "").trim().slice(0, 80),
      checkedByConcord: false,
      provenance: "recorded by you, not checked",
      status: "recorded",
      retiredAt: null,
      purchaseDate,
      recordedAt: new Date().toISOString(),
    };
    ensureEnvBucket(s, "offsets", userId).push(offset);
    saveEnvState();
    return { ok: true, result: { offset, note: RECORD_ONLY_NOTE } };
  });

  registerLensAction("environment", "offsets-retire", (ctx, _a, params = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const id = String(params.id || "");
    const off = ensureEnvBucket(s, "offsets", userId).find(o => o.id === id);
    if (!off) return { ok: false, error: "offset not found" };
    if (off.status === "retired") return { ok: false, error: "offset already retired" };
    const retireDate = params.retireDate ? validPastDate(params.retireDate) : todayStr();
    if (!retireDate) return { ok: false, error: "retireDate must be a real calendar date (YYYY-MM-DD) and not in the future" };
    off.status = "retired";
    off.retiredAt = retireDate;
    off.retirementReason = String(params.reason || "voluntary");
    saveEnvState();
    return { ok: true, result: { offset: off, note: "Retirement recorded by you, not checked. Credits are reported separately and never subtracted from gross emissions." } };
  });

  // ── EPA EJScreen (environmental justice scoring) ───────────
  // EV-F1: EPA removed EJScreen from public access on 2025-02-05 and
  // discontinued the tool — ejscreen.epa.gov no longer serves the
  // REST broker (connections die at the transport, which surfaced to
  // users as the raw "EJScreen unreachable: fetch failed"). There is
  // no successor EPA endpoint; unofficial mirrors are a product call,
  // not a repoint a lookup may silently make. The macro still tries
  // the broker (bounded, so a dead host can't stall the panel) and
  // every failure answers with the named, honest unavailability
  // instead of raw transport text.
  const EJSCREEN_UNAVAILABLE = "EJScreen is unavailable: the EPA discontinued EJScreen in February 2025 and the lookup service no longer exists";

  registerLensAction("environment", "epa-ejscreen", async (_ctx, _a, params = {}) => {
    const lat = Number(params.lat);
    const lng = Number(params.lng);
    const radiusMiles = Math.max(0.5, Math.min(10, Number(params.radiusMiles) || 1));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { ok: false, error: "lat and lng required" };
    try {
      const url = `https://ejscreen.epa.gov/mapper/ejscreenRESTbroker.aspx?namestr=&geometry={"spatialReference":{"wkid":4326},"x":${lng},"y":${lat}}&distance=${radiusMiles}&unit=9035&areatype=&areaid=&f=pjson`;
      const r = await globalThis.fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (!r.ok) return { ok: false, error: EJSCREEN_UNAVAILABLE };
      const data = await r.json();
      return {
        ok: true,
        result: {
          lat, lng, radiusMiles,
          ...data,
          source: "EPA EJScreen REST API (ejscreen.epa.gov)",
        },
      };
    } catch (e) {
      return { ok: false, error: EJSCREEN_UNAVAILABLE };
    }
  });

  // ── NOAA Climate Data API (real Climate Data Online) ────────

  registerLensAction("environment", "noaa-climate-stations", async (_ctx, _a, params = {}) => {
    const apiToken = process.env.NOAA_CDO_TOKEN;
    if (!apiToken) {
      return { ok: false, error: "NOAA_CDO_TOKEN not configured. Register at https://www.ncdc.noaa.gov/cdo-web/token (free)." };
    }
    const lat = Number(params.lat);
    const lng = Number(params.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { ok: false, error: "lat and lng required" };
    const radius = Math.max(0.1, Math.min(5, Number(params.radiusDeg) || 1));
    try {
      const extent = `${lat - radius},${lng - radius},${lat + radius},${lng + radius}`;
      const url = `https://www.ncdc.noaa.gov/cdo-web/api/v2/stations?extent=${extent}&limit=25`;
      const r = await globalThis.fetch(url, { headers: { token: apiToken } });
      if (!r.ok) {
        // Carry CDO's own error text — a bare status cannot tell an
        // invalid token from a bad extent (key-sweep, 2026-12-01).
        let detail = "";
        if (typeof r.text === "function") {
          try {
            const t = (await r.text()).trim().replace(/\s+/g, " ");
            if (t) {
              try {
                const j = JSON.parse(t);
                detail = j?.message || j?.detail || j?.error || "";
              } catch { /* not JSON — fall through to the raw slice */ }
              if (!detail) detail = t.slice(0, 160);
            }
          } catch { /* body unreadable — the status alone is reported */ }
        }
        return { ok: false, error: detail ? `NOAA CDO ${r.status}: ${detail}` : `NOAA CDO ${r.status}` };
      }
      const data = await r.json();
      return {
        ok: true,
        result: {
          stations: (data.results || []).map(s => ({
            id: s.id, name: s.name,
            latitude: s.latitude, longitude: s.longitude,
            elevation: s.elevation,
            mindate: s.mindate, maxdate: s.maxdate,
          })),
          source: "NOAA Climate Data Online v2 (ncdc.noaa.gov)",
        },
      };
    } catch (e) {
      return { ok: false, error: `NOAA CDO unreachable: ${e?.message || "network"}` };
    }
  });

  // ── Dashboard summary ────────────

  /**
   * GHG Protocol Scope 2 asks for two totals. Location-based is the
   * grid's average, which is what every row carries. Market-based
   * takes out the electricity covered by certificates retired for the
   * year; the rest stays at the grid average, because no residual mix
   * is published for the US. Steam and heat are never covered.
   */
  function scope2Totals(yearActivities, retiredRecs) {
    const s2 = yearActivities.filter((a) => a.scope === 2);
    const power = s2.filter((a) => a.unit === "kWh");
    const sum = (list, field) => list.reduce((n, a) => n + (Number(a[field]) || 0), 0);
    const locationTonnes = sum(s2, "co2eTonnes"), kwh = sum(power, "amount");
    const recKwh = sum(retiredRecs, "mwh") * 1000, coveredKwh = Math.min(kwh, recKwh);
    const coveredTonnes = kwh > 0 ? sum(power, "co2eTonnes") * (coveredKwh / kwh) : 0;
    const unusedMwh = round2((recKwh - coveredKwh) / 1000);
    return {
      locationTonnes: round2(locationTonnes),
      marketTonnes: round2(locationTonnes - coveredTonnes),
      electricityKwh: round2(kwh),
      coveredKwh: round2(coveredKwh),
      unusedRecMwh: unusedMwh,
      note: recKwh === 0
        ? "No certificates retired for this year, so both Scope 2 totals are the same."
        : `Market-based counts ${round2(coveredKwh / 1000)} MWh of electricity as covered by certificates you recorded as retired this year. The rest uses the grid average, because no residual mix is published for the US.${unusedMwh > 0 ? ` ${unusedMwh} MWh of certificates are more than the electricity logged, so they change nothing.` : ""}`,
    };
  }

  registerLensAction("environment", "dashboard-summary", (ctx, _a, params = {}) => {
  try {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const activities = counted(ensureEnvBucket(s, "activities", userId));
    const suppliers = ensureEnvBucket(s, "suppliers", userId);
    const targets = ensureEnvBucket(s, "targets", userId);
    const projects = ensureEnvBucket(s, "projects", userId);
    const recs = ensureEnvBucket(s, "recs", userId);
    const offsets = ensureEnvBucket(s, "offsets", userId);
    const currentYear = String(new Date().getFullYear());
    const lastYear = String(new Date().getFullYear() - 1);
    const mmdd = todayStr().slice(5);
    const yearTotal = (year, scope) => activities
      .filter(a => String(a.date || "").slice(0, 4) === year && (scope == null || a.scope === scope))
      .reduce((sum, a) => sum + (Number(a.co2eTonnes) || 0), 0);
    // Like-for-like YoY: Jan 1–today vs Jan 1–same date last year.
    const periodTotal = (year) => activities
      .filter(a => String(a.date || "") >= `${year}-01-01` && String(a.date || "") <= `${year}-${mmdd}`)
      .reduce((sum, a) => sum + (Number(a.co2eTonnes) || 0), 0);
    const ytdTotal = yearTotal(currentYear);
    const priorSamePeriod = periodTotal(lastYear);
    const yoyPct = priorSamePeriod > 0 ? Math.round(((ytdTotal - priorSamePeriod) / priorSamePeriod) * 100 * 10) / 10 : null;
    const totalSupplierEmissions = suppliers.reduce((sum, sup) => sum + (Number(sup.reportedCo2eTonnes) || 0), 0);
    const supplierResponseRate = suppliers.length > 0 ? Math.round((suppliers.filter(x => x.invitationStatus === "responded").length / suppliers.length) * 100) : 0;
    const retiredIn = (list, year) => list.filter(r => r.status === "retired" && String(r.retiredAt || "").slice(0, 4) === year);
    const recsRetiredMwh = retiredIn(recs, currentYear).reduce((sum, r) => sum + r.mwh, 0);
    const creditsRetiredThisYear = retiredIn(offsets, currentYear).reduce((sum, o) => sum + o.tonnes, 0);
    return {
      ok: true,
      result: {
        currentYear,
        // Gross only. There is deliberately no net figure anywhere:
        // credits are reported separately and never subtracted.
        ytdTotalCo2eTonnes: round2(ytdTotal),
        ytdScope1: round2(yearTotal(currentYear, 1)),
        ytdScope2: round2(yearTotal(currentYear, 2)),
        ytdScope3: round2(yearTotal(currentYear, 3)),
        priorSamePeriodTonnes: round2(priorSamePeriod),
        yoyPct,
        yoyPeriod: {
          likeForLike: true,
          current: `${currentYear}-01-01 to ${todayStr()}`,
          prior: `${lastYear}-01-01 to ${lastYear}-${mmdd}`,
        },
        activityCount: activities.length,
        supplierCount: suppliers.length,
        supplierResponseRate,
        supplierReportedTonnes: round2(totalSupplierEmissions),
        activeTargets: targets.filter(t => t.status === "active").length,
        activeProjects: projects.filter(x => x.status === "in_progress" || x.status === "approved").length,
        recsRetiredMwh: round2(recsRetiredMwh),
        scope2: scope2Totals(activities.filter(a => String(a.date || "").slice(0, 4) === currentYear), retiredIn(recs, currentYear)),
        recsNote: "RECs retired this year, recorded by you, not checked.",
        creditsRetiredThisYearTonnes: round2(creditsRetiredThisYear),
        creditsNote: CREDITS_NOTE,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Carbon footprint dashboard — Scope 1/2/3 rollup for charts ──
  // Computes per-scope totals, per-category breakdown, monthly trend and
  // verification rollup from the user's real logged activities.

  registerLensAction("environment", "footprint-breakdown", (ctx, _a, params = {}) => {
  try {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const activities = counted(ensureEnvBucket(s, "activities", userId));
    const year = params.year ? String(params.year) : String(new Date().getFullYear());
    const yearActs = activities.filter(a => String(a.date || "").slice(0, 4) === year);

    const byScope = { 1: 0, 2: 0, 3: 0 };
    const byCategory = {};
    const byMonth = {};
    let selfReviewedTonnes = 0;
    for (const a of yearActs) {
      const t = Number(a.co2eTonnes) || 0;
      if (byScope[a.scope] != null) byScope[a.scope] += t;
      const cat = a.category || (a.factorKey || "uncategorised").split("_")[0];
      byCategory[cat] = (byCategory[cat] || 0) + t;
      const m = String(a.date || "").slice(0, 7) || `${year}-01`;
      if (!byMonth[m]) byMonth[m] = { month: m, scope1: 0, scope2: 0, scope3: 0, total: 0 };
      byMonth[m][`scope${a.scope}`] += t;
      byMonth[m].total += t;
      if (reviewStatusOf(a) === "self_reviewed") selfReviewedTonnes += t;
    }
    const total = byScope[1] + byScope[2] + byScope[3];
    const round = (n) => Math.round(n * 100) / 100;
    return {
      ok: true,
      result: {
        year,
        totalTonnes: round(total),
        byScope: { scope1: round(byScope[1]), scope2: round(byScope[2]), scope3: round(byScope[3]) },
        scopeShare: {
          scope1: total > 0 ? Math.round((byScope[1] / total) * 100) : 0,
          scope2: total > 0 ? Math.round((byScope[2] / total) * 100) : 0,
          scope3: total > 0 ? Math.round((byScope[3] / total) * 100) : 0,
        },
        byCategory: Object.entries(byCategory)
          .map(([category, tonnes]) => ({ category, tonnes: round(tonnes) }))
          .sort((a, b) => b.tonnes - a.tonnes),
        byMonth: Object.values(byMonth)
          .map(m => ({ month: m.month, scope1: round(m.scope1), scope2: round(m.scope2), scope3: round(m.scope3), total: round(m.total) }))
          .sort((a, b) => a.month.localeCompare(b.month)),
        activityCount: yearActs.length,
        selfReviewedTonnes: round(selfReviewedTonnes),
        selfReviewedPct: total > 0 ? Math.round((selfReviewedTonnes / total) * 100) : 0,
        reviewNote: "Self-reviewed by you. Concord does not verify records.",
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Year-over-year emissions trend + target-trajectory overlay ──
  // Returns a per-year actual series alongside the straight-line
  // reduction trajectory implied by the user's active targets.

  registerLensAction("environment", "emissions-trend", (ctx, _a, params = {}) => {
  try {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const activities = counted(ensureEnvBucket(s, "activities", userId));
    const targets = ensureEnvBucket(s, "targets", userId);
    const round = (n) => Math.round(n * 100) / 100;

    const yearTotals = {};
    for (const a of activities) {
      const y = String(a.date || "").slice(0, 4);
      if (!/^\d{4}$/.test(y)) continue;
      yearTotals[y] = (yearTotals[y] || 0) + (Number(a.co2eTonnes) || 0);
    }
    const targetId = params.targetId ? String(params.targetId) : null;
    let target = null;
    if (targetId) target = targets.find(t => t.id === targetId) || null;
    else target = targets.find(t => t.status === "active") || targets[0] || null;

    // build the inclusive year window
    const yearsWithData = Object.keys(yearTotals).map(Number);
    let minYear = yearsWithData.length ? Math.min(...yearsWithData) : new Date().getFullYear();
    let maxYear = yearsWithData.length ? Math.max(...yearsWithData) : new Date().getFullYear();
    if (target) { minYear = Math.min(minYear, target.baseYear); maxYear = Math.max(maxYear, target.targetYear); }

    const series = [];
    for (let y = minYear; y <= maxYear; y++) {
      const key = String(y);
      const actual = yearTotals[key] != null ? round(yearTotals[key]) : null;
      let trajectory = null;
      if (target && y >= target.baseYear && y <= target.targetYear) {
        const span = target.targetYear - target.baseYear || 1;
        const frac = (y - target.baseYear) / span;
        trajectory = round(target.baseCo2eTonnes - (target.baseCo2eTonnes - target.targetCo2eTonnes) * frac);
      }
      series.push({ year: key, actual, trajectory });
    }
    // YoY deltas
    const thisYear = String(new Date().getFullYear());
    const withDelta = series.map((row, i) => {
      const prev = i > 0 ? series[i - 1].actual : null;
      // The current year is year-to-date; comparing it with a full
      // prior year is not like-for-like, so no YoY % is offered.
      const partial = row.year === thisYear;
      const yoyPct = !partial && prev != null && row.actual != null && prev > 0
        ? round(((row.actual - prev) / prev) * 100) : null;
      return { ...row, partialYear: partial, yoyPct, varianceToTrajectory: row.actual != null && row.trajectory != null ? round(row.actual - row.trajectory) : null };
    });
    return {
      ok: true,
      result: {
        series: withDelta,
        target: target ? { id: target.id, name: target.name, baseYear: target.baseYear, targetYear: target.targetYear, baseCo2eTonnes: target.baseCo2eTonnes, targetCo2eTonnes: target.targetCo2eTonnes } : null,
        hasTarget: !!target,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── GHG Protocol / CDP-style inventory report generation ────────
  // Produces a structured, citable inventory report from real logged
  // activities — line items grouped by scope with EPA factor sources.

  registerLensAction("environment", "inventory-report", (ctx, _a, params = {}) => {
  try {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const allActivities = ensureEnvBucket(s, "activities", userId);
    const targets = ensureEnvBucket(s, "targets", userId);
    const offsets = ensureEnvBucket(s, "offsets", userId);
    const recs = ensureEnvBucket(s, "recs", userId);
    const round = round2;
    const year = params.year ? String(params.year) : String(new Date().getFullYear());
    if (!/^\d{4}$/.test(year)) return { ok: false, error: "year must be YYYY" };
    const framework = ["GHG_Protocol", "CDP", "GRI", "CSRD"].includes(params.framework) ? params.framework : "GHG_Protocol";
    const organization = String(params.organization || "").trim() || "Reporting organization";

    const yearAll = allActivities.filter(a => String(a.date || "").slice(0, 4) === year);
    const yearActs = counted(yearAll);
    const corrections = yearAll.filter(a => !isCounted(a)).map(a => ({
      id: a.id, date: a.date, factorKey: a.factorKey, amount: a.amount, unit: a.unit,
      co2eTonnes: a.co2eTonnes, status: a.status, correctedById: a.correctedById || null,
      voidReason: a.voidReason || null,
    }));
    const scopeSection = (scope) => {
      const acts = yearActs.filter(a => a.scope === scope);
      const lineItems = acts.map(a => ({
        id: a.id, date: a.date, label: a.label || null, factorKey: a.factorKey, amount: a.amount, unit: a.unit,
        co2eTonnes: a.co2eTonnes, facility: a.facility || null,
        category: a.category || null, evidenceSource: a.evidenceSource || "user-entered",
        factorSource: a.source, factorEdition: a.factor?.edition || null,
        supersedesId: a.supersedesId || null,
        reviewStatus: reviewStatusOf(a),
      }));
      return {
        scope,
        totalTonnes: round(lineItems.reduce((t, l) => t + (l.co2eTonnes || 0), 0)),
        lineItemCount: lineItems.length,
        lineItems,
      };
    };
    const s1 = scopeSection(1), s2 = scopeSection(2), s3 = scopeSection(3);
    const grossTonnes = round(yearActs.reduce((t, a) => t + (Number(a.co2eTonnes) || 0), 0));
    // Retirements count toward the year they were retired in — and
    // are reported separately, never subtracted from gross.
    const retiredInYear = (list) => list.filter(o => o.status === "retired" && String(o.retiredAt || "").slice(0, 4) === year);
    const retiredOffsets = round(retiredInYear(offsets).reduce((t, o) => t + o.tonnes, 0));
    const selfReviewedCount = yearActs.filter(a => reviewStatusOf(a) === "self_reviewed").length;

    return {
      ok: true,
      result: {
        report: {
          framework,
          organization,
          reportingYear: year,
          generatedAt: new Date().toISOString(),
          methodology: `Amount × emission factor, line by line. Every line keeps the factor it was saved with and names its source. New lines use ${EPA_HUB.edition} and ${EGRID_EDITION}, total output rate. Warming potentials are IPCC AR5 over 100 years, except waste, where EPA's figures use AR4.`,
          ownFactorLines: yearActs.filter(a => a.factor?.own).length,
          boundary: "Operational control (as entered by you; Concord does not audit the boundary)",
          scopes: { scope1: s1, scope2: s2, scope3: s3 },
          corrections,
          summary: {
            grossEmissionsTonnes: grossTonnes,
            scope1Tonnes: s1.totalTonnes,
            scope2Tonnes: s2.totalTonnes,
            scope3Tonnes: s3.totalTonnes,
            retiredOffsetsTonnes: retiredOffsets,
            creditsNote: CREDITS_NOTE,
            recsRetiredMwh: round(retiredInYear(recs).reduce((t, r) => t + r.mwh, 0)),
            scope2: scope2Totals(yearActs, retiredInYear(recs)),
            recsNote: "RECs retired in the reporting year, recorded by you, not checked. Gross emissions use location-based Scope 2; the market-based total is shown beside it.",
            totalLineItems: yearActs.length,
            selfReviewedLineItems: selfReviewedCount,
            selfReviewedPct: yearActs.length > 0 ? Math.round((selfReviewedCount / yearActs.length) * 100) : 0,
            reviewNote: "Self-reviewed by you. Concord does not verify records.",
            activeTargets: targets.filter(t => t.status === "active").map(t => ({ name: t.name, targetYear: t.targetYear, reductionPct: t.reductionPct })),
          },
        },
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // A report as it stood on the day, so later edits never change what was sent.
  const SAVED_REPORT_LIMIT = 30;
  registerLensAction("environment", "inventory-save", (ctx, a, params = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const made = globalThis.__concordLensActions?.get?.("environment.inventory-report")?.(ctx, a, params);
    if (!made?.ok) return made || { ok: false, error: "The report could not be made." };
    const { report } = made.result;
    if (report.summary.totalLineItems === 0) return { ok: false, error: `There is nothing logged in ${report.reportingYear} to save.` };
    const list = ensureEnvBucket(s, "savedReports", envActor(ctx));
    if (list.length >= SAVED_REPORT_LIMIT) return { ok: false, error: `You can keep ${SAVED_REPORT_LIMIT} saved reports. Delete one first.` };
    const saved = { id: uidEnv("rep"), savedAt: new Date().toISOString(), note: String(params.note || "").trim().slice(0, 300), report: structuredClone(report) };
    list.push(saved);
    saveEnvState();
    return { ok: true, result: { saved } };
  });
  // params: { id? }. Without an id, one line per saved report.
  registerLensAction("environment", "inventory-saved", (ctx, _a, params = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = s.savedReports?.get?.(envActor(ctx)) || [];
    if (params.id) {
      const saved = list.find((r) => r.id === String(params.id));
      return saved ? { ok: true, result: { saved } } : { ok: false, error: "That saved report is not one of yours." };
    }
    return { ok: true, result: { reports: [...list].reverse().map(({ report, ...r }) => ({ ...r, year: report.reportingYear, framework: report.framework, organization: report.organization, grossTonnes: report.summary.grossEmissionsTonnes, lines: report.summary.totalLineItems })) } };
  });
  registerLensAction("environment", "inventory-saved-delete", (ctx, _a, params = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = s.savedReports?.get?.(envActor(ctx)) || [], at = list.findIndex((r) => r.id === String(params.id || ""));
    if (at < 0) return { ok: false, error: "That saved report is not one of yours." };
    list.splice(at, 1);
    saveEnvState();
    return { ok: true, result: { id: params.id, deleted: true } };
  });

  // Rows keep the factor they were saved with. This says which ones
  // would come out differently today; updating logs a correction for
  // each, so the old figure stays on the record.
  function staleRows(s, userId, year) {
    return counted(s.activities?.get?.(userId) || []).flatMap((a) => {
      if (year && String(a.date || "").slice(0, 4) !== year) return [];
      const now = resolveFactor(s, userId, a.factorKey);
      const was = Number(a.factor?.co2ePerUnit ?? (a.amount > 0 ? a.co2eTonnes * 1000 / a.amount : NaN));
      if (!now || now.own || !Number.isFinite(was) || Math.abs(now.co2e - was) / now.co2e < 0.001) return [];
      return [{ id: a.id, date: a.date, label: a.label || now.label, amount: a.amount, unit: a.unit, wasFactor: was, nowFactor: now.co2e, wasTonnes: a.co2eTonnes, nowTonnes: round5(a.amount * now.co2e / 1000), edition: now.edition }];
    });
  }
  registerLensAction("environment", "factor-updates", (ctx, _a, params = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const rows = staleRows(s, envActor(ctx), params.year ? String(params.year) : null);
    const sum = (field) => round2(rows.reduce((n, r) => n + (Number(r[field]) || 0), 0));
    return { ok: true, result: { rows, wasTonnes: sum("wasTonnes"), nowTonnes: sum("nowTonnes") } };
  });
  registerLensAction("environment", "factor-updates-apply", (ctx, a, params = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const correct = globalThis.__concordLensActions?.get?.("environment.activities-correct");
    if (typeof correct !== "function") return { ok: false, error: "Corrections are not available right now." };
    const wanted = Array.isArray(params.ids) ? new Set(params.ids.map(String)) : null;
    const rows = staleRows(s, envActor(ctx), params.year ? String(params.year) : null).filter((r) => !wanted || wanted.has(r.id));
    if (rows.length === 0) return { ok: false, error: "Every record already uses the current factor." };
    const failed = rows.flatMap((r) => { const done = correct(ctx, a, { id: r.id, reason: `Updated to ${r.edition}` }); return done.ok ? [] : [{ id: r.id, error: done.error }]; });
    return { ok: true, result: { updated: rows.length - failed.length, failed } };
  });

  // ── Activity data import — bulk-parse rows from utility bills /
  // spreadsheets. Each row references a real EPA factor key; rows that
  // fail validation are reported, not silently dropped.

  registerLensAction("environment", "activities-import", (ctx, _a, params = {}) => {
  try {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const rows = Array.isArray(params.rows) ? params.rows : [];
    if (rows.length === 0) return { ok: false, error: "rows array required" };
    if (rows.length > 1000) return { ok: false, error: "max 1000 rows per import" };
    const imported = [];
    const errors = [];
    const list = ensureEnvBucket(s, "activities", userId);
    const rowId = (a) => [a.factorKey, a.amount, a.date, a.label, a.facility].join("|");
    const before = new Set(list.filter(isCounted).map(rowId));
    rows.forEach((row, i) => {
      const { records, error } = recordsFrom(s, userId, row && typeof row === "object" ? row : {});
      if (error) { errors.push({ row: i + 1, error }); return; }
      // The same file twice must not double an inventory.
      if (!params.allowDuplicates && records.every((r) => before.has(rowId(r)))) {
        errors.push({ row: i + 1, error: "already in your inventory", duplicate: true }); return;
      }
      for (const record of records) {
        record.importBatch = String(params.batchLabel || `import-${todayStr()}`).slice(0, 120);
        list.push(record);
        imported.push(normalizeActivity(record));
      }
    });
    if (imported.length > 0) saveEnvState();
    return {
      ok: true,
      result: {
        importedCount: imported.length,
        errorCount: errors.length,
        rowsReceived: rows.length,
        imported,
        errors,
        totalTonnesImported: Math.round(imported.reduce((t, a) => t + a.co2eTonnes, 0) * 100) / 100,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Reduction-scenario modeling — project the effect of one or more
  // reduction projects on the current emissions total over a horizon.

  registerLensAction("environment", "scenario-model", (ctx, _a, params = {}) => {
  try {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const activities = counted(ensureEnvBucket(s, "activities", userId));
    const projects = ensureEnvBucket(s, "projects", userId);
    const round = (n) => Math.round(n * 100) / 100;

    const baseYear = Number(params.baseYear) || new Date().getFullYear();
    const horizonYears = Math.max(1, Math.min(40, Number(params.horizonYears) || 10));
    const annualGrowthPct = Math.max(-50, Math.min(50, Number(params.annualGrowthPct) || 0));

    const baselineTonnes = Number.isFinite(Number(params.baselineTonnes)) && Number(params.baselineTonnes) > 0
      ? Number(params.baselineTonnes)
      : activities
          .filter(a => String(a.date || "").slice(0, 4) === String(baseYear))
          .reduce((t, a) => t + (Number(a.co2eTonnes) || 0), 0);

    // resolve selected projects (by id) or use ad-hoc reductions supplied inline
    let selected = [];
    if (Array.isArray(params.projectIds) && params.projectIds.length > 0) {
      selected = params.projectIds
        .map(id => projects.find(p => p.id === id))
        .filter(Boolean)
        .map(p => ({
          name: p.name,
          annualReductionTonnes: Number(p.expectedReductionTonnesPerYear) || 0,
          startYear: p.startDate ? Number(String(p.startDate).slice(0, 4)) || baseYear : baseYear,
        }));
    }
    if (Array.isArray(params.reductions)) {
      for (const r of params.reductions) {
        selected.push({
          name: String(r.name || "ad-hoc reduction"),
          annualReductionTonnes: Math.max(0, Number(r.annualReductionTonnes) || 0),
          startYear: Number(r.startYear) || baseYear,
        });
      }
    }

    const projection = [];
    for (let i = 0; i <= horizonYears; i++) {
      const year = baseYear + i;
      const businessAsUsual = baselineTonnes * Math.pow(1 + annualGrowthPct / 100, i);
      let cumulativeReduction = 0;
      for (const p of selected) {
        if (year >= p.startYear) cumulativeReduction += p.annualReductionTonnes;
      }
      const withProjects = Math.max(0, businessAsUsual - cumulativeReduction);
      projection.push({
        year: String(year),
        businessAsUsual: round(businessAsUsual),
        withProjects: round(withProjects),
        reductionTonnes: round(Math.min(businessAsUsual, cumulativeReduction)),
      });
    }
    const finalRow = projection[projection.length - 1];
    return {
      ok: true,
      result: {
        baselineTonnes: round(baselineTonnes),
        baseYear,
        horizonYears,
        annualGrowthPct,
        scenarioProjects: selected,
        projection,
        finalYearBusinessAsUsual: finalRow.businessAsUsual,
        finalYearWithProjects: finalRow.withProjects,
        totalAvoidedTonnes: round(projection.reduce((t, r) => t + r.reductionTonnes, 0)),
        finalYearReductionPct: finalRow.businessAsUsual > 0
          ? round(((finalRow.businessAsUsual - finalRow.withProjects) / finalRow.businessAsUsual) * 100)
          : 0,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Audit trail / verification status per activity entry ────────

  // Self-review: you mark your own record reviewed. Legacy status
  // words from the old desk ("verified"/"unverified") are accepted as
  // input aliases and land as self_reviewed/not_reviewed — Concord
  // does not verify records, so "verified" is never stored or shown.
  registerLensAction("environment", "activity-set-verification", (ctx, _a, params = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const id = String(params.id || "");
    const alias = { verified: "self_reviewed", unverified: "not_reviewed" };
    const status = alias[String(params.status || "")] || String(params.status || "");
    if (!["not_reviewed", "in_review", "self_reviewed", "rejected"].includes(status)) {
      return { ok: false, error: "status must be not_reviewed|in_review|self_reviewed|rejected (self-review only; Concord does not verify records)" };
    }
    const list = ensureEnvBucket(s, "activities", userId);
    const activity = list.find(a => a.id === id);
    if (!activity) return { ok: false, error: "activity not found" };
    const prior = reviewStatusOf(activity);
    activity.reviewStatus = status;
    delete activity.verificationStatus;
    activity.reviewedBy = String(params.verifier || params.reviewedBy || "you");
    activity.reviewNote = String(params.note || "");
    activity.reviewedAt = new Date().toISOString();
    if (!Array.isArray(activity.auditTrail)) activity.auditTrail = [];
    activity.auditTrail.push({
      at: activity.reviewedAt,
      action: "review_change",
      from: prior,
      to: status,
      note: activity.reviewNote || null,
    });
    saveEnvState();
    return { ok: true, result: { activity: normalizeActivity(activity), note: "Self-reviewed by you. Concord does not verify records." } };
  });

  registerLensAction("environment", "audit-trail", (ctx, _a, params = {}) => {
  try {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const activities = ensureEnvBucket(s, "activities", userId);
    const offsets = ensureEnvBucket(s, "offsets", userId);
    const recs = ensureEnvBucket(s, "recs", userId);
    const id = params.id ? String(params.id) : null;
    let scoped = activities;
    if (id) {
      scoped = activities.filter(a => a.id === id);
      if (scoped.length === 0) return { ok: false, error: "activity not found" };
    }
    const events = [];
    for (const a of scoped) {
      events.push({
        at: a.loggedAt, activityId: a.id,
        action: a.supersedesId ? "correction_logged" : "logged",
        from: null, to: a.status || "active",
        detail: `${a.label || a.factorKey} · ${a.amount} ${a.unit} · ${a.co2eTonnes} t · ${a.date}`,
        note: a.correctionReason || (a.importBatch ? `import batch: ${a.importBatch}` : null),
      });
      for (const e of a.auditTrail || []) {
        if (e.action === "correction_logged") continue; // already the logged event above
        events.push({
          at: e.at, activityId: a.id, action: e.action,
          from: e.from === "verified" ? "self_reviewed" : e.from === "unverified" ? "not_reviewed" : e.from,
          to: e.to === "verified" ? "self_reviewed" : e.to === "unverified" ? "not_reviewed" : e.to,
          detail: `${a.label || a.factorKey} · ${a.co2eTonnes} t`,
          note: e.note || null,
        });
      }
    }
    if (!id) {
      for (const o of offsets) {
        events.push({ at: o.recordedAt || o.purchasedAt, activityId: null, action: "credit_recorded", from: null, to: o.status, detail: `Offset credit ${o.tonnes} t · ${o.registry.replace(/_/g, " ")} · serial ${o.serialNumber || "(none recorded)"} · recorded by you, not checked`, note: null });
        if (o.status === "retired") events.push({ at: o.retiredAt, activityId: null, action: "credit_retired", from: "recorded", to: "retired", detail: `Offset credit ${o.tonnes} t retired ${o.retiredAt} · reported separately, never subtracted`, note: o.retirementReason || null });
      }
      for (const r of recs) {
        events.push({ at: r.recordedAt || r.purchasedAt, activityId: null, action: "rec_recorded", from: null, to: r.status, detail: `REC ${r.mwh} MWh · ${r.registry} · recorded by you, not checked`, note: null });
        if (r.status === "retired") events.push({ at: r.retiredAt, activityId: null, action: "rec_retired", from: "recorded", to: "retired", detail: `REC ${r.mwh} MWh retired ${r.retiredAt}`, note: r.retirementReason || null });
      }
    }
    events.sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));
    const statusRollup = { not_reviewed: 0, in_review: 0, self_reviewed: 0, rejected: 0 };
    for (const a of counted(activities)) {
      const st = reviewStatusOf(a);
      if (statusRollup[st] != null) statusRollup[st]++;
    }
    return {
      ok: true,
      result: {
        events,
        eventCount: events.length,
        statusRollup,
        totalActivities: activities.length,
        countedActivities: counted(activities).length,
        note: "Every change kept. Corrections leave a drill mark; originals are never deleted. Review is self-review — Concord does not verify records.",
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("environment", "feed", async (ctx, _a, params = {}) => {
    const STATE = globalThis._concordSTATE; if (!STATE) return { ok: false, error: "STATE unavailable" };
    if (!STATE.environmentLens) STATE.environmentLens = {};
    if (!(STATE.environmentLens.feedSeen instanceof Set)) STATE.environmentLens.feedSeen = new Set();
    const seen = STATE.environmentLens.feedSeen;
    const limit = Math.max(1, Math.min(20, Math.round(Number(params.limit) || 10)));
    try {
      const r = await fetch("https://api.weather.gov/alerts/active?severity=Severe,Extreme&status=actual&message_type=alert", { headers: nwsHeaders() });
      if (!r.ok) {
        // NWS answers problem+json ({ title, detail }) — surface its
        // detail, not just the status (key-sweep, 2026-12-01).
        let detail = "";
        if (typeof r.text === "function") {
          try {
            const t = (await r.text()).trim().replace(/\s+/g, " ");
            if (t) {
              try {
                const j = JSON.parse(t);
                detail = j?.detail || j?.title || j?.message || "";
              } catch { /* not JSON — fall through to the raw slice */ }
              if (!detail) detail = t.slice(0, 160);
            }
          } catch { /* body unreadable — the status alone is reported */ }
        }
        return { ok: false, error: detail ? `nws ${r.status}: ${detail}` : `nws ${r.status}` };
      }
      const data = await r.json();
      const feats = (data.features || []).slice(0, limit);
      let ingested = 0, skipped = 0; const dtuIds = [];
      for (const f of feats) {
        const p = f.properties || {};
        const id = p.id || f.id;
        if (seen.has(id)) { skipped++; continue; }
        const title = `${p.event || "Hazard alert"} - ${String(p.areaDesc || "").slice(0, 80)}`;
        const res = await ctx.macro.run("dtu", "create", {
          title,
          creti: `${p.event || "Hazard"}\nSeverity: ${p.severity || "?"}\nArea: ${p.areaDesc || "?"}\nEffective: ${p.effective || "?"} - Expires: ${p.expires || "?"}\n\n${String(p.headline || p.description || "").slice(0, 600)}`,
          tags: ["environment", "feed", "hazard-alert", "nws"],
          source: "nws-alerts-feed",
          visibility: "public", visibilityScope: "global", // public external feed (lib/public-feed-sources.js)
          meta: { alertId: id, event: p.event, severity: p.severity, areaDesc: p.areaDesc },
        });
        if (res?.ok && res.dtu) { ingested++; dtuIds.push(res.dtu.id); seen.add(id); }
      }
      if (typeof globalThis._concordSaveStateDebounced === "function") { try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* */ } }
      return { ok: true, result: { ingested, skipped, source: "nws-severe-alerts", dtuIds } };
    } catch (e) { return { ok: false, error: `nws unreachable: ${e instanceof Error ? e.message : String(e)}` }; }
  });
};
