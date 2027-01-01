// server/domains/ocean.js
//
// Pure-compute ocean helpers (wave analysis, salinity profile,
// marine ecosystem, approximate tidal sin curve) plus real NOAA
// Tides & Currents API for water-level / tide prediction / met
// observations at thousands of NOAA stations. Free, no API key.
//
// Plus live marine data: Open-Meteo Marine forecast, NOAA NDBC
// real-time buoy observations, surf-spot condition scoring, tide
// alerts/reminders, sea-surface-temperature lookup, and session
// logbook export (GPX / CSV).

import { guardAnonWrites } from "../lib/lens-authz.js";
import { registerLensExportProvider } from "../lib/lens-export.js";
import { cachedFetchJson } from "../lib/external-fetch.js";
import { fetchPublicUrl } from "../lib/public-fetch.js";
import { nwsHeaders } from "../lib/keyless-atmosphere.js";
import { openMeteoJson } from "../lib/weather-feed-sources.js";

const NOAA_TIDES_BASE = "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter";
const NOAA_MDAPI_BASE = "https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi";
const NDBC_REALTIME = "https://www.ndbc.noaa.gov/data/realtime2";

import { needNums, optNum, notComputed } from "../lib/lens-inputs.js";
import { waveEnergyDensity } from "../lib/ocean-wave-energy.js";

