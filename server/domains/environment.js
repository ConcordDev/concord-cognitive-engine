// server/domains/environment.js
//
// Pure-compute environmental helpers (population trend, compliance,
// trail condition, diversion rate) plus real EPA Envirofacts,
// USGS Water Services, and Open-Meteo air quality (no key).

import { guardAnonWrites } from "../lib/lens-authz.js";
import { loadAirQuality, nwsHeaders } from "../lib/keyless-atmosphere.js";

const EPA_ENVIROFACTS = "https://data.epa.gov/dmapservice";
const USGS_WATER = "https://waterservices.usgs.gov/nwis";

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
  const FACTOR_LABELS = {"natural_gas_therm": "Natural gas (therms)", "natural_gas_mmbtu": "Natural gas (mmBtu)", "diesel_gallon": "Diesel fuel", "gasoline_gallon": "Gasoline", "propane_gallon": "Propane", "fuel_oil_2_gallon": "Fuel oil No. 2", "coal_short_ton": "Coal", "refrigerant_r410a_kg": "Refrigerant R-410A (leaked)", "refrigerant_r134a_kg": "Refrigerant R-134a (leaked)", "steam_lb": "Purchased steam", "air_travel_short_haul_passenger_mile": "Flights — short haul", "air_travel_medium_haul_passenger_mile": "Flights — medium haul", "air_travel_long_haul_passenger_mile": "Flights — long haul", "rail_passenger_mile": "Rail travel", "bus_passenger_mile": "Bus travel", "taxi_passenger_mile": "Taxi / rideshare", "hotel_room_night": "Hotel nights", "freight_truck_ton_mile": "Freight — truck", "freight_rail_ton_mile": "Freight — rail", "freight_air_ton_mile": "Freight — air", "freight_sea_ton_mile": "Freight — sea"};
  function factorLabel(key, f) {
    if (f.label) return f.label;
    if (FACTOR_LABELS[key]) return FACTOR_LABELS[key];
    return key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  }
  function factorEdition(f) {
    if (/eGRID2022/.test(f.source)) return "EPA eGRID2022 (2022 data, released 2024-01-30)";
    if (/EFH 2024/.test(f.source)) return "EPA GHG Emission Factors Hub 2024";
    return "Edition not recorded in factor data";
  }
  function enrichFactor(key, f) {
    return { key, ...f, label: factorLabel(key, f), edition: factorEdition(f) };
  }

  /**
   * EPA emission factors — published in the annual EPA GHG Emission
   * Factors Hub (https://www.epa.gov/climateleadership/ghg-emission-
   * factors-hub). These are physical/regulatory constants (kg CO2e
   * per unit) with documented EPA citations, not seed data.
   *
   * EPA GHG Emission Factors Hub 2024 for combustion/travel; Scope 2
   * electricity from eGRID2022 (2022 data, released 2024-01-30) Table 1
   * total-output CO2e rates, converted lb/MWh → kg/kWh. Subregion
   * factors cover only that subregion (NYUP = Upstate NY, not NYC or
   * Long Island, whose rates are far higher) — pick the subregion the
   * site actually sits in. Retrieval/edition is stated per factor;
   * Concord does not re-fetch these at runtime.
   */
  const EMISSION_FACTORS = {
    // ── Scope 1 (direct combustion) — kg CO2e per unit ────────
    natural_gas_therm: { co2e: 5.302, unit: "therm", scope: 1, source: "EPA GHG EFH 2024 Table 1" },
    natural_gas_mmbtu: { co2e: 53.06, unit: "mmBtu", scope: 1, source: "EPA GHG EFH 2024 Table 1" },
    diesel_gallon: { co2e: 10.21, unit: "gallon", scope: 1, source: "EPA GHG EFH 2024 Table 2" },
    gasoline_gallon: { co2e: 8.78, unit: "gallon", scope: 1, source: "EPA GHG EFH 2024 Table 2" },
    propane_gallon: { co2e: 5.72, unit: "gallon", scope: 1, source: "EPA GHG EFH 2024 Table 2" },
    fuel_oil_2_gallon: { co2e: 10.21, unit: "gallon", scope: 1, source: "EPA GHG EFH 2024 Table 2" },
    coal_short_ton: { co2e: 2086.0, unit: "short ton", scope: 1, source: "EPA GHG EFH 2024 Table 1" },
    // Refrigerants — high-GWP, multiplied by GWP100 per IPCC AR5
    refrigerant_r410a_kg: { co2e: 2088, unit: "kg", scope: 1, source: "EPA GHG EFH 2024 Table 5; AR5 GWP" },
    refrigerant_r134a_kg: { co2e: 1430, unit: "kg", scope: 1, source: "EPA GHG EFH 2024 Table 5; AR5 GWP" },
    // ── Scope 2 (purchased electricity) — eGRID 2022 US average ──
    electricity_kwh_us_avg: { co2e: 0.375, unit: "kWh", scope: 2, label: "Electricity — US national average grid", source: "EPA eGRID2022 Table 1, U.S. total output CO2e 827.5 lb/MWh = 0.375 kg/kWh" },
    electricity_kwh_california: { co2e: 0.227, unit: "kWh", scope: 2, label: "Electricity — California grid (CAMX)", source: "EPA eGRID2022 Table 1, CAMX total output CO2e 499.3 lb/MWh = 0.227 kg/kWh" },
    electricity_kwh_texas: { co2e: 0.351, unit: "kWh", scope: 2, label: "Electricity — Texas grid (ERCT/ERCOT)", source: "EPA eGRID2022 Table 1, ERCT total output CO2e 774.3 lb/MWh = 0.351 kg/kWh" },
    electricity_kwh_new_york: { co2e: 0.125, unit: "kWh", scope: 2, label: "Electricity — Upstate NY grid (NYUP only, not NYC/Long Island)", source: "EPA eGRID2022 Table 1, NYUP (NPCC Upstate NY) total output CO2e 275.4 lb/MWh = 0.125 kg/kWh" },
    steam_lb: { co2e: 0.0851, unit: "lb steam", scope: 2, source: "EPA GHG EFH 2024 Table 7" },
    // ── Scope 3 — business travel / commuting / purchased goods ──
    air_travel_short_haul_passenger_mile: { co2e: 0.207, unit: "passenger-mile", scope: 3, source: "EPA GHG EFH 2024 Table 8" },
    air_travel_medium_haul_passenger_mile: { co2e: 0.129, unit: "passenger-mile", scope: 3, source: "EPA GHG EFH 2024 Table 8" },
    air_travel_long_haul_passenger_mile: { co2e: 0.163, unit: "passenger-mile", scope: 3, source: "EPA GHG EFH 2024 Table 8" },
    rail_passenger_mile: { co2e: 0.0855, unit: "passenger-mile", scope: 3, source: "EPA GHG EFH 2024 Table 9" },
    bus_passenger_mile: { co2e: 0.0717, unit: "passenger-mile", scope: 3, source: "EPA GHG EFH 2024 Table 9" },
    taxi_passenger_mile: { co2e: 0.366, unit: "passenger-mile", scope: 3, source: "EPA GHG EFH 2024 Table 9" },
    hotel_room_night: { co2e: 31.1, unit: "room-night", scope: 3, source: "EPA GHG EFH 2024 Table 10" },
    // Freight (Scope 3 cat 4 + 9 upstream + downstream transportation)
    freight_truck_ton_mile: { co2e: 0.161, unit: "ton-mile", scope: 3, source: "EPA GHG EFH 2024 Table 9" },
    freight_rail_ton_mile: { co2e: 0.0263, unit: "ton-mile", scope: 3, source: "EPA GHG EFH 2024 Table 9" },
    freight_air_ton_mile: { co2e: 1.336, unit: "ton-mile", scope: 3, source: "EPA GHG EFH 2024 Table 9" },
    freight_sea_ton_mile: { co2e: 0.0152, unit: "ton-mile", scope: 3, source: "EPA GHG EFH 2024 Table 9" },
  };

  registerLensAction("environment", "emission-factors-list", (_ctx, _a, _p = {}) => {
    const factors = Object.entries(EMISSION_FACTORS).map(([key, f]) => enrichFactor(key, f));
    return {
      ok: true,
      result: {
        factors,
        source: "EPA Greenhouse Gas Emission Factors Hub 2024 + eGRID2022 (2022 data) + IPCC AR5 GWP",
        provenance: "Factors are constants compiled into Concord with the edition stated per factor. Concord does not re-fetch them at runtime, so there is no retrieval date to show.",
        scopes: { scope1: factors.filter(f => f.scope === 1).length, scope2: factors.filter(f => f.scope === 2).length, scope3: factors.filter(f => f.scope === 3).length },
      },
    };
  });

  registerLensAction("environment", "emission-factors-lookup", (_ctx, _a, params = {}) => {
    const key = String(params.key || "");
    const factor = EMISSION_FACTORS[key];
    if (!factor) return { ok: false, error: `unknown factor key '${key}'. Use environment.emission-factors-list to see all ${Object.keys(EMISSION_FACTORS).length} available.` };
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
    const all = ensureEnvBucket(s, "activities", userId);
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

  function buildActivity(params, factorKey, amount, date) {
    const factor = EMISSION_FACTORS[factorKey];
    const co2eKg = amount * factor.co2e;
    return {
      id: uidEnv("act"), factorKey, amount, unit: factor.unit, scope: factor.scope,
      label: String(params.label || "").trim().slice(0, 160) || factorLabel(factorKey, factor),
      co2eKg: round2(co2eKg),
      co2eTonnes: round2(co2eKg / 1000),
      date,
      facility: String(params.facility || ""),
      supplierId: params.supplierId ? String(params.supplierId) : null,
      category: String(params.category || ""),
      notes: String(params.notes || ""),
      // Where the amount came from, as chosen by the user (Meter /
      // Invoice / Factor library / user-entered). Never assumed.
      evidenceSource: String(params.evidenceSource || "user-entered").slice(0, 60),
      factor: { co2ePerUnit: factor.co2e, unit: factor.unit, source: factor.source, edition: factorEdition(factor) },
      source: factor.source,
      status: "active",
      reviewStatus: "not_reviewed",
      loggedAt: new Date().toISOString(),
    };
  }

  registerLensAction("environment", "activities-log", (ctx, _a, params = {}) => {
    const s = ensureEnvState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = envActor(ctx);
    const factorKey = String(params.factorKey || "");
    const amount = Number(params.amount);
    if (!EMISSION_FACTORS[factorKey]) return { ok: false, error: `unknown factor key '${factorKey}'` };
    if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "amount must be > 0" };
    const date = validPastDate(params.date || todayStr());
    if (!date) return { ok: false, error: "date must be a real calendar date (YYYY-MM-DD) and not in the future" };
    const activity = buildActivity(params, factorKey, amount, date);
    ensureEnvBucket(s, "activities", userId).push(activity);
    saveEnvState();
    return { ok: true, result: { activity: normalizeActivity(activity) } };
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
    if (!EMISSION_FACTORS[factorKey]) return { ok: false, error: `unknown factor key '${factorKey}'` };
    if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "amount must be > 0" };
    const date = validPastDate(params.date || original.date);
    if (!date) return { ok: false, error: "date must be a real calendar date (YYYY-MM-DD) and not in the future" };
    const correction = buildActivity(
      { ...original, ...params, label: params.label || original.label, evidenceSource: params.evidenceSource || original.evidenceSource },
      factorKey, amount, date,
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
  // reported alongside Scope 2; no market-based Scope 2 total is
  // computed from them (that would need contractual-instrument data
  // Concord does not hold), so none is claimed.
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
    return { ok: true, result: { rec, note: "Retirement recorded by you, not checked. RECs are reported separately; no market-based Scope 2 total is computed from them." } };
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

  // ── Dashboard summary (ClimateShell data source) ────────────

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
        recsNote: "RECs retired this year, recorded by you. No market-based Scope 2 total is computed from them.",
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
    const grossTonnes = round(s1.totalTonnes + s2.totalTonnes + s3.totalTonnes);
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
          methodology: "Activity × emission factor per line item. Factors: EPA GHG Emission Factors Hub 2024; Scope 2 electricity EPA eGRID2022 Table 1 total-output CO2e (subregion stated per line); IPCC AR5 GWP100 for refrigerants. Each line item carries its factor source and edition.",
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
            recsNote: "RECs retired in the reporting year, recorded by you, not checked. No market-based Scope 2 total is computed from them; Scope 2 above is location-based (grid factor).",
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
    rows.forEach((row, i) => {
      const factorKey = String(row.factorKey || "");
      const amount = Number(row.amount);
      const factor = EMISSION_FACTORS[factorKey];
      if (!factor) { errors.push({ row: i + 1, error: `unknown factor key '${factorKey}'` }); return; }
      if (!Number.isFinite(amount) || amount <= 0) { errors.push({ row: i + 1, error: "amount must be > 0" }); return; }
      const date = validPastDate(row.date || todayStr());
      if (!date) { errors.push({ row: i + 1, error: "date must be a real calendar date (YYYY-MM-DD) and not in the future" }); return; }
      const activity = buildActivity(row, factorKey, amount, date);
      activity.importBatch = String(params.batchLabel || `import-${todayStr()}`);
      ensureEnvBucket(s, "activities", userId).push(activity);
      imported.push(normalizeActivity(activity));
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