export default function registerOceanActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  // Coordinates: a finite number or numeric text only. Empty text,
  // null, booleans and containers refuse — Number("") === 0 must never
  // invent a Gulf-of-Guinea location (AUDIT-20 P2-2). Explicit 0 is real.
  const strictCoord = (v, min, max) => {
    const n = typeof v === "number" ? v
      : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
    return Number.isFinite(n) && n >= min && n <= max ? n : null;
  };
  const waveAnalysisSync = (ctx, artifact, params = {}) => { const data = { ...(artifact?.data || {}), ...(params || {}) }; const _req = needNums(data, ["waveHeightMeters>0", "wavePeriodSeconds>0"]); if (_req.missing.length) return notComputed(_req.missing, "Wave analysis needs significant wave height (m) and period (s). For live values use ocean.marine-forecast (Open-Meteo Marine)."); const height = _req.values.waveHeightMeters; const period = _req.values.wavePeriodSeconds; const windSpeed = optNum(data.windSpeedKnots); const wavelength = 1.56 * period * period; const deepWaterSpeed = 1.56 * period; const energy = waveEnergyDensity(height); const beaufort = windSpeed === null || windSpeed < 0 ? null : windSpeed < 1 ? 0 : windSpeed < 4 ? 1 : windSpeed < 7 ? 2 : windSpeed < 11 ? 3 : windSpeed < 17 ? 4 : windSpeed < 22 ? 5 : windSpeed < 28 ? 6 : windSpeed < 34 ? 7 : windSpeed < 41 ? 8 : windSpeed < 48 ? 9 : windSpeed < 56 ? 10 : windSpeed < 64 ? 11 : 12; return { ok: true, result: { significantWaveHeight: `${height}m`, period: `${period}s`, wavelength: `${Math.round(wavelength)}m`, speed: `${Math.round(deepWaterSpeed*10)/10} m/s`, energyDensity: `${Math.round(energy)} J/m²`, beaufortScale: beaufort, seaState: height < 0.5 ? "calm" : height < 1.25 ? "slight" : height < 2.5 ? "moderate" : height < 4 ? "rough" : "very-rough", navigationAdvisory: height > 3 ? "Small craft advisory" : "Below 3 m. Check the marine forecast before going out" } }; };
  // With lat/lon and no explicit height/period, take the current-hour
  // significant wave height + period from Open-Meteo Marine (keyless).
  registerLensAction("ocean", "waveAnalysis", (ctx, artifact, params = {}) => {
    const d = { ...(artifact?.data || {}), ...(params || {}) };
    const lat = strictCoord(d.lat, -90, 90), lon = strictCoord(d.lon, -180, 180);
    const have = needNums(d, ["waveHeightMeters>0", "wavePeriodSeconds>0"]);
    if (!have.missing.length || lat === null || lon === null) return waveAnalysisSync(ctx, artifact, params);
    return (async () => {
      try {
        const data = await openMeteoJson({ kind: "marine", lat, lon, params: { current: "wave_height,wave_period", timezone: "GMT" } });
        const c = data?.current || {};
        const filled = { ...d };
        if (have.missing.includes("waveHeightMeters") && Number.isFinite(c.wave_height)) filled.waveHeightMeters = c.wave_height;
        if (have.missing.includes("wavePeriodSeconds") && Number.isFinite(c.wave_period)) filled.wavePeriodSeconds = c.wave_period;
        const r = waveAnalysisSync(ctx, { ...artifact, data: filled }, params);
        if (r.result?.status === "NOT_COMPUTED") return r;
        return { ...r, result: { ...r.result, provenance: { source: "Open-Meteo Marine API", url: "https://open-meteo.com/", observed: c.time || null, lat, lon } } };
      } catch (e) {
        return notComputed(have.missing, `Open-Meteo Marine unavailable: ${e instanceof Error ? e.message : String(e)}`, { source: "open-meteo-marine" });
      }
    })();
  });
  // tidalPrediction used to return a lunar-phase sine guess ("nextHigh: ~6 hours")
  // that was not a tide prediction. It now delegates to the real NOAA CO-OPS
  // harmonic predictions (noaa-tide-prediction below) and returns NOT_COMPUTED
  // when no station is given or NOAA is unreachable.
  registerLensAction("ocean", "tidalPrediction", async (ctx, artifact, params = {}) => { const data = artifact?.data || {}; const stationId = String(params.stationId || data.stationId || "").trim(); if (!stationId) return notComputed(["stationId"], "Tide prediction needs a NOAA CO-OPS station ID (e.g. 9414290 = San Francisco). Find one at tidesandcurrents.noaa.gov."); const r = await noaaTidePrediction(ctx, artifact, { ...params, stationId, beginDate: params.beginDate || data.beginDate, endDate: params.endDate || data.endDate, units: params.units || data.units }); if (!r.ok) return notComputed([], r.error, { stationId, source: "noaa-tides-and-currents" }); const preds = r.result.predictions || []; const now = Date.now(); const ts = (t) => Date.parse(String(t).replace(" ", "T") + "Z"); const next = (type) => preds.find((x) => x.type === type && ts(x.time) >= now) || null; return { ok: true, result: { ...r.result, location: data.location || stationId, nextHigh: next("high"), nextLow: next("low"), provenance: { source: "NOAA CO-OPS Tides & Currents predictions API", url: NOAA_TIDES_BASE, product: "predictions", datum: "MLLW", timeZone: "GMT" } } }; });
  registerLensAction("ocean", "salinityProfile", (ctx, artifact, params = {}) => {
    const raw = Array.isArray(params?.readings) ? params.readings : (artifact?.data?.readings || []);
    const num = (v) => {
      if (typeof v === "number") return Number.isFinite(v) ? v : null;
      if (typeof v === "string" && v.trim() !== "") { const n = Number(v); return Number.isFinite(n) ? n : null; }
      return null;
    };
    // Plausible ocean band (AUDIT-20 P2-4): depth 0-11000 m, salinity
    // 0-45 (estuary-fresh to Red Sea hypersaline). Out-of-range
    // readings are dropped and named, never averaged into a verdict.
    const sorted = []; const droppedReadings = [];
    for (const r of Array.isArray(raw) ? raw : []) {
      const depth = num(r?.depth); const salinity = num(r?.salinity);
      if (depth === null || salinity === null) continue; // incomplete: dropped, never defaulted
      if (depth < 0 || depth > 11000) { droppedReadings.push(`depth ${depth} m out of range 0-11000 - reading dropped`); continue; }
      if (salinity < 0 || salinity > 45) { droppedReadings.push(`salinity ${salinity} out of plausible ocean range 0-45 - reading dropped`); continue; }
      const temp = num(r?.temperature);
      sorted.push({ depth, salinity, temperature: temp !== null && temp >= -5 && temp <= 40 ? temp : null });
    }
    sorted.sort((a, b) => a.depth - b.depth);
    if (sorted.length === 0) {return { ok: true, result: { readings: [], droppedReadings,
      message: droppedReadings.length
        ? `No usable readings - ${droppedReadings.length} reading(s) dropped as out of range (${droppedReadings.join("; ")}). No profile or water-mass verdict is shown from dropped readings.`
        : "Add depth/salinity readings to build profile - readings without both values are not defaulted." } };}
    const avgSalinity = sorted.reduce((sum, r) => sum + r.salinity, 0) / sorted.length;
    const halocline = sorted.find((r, i) => i > 0 && Math.abs(r.salinity - sorted[i - 1].salinity) > 1);
    return { ok: true, result: { readings: sorted, droppedReadings, avgSalinity: Math.round(avgSalinity * 10) / 10,
      maxDepth: sorted[sorted.length - 1]?.depth || 0,
      haloclineDepth: halocline?.depth ?? "none detected",
      waterMass: avgSalinity > 36 ? "subtropical" : avgSalinity > 34 ? "temperate" : "sub-polar",
      basis: "Descriptive profile of entered readings only (depth 0-11000 m, salinity 0-45; out-of-range readings dropped and named in droppedReadings, never averaged); water-mass word from mean salinity bands (>36 subtropical, >34 temperate, else sub-polar)."
        + (droppedReadings.length ? ` ${droppedReadings.length} reading(s) dropped: ${droppedReadings.join("; ")}.` : "") } };
  });
  registerLensAction("ocean", "marineEcosystem", (ctx, artifact, _params) => { const species = artifact.data?.species || []; if (!species.length) return notComputed(["species"], "Add at least one species to score the ecosystem — an empty inventory has no health verdict."); const byTrophic = {}; for (const s of species) { const lvl = s.trophicLevel || "primary"; byTrophic[lvl] = (byTrophic[lvl] || 0) + 1; } const diversity = species.length; const shannonIndex = species.length > 1 ? Math.round(Math.log(species.length) * 100) / 100 : 0; return { ok: true, result: { speciesCount: diversity, trophicLevels: byTrophic, shannonDiversityIndex: shannonIndex, ecosystemHealth: diversity > 20 ? "thriving" : diversity > 10 ? "moderate" : diversity > 3 ? "stressed" : "critical", threatened: species.filter(s => s.threatened || s.endangered).length, invasive: species.filter(s => s.invasive).length } }; });

  /**
   * noaa-tide-prediction — Real predicted tide for a NOAA station
   * over a date range. Free, no API key. Returns high/low predicted
   * water levels with time.
   *
   * params: {
   *   stationId: string (CO-OPS station ID, e.g. "9414290" for SF),
   *   beginDate?: "YYYYMMDD" (default today),
   *   endDate?: "YYYYMMDD" (default beginDate + 1 day),
   *   units?: "english"|"metric"      // default metric
   * }
   */
  const noaaTidePrediction = async (_ctx, _artifact, params = {}) => {
    const stationId = String(params.stationId || "").trim();
    if (!stationId) return { ok: false, error: "stationId required (NOAA CO-OPS station ID, e.g. 9414290 = San Francisco)" };
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const beginDate = String(params.beginDate || today);
    const endDate = String(params.endDate || (() => {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() + 1);
      return d.toISOString().slice(0, 10).replace(/-/g, "");
    })());
    if (!/^\d{8}$/.test(beginDate) || !/^\d{8}$/.test(endDate)) {
      return { ok: false, error: "beginDate / endDate must be YYYYMMDD" };
    }
    const units = ["metric", "english"].includes(params.units) ? params.units : "metric";
    const qs = new URLSearchParams({
      product: "predictions",
      application: "Concord-OS",
      begin_date: beginDate, end_date: endDate,
      datum: "MLLW",
      station: stationId,
      time_zone: "gmt",
      units, format: "json",
      interval: "hilo",  // high/low only — efficient + most useful
    });
    try {
      const r = await fetch(`${NOAA_TIDES_BASE}?${qs.toString()}`);
      if (!r.ok) throw new Error(`noaa tides ${r.status}`);
      const data = await r.json();
      if (data.error) return { ok: false, error: `NOAA error: ${data.error.message || JSON.stringify(data.error)}` };
      const predictions = (data.predictions || []).map((p) => ({
        time: p.t,
        height: parseFloat(p.v),
        type: p.type === "H" ? "high" : p.type === "L" ? "low" : p.type,
      }));
      return {
        ok: true,
        result: {
          stationId, beginDate, endDate, units, datum: "MLLW",
          predictions, count: predictions.length,
          source: "noaa-tides-and-currents",
        },
      };
    } catch (e) {
      return { ok: false, error: `noaa tides unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  };
  registerLensAction("ocean", "noaa-tide-prediction", noaaTidePrediction);

  /**
   * noaa-water-level — Real observed water level at a station for a
   * date range (6-min readings; defaults to last 24h).
   * params: { stationId, beginDate?, endDate?, units? }
   */
  registerLensAction("ocean", "noaa-water-level", async (_ctx, _artifact, params = {}) => {
    const stationId = String(params.stationId || "").trim();
    if (!stationId) return { ok: false, error: "stationId required" };
    const today = new Date();
    const yesterday = new Date(today.getTime() - 86400000);
    const beginDate = String(params.beginDate || yesterday.toISOString().slice(0, 10).replace(/-/g, ""));
    const endDate = String(params.endDate || today.toISOString().slice(0, 10).replace(/-/g, ""));
    const units = ["metric", "english"].includes(params.units) ? params.units : "metric";
    const qs = new URLSearchParams({
      product: "water_level",
      application: "Concord-OS",
      begin_date: beginDate, end_date: endDate,
      datum: "MLLW",
      station: stationId,
      time_zone: "gmt",
      units, format: "json",
    });
    try {
      const r = await fetch(`${NOAA_TIDES_BASE}?${qs.toString()}`);
      if (!r.ok) throw new Error(`noaa tides ${r.status}`);
      const data = await r.json();
      if (data.error) return { ok: false, error: `NOAA error: ${data.error.message || JSON.stringify(data.error)}` };
      const readings = (data.data || []).map((d) => ({
        time: d.t,
        waterLevel: parseFloat(d.v),
        sigma: parseFloat(d.s),
        flags: d.f,
      }));
      const latest = readings[readings.length - 1] || null;
      return {
        ok: true,
        result: {
          stationId, beginDate, endDate, units, datum: "MLLW",
          latest, readings, count: readings.length,
          source: "noaa-tides-and-currents",
        },
      };
    } catch (e) {
      return { ok: false, error: `noaa tides unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  /**
   * noaa-stations — Real list of all NOAA tide/water-level stations
   * (or by state). Useful for picking a stationId for the above macros.
   * params: { state?: 2-letter US code (e.g. "CA"), type?: "tidepredictions"|"waterlevels" }
   */
  registerLensAction("ocean", "noaa-stations", async (_ctx, _artifact, params = {}) => {
    const type = ["tidepredictions", "waterlevels"].includes(params.type) ? params.type : "tidepredictions";
    const url = `${NOAA_MDAPI_BASE}/stations.json?type=${type}`;
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`noaa mdapi ${r.status}`);
      const data = await r.json();
      let stations = (data.stations || []).map((s) => ({
        id: s.id,
        name: s.name,
        state: s.state,
        latitude: s.lat,
        longitude: s.lng,
        timezone: s.timezone,
        timezoneOffset: s.timezonecorr,
        type,
      }));
      if (params.state) {
        const st = String(params.state).toUpperCase();
        stations = stations.filter((s) => s.state === st);
      }
      return {
        ok: true,
        result: { stations, count: stations.length, type, source: "noaa-mdapi" },
      };
    } catch (e) {
      return { ok: false, error: `noaa mdapi unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // ─── Ocean spot log (surf / dive / fishing spot tracker, per-user) ───

  function getOceanState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.oceanLens) STATE.oceanLens = {};
    const s = STATE.oceanLens;
    if (!(s.spots instanceof Map)) s.spots = new Map();   // userId -> Array<spot>
    if (!(s.sessions instanceof Map)) s.sessions = new Map(); // userId -> Array<session>
    return s;
  }
  function saveOcean() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const ocId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const ocNow = () => new Date().toISOString();
  const ocActor = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const ocClean = (v, max = 300) => String(v == null ? "" : v).trim().slice(0, max);
  const ocNum = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
  const ocSpots = (s, userId) => { if (!s.spots.has(userId)) s.spots.set(userId, []); return s.spots.get(userId); };
  const ocSessions = (s, userId) => { if (!s.sessions.has(userId)) s.sessions.set(userId, []); return s.sessions.get(userId); };
  const SPOT_KINDS = ["surf", "dive", "fishing", "swim", "other"];

  // ── Standing hardening (lens 20): strict/atomic writes, no coercion ──
  const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
  const sErr = (message) => ({ ok: false, error: "invalid_input", message });
  const RESERVED_IDS = new Set(["__proto__", "constructor", "prototype"]);
  function vStr(v, max, label, required = false) {
    if (v === undefined || v === null || v === "") return required ? { error: `${label} is required.` } : { value: null };
    if (typeof v !== "string") return { error: `${label} must be text.` };
    const t = v.trim();
    if (!t) return required ? { error: `${label} is required.` } : { value: null };
    if (t.length > max) return { error: `${label} must be ${max} characters or fewer.` };
    return { value: t };
  }
  function vNum(v, min, max, label, required = false, integer = false) {
    if (v === undefined || v === null || v === "") return required ? { error: `${label} is required.` } : { value: null };
    if (typeof v !== "number" || !Number.isFinite(v)) return { error: `${label} must be a number.` };
    if (integer && !Number.isInteger(v)) return { error: `${label} must be a whole number.` };
    if (v < min || v > max) return { error: `${label} must be between ${min} and ${max}.` };
    return { value: v };
  }
  function vEnum(v, values, label, required = false) {
    if (v === undefined || v === null || v === "") return required ? { error: `${label} is required.` } : { value: null };
    if (typeof v !== "string" || !values.includes(v.toLowerCase())) return { error: `${label} must be one of: ${values.join(", ")}.` };
    return { value: v.toLowerCase() };
  }
  function vDate(v, label, required = false) {
    if (v === undefined || v === null || v === "") return required ? { error: `${label} is required.` } : { value: null };
    if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return { error: `${label} must be a real date (YYYY-MM-DD).` };
    const d = new Date(`${v}T00:00:00.000Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) return { error: `${label} must be a real date (YYYY-MM-DD).` };
    return { value: v };
  }
  function vId(v, label) {
    if (typeof v !== "string" || !v.trim() || v.trim().length > 80 || RESERVED_IDS.has(v.trim()))
      {return { error: `${label} is required.` };}
    return { value: v.trim() };
  }
  function vKeys(params, allowed, label) {
    if (!isObj(params)) return { error: `${label} input must be an object.` };
    const extra = Object.keys(params).filter((k) => !allowed.includes(k));
    return extra.length ? { error: `Unknown field${extra.length > 1 ? "s" : ""} for ${label}: ${extra.join(", ")}.` } : {};
  }
  const TIDE_TYPES = ["high", "low", "both"];
  // Record specs drive legacy clone-reconcile AND strict import with one
  // field table, so export always reimports. Legacy: clamp/truncate/
  // skip-and-name, stored rows byte-preserved. Strict: any issue refuses.
  const RECORD_SPECS = {
    spots: [
      ["name", "str", 160, true], ["kind", "enum", SPOT_KINDS, false, "surf"],
      ["lat", "num", -90, 90], ["lon", "num", -180, 180],
      ["stationId", "str", 40], ["notes", "str", 1000, false, ""],
    ],
    sessions: [
      ["spotId", "id"], ["spotName", "str", 160],
      ["date", "date", null, true], ["waveHeightM", "num", 0, 50],
      ["waterTempC", "num", -5, 40], ["conditions", "str", 200],
      ["rating", "int", 1, 5], ["notes", "str", 1000, false, ""],
    ],
    alerts: [
      ["stationId", "str", 40, true], ["stationName", "str", 160],
      ["tideType", "enum", TIDE_TYPES, false, "both"],
      ["leadMinutes", "int", 0, 720, false, 60],
      ["label", "str", 200, false, ""], ["enabled", "bool", null, false, true],
    ],
  };
  const RECORD_CAPS = { spots: 500, sessions: 2000, alerts: 500 };
  const META_KEYS = ["createdAt", "updatedAt", "loggedAt", "importedFrom"];
  function cleanRecord(kind, raw, issues, strict = false) {
    const label = kind.slice(0, -1);
    if (!isObj(raw)) { issues.push(`${label} skipped: not an object`); return null; }
    const spec = RECORD_SPECS[kind];
    const known = new Set(["id", ...META_KEYS, ...spec.map((f) => f[0])]);
    for (const k of Object.keys(raw)) if (!known.has(k)) issues.push(`${label} ${raw.id || "?"}: unknown field ${k} dropped`);
    const idR = vId(raw.id, `${label} id`);
    if (idR.error) { issues.push(`${label} skipped: ${idR.error}`); return null; }
    const out = { id: idR.value };
    let bad = false;
    for (const [key, type, a, b, def] of spec) {
      const required = b === true;
      const v = raw[key];
      const fail = (msg) => { issues.push(`${label} ${out.id}: ${msg}`); bad = true; };
      if (v === undefined || v === null || v === "") {
        if (required) fail(`${key} is required`);
        out[key] = def !== undefined ? def : null;
        continue;
      }
      if (type === "str") {
        if (typeof v !== "string") { fail(`${key} must be text`); out[key] = def ?? null; continue; }
        if (v.trim().length > a) issues.push(`${label} ${out.id}: ${key} truncated to ${a} characters`);
        out[key] = v.trim().slice(0, a) || (def ?? null);
        if (required && !out[key]) fail(`${key} is required`);
      } else if (type === "num" || type === "int") {
        if (typeof v !== "number" || !Number.isFinite(v)) { fail(`${key} must be a number`); out[key] = def ?? null; continue; }
        let n = type === "int" ? Math.round(v) : v;
        if (n !== v) issues.push(`${label} ${out.id}: ${key} rounded to a whole number`);
        if (n < a || n > b) { issues.push(`${label} ${out.id}: ${key} clamped to ${a}–${b}`); n = Math.max(a, Math.min(b, n)); }
        out[key] = n;
      } else if (type === "enum") {
        if (typeof v !== "string" || !a.includes(v.toLowerCase())) { fail(`${key} must be one of: ${a.join(", ")}`); out[key] = def ?? null; continue; }
        out[key] = v.toLowerCase();
      } else if (type === "date") {
        const r = vDate(v, key, required);
        if (r.error) { fail(r.error); out[key] = null; continue; }
        out[key] = r.value;
      } else if (type === "id") {
        const r = vId(v, key);
        if (r.error) { fail(r.error); out[key] = null; continue; }
        out[key] = r.value;
      } else if (type === "bool") {
        if (typeof v !== "boolean") { fail(`${key} must be true or false`); out[key] = def ?? null; continue; }
        out[key] = v;
      }
    }
    for (const k of META_KEYS) {
      const v = raw[k];
      if (v === undefined || v === null) { if (k === "importedFrom" || k === "createdAt") out[k] = null; continue; }
      if (typeof v !== "string" || v.length > 64 || RESERVED_IDS.has(v)) {
        issues.push(`${label} ${out.id}: ${k} dropped (must be short text)`); bad = true; continue;
      }
      out[k] = v;
    }
    if (bad && strict) return null;
    if (bad && spec.some(([key, , , req]) => req === true && (out[key] === null || out[key] === undefined))) return null;
    return out;
  }
  function cleanList(kind, rows, issues, strict = false) {
    if (!Array.isArray(rows)) { if (rows !== undefined) issues.push(`${kind} is not a list`); return []; }
    if (rows.length > RECORD_CAPS[kind]) issues.push(`${kind} has ${rows.length} rows, over the ${RECORD_CAPS[kind]} cap`);
    const seen = new Set(); const out = [];
    for (const raw of rows.slice(0, strict ? rows.length : RECORD_CAPS[kind])) {
      const row = cleanRecord(kind, raw, issues, strict);
      if (!row) continue;
      if (seen.has(row.id)) { issues.push(`${kind.slice(0, -1)} ${row.id}: duplicate id skipped`); continue; }
      seen.add(row.id); out.push(row);
    }
    return out;
  }
  function ensureAlerts(s) { if (!(s.alerts instanceof Map)) s.alerts = new Map(); return s; }
  // Clone-reconcile every stored list; ghost session spots unassigned + named.
  function reconciledLists(s, userId) {
    ensureAlerts(s);
    const issues = [];
    const lists = {
      spots: cleanList("spots", s.spots.get(userId) || [], issues),
      sessions: cleanList("sessions", s.sessions.get(userId) || [], issues),
      alerts: cleanList("alerts", s.alerts.get(userId) || [], issues),
    };
    const spotIds = new Set(lists.spots.map((x) => x.id));
    for (const se of lists.sessions) {
      if (se.spotId && !spotIds.has(se.spotId)) { issues.push(`session ${se.id}: spot ${se.spotId} not found — unassigned`); se.spotId = null; }
    }
    return { lists, issues: [...new Set(issues)].slice(0, 50) };
  }
  const substantiveKey = (row) => {
    const { id, importedFrom, createdAt, updatedAt, loggedAt, ...rest } = row;
    return JSON.stringify(rest, Object.keys(rest).sort());
  };
  const ocAlertsRaw = (s, userId) => { ensureAlerts(s); if (!s.alerts.has(userId)) s.alerts.set(userId, []); return s.alerts.get(userId); };

  registerLensAction("ocean", "spot-add", (ctx, _a, params = {}) => {
    const s = getOceanState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const k = vKeys(params, ["name", "kind", "lat", "lon", "stationId", "notes"], "spot"); if (k.error) return sErr(k.error);
    const name = vStr(params.name, 160, "Spot name", true); if (name.error) return sErr(name.error);
    const kind = vEnum(params.kind, SPOT_KINDS, "Spot kind"); if (kind.error) return sErr(kind.error);
    const lat = vNum(params.lat, -90, 90, "Latitude"); if (lat.error) return sErr(lat.error);
    const lon = vNum(params.lon, -180, 180, "Longitude"); if (lon.error) return sErr(lon.error);
    const stationId = vStr(params.stationId, 40, "Station ID"); if (stationId.error) return sErr(stationId.error);
    const notes = vStr(params.notes, 1000, "Notes"); if (notes.error) return sErr(notes.error);
    const draft = { name: name.value, kind: kind.value || "surf", lat: lat.value, lon: lon.value,
      stationId: stationId.value, notes: notes.value || "" };
    const userId = ocActor(ctx);
    const { lists } = reconciledLists(s, userId);
    const existing = lists.spots.find((x) => substantiveKey(x) === substantiveKey(draft));
    if (existing) return { ok: true, result: { spot: existing, deduped: true, note: `“${existing.name}” is already a spot — no duplicate made.` } };
    const spot = { id: ocId("spot"), ...draft, createdAt: ocNow(), importedFrom: null };
    ocSpots(s, userId).push(spot);
    saveOcean();
    return { ok: true, result: { spot } };
  });

  registerLensAction("ocean", "spot-update", (ctx, _a, params = {}) => {
    const s = getOceanState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const k = vKeys(params, ["id", "name", "kind", "lat", "lon", "stationId", "notes"], "spot update"); if (k.error) return sErr(k.error);
    const id = vId(params.id, "Spot id"); if (id.error) return sErr(id.error);
    const spot = ocSpots(s, ocActor(ctx)).find((x) => isObj(x) && x.id === id.value);
    if (!spot) return { ok: false, error: "spot not found" };
    const patch = {};
    const fields = [["name", () => vStr(params.name, 160, "Spot name", true)],
      ["kind", () => vEnum(params.kind, SPOT_KINDS, "Spot kind", true)],
      ["lat", () => vNum(params.lat, -90, 90, "Latitude")],
      ["lon", () => vNum(params.lon, -180, 180, "Longitude")],
      ["stationId", () => vStr(params.stationId, 40, "Station ID")],
      ["notes", () => vStr(params.notes, 1000, "Notes")]];
    for (const [key, fn] of fields) {if (params[key] !== undefined) {
      const r = fn(); if (r.error) return sErr(r.error);
      patch[key] = key === "notes" ? (r.value || "") : r.value;
    }}
    Object.assign(spot, patch, { updatedAt: ocNow() });
    saveOcean();
    return { ok: true, result: { spot } };
  });

  registerLensAction("ocean", "spot-list", (ctx, _a, params = {}) => {
    const s = getOceanState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const k = vKeys(params, ["kind"], "spot list"); if (k.error) return sErr(k.error);
    const kind = vEnum(params.kind, SPOT_KINDS, "Spot kind"); if (kind.error) return sErr(kind.error);
    const { lists, issues } = reconciledLists(s, ocActor(ctx));
    let spots = lists.spots;
    if (kind.value) spots = spots.filter((x) => x.kind === kind.value);
    const out = spots.map((sp) => ({ ...sp, sessionCount: lists.sessions.filter((se) => se.spotId === sp.id).length }));
    return { ok: true, result: { spots: out, count: out.length, legacyReconciled: issues } };
  });

  registerLensAction("ocean", "spot-delete", (ctx, _a, params = {}) => {
    const s = getOceanState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const k = vKeys(params, ["id"], "spot delete"); if (k.error) return sErr(k.error);
    const id = vId(params.id, "Spot id"); if (id.error) return sErr(id.error);
    const userId = ocActor(ctx);
    const arr = ocSpots(s, userId);
    const i = arr.findIndex((x) => isObj(x) && x.id === id.value);
    if (i < 0) return { ok: false, error: "spot not found" };
    arr.splice(i, 1);
    let sessionsUnassigned = 0;
    for (const se of ocSessions(s, userId)) if (isObj(se) && se.spotId === id.value) { se.spotId = null; sessionsUnassigned++; }
    saveOcean();
    return { ok: true, result: { deleted: id.value, sessionsUnassigned } };
  });

  // session-log — record a surf/dive/fishing session at a spot.
  registerLensAction("ocean", "session-log", (ctx, _a, params = {}) => {
    const s = getOceanState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const k = vKeys(params, ["spotId", "date", "waveHeightM", "waterTempC", "conditions", "rating", "notes"], "session"); if (k.error) return sErr(k.error);
    const userId = ocActor(ctx);
    const sid = vId(params.spotId, "Spot id"); if (sid.error) return sErr(sid.error);
    const { lists } = reconciledLists(s, userId);
    const spot = lists.spots.find((x) => x.id === sid.value);
    if (!spot) return { ok: false, error: "spot not found" };
    const date = vDate(params.date, "Session date"); if (date.error) return sErr(date.error);
    const waveHeightM = vNum(params.waveHeightM, 0, 50, "Wave height"); if (waveHeightM.error) return sErr(waveHeightM.error);
    const waterTempC = vNum(params.waterTempC, -5, 40, "Water temperature"); if (waterTempC.error) return sErr(waterTempC.error);
    const conditions = vStr(params.conditions, 200, "Conditions"); if (conditions.error) return sErr(conditions.error);
    const rating = vNum(params.rating, 1, 5, "Rating", false, true); if (rating.error) return sErr(rating.error);
    const notes = vStr(params.notes, 1000, "Notes"); if (notes.error) return sErr(notes.error);
    const draft = { spotId: spot.id, spotName: spot.name, date: date.value || ocNow().slice(0, 10),
      waveHeightM: waveHeightM.value, waterTempC: waterTempC.value, conditions: conditions.value,
      rating: rating.value, notes: notes.value || "" };
    const existing = lists.sessions.find((x) => substantiveKey(x) === substantiveKey(draft));
    if (existing) return { ok: true, result: { session: existing, deduped: true, note: "That session is already logged — no duplicate made." } };
    const session = { id: ocId("ses"), ...draft, loggedAt: ocNow(), importedFrom: null };
    ocSessions(s, userId).push(session);
    saveOcean();
    return { ok: true, result: { session } };
  });

  registerLensAction("ocean", "session-list", (ctx, _a, params = {}) => {
    const s = getOceanState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const k = vKeys(params, ["spotId"], "session list"); if (k.error) return sErr(k.error);
    let spotId = null;
    if (params.spotId !== undefined && params.spotId !== null && params.spotId !== "") {
      const r = vId(params.spotId, "Spot id"); if (r.error) return sErr(r.error); spotId = r.value;
    }
    const { lists, issues } = reconciledLists(s, ocActor(ctx));
    let sessions = lists.sessions;
    if (spotId) sessions = sessions.filter((x) => x.spotId === spotId);
    sessions = [...sessions].sort((a, b) => String(b.date).localeCompare(String(a.date)));
    return { ok: true, result: { sessions, count: sessions.length, legacyReconciled: issues } };
  });

  registerLensAction("ocean", "session-delete", (ctx, _a, params = {}) => {
    const s = getOceanState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const k = vKeys(params, ["id"], "session delete"); if (k.error) return sErr(k.error);
    const id = vId(params.id, "Session id"); if (id.error) return sErr(id.error);
    const arr = ocSessions(s, ocActor(ctx));
    const i = arr.findIndex((x) => isObj(x) && x.id === id.value);
    if (i < 0) return { ok: false, error: "session not found" };
    arr.splice(i, 1);
    saveOcean();
    return { ok: true, result: { deleted: id.value } };
  });

  registerLensAction("ocean", "ocean-dashboard", (ctx, _a, params = {}) => {
    const s = getOceanState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const k = vKeys(params, [], "ocean dashboard"); if (k.error) return sErr(k.error);
    const { lists, issues } = reconciledLists(s, ocActor(ctx));
    const rated = lists.sessions.filter((x) => x.rating != null);
    const byKind = {};
    for (const sp of lists.spots) byKind[sp.kind] = (byKind[sp.kind] || 0) + 1;
    return { ok: true, result: {
      spots: lists.spots.length, sessions: lists.sessions.length, byKind,
      avgRating: rated.length > 0 ? Math.round((rated.reduce((n, x) => n + x.rating, 0) / rated.length) * 10) / 10 : null,
      legacyReconciled: issues,
    } };
  });

  // feed — ingest active NWS marine weather alerts as visible DTUs.
  registerLensAction("ocean", "feed", async (ctx, _a, params = {}) => {
    const s = getOceanState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.feedSeen instanceof Set)) s.feedSeen = new Set();
    const limit = Math.max(1, Math.min(20, Math.round(Number(params.limit) || 10)));
    try {
      const r = await fetch("https://api.weather.gov/alerts/active?region_type=marine&status=actual&message_type=alert", {
        headers: nwsHeaders(),
      });
      if (!r.ok) return { ok: false, error: `nws ${r.status}` };
      const data = await r.json();
      const feats = (data.features || []).slice(0, limit);
      let ingested = 0, skipped = 0;
      const dtuIds = [];
      for (const f of feats) {
        const p = f.properties || {};
        if (s.feedSeen.has(p.id || f.id)) { skipped++; continue; }
        const title = `${p.event || "Marine alert"} — ${(p.areaDesc || "").slice(0, 80)}`;
        const res = await ctx.macro.run("dtu", "create", {
          title,
          creti: `${p.event || "Marine alert"}\nSeverity: ${p.severity || "?"}\nArea: ${p.areaDesc || "?"}\nEffective: ${p.effective || "?"}\nExpires: ${p.expires || "?"}\n\n${(p.headline || p.description || "").slice(0, 600)}`,
          tags: ["ocean", "feed", "marine-alert", "nws"],
          source: "nws-marine-alerts-feed",
          visibility: "public", visibilityScope: "global", // public external feed (lib/public-feed-sources.js)
          meta: { alertId: p.id || f.id, event: p.event, severity: p.severity, areaDesc: p.areaDesc, expires: p.expires },
        });
        if (res?.ok && res.dtu) { ingested++; dtuIds.push(res.dtu.id); s.feedSeen.add(p.id || f.id); }
      }
      saveOcean();
      return { ok: true, result: { ingested, skipped, source: "nws-marine-alerts", dtuIds } };
    } catch (e) {
      return { ok: false, error: `nws unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // ─────────────────────────────────────────────────────────────
  //  Live marine data — AIS vessels, Open-Meteo Marine forecast,
  //  NDBC buoys, surf scoring, tide alerts, SST, logbook export.
  // ─────────────────────────────────────────────────────────────

  const ocLat = (v) => strictCoord(v, -90, 90);
  const ocLon = (v) => strictCoord(v, -180, 180);

  /**
   * ais-vessels — Live AIS vessel positions within a bounding box.
   * Pulls the free AISHub REST feed (https://www.aishub.net) — free
   * for AIS data contributors; the AISHUB_USERNAME env var supplies
   * the contributor username. Without it the macro returns an
   * explicit { ok:false, configRequired } so the UI can prompt for
   * a key rather than silently fabricating data.
   * params: { latMin, latMax, lonMin, lonMax }
   */
  registerLensAction("ocean", "ais-vessels", async (_ctx, _a, params = {}) => {
    const username = process.env.AISHUB_USERNAME;
    const latMin = ocLat(params.latMin);
    const latMax = ocLat(params.latMax);
    const lonMin = ocLon(params.lonMin);
    const lonMax = ocLon(params.lonMax);
    if (latMin == null || latMax == null || lonMin == null || lonMax == null) {
      return { ok: false, error: "latMin/latMax/lonMin/lonMax required" };
    }
    if (!username) {
      return {
        ok: false,
        configRequired: "AISHUB_USERNAME",
        error: "Live AIS requires an AISHub contributor username — set AISHUB_USERNAME. Free at aishub.net.",
      };
    }
    const url = `https://data.aishub.net/ws.php?username=${encodeURIComponent(username)}`
      + `&format=1&output=json&compress=0`
      + `&latmin=${latMin}&latmax=${latMax}&lonmin=${lonMin}&lonmax=${lonMax}`;
    try {
      const data = await cachedFetchJson(url, { ttlMs: 2 * 60 * 1000 });
      // AISHub returns [ {ERROR,...meta}, [ ...vessels ] ].
      const meta = Array.isArray(data) ? data[0] : null;
      if (meta && meta.ERROR) {
        return { ok: false, error: `AISHub error: ${meta.ERROR_MESSAGE || JSON.stringify(meta)}` };
      }
      const rows = Array.isArray(data) && Array.isArray(data[1]) ? data[1] : [];
      const SHIPTYPE = (t) => {
        const n = Number(t);
        if (n >= 60 && n <= 69) return "passenger";
        if (n >= 70 && n <= 79) return "cargo";
        if (n >= 80 && n <= 89) return "tanker";
        if (n === 30) return "fishing";
        if (n >= 35 && n <= 36) return "military";
        return "other";
      };
      const vessels = rows.map((v) => ({
        mmsi: v.MMSI,
        imo: v.IMO || null,
        name: (v.NAME || "").trim() || `MMSI ${v.MMSI}`,
        callsign: v.CALLSIGN || null,
        lat: Number(v.LATITUDE),
        lon: Number(v.LONGITUDE),
        speed: Number(v.SOG),
        heading: Number(v.COG),
        type: SHIPTYPE(v.TYPE),
        destination: (v.DEST || "").trim() || null,
        lastSeen: v.TIME || null,
      })).filter((v) => Number.isFinite(v.lat) && Number.isFinite(v.lon));
      return {
        ok: true,
        result: {
          vessels, count: vessels.length,
          bbox: { latMin, latMax, lonMin, lonMax },
          source: "aishub",
        },
      };
    } catch (e) {
      return { ok: false, error: `aishub unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  /**
   * marine-forecast — Open-Meteo Marine API. Real wave height /
   * period / direction + swell + wind-wave hourly forecast at a
   * lat/lon. Free, no API key.
   * params: { lat, lon, hours? (default 48, max 168) }
   */
  registerLensAction("ocean", "marine-forecast", async (_ctx, _a, params = {}) => {
    const lat = ocLat(params.lat);
    const lon = ocLon(params.lon);
    if (lat == null || lon == null) return { ok: false, error: "valid lat/lon required" };
    const hours = Math.max(1, Math.min(168, Math.round(Number(params.hours) || 48)));
    const vars = [
      "wave_height", "wave_direction", "wave_period",
      "swell_wave_height", "swell_wave_direction", "swell_wave_period",
      "wind_wave_height", "wind_wave_period", "sea_surface_temperature",
    ].join(",");
    try {
      const data = await openMeteoJson({ kind: "marine", lat, lon, params: { hourly: vars, forecast_days: 7, timezone: "GMT" } });
      const h = data?.hourly || {};
      const times = h.time || [];
      const series = times.slice(0, hours).map((t, i) => ({
        time: t,
        waveHeight: h.wave_height?.[i] ?? null,
        wavePeriod: h.wave_period?.[i] ?? null,
        waveDirection: h.wave_direction?.[i] ?? null,
        swellHeight: h.swell_wave_height?.[i] ?? null,
        swellPeriod: h.swell_wave_period?.[i] ?? null,
        swellDirection: h.swell_wave_direction?.[i] ?? null,
        windWaveHeight: h.wind_wave_height?.[i] ?? null,
        seaSurfaceTemp: h.sea_surface_temperature?.[i] ?? null,
      }));
      const heights = series.map((s) => s.waveHeight).filter((v) => Number.isFinite(v));
      return {
        ok: true,
        result: {
          lat, lon, hours: series.length,
          units: data?.hourly_units || {},
          series,
          peakWaveHeight: heights.length ? Math.max(...heights) : null,
          source: "open-meteo-marine",
        },
      };
    } catch (e) {
      return { ok: false, error: `open-meteo marine unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  /**
   * ndbc-buoy — NOAA NDBC real-time buoy observation. Parses the
   * fixed-width realtime2 .txt feed for a buoy station. Free.
   * params: { buoyId (e.g. "46026") }
   */
  registerLensAction("ocean", "ndbc-buoy", async (_ctx, _a, params = {}) => {
    const buoyId = String(params.buoyId || "").trim().toUpperCase();
    if (!/^[A-Z0-9]{3,12}$/.test(buoyId)) return { ok: false, error: "valid buoyId required (e.g. 46026)" };
    const url = `${NDBC_REALTIME}/${buoyId}.txt`;
    try {
      const r = await fetch(url, { headers: { "User-Agent": "Concord-OS/1.0 (https://concord-os.org)" } });
      if (r.status === 404) return { ok: false, error: `buoy ${buoyId} not found` };
      if (!r.ok) throw new Error(`ndbc ${r.status}`);
      const text = await r.text();
      const lines = text.split("\n").filter((l) => l.trim().length > 0);
      if (lines.length < 3) return { ok: false, error: "no buoy data" };
      const headers = lines[0].replace(/^#/, "").trim().split(/\s+/);
      const cols = lines[2].trim().split(/\s+/); // line 0=names,1=units,2=latest
      const row = {};
      headers.forEach((hName, i) => { row[hName] = cols[i]; });
      const num = (v) => { const n = Number(v); return Number.isFinite(n) && v !== "MM" ? n : null; };
      const obsTime = `${row.YY}-${row.MM}-${row.DD}T${row.hh}:${row.mm}:00Z`;
      return {
        ok: true,
        result: {
          buoyId,
          observedAt: obsTime,
          waveHeightM: num(row.WVHT),
          dominantWavePeriodS: num(row.DPD),
          averageWavePeriodS: num(row.APD),
          meanWaveDirectionDeg: num(row.MWD),
          windSpeedMs: num(row.WSPD),
          windGustMs: num(row.GST),
          windDirectionDeg: num(row.WDIR),
          airTempC: num(row.ATMP),
          waterTempC: num(row.WTMP),
          pressureHpa: num(row.PRES),
          source: "noaa-ndbc",
        },
      };
    } catch (e) {
      return { ok: false, error: `ndbc unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  /**
   * surf-score — combine swell, wind and tide into a 0-100 surf
   * rating for a saved spot. Pulls live Open-Meteo marine data at
   * the spot's lat/lon. Persists nothing (read-only compute).
   * params: { spotId } OR { lat, lon }
   */
  registerLensAction("ocean", "surf-score", async (ctx, _a, params = {}) => {
    const s = getOceanState(); if (!s) return { ok: false, error: "STATE unavailable" };
    let lat = ocLat(params.lat);
    let lon = ocLon(params.lon);
    let spotName = null;
    if (params.spotId) {
      const spot = ocSpots(s, ocActor(ctx)).find((x) => x.id === params.spotId);
      if (!spot) return { ok: false, error: "spot not found" };
      lat = ocLat(spot.lat);
      lon = ocLon(spot.lon);
      spotName = spot.name;
    }
    if (lat == null || lon == null) return { ok: false, error: "spotId with lat/lon, or explicit lat/lon required" };
    const vars = ["wave_height", "wave_period", "swell_wave_height", "swell_wave_period", "wind_wave_height"].join(",");
    try {
      const [marine, wind] = await Promise.all([
        openMeteoJson({ kind: "marine", lat, lon, params: { hourly: vars, forecast_days: 1, timezone: "GMT" } }),
        openMeteoJson({ lat, lon, params: { hourly: "wind_speed_10m", forecast_days: 1, timezone: "GMT" } }),
      ]);
      const mh = marine?.hourly || {};
      const wh = wind?.hourly || {};
      const idx = 12; // midday slice
      // Missing inputs stay missing (AUDIT-20 P2-1): nulls are never
      // zero-filled, because low-wind/low-chop terms would award
      // points for no data. Any missing component = no score.
      const sliceNum = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
      const swellH = sliceNum(mh.swell_wave_height?.[idx]) ?? sliceNum(mh.wave_height?.[idx]);
      const swellP = sliceNum(mh.swell_wave_period?.[idx]) ?? sliceNum(mh.wave_period?.[idx]);
      const windWaveH = sliceNum(mh.wind_wave_height?.[idx]);
      const windKmh = sliceNum(wh.wind_speed_10m?.[idx]);
      const missingInputs = [];
      if (swellH === null || swellH < 0) missingInputs.push("swell height");
      if (swellP === null || swellP < 0) missingInputs.push("swell period");
      if (windWaveH === null || windWaveH < 0) missingInputs.push("wind-wave height");
      if (windKmh === null || windKmh < 0) missingInputs.push("wind speed");
      if (missingInputs.length) {
        const message = `Surf score not computed - Open-Meteo returned no usable ${missingInputs.join(", ")} for these coordinates at the 12:00 GMT slice. No score is shown in place of missing data.`;
        return { ok: true, result: {
          spotId: params.spotId || null, spotName, lat, lon,
          status: "NOT_COMPUTED", score: null, rating: null, missingInputs,
          components: {
            swellHeightM: swellH !== null && swellH >= 0 ? Math.round(swellH * 100) / 100 : null,
            swellPeriodS: swellP !== null && swellP >= 0 ? Math.round(swellP * 10) / 10 : null,
            windWaveHeightM: windWaveH !== null && windWaveH >= 0 ? Math.round(windWaveH * 100) / 100 : null,
            windSpeedKmh: windKmh !== null && windKmh >= 0 ? Math.round(windKmh) : null,
          },
          message, summary: message, source: "open-meteo",
        } };
      }
      // Score components (0..1 each).
      const swellScore = Math.max(0, Math.min(1, swellH / 2.5));        // ideal ~2-2.5m
      const periodScore = Math.max(0, Math.min(1, (swellP - 6) / 8));   // longer = cleaner
      const windPenalty = Math.max(0, Math.min(1, windKmh / 30));       // higher wind = worse
      const chopPenalty = Math.max(0, Math.min(1, windWaveH / 1.5));    // wind chop hurts
      const score = Math.round(
        100 * (0.40 * swellScore + 0.30 * periodScore + 0.20 * (1 - windPenalty) + 0.10 * (1 - chopPenalty)),
      );
      const rating = score >= 75 ? "epic" : score >= 55 ? "good" : score >= 35 ? "fair" : "poor";
      return {
        ok: true,
        result: {
          spotId: params.spotId || null, spotName, lat, lon,
          score, rating,
          components: {
            swellHeightM: Math.round(swellH * 100) / 100,
            swellPeriodS: Math.round(swellP * 10) / 10,
            windWaveHeightM: Math.round(windWaveH * 100) / 100,
            windSpeedKmh: Math.round(windKmh),
          },
          summary: `${rating} — ${swellH.toFixed(1)}m swell @ ${swellP.toFixed(0)}s, ${Math.round(windKmh)}km/h wind`,
          source: "open-meteo",
        },
      };
    } catch (e) {
      return { ok: false, error: `surf-score data unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // ─── Tide alerts / reminders (per-user) ───

  const ocAlerts = ocAlertsRaw;

  registerLensAction("ocean", "tide-alert-add", (ctx, _a, params = {}) => {
    const s = getOceanState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const k = vKeys(params, ["stationId", "stationName", "tideType", "leadMinutes", "label"], "tide alert"); if (k.error) return sErr(k.error);
    const stationId = vStr(params.stationId, 40, "Station ID", true); if (stationId.error) return sErr(stationId.error);
    const stationName = vStr(params.stationName, 160, "Station name"); if (stationName.error) return sErr(stationName.error);
    const tideType = vEnum(params.tideType, TIDE_TYPES, "Tide type"); if (tideType.error) return sErr(tideType.error);
    const leadMinutes = vNum(params.leadMinutes, 0, 720, "Lead minutes", false, true); if (leadMinutes.error) return sErr(leadMinutes.error);
    const label = vStr(params.label, 200, "Label"); if (label.error) return sErr(label.error);
    const draft = { stationId: stationId.value, stationName: stationName.value || stationId.value,
      tideType: tideType.value || "both", leadMinutes: leadMinutes.value ?? 60,
      label: label.value || "", enabled: true };
    const userId = ocActor(ctx);
    const { lists } = reconciledLists(s, userId);
    const existing = lists.alerts.find((x) => substantiveKey(x) === substantiveKey(draft));
    if (existing) return { ok: true, result: { alert: existing, deduped: true, note: "That tide alert already exists — no duplicate made." } };
    const alert = { id: ocId("alrt"), ...draft, createdAt: ocNow(), importedFrom: null };
    ocAlerts(s, userId).push(alert);
    saveOcean();
    return { ok: true, result: { alert } };
  });

  registerLensAction("ocean", "tide-alert-delete", (ctx, _a, params = {}) => {
    const s = getOceanState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const k = vKeys(params, ["id"], "tide alert delete"); if (k.error) return sErr(k.error);
    const id = vId(params.id, "Alert id"); if (id.error) return sErr(id.error);
    const arr = ocAlerts(s, ocActor(ctx));
    const i = arr.findIndex((x) => isObj(x) && x.id === id.value);
    if (i < 0) return { ok: false, error: "alert not found" };
    arr.splice(i, 1);
    saveOcean();
    return { ok: true, result: { deleted: id.value } };
  });

  /**
   * tide-alerts-check — list configured alerts and, for each, fetch
   * the next high/low tide from NOAA and compute when to notify.
   */
  registerLensAction("ocean", "tide-alerts-check", async (ctx, _a, params = {}) => {
    const s = getOceanState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const k = vKeys(params, [], "tide alerts check"); if (k.error) return sErr(k.error);
    const alerts = reconciledLists(s, ocActor(ctx)).lists.alerts.filter((a) => a.enabled);
    const now = new Date();
    const today = now.toISOString().slice(0, 10).replace(/-/g, "");
    const tomorrowD = new Date(now.getTime() + 86400000);
    const tomorrow = tomorrowD.toISOString().slice(0, 10).replace(/-/g, "");
    const out = [];
    for (const alert of alerts) {
      try {
        const qs = new URLSearchParams({
          product: "predictions", application: "Concord-OS",
          begin_date: today, end_date: tomorrow, datum: "MLLW",
          station: alert.stationId, time_zone: "gmt", units: "metric",
          format: "json", interval: "hilo",
        });
        // Fixed NOAA base + encoded params, same transport as the
        // other CO-OPS macros in this domain.
        const resp = await fetchPublicUrl(`${NOAA_TIDES_BASE}?${qs.toString()}`);
        if (!resp.ok) throw new Error(`noaa ${resp.status}`);
        const data = await resp.json();
        if (data.error) throw new Error("noaa error");
        const parseGmt = (t) => {
          const ms = Date.parse(String(t).replace(" ", "T") + "Z");
          return Number.isFinite(ms) ? ms : NaN;
        };
        const preds = (data?.predictions || [])
          .map((p) => ({ time: Number.isFinite(parseGmt(p.t)) ? new Date(parseGmt(p.t)).toISOString() : null,
            height: parseFloat(p.v), type: p.type === "H" ? "high" : "low" }))
          .filter((p) => p.time && Date.parse(p.time) > now.getTime() && Number.isFinite(p.height))
          .filter((p) => alert.tideType === "both" || p.type === alert.tideType)
          .sort((a, b) => a.time.localeCompare(b.time));
        const next = preds[0] || null;
        if (next) {
          const tideMs = Date.parse(next.time);
          const notifyMs = tideMs - alert.leadMinutes * 60000;
          out.push({
            alertId: alert.id, stationName: alert.stationName, tideType: alert.tideType,
            label: alert.label,
            nextTide: { ...next },
            notifyAt: new Date(notifyMs).toISOString(),
            minutesUntilNotify: Math.round((notifyMs - now.getTime()) / 60000),
            due: notifyMs <= now.getTime() && tideMs > now.getTime(),
          });
        } else {
          out.push({ alertId: alert.id, stationName: alert.stationName, error: "no upcoming tide" });
        }
      } catch (e) {
        out.push({ alertId: alert.id, stationName: alert.stationName, error: "noaa_unavailable" });
      }
    }
    return { ok: true, result: { alerts: out, count: out.length, checkedAt: now.toISOString() } };
  });

  /**
   * sea-surface-temp — sea surface temperature at a lat/lon from the
   * Open-Meteo Marine API (NOAA/Copernicus-derived SST). Returns the
   * current value plus a 24h series for a simple map / chart layer.
   * params: { lat, lon } OR { points: [{lat,lon,label?}, ...] } for a layer
   */
  registerLensAction("ocean", "sea-surface-temp", async (_ctx, _a, params = {}) => {
    const fetchSst = async (lat, lon) => {
      const data = await openMeteoJson({ kind: "marine", lat, lon, params: { hourly: "sea_surface_temperature", forecast_days: 1, timezone: "GMT" } });
      const h = data?.hourly || {};
      const temps = (h.sea_surface_temperature || []).filter((v) => Number.isFinite(v));
      const now = new Date().getUTCHours();
      return {
        current: h.sea_surface_temperature?.[now] ?? (temps[0] ?? null),
        series: (h.time || []).map((t, i) => ({ time: t, temp: h.sea_surface_temperature?.[i] ?? null })),
        min: temps.length ? Math.min(...temps) : null,
        max: temps.length ? Math.max(...temps) : null,
      };
    };
    try {
      if (Array.isArray(params.points) && params.points.length > 0) {
        const pts = params.points.slice(0, 25).map((p) => ({
          lat: ocLat(p?.lat), lon: ocLon(p?.lon), label: p?.label,
        }));
        if (pts.some((p) => p.lat == null || p.lon == null))
          {return { ok: false, error: "valid lat/lon required for every SST point" };}
        const layer = [];
        for (const p of pts) {
          const sst = await fetchSst(p.lat, p.lon);
          layer.push({ lat: p.lat, lon: p.lon, label: ocClean(p.label, 80) || `${p.lat},${p.lon}`, temp: sst.current });
        }
        return { ok: true, result: { layer, count: layer.length, source: "open-meteo-marine" } };
      }
      const lat = ocLat(params.lat);
      const lon = ocLon(params.lon);
      if (lat == null || lon == null) return { ok: false, error: "valid lat/lon (or points[]) required" };
      const sst = await fetchSst(lat, lon);
      return { ok: true, result: { lat, lon, ...sst, source: "open-meteo-marine" } };
    } catch (e) {
      return { ok: false, error: `sst data unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  /**
   * session-export — export the user's logged sessions as GPX or CSV.
   * params: { format: "gpx"|"csv", spotId? }
   * Returns { format, filename, mimeType, content }.
   */
  registerLensAction("ocean", "session-export", (ctx, _a, params = {}) => {
    const s = getOceanState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const k = vKeys(params, ["format", "spotId"], "session export"); if (k.error) return sErr(k.error);
    const fmt = vEnum(params.format, ["csv", "gpx"], "Export format"); if (fmt.error) return sErr(fmt.error);
    const format = fmt.value || "csv";
    let spotId = null;
    if (params.spotId !== undefined && params.spotId !== null && params.spotId !== "") {
      const r = vId(params.spotId, "Spot id"); if (r.error) return sErr(r.error); spotId = r.value;
    }
    const { lists, issues } = reconciledLists(s, ocActor(ctx));
    let sessions = lists.sessions;
    if (spotId) sessions = sessions.filter((x) => x.spotId === spotId);
    sessions = [...sessions].sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const spotOf = (id) => lists.spots.find((sp) => sp.id === id) || null;
    // Spreadsheet formula guard: text cells starting (after spaces)
    // with = + - @ or control/pipe/percent are apostrophe-prefixed so
    // a shared CSV cannot execute them. Numeric cells stay numeric.
    const esc = (v) => {
      const t = String(v == null ? "" : v);
      const guarded = typeof v === "string" && /^\s*[=+\-@\t\r|%]/.test(t) ? `'${t}` : t;
      return `"${guarded.replace(/"/g, '""')}"`;
    };
    const xmlEsc = (v) => String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const ts = new Date().toISOString().slice(0, 10);
    if (format === "csv") {
      const head = ["date", "spot", "kind", "lat", "lon", "waveHeightM", "waterTempC", "conditions", "rating", "notes"];
      const rows = sessions.map((se) => {
        const sp = spotOf(se.spotId);
        return [se.date, se.spotName, sp?.kind || "", sp?.lat ?? "", sp?.lon ?? "",
          se.waveHeightM ?? "", se.waterTempC ?? "", se.conditions ?? "", se.rating ?? "", se.notes ?? ""]
          .map(esc).join(",");
      });
      return { ok: true, result: { format: "csv", filename: `ocean-sessions-${ts}.csv`,
        mimeType: "text/csv", count: sessions.length, legacyReconciled: issues,
        content: [head.map(esc).join(","), ...rows].join("\n") } };
    }
    const wpts = sessions
      .map((se) => ({ se, sp: spotOf(se.spotId) }))
      .filter(({ sp }) => sp && sp.lat != null && sp.lon != null)
      .map(({ se, sp }) => {
        const desc = [
          se.conditions ? `Conditions: ${se.conditions}` : "",
          se.waveHeightM != null ? `Wave: ${se.waveHeightM}m` : "",
          se.waterTempC != null ? `Water: ${se.waterTempC}°C` : "",
          se.rating != null ? `Rating: ${se.rating}/5` : "",
          se.notes || "",
        ].filter(Boolean).join(" · ");
        return `  <wpt lat="${sp.lat}" lon="${sp.lon}">\n    <name>${xmlEsc(se.spotName)}</name>\n    <time>${xmlEsc(se.date)}T00:00:00Z</time>\n    <type>${xmlEsc(sp.kind)}</type>\n    <desc>${xmlEsc(desc)}</desc>\n  </wpt>`;
      });
    const gpx = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Concord-OS Ocean Lens" xmlns="http://www.topografix.com/GPX/1/1">\n  <metadata><name>Ocean Sessions</name><time>${new Date().toISOString()}</time></metadata>\n${wpts.join("\n")}\n</gpx>`;
    return { ok: true, result: { format: "gpx", filename: `ocean-sessions-${ts}.gpx`,
      mimeType: "application/gpx+xml", count: wpts.length,
      skipped: sessions.length - wpts.length, legacyReconciled: issues, content: gpx } };
  });
  // ─── The Tide Staff (approved look 2026-12-22 11:08 ET) ───
  // Waterline rises only to NOAA observed readings; prediction is
  // NOAA high/low hilo with labelled cosine interpolation between
  // bracketing extremes. No station, vessel, or alert state invented.
  function staffState() {
    const s = getOceanState(); if (!s) return null;
    ensureAlerts(s);
    if (!(s.staffReceipts instanceof Map)) s.staffReceipts = new Map();
    return s;
  }
  function staffBoard(ctx) {
    const s = staffState(); if (!s) return null;
    const userId = ocActor(ctx);
    const { lists, issues } = reconciledLists(s, userId);
    const sessions = [...lists.sessions].sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const spots = lists.spots.map((sp) => ({
      ...sp, sessionCount: sessions.filter((se) => se.spotId === sp.id).length,
    }));
    const alerts = lists.alerts;
    const rated = sessions.filter((x) => x.rating != null);
    const byKind = {};
    for (const sp of spots) byKind[sp.kind] = (byKind[sp.kind] || 0) + 1;
    return {
      spots, sessions, alerts, byKind,
      avgRating: rated.length ? Math.round((rated.reduce((n, x) => n + x.rating, 0) / rated.length) * 10) / 10 : null,
      ratedCount: rated.length,
      aisConfigured: Boolean(process.env.AISHUB_USERNAME),
      counts: { spots: spots.length, sessions: sessions.length, alerts: alerts.length,
        alertsEnabled: alerts.filter((a) => a.enabled).length },
      legacyReconciled: issues,
      note: "Choose a NOAA station to read its tide — no station is assumed. Live vessels need an AIS feed configured on the server; until then no vessel count is shown.",
    };
  }
  registerLensAction("ocean", "staff-board", (ctx, _a, params = {}) => {
    const k = vKeys(params, [], "staff board"); if (k.error) return sErr(k.error);
    const board = staffBoard(ctx);
    if (!board) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: board };
  });

  registerLensAction("ocean", "staff-tide", async (_ctx, _a, params = {}) => {
    const k = vKeys(params, ["stationId", "units", "when"], "staff tide"); if (k.error) return sErr(k.error);
    const stR = vStr(params.stationId, 40, "Station ID");
    if (stR.error) return sErr(stR.error);
    if (!stR.value) return { ok: false, error: "station_required", message: "Choose a NOAA station first — no station is assumed." };
    if (!/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(stR.value)) return sErr("Station ID must be a NOAA station code (letters, numbers, dashes).");
    const stationId = stR.value;
    const unitsR = vEnum(params.units, ["metric", "english"], "Units"); if (unitsR.error) return sErr(unitsR.error);
    const units = unitsR.value || "metric";
    if (params.when !== undefined && (typeof params.when !== "string" || params.when.length > 64 || !Number.isFinite(Date.parse(params.when))))
      {return sErr("When must be a real date and time.");}
    const when = params.when ? new Date(params.when) : new Date();
    const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
    const begin = ymd(new Date(when.getTime() - 86400000));
    const end = ymd(new Date(when.getTime() + 2 * 86400000));
    const fetchProduct = async (product, extra = {}) => {
      const qs = new URLSearchParams({
        product, application: "Concord-OS", begin_date: begin, end_date: end,
        datum: "MLLW", station: stationId, time_zone: "gmt", units, format: "json", ...extra,
      });
      const r = await fetchPublicUrl(`${NOAA_TIDES_BASE}?${qs.toString()}`);
      if (!r.ok) throw new Error(`noaa ${r.status}`);
      const data = await r.json();
      if (data.error) throw new Error("noaa error");
      return data;
    };
    const parseT = (t) => {
      const ms = Date.parse(String(t).replace(" ", "T") + "Z");
      return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
    };
    let predictions = null, observed = null, predError = false, obsError = false;
    try {
      const data = await fetchProduct("predictions", { interval: "hilo" });
      predictions = (data.predictions || [])
        .map((x) => ({ time: parseT(x.t), height: Number(x.v),
          type: x.type === "H" ? "high" : x.type === "L" ? "low" : String(x.type || "").toLowerCase() }))
        .filter((x) => x.time && Number.isFinite(x.height))
        .sort((a, b) => a.time.localeCompare(b.time));
      if (!predictions.length) predError = true;
    } catch { predError = true; }
    try {
      const data = await fetchProduct("water_level");
      const rows = (data.data || [])
        .map((x) => ({ time: parseT(x.t), height: Number(x.v) }))
        .filter((x) => x.time && Number.isFinite(x.height) && x.time <= when.toISOString())
        .sort((a, b) => a.time.localeCompare(b.time));
      const stride = Math.max(1, Math.ceil(rows.length / 240));
      observed = rows.filter((_, i) => i % stride === 0 || i === rows.length - 1);
      if (!observed.length) obsError = true;
    } catch { obsError = true; }
    if (predError && obsError) {
      return { ok: false, error: "noaa_unavailable",
        message: "NOAA tide data unreachable from this server — no waterline or prediction shown in its place." };
    }
    const latestObserved = observed?.length ? observed[observed.length - 1] : null;
    let predictedAtLatest = null;
    if (latestObserved && predictions?.length) {
      const t = Date.parse(latestObserved.time);
      const before = [...predictions].reverse().find((x) => Date.parse(x.time) <= t);
      const after = predictions.find((x) => Date.parse(x.time) > t);
      if (before && after) {
        const frac = (t - Date.parse(before.time)) / (Date.parse(after.time) - Date.parse(before.time));
        predictedAtLatest = Math.round((before.height
          + (after.height - before.height) * (1 - Math.cos(Math.PI * frac)) / 2) * 1000) / 1000;
      } else if (before) predictedAtLatest = before.height;
    }
    const nextOf = (type) => predictions?.find((x) => x.type === type && Date.parse(x.time) > when.getTime()) || null;
    return { ok: true, result: {
      stationId, units, heightUnit: units === "english" ? "ft" : "m", datum: "MLLW",
      when: when.toISOString(), fetchedAt: new Date().toISOString(),
      observed: observed || [], predictions: predictions || [],
      latestObserved, predictedAtLatest,
      gap: latestObserved && predictedAtLatest != null
        ? Math.round((latestObserved.height - predictedAtLatest) * 1000) / 1000 : null,
      nextHigh: nextOf("high"), nextLow: nextOf("low"),
      observedUnavailable: obsError, predictionUnavailable: predError,
      source: "NOAA CO-OPS Tides & Currents",
      basis: "Solid waterline = NOAA observed water_level readings (6-minute, GMT, MLLW), shown only up to the latest reading. Dashed prediction joins NOAA high/low (hilo) predictions; the value at the latest reading is cosine interpolation between bracketing extremes, labelled as interpolation, not an hourly NOAA product. Gap = observed minus interpolated prediction at the same time.",
      note: obsError
        ? "Observed water level unavailable from NOAA for this station/window — prediction only, no waterline invented."
        : predError
          ? "NOAA predictions unavailable — observed waterline only, no dashed prediction invented."
          : "Observed and predicted are separate NOAA products; the gap is computed at the latest observed reading.",
    } };
  });

  registerLensAction("ocean", "staff-alert-toggle", (ctx, _a, params = {}) => {
    const s = staffState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const k = vKeys(params, ["id", "enabled"], "alert toggle"); if (k.error) return sErr(k.error);
    const id = vId(params.id, "Alert id"); if (id.error) return sErr(id.error);
    if (params.enabled !== undefined && typeof params.enabled !== "boolean")
      {return sErr("Enabled must be true or false.");}
    const alert = ocAlerts(s, ocActor(ctx)).find((x) => isObj(x) && x.id === id.value);
    if (!alert) return { ok: false, error: "alert not found" };
    alert.enabled = params.enabled !== undefined ? params.enabled : !(alert.enabled === true);
    saveOcean();
    const board = staffBoard(ctx);
    const shown = board.alerts.find((x) => x.id === id.value) || alert;
    return { ok: true, result: { alert: shown, board,
      note: `Tide alert for ${shown.stationName} ${shown.enabled ? "on" : "off"}. Checking reads NOAA predictions; nothing is pushed to your phone from here.` } };
  });

  registerLensAction("ocean", "staff-export", (ctx, _a, params = {}) => {
    const k = vKeys(params, [], "staff export"); if (k.error) return sErr(k.error);
    const s = staffState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const { lists, issues } = reconciledLists(s, ocActor(ctx));
    const spots = lists.spots.map(({ sessionCount, ...rest }) => rest);
    const payload = {
      kind: "concord-tidestaff-export", version: 1, exportedAt: ocNow(),
      provenance: "Exported from Ocean The Tide Staff. Spots (including coordinates and notes), sessions and tide alerts (including on/off state) travel with this file — share carefully. NOAA/AIS source data does not travel.",
      legacyReconciled: issues,
      spots, sessions: lists.sessions, alerts: lists.alerts,
    };
    return { ok: true, result: { filename: "tidestaff-export.json",
      content: JSON.stringify(payload, null, 2), legacyReconciled: issues,
      note: "Tide Staff logbook exported — spots, sessions and alerts travel (including coordinates and notes); NOAA/AIS source data does not."
        + (issues.length ? ` ${issues.length} legacy record issue(s) reconciled in the export and named in legacyReconciled; stored records were not rewritten.` : "") } };
  });

  registerLensAction("ocean", "staff-import", (ctx, _a, params = {}) => {
    try {
      const s = staffState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const k = vKeys(params, ["content"], "staff import"); if (k.error) return sErr(k.error);
      const userId = ocActor(ctx);
      let payload = params?.content;
      if (typeof payload === "string") {
        if (Buffer.byteLength(payload, "utf8") > 2 * 1024 * 1024) return { ok: false, error: "invalid_import", message: "That file is over the 2 MB import cap — nothing was imported." };
        try { payload = JSON.parse(payload); } catch { return { ok: false, error: "invalid_import", message: "That file is not valid JSON — nothing was imported." }; }
      } else if (payload && typeof payload === "object") {
        // Object payloads obey the same 2 MB cap as file text.
        let serialized = null;
        try { serialized = JSON.stringify(payload); } catch { serialized = null; }
        if (!serialized || Buffer.byteLength(serialized, "utf8") > 2 * 1024 * 1024)
          {return { ok: false, error: "invalid_import", message: "That import is over the 2 MB import cap — nothing was imported." };}
      }
      if (!isObj(payload) || payload.kind !== "concord-tidestaff-export") {
        return { ok: false, error: "invalid_import", message: "That is not a Tide Staff export — nothing was imported." };
      }
      const allowedTop = ["kind", "version", "exportedAt", "provenance", "legacyReconciled", "spots", "sessions", "alerts"];
      const extraTop = Object.keys(payload).filter((x) => !allowedTop.includes(x));
      if (extraTop.length) return { ok: false, error: "invalid_import", message: `Unknown field(s) in import: ${extraTop.join(", ")} — nothing was imported.` };
      if (payload.version !== undefined && payload.version !== 1)
        {return { ok: false, error: "invalid_import", message: "That export version is not supported — nothing was imported." };}
      for (const kind of Object.keys(RECORD_SPECS)) {
        if (payload[kind] !== undefined && !Array.isArray(payload[kind]))
          {return { ok: false, error: "invalid_import", message: `${kind} must be a list — nothing was imported.` };}
        if (Array.isArray(payload[kind]) && payload[kind].length > RECORD_CAPS[kind])
          {return { ok: false, error: "invalid_import", message: `${kind} has ${payload[kind].length} rows, over the ${RECORD_CAPS[kind]} cap — nothing was imported.` };}
      }
      if (!Array.isArray(payload.spots))
        {return { ok: false, error: "invalid_import", message: "That is not a Tide Staff export — nothing was imported." };}
      // Strict validation of every row first: whole-refuse, no mutation.
      const issues = [];
      const cleaned = {};
      for (const kind of Object.keys(RECORD_SPECS)) {
        cleaned[kind] = cleanList(kind, payload[kind] || [], issues, true);
        const rawRows = payload[kind] || [];
        if (cleaned[kind].length !== rawRows.length)
          {return { ok: false, error: "invalid_import", message: `Import refused whole: ${issues[0] || `${kind} contains an invalid or duplicate row`} — nothing was imported.` };}
      }
      if (issues.length)
        {return { ok: false, error: "invalid_import", message: `Import refused whole: ${issues[0]} — nothing was imported.` };}
      // Unknown session→spot refs refuse whole (payload spots or landed spots).
      const { lists: existing } = reconciledLists(s, userId);
      const payloadSpotIds = new Set(cleaned.spots.map((x) => x.id));
      const existingSpotIds = new Set(existing.spots.map((x) => x.id));
      for (const se of cleaned.sessions) {
        if (se.spotId && !payloadSpotIds.has(se.spotId) && !existingSpotIds.has(se.spotId))
          {return { ok: false, error: "invalid_import", message: `Import refused whole: session ${se.id} references unknown spot ${se.spotId} — nothing was imported.` };}
      }
      const buckets = { spots: { imported: 0, deduped: 0 }, sessions: { imported: 0, deduped: 0 }, alerts: { imported: 0, deduped: 0 } };
      const rawArrays = { spots: ocSpots(s, userId), sessions: ocSessions(s, userId), alerts: ocAlerts(s, userId) };
      const prefixes = { spots: "spot", sessions: "ses", alerts: "alrt" };
      const spotMap = new Map(); // payload spot id -> landed spot id
      const landedSpotName = new Map();
      const existingSpotName = new Map(existing.spots.map((x) => [x.id, x.name]));
      for (const kind of ["spots", "sessions", "alerts"]) {
        for (const src of cleaned[kind]) {
          const draft = { ...src };
          delete draft.id; delete draft.importedFrom; delete draft.createdAt; delete draft.updatedAt; delete draft.loggedAt;
          if (kind === "sessions" && draft.spotId) {
            if (spotMap.has(draft.spotId)) {
              draft.spotId = spotMap.get(draft.spotId);
              if (landedSpotName.has(draft.spotId)) draft.spotName = landedSpotName.get(draft.spotId);
            } else if (existingSpotName.has(draft.spotId)) {
              // Session linked to an already-landed spot: the name is
              // server-derived from that spot, never the payload label.
              draft.spotName = existingSpotName.get(draft.spotId);
            }
          }
          const pool = reconciledLists(s, userId).lists[kind];
          const bySource = pool.find((x) => x.importedFrom === src.id || x.id === src.id);
          const identical = pool.find((x) => substantiveKey(x) === substantiveKey(draft));
          // Linkage-only change (session relinked to a changed spot):
          // update the landed row's linkage, never duplicate the log.
          if (!identical && kind === "sessions" && bySource) {
            const strip = (r) => { const { spotId, spotName, ...rest } = r; return substantiveKey(rest); };
            if (strip(bySource) === strip(draft)) {
              const stored = rawArrays.sessions.find((x) => isObj(x) && x.id === bySource.id);
              if (stored) { stored.spotId = draft.spotId; stored.spotName = draft.spotName; }
              buckets[kind].deduped++;
              continue;
            }
          }
          if (identical) {
            buckets[kind].deduped++;
            if (kind === "spots") { spotMap.set(src.id, identical.id); landedSpotName.set(identical.id, identical.name); }
            continue;
          }
          // Changed same-source row lands as a new row; sessions relink.
          const row = { id: ocId(prefixes[kind]), ...draft, importedFrom: src.id };
          if (kind === "sessions") row.loggedAt = ocNow(); else row.createdAt = ocNow();
          rawArrays[kind].push(row);
          buckets[kind].imported++;
          if (kind === "spots") { spotMap.set(src.id, row.id); landedSpotName.set(row.id, row.name); }
          void bySource;
        }
      }
      saveOcean();
      const importedTotal = buckets.spots.imported + buckets.sessions.imported + buckets.alerts.imported;
      const dedupedTotal = buckets.spots.deduped + buckets.sessions.deduped + buckets.alerts.deduped;
      return { ok: true, result: { deduped: importedTotal === 0 && dedupedTotal > 0,
        imported: buckets.spots.imported, sessionsImported: buckets.sessions.imported,
        alertsImported: buckets.alerts.imported, skipped: dedupedTotal, buckets,
        board: staffBoard(ctx),
        note: importedTotal
          ? `Imported ${buckets.spots.imported} spots, ${buckets.sessions.imported} sessions, ${buckets.alerts.imported} alerts (${dedupedTotal} identical rows deduped). Spot coordinates and notes travelled with the file; NOAA/AIS source data did not travel.`
          : "Already imported — no duplicates made." } };
    } catch (e) { return { ok: false, error: "invalid_import", message: "That import could not be read — nothing was imported." }; }
  });

  const staffCalendarLocks = new Map();
  async function withStaffCalendarLock(slotKey, fn) {
    const prev = staffCalendarLocks.get(slotKey) || Promise.resolve();
    let release;
    const gate = new Promise((r) => { release = r; });
    const chained = prev.then(() => gate);
    staffCalendarLocks.set(slotKey, chained);
    await prev.catch(() => {});
    try { return await fn(); }
    finally {
      release();
      if (staffCalendarLocks.get(slotKey) === chained) staffCalendarLocks.delete(slotKey);
    }
  }
  registerLensAction("ocean", "staff-calendar", async (ctx, _a, params = {}) => {
    const s = staffState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const k = vKeys(params, ["title", "start", "end", "description"], "staff calendar"); if (k.error) return sErr(k.error);
    const userId = ocActor(ctx);
    const titleR = vStr(params?.title, 160, "Tide window title"); if (titleR.error) return sErr(titleR.error);
    const title = titleR.value || "Tide window";
    const descR = vStr(params?.description, 500, "Description"); if (descR.error) return sErr(descR.error);
    if (typeof params?.start !== "string" || params.start.length > 64 || !Number.isFinite(Date.parse(params.start)))
      {return { ok: false, error: "invalid_date", message: "Give a real start time for the tide window." };}
    const startMs = Date.parse(params.start);
    let endMs = startMs + 30 * 60000;
    if (params.end !== undefined) {
      if (typeof params.end !== "string" || params.end.length > 64 || !Number.isFinite(Date.parse(params.end)) || Date.parse(params.end) <= startMs)
        {return { ok: false, error: "invalid_date", message: "Give a real end time after the start for the tide window." };}
      endMs = Date.parse(params.end);
    }
    const start = new Date(startMs).toISOString();
    const end = new Date(endMs).toISOString();
    const description = descR.value
      || "Ocean The Tide Staff tide window. Times from NOAA predictions as checked in Ocean; re-check before launching.";
    // Dedupe identity is the exact window (AUDIT-20 P2-5): title +
    // start + end + description. The title+start slot key only
    // serializes the lock and names pre-fix receipts, whose stored
    // end is unknown and so cannot confirm an exact window alone.
    const slotKey = `calendar:${userId}:${title.toLowerCase()}:${start}`;
    const key = `calendar:${userId}:${JSON.stringify([title.toLowerCase(), start, end, description])}`;
    let descHash = 5381;
    for (let i = 0; i < description.length; i++) descHash = ((descHash * 33) ^ description.charCodeAt(i)) >>> 0;
    const marker = `ocean-tidestaff:${start}:${end}:${title.toLowerCase()}:${descHash.toString(36)}`;
    return withStaffCalendarLock(slotKey, async () => {
      const normTime = (v) => {
        const ms = typeof v === "string" ? Date.parse(v) : NaN;
        return Number.isFinite(ms) ? new Date(ms).toISOString() : String(v || "");
      };
      // "alive" exact window verified, "changed" the receipt's event
      // exists with a different window, "gone" conclusively absent
      // (heal exactly-one), "unverifiable" search could not settle it.
      const verifyReceipt = async (existing) => {
        const searchFn = globalThis.__concordLensActions?.get?.("calendar.events-search");
        if (typeof searchFn !== "function") return "unverifiable";
        let conclusive = true;
        const queries = [title];
        const receiptMarker = existing.marker || marker;
        if (receiptMarker.length <= 200) queries.push(receiptMarker);
        for (const query of queries) {
          try {
            const sr = await searchFn({ actor: { userId }, userId }, { id: null, data: {}, meta: {} }, { query, limit: 100 });
            if (!sr || sr.ok === false) { conclusive = false; continue; }
            const events = sr?.result?.events || sr?.events || [];
            const total = sr?.result?.total ?? sr?.total;
            for (const e of events) {
              const isReceiptEvent = (existing.eventId && e.id === existing.eventId)
                || String(e.description || "").includes(receiptMarker)
                || (!existing.eventId && !existing.marker && e.title === title
                  && normTime(e.start) === start);
              if (!isReceiptEvent) continue;
              const windowExact = (!e.start || normTime(e.start) === start)
                && (!e.end || normTime(e.end) === end);
              return windowExact ? "alive" : "changed";
            }
            if (typeof total !== "number" || total > events.length) conclusive = false;
          } catch { conclusive = false; }
        }
        return conclusive ? "gone" : "unverifiable";
      };
      if (s.staffReceipts.has(key)) {
        const state = await verifyReceipt(s.staffReceipts.get(key) || {});
        if (state === "alive")
          {return { ok: true, result: { confirmed: true, deduped: true, note: "Already in Calendar for that exact tide window — verified alive, no duplicate made." } };}
        if (state === "changed")
          {return { ok: true, result: { confirmed: false, deduped: false, note: "The Calendar event for that tide window now ends at a different time — the requested window is not confirmed and no duplicate was made. Check Calendar before re-adding." } };}
        if (state === "unverifiable")
          {return { ok: true, result: { confirmed: false, deduped: false, note: "A Calendar receipt exists for that tide window but Calendar search could not verify the window is still there — it may have been moved or deleted. No duplicate was made and no window is confirmed." } };}
        s.staffReceipts.delete(key); // gone: heal exactly-one below
      } else if (s.staffReceipts.has(slotKey)) {
        const legacy = s.staffReceipts.get(slotKey) || {};
        const state = await verifyReceipt(legacy);
        if (state === "alive") {
          s.staffReceipts.set(key, { ...legacy, start, end, at: ocNow() });
          s.staffReceipts.delete(slotKey);
          saveOcean();
          return { ok: true, result: { confirmed: true, deduped: true, note: "Already in Calendar for that exact tide window — verified alive, no duplicate made." } };
        }
        if (state === "changed" || state === "unverifiable")
          {return { ok: true, result: { confirmed: false, deduped: false, note: "An earlier Calendar receipt exists for that tide start, but its window does not match or could not be verified against the requested end — no duplicate was made and the requested window is not confirmed." } };}
        s.staffReceipts.delete(slotKey); // gone: heal exactly-one below
      }
      const dispatch = globalThis.__concordLensActions?.get?.("calendar.events-create");
      if (!dispatch) return { ok: true, result: { confirmed: false, recordOnly: true, note: "Calendar dispatch unavailable — record-only here. No event was created anywhere else." } };
      let calEventId = null;
      try {
        const res = await dispatch({ actor: { userId }, userId }, { id: null, data: {}, meta: {} }, {
          title, start, end, allDay: false,
          description: `${description} [${marker}]`,
        });
        if (res?.ok === false) throw new Error(res.error || "calendar refused");
        calEventId = res?.result?.event?.id || res?.event?.id || res?.result?.id || null;
      } catch {
        return { ok: true, result: { confirmed: false, recordOnly: true, note: "Calendar did not confirm — record-only here. No event was created." } };
      }
      s.staffReceipts.set(key, { eventId: calEventId, marker, start, end, at: ocNow() });
      saveOcean();
      return { ok: true, result: { confirmed: true, deduped: false, note: `Tide window in Calendar for ${start}.` } };
    });
  });

  // Generic export: counts only, masked (no spot names, coordinates,
  // notes, station ids or receipts), raw state leg excluded.
  registerLensExportProvider("ocean", (ctx) => {
    const s = getOceanState(); if (!s) return [];
    const userId = ocActor(ctx);
    const { lists } = reconciledLists(s, userId);
    const counts = { spots: lists.spots.length, sessions: lists.sessions.length, alerts: lists.alerts.length };
    if (!Object.values(counts).some((n) => n > 0)) return [];
    return [{ id: `ocean-tidestaff-${userId}`, type: "ocean-tidestaff-log", title: "Ocean — The Tide Staff log",
      createdAt: null, updatedAt: null,
      content: `Ocean The Tide Staff: ${counts.spots} spots, ${counts.sessions} sessions, ${counts.alerts} alerts. Counts only in generic export; use Export log JSON in the Logbook room for the full record.`,
      data: { title: "Ocean — The Tide Staff log", counts } }];
  }, { excludeStateLeg: true });

}
