// server/lib/world-forecast.js
//
// Phase 9.3 (idea #16) — Concordia weather forecasting.
//
// Combines forward-sim (Layer 10) + drift-monitor + faction-strategy +
// embodied environment-sensor baselines into a 24h forecast DTU.
// Deterministic — same world state at compose time → same forecast.
//
// Output shape:
//   {
//     window_hours: 24,
//     weather: { kind, confidence, temperature_c },
//     ecology: { trend, ecosystem_score_delta },
//     factions: [{ id, predicted_kind, confidence }],
//     events: [{ kind, eta_hours, summary }],
//     drift: { likely_kind, severity },
//   }

// This file lives one directory level from server/domains/ (server/lib/ vs
// server/domains/), but both sit one level below server/ — the relative
// path to the heartbeat registry is identical either way.
import { registerHeartbeat } from "../emergent/heartbeat-registry.js";
import { checkPercent } from "./bounds.js";

export async function composeForecast(db, STATE, worldId) {
  if (!db || !worldId) return { ok: false, reason: "missing_inputs" };
  const out = {
    window_hours: 24,
    weather: null,
    ecology: null,
    factions: [],
    events: [],
    drift: null,
  };

  // Embodied env baseline → temperature + weather kind guess
  try {
    const sigMod = await import("./embodied/signals.js");
    const sig = sigMod.signalsForWorld(db, worldId, null);
    if (sig?.hasData) {
      out.weather = {
        kind: sig.weatherKind || null,
        confidence: sig.weatherKind ? 0.6 : null,
        temperature_c: sig.temperature ?? null,
        humidity_pct: normalizeHumidityPct(sig.humidity),
      };
    }
  } catch { /* embodied module optional */ }

  // Ecosystem score trend — naive: check current vs. STATE recent
  try {
    const w = STATE?.worlds?.get?.(worldId);
    out.ecology = {
      ecosystem_score: w?.ecosystem_score ?? 0,
      trend: w?.ecosystem_trend ?? "stable",
      ecosystem_score_delta: 0,
    };
  } catch { /* default */ }

  // Faction strategy — what each faction's next move probably is
  try {
    const rows = db.prepare(`
      SELECT faction_id, stance, momentum, next_move_at
      FROM faction_strategy_state
      ORDER BY next_move_at ASC LIMIT 10
    `).all();
    out.factions = rows.map(r => ({
      id: r.faction_id,
      predicted_kind: r.stance,
      momentum: r.momentum,
      eta_hours: r.next_move_at ? Math.max(0, (r.next_move_at - Date.now() / 1000) / 3600) : null,
      confidence: 0.42,
    }));
  } catch { /* table optional */ }

  // Forward-sim predictions — pull active for this world
  try {
    const preds = db.prepare(`
      SELECT subject_kind, subject_id, anticipated, confidence, expires_at
      FROM forward_predictions
      WHERE realised_at IS NULL AND (expires_at IS NULL OR expires_at > unixepoch())
      ORDER BY confidence DESC LIMIT 10
    `).all();
    out.events = preds.map(p => ({
      kind: p.subject_kind,
      summary: p.anticipated,
      eta_hours: p.expires_at ? Math.max(0, (p.expires_at - Date.now() / 1000) / 3600) : null,
      confidence: p.confidence,
    }));
  } catch { /* table optional */ }

  // Drift — most recent high-severity finding
  try {
    const dm = await import("../emergent/drift-monitor.js");
    const alerts = dm.getDriftAlerts ? dm.getDriftAlerts(STATE, { severity: "high" }) : [];
    if (Array.isArray(alerts) && alerts.length > 0) {
      const top = alerts[0];
      out.drift = { likely_kind: top.kind || top.type || "unknown", severity: top.severity || "high" };
    }
  } catch { /* drift-monitor optional */ }

  return { ok: true, worldId, forecast: out, composedAt: Date.now() };
}

export function persistForecast(db, worldId, forecast, composedBy = null) {
  if (!db || !worldId || !forecast) return { ok: false, reason: "missing_inputs" };
  try {
    ensureForecastTable(db);
    db.prepare(`
      INSERT INTO world_forecasts (world_id, forecast_json, composed_by) VALUES (?, ?, ?)
    `).run(worldId, JSON.stringify(forecast), composedBy ? String(composedBy) : null);
    return { ok: true };
  } catch (err) { return { ok: false, error: String(err?.message || err) }; }
}

export function recentForecast(db, worldId) {
  if (!db || !worldId) return null;
  try {
    const row = db.prepare(`
      SELECT forecast_json, composed_at FROM world_forecasts
      WHERE world_id = ? ORDER BY composed_at DESC LIMIT 1
    `).get(worldId);
    if (!row) return null;
    return { ...JSON.parse(row.forecast_json), composedAt: row.composed_at };
  } catch { return null; }
}

// ── Extension helpers (feature-parity backlog) ──────────────────────────────

function ensureForecastTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS world_forecasts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      world_id TEXT NOT NULL,
      forecast_json TEXT NOT NULL,
      composed_at INTEGER NOT NULL DEFAULT (unixepoch()),
      composed_by TEXT
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_forecasts_world ON world_forecasts(world_id, composed_at DESC)`);
  // FIX-forecast-002: archived forecasts are owned by their creator
  // (founder ruling, DUTCH-DECISIONS-46 #12). The table predates the
  // ruling: a table created before it has no creator column, so add it in
  // place (a new table is created with it, above). Rows persisted
  // before the stamp carry NULL: they belong to no one, and no owner's
  // export may claim them.
  const cols = db.prepare(`PRAGMA table_info(world_forecasts)`).all();
  if (!cols.some((c) => c.name === "composed_by")) {
    db.exec(`ALTER TABLE world_forecasts ADD COLUMN composed_by TEXT`);
  }
}

// Fail-CLOSED numeric guard (mirrors server/domains/literary.js#badNumericField).
// The forecast.* macros are registered INLINE in server.js, so the guard cannot
// live at the macro layer — it lives here, at the lib boundary the macros call.
// A caller that PASSES a numeric field (days/hours/limit) must pass a finite,
// non-negative, in-range one; an absent field is fine (the fn uses its default).
// Without this, a poisoned value (NaN/Infinity/1e308/negative) would silently
// clamp through Math.min/Math.max to a default rather than being rejected.
// Returns the offending key when poisoned, or null when clean.
function badNumericField(input, keys) {
  if (!input || typeof input !== "object") return null;
  for (const k of keys) {
    if (input[k] === undefined || input[k] === null) continue;
    const n = Number(input[k]);
    if (!Number.isFinite(n) || n < 0 || n > 1e6) return k;
  }
  return null;
}

// humidity_pct is a percent by contract: the embodied channel's own
// weather-kind thresholds read 75/80 as percents, and the macro suites seed
// 82 and pin it preserved through compose. Some world-sim writers record
// the channel at fraction scale, and the signal fold averages rows raw —
// so a fraction-scale value (0,1] is normalized to percent here, at
// compose, the one point every consumer (24h, multi-day, hourly, regional)
// reads from. Percent values pass through untouched.
export function normalizeHumidityPct(v) {
  if (typeof v !== "number" || !Number.isFinite(v)) return v ?? null;
  return v > 0 && v <= 1 ? Math.round(v * 100) : v;
}

// Deterministic 0..1 hash from a string — used to spread region anchors and
// to vary an extrapolated curve without inventing random data.
function strHash(s) {
  let h = 2166136261;
  const str = String(s);
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

// The 7 cognitive-geography districts as named regions. Each gets a stable
// world-space anchor cell derived from its key so per-region forecasts read
// real embodied_signal_log rows near that cell.
export const FORECAST_REGIONS = Object.freeze([
  { id: "commons",     name: "The Commons" },
  { id: "observatory", name: "The Observatory" },
  { id: "forge",       name: "The Forge" },
  { id: "archive",     name: "The Archive" },
  { id: "garden",      name: "The Garden" },
  { id: "gate",        name: "The Gate" },
  { id: "nursery",     name: "The Nursery" },
]);

export function regionAnchor(regionId) {
  // Spread anchors across a ~1.4km ring around origin, deterministic per id.
  const a = strHash(regionId) * Math.PI * 2;
  const r = 400 + strHash(`${regionId}:radius`) * 1000;
  return { x: Math.round(Math.cos(a) * r), z: Math.round(Math.sin(a) * r) };
}

// Multi-day outlook: a base 24h forecast composed now, then N daily windows
// each carrying a confidence that decays with distance and a temperature that
// drifts deterministically off the measured baseline. No invented weather —
// each day inherits the measured-baseline kind unless drift/faction signal
// pushes it. Confidence honestly degrades the further out we look.
export async function composeMultiDay(db, STATE, worldId, days = 7) {
  if (badNumericField({ days }, ["days"])) return { ok: false, error: "invalid_days" };
  const base = await composeForecast(db, STATE, worldId);
  if (!base.ok) return base;
  const n = Math.min(14, Math.max(2, parseInt(days, 10) || 7));
  const f = base.forecast;
  const baseTemp = f.weather?.temperature_c;
  const baseHum = f.weather?.humidity_pct;
  const baseConf = typeof f.weather?.confidence === "number" ? f.weather.confidence : null;
  const baseKind = f.weather?.kind || null;
  const dayMs = 86400000;
  const startTs = Math.floor(Date.now() / 1000);
  const outlook = [];
  for (let d = 0; d < n; d++) {
    // Confidence decays ~12%/day, floored at 0.12.
    const confidence = baseConf === null ? null : Math.max(0.12, baseConf * Math.pow(0.88, d));
    // Temperature drift: deterministic ±, magnitude grows slightly with range.
    const drift = baseTemp == null ? null
      : (strHash(`${worldId}:${d}:temp`) - 0.5) * (2 + d * 0.8);
    const humDrift = baseHum == null ? null
      : (strHash(`${worldId}:${d}:hum`) - 0.5) * (4 + d);
    outlook.push({
      day_index: d,
      date_ts: startTs + d * Math.round(dayMs / 1000),
      weather: {
        kind: baseKind,
        confidence: confidence === null ? null : Number(confidence.toFixed(3)),
        temperature_c: drift == null ? null : Number((baseTemp + drift).toFixed(1)),
        humidity_pct: humDrift == null ? null
          : Math.max(0, Math.min(100, Number((baseHum + humDrift).toFixed(0)))),
      },
    });
  }
  return { ok: true, worldId, days: n, base: f, outlook, composedAt: Date.now() };
}

// Hourly breakdown within the 24h window. Temperature follows a real diurnal
// cosine curve (coldest pre-dawn ~05:00, warmest ~15:00) anchored on the
// measured baseline; humidity is the inverse. Beyond the first day, a
// deterministic per-day drift (composeMultiDay's idiom) moves the curve, so
// a 48h window is not the first day tiled — the pure cosine is 24h-periodic
// and would repeat day 1 exactly. No fabricated readings — the curve is the
// standard diurnal model applied to the measured mean, drifted day-over-day
// exactly the way the multi-day outlook drifts.
export async function composeHourly(db, STATE, worldId, hours = 24) {
  if (badNumericField({ hours }, ["hours"])) return { ok: false, error: "invalid_hours" };
  const base = await composeForecast(db, STATE, worldId);
  if (!base.ok) return base;
  const n = Math.min(48, Math.max(6, parseInt(hours, 10) || 24));
  const f = base.forecast;
  const meanTemp = f.weather?.temperature_c;
  const meanHum = f.weather?.humidity_pct;
  const conf = typeof f.weather?.confidence === "number" ? f.weather.confidence : null;
  const amplitude = 4.5; // typical diurnal swing °C
  const startHour = new Date().getHours();
  const breakdown = [];
  for (let h = 0; h < n; h++) {
    const clock = (startHour + h) % 24;
    // Peak at 15:00, trough at 05:00 → phase shift of 9h.
    const phase = ((clock - 15) / 24) * Math.PI * 2;
    const factor = Math.cos(phase); // +1 warmest, -1 coldest
    // Day-over-day drift: day block 0 is exactly the diurnal curve (the
    // first 24h is unchanged); from day 1 on, the deterministic drift
    // composeMultiDay uses — keyed per day, magnitude growing with
    // distance — moves both series, so day 2 differs from day 1.
    const dayBlock = Math.floor(h / 24);
    const tempDrift = dayBlock === 0 ? 0
      : (strHash(`${worldId}:h${dayBlock}:temp`) - 0.5) * (2 + dayBlock * 0.8);
    const humDrift = dayBlock === 0 ? 0
      : (strHash(`${worldId}:h${dayBlock}:hum`) - 0.5) * (4 + dayBlock);
    breakdown.push({
      hour_offset: h,
      clock_hour: clock,
      temperature_c: meanTemp == null ? null
        : Number((meanTemp + factor * amplitude + tempDrift).toFixed(1)),
      humidity_pct: meanHum == null ? null
        : Math.max(0, Math.min(100, Number((meanHum - factor * 8 + humDrift).toFixed(0)))),
      confidence: conf === null ? null : Number((conf * Math.max(0.4, 1 - h * 0.02)).toFixed(3)),
    });
  }
  return { ok: true, worldId, hours: n, base: f, breakdown, composedAt: Date.now() };
}

// Per-region forecast — reads real embodied signals at each district anchor.
export async function composeRegional(db, STATE, worldId) {
  if (!db || !worldId) return { ok: false, reason: "missing_inputs" };
  let sigMod;
  try { sigMod = await import("./embodied/signals.js"); }
  catch { return { ok: false, reason: "signals_unavailable" }; }
  const regions = [];
  for (const reg of FORECAST_REGIONS) {
    const anchor = regionAnchor(reg.id);
    let sig = null;
    try { sig = sigMod.signalsForWorld(db, worldId, anchor); } catch { /* skip */ }
    regions.push({
      id: reg.id,
      name: reg.name,
      anchor,
      hasData: !!sig?.hasData,
      weather: sig?.hasData ? {
        kind: sig.weatherKind || null,
        temperature_c: sig.temperature ?? null,
        humidity_pct: normalizeHumidityPct(sig.humidity),
        air_quality: sig.airQuality ?? null,
        light: sig.light ?? null,
        noise: sig.noise ?? null,
        structural_stress: sig.structuralStress ?? null,
      } : null,
    });
  }
  return { ok: true, worldId, regions, composedAt: Date.now() };
}

// Forecast accuracy — compare each past persisted forecast against the
// forecast composed nearest the time it predicted (its 24h target). The
// "realized" reference is the persisted forecast whose composed_at is closest
// to past.composed_at + 24h. Both sides are real persisted rows. Read for
// what it is: this is a CONSISTENCY measure (a forecast against the model's
// own later forecast), not verification against observed weather — no
// realized-state observation enters the loop, and it derives on read from
// the archive (no stored samples, no writer). The panel is labelled
// accordingly; scoring against realized state would need an as-of
// embodied-signal read, which does not exist yet.
// A same-kind pair counts as agreement only within this temperature
// drift — beyond it the two forecasts describe different weather
// whatever the shared category label says (FIX-forecast-005).
const AGREEMENT_TEMP_TOLERANCE_C = 5;

export async function forecastAccuracy(db, worldId, limit = 20) {
  if (!db || !worldId) return { ok: false, reason: "missing_inputs" };
  if (badNumericField({ limit }, ["limit"])) return { ok: false, error: "invalid_limit" };
  try {
    ensureForecastTable(db);
    const rows = db.prepare(`
      SELECT forecast_json, composed_at FROM world_forecasts
      WHERE world_id = ? ORDER BY composed_at ASC, id ASC
    `).all(worldId);
    const parsedAll = rows.map(r => {
      let j = null;
      try { j = JSON.parse(r.forecast_json); } catch { /* skip */ }
      return { composedAt: r.composed_at, forecast: j };
    }).filter(x => x.forecast);
    // One forecast per instant (FIX-forecast-005): a double compose in the
    // same second persists two rows for one moment, and both used to score
    // as separate samples — the view showed duplicate samples with
    // identical timestamps. The later row is that instant's forecast;
    // earlier same-second rows are superseded.
    const byInstant = new Map();
    for (const x of parsedAll) byInstant.set(x.composedAt, x);
    const parsed = [...byInstant.values()].sort((a, b) => a.composedAt - b.composedAt);
    const scored = [];
    for (let i = 0; i < parsed.length; i++) {
      const p = parsed[i];
      const targetTs = p.composedAt + (p.forecast.window_hours || 24) * 3600;
      // Find the persisted forecast whose composed_at is closest to targetTs,
      // and at least 1h after p (so it actually observed the predicted window).
      let realized = null, bestGap = Infinity;
      for (let j = i + 1; j < parsed.length; j++) {
        const gap = Math.abs(parsed[j].composedAt - targetTs);
        if (parsed[j].composedAt > p.composedAt + 3600 && gap < bestGap) {
          bestGap = gap; realized = parsed[j];
        }
      }
      if (!realized) continue;
      const pred = p.forecast.weather || {};
      const real = realized.forecast.weather || {};
      let tempErr = null, kindHit = null;
      if (typeof pred.temperature_c === "number" && typeof real.temperature_c === "number") {
        tempErr = Number(Math.abs(pred.temperature_c - real.temperature_c).toFixed(2));
      }
      // Agreement must be plausible (FIX-forecast-005): the kind is a
      // coarse category, so a 15° forecast against a 0.5° realization of
      // the same kind used to count as agreement and the view read 100%
      // over wild swings. A sample agrees only when the kinds match AND,
      // where both temperatures are known, the drift is within the
      // consistency tolerance.
      if (pred.kind && real.kind) {
        kindHit = pred.kind === real.kind && (tempErr === null || tempErr <= AGREEMENT_TEMP_TOLERANCE_C);
      }
      scored.push({
        forecast_ts: p.composedAt,
        target_ts: targetTs,
        realized_ts: realized.composedAt,
        predicted_kind: pred.kind || null,
        realized_kind: real.kind || null,
        kind_hit: kindHit,
        // Rounded at the source (FIX-forecast-005): raw signal arithmetic
        // carries binary float noise (0.4800000000000002) that the view
        // rendered verbatim.
        predicted_temp_c: typeof pred.temperature_c === "number" ? Number(pred.temperature_c.toFixed(2)) : null,
        realized_temp_c: typeof real.temperature_c === "number" ? Number(real.temperature_c.toFixed(2)) : null,
        temp_abs_error_c: tempErr,
      });
    }
    const recent = scored.slice(-Math.min(100, Math.max(1, parseInt(limit, 10) || 20)));
    const kindScored = recent.filter(s => s.kind_hit !== null);
    const tempScored = recent.filter(s => s.temp_abs_error_c !== null);
    const summary = {
      sample_count: recent.length,
      kind_accuracy: kindScored.length
        ? Number((kindScored.filter(s => s.kind_hit).length / kindScored.length).toFixed(3))
        : null,
      mean_temp_error_c: tempScored.length
        ? Number((tempScored.reduce((a, s) => a + s.temp_abs_error_c, 0) / tempScored.length).toFixed(2))
        : null,
    };
    return { ok: true, worldId, summary, comparisons: recent };
  } catch (err) { return { ok: false, error: String(err?.message || err) }; }
}

// Historical archive — list persisted forecasts with extracted trend points.
export function forecastArchive(db, worldId, limit = 50) {
  if (!db || !worldId) return { ok: false, reason: "missing_inputs" };
  if (badNumericField({ limit }, ["limit"])) return { ok: false, error: "invalid_limit" };
  try {
    ensureForecastTable(db);
    const rows = db.prepare(`
      SELECT forecast_json, composed_at FROM world_forecasts
      WHERE world_id = ? ORDER BY composed_at DESC LIMIT ?
    `).all(worldId, Math.min(200, Math.max(1, parseInt(limit, 10) || 50)));
    const entries = rows.map(r => {
      let j = null;
      try { j = JSON.parse(r.forecast_json); } catch { /* skip */ }
      return {
        composed_at: r.composed_at,
        weather_kind: j?.weather?.kind ?? null,
        temperature_c: j?.weather?.temperature_c ?? null,
        humidity_pct: j?.weather?.humidity_pct ?? null,
        ecosystem_score: j?.ecology?.ecosystem_score ?? null,
        drift_kind: j?.drift?.likely_kind ?? null,
        event_count: Array.isArray(j?.events) ? j.events.length : 0,
      };
    }).filter(e => e.weather_kind !== null || e.temperature_c !== null || e.ecosystem_score !== null);
    // Trend points ascending for charting.
    const trend = [...entries].reverse();
    return { ok: true, worldId, count: entries.length, entries, trend };
  } catch (err) { return { ok: false, error: String(err?.message || err) }; }
}

// FIX-forecast-002: the caller's OWN archived forecasts — rows they
// composed (composed_by stamped at persist time). World archive reads
// (forecastArchive above) stay world-scoped by design: a world's weather
// is shared world state. Ownership governs the export, so the export's
// archive leg is creator-scoped here. NULL-composer rows (persisted
// before the stamp existed) belong to no one and are never returned.
export function ownArchivedForecasts(db, userId, limit = 200) {
  if (!db || !userId) return [];
  try {
    ensureForecastTable(db);
    const rows = db.prepare(`
      SELECT id, world_id, forecast_json, composed_at FROM world_forecasts
      WHERE composed_by = ? ORDER BY composed_at DESC, id DESC LIMIT ?
    `).all(String(userId), Math.min(1000, Math.max(1, parseInt(limit, 10) || 200)));
    return rows.map((r) => {
      let j = null;
      try { j = JSON.parse(r.forecast_json); } catch { /* skip */ }
      return { id: r.id, worldId: r.world_id, composedAt: r.composed_at, forecast: j };
    }).filter((x) => x.forecast);
  } catch { return []; }
}

// FIX-forecast-002: export-provider rows for the "forecast" domain —
// exactly the caller's own forecast records: their alert subscriptions
// and their archived forecasts, in the lens-export provider shape
// ({ id, title, type, createdAt, updatedAt, data }). Another user's
// alerts and forecasts, other worlds' unstamped history, and the shared
// world views are never part of a personal export.
export function forecastExportRows(db, userId, limit = 1000) {
  if (!db || !userId) return [];
  const cap = Math.min(1000, Math.max(1, parseInt(limit, 10) || 1000));
  // Operator baro records first: they used to append after alerts and
  // archived forecasts, so the cap could silently drop them (audit
  // 7-10 P3). Order is baro, alerts, archived; any omission at the
  // cap is named by a truncation row, never silent.
  const rows = [];
  try {
    ensureBaroTables(db);
    for (const place of baroPlaceList(db, userId).places)
      {rows.push({ id: `forecast-baro-place-${place.id}`, type: "forecast-baro-place", title: `Saved place — ${place.name}`, createdAt: place.createdAt ? new Date(place.createdAt * 1000).toISOString() : null, updatedAt: null, data: place });}
    for (const snap of baroSnapshotRows(db, userId))
      {rows.push({ id: `forecast-baro-snapshot-${snap.id}`, type: "forecast-baro-snapshot", title: `Weather snapshot — ${snap.placeName} (${snap.source})`, createdAt: new Date(snap.fetchedAt).toISOString(), updatedAt: null, data: snap });}
    for (const obs of baroObservationRows(db, userId))
      {rows.push({ id: `forecast-baro-observation-${obs.id}`, type: "forecast-baro-observation", title: `Observation — ${obs.placeName}`, createdAt: new Date(obs.observedAt).toISOString(), updatedAt: null, data: obs });}
  } catch { /* baro tables optional on legacy DBs */ }
  for (const sub of listAlertSubs(db, userId, null)) {
    const ts = sub.createdAt ? new Date(sub.createdAt * 1000).toISOString() : null;
    rows.push({
      id: `forecast-alert-${sub.id}`,
      type: "forecast-alert",
      title: `Forecast alert (${sub.kind}) — ${sub.worldId}`,
      createdAt: ts,
      updatedAt: ts,
      data: sub,
    });
  }
  for (const entry of ownArchivedForecasts(db, userId, 1000)) {
    const ts = entry.composedAt ? new Date(entry.composedAt * 1000).toISOString() : null;
    rows.push({
      id: `forecast-archive-${entry.id}`,
      type: "forecast-archive",
      title: `Archived forecast — ${entry.worldId}`,
      createdAt: ts,
      updatedAt: ts,
      data: { worldId: entry.worldId, composedAt: entry.composedAt, forecast: entry.forecast },
    });
  }
  if (rows.length <= cap) return rows;
  const kept = rows.slice(0, Math.max(0, cap - 1));
  kept.push({
    id: "forecast-export-truncated", type: "forecast-export-truncated",
    title: "Export truncated at cap — rows omitted, named",
    createdAt: null, updatedAt: null,
    data: { truncated: true, cap, total: rows.length, omitted: rows.length - kept.length,
      basis: "Generic export cap reached. Barograph places/snapshots/observations are ordered first, then alert subscriptions, then archived forecasts; omitted rows are counted here, never silently dropped. Use the Barograph provenance export for the full operator record." },
  });
  return kept;
}

// Evaluate a freshly composed forecast against a user's alert subscriptions.
// Returns the subset of subscriptions that the forecast trips. Pure function —
// callers own subscription storage.
export function evaluateAlerts(forecast, subscriptions) {
  const triggered = [];
  if (!forecast || !Array.isArray(subscriptions)) return triggered;
  const events = Array.isArray(forecast.events) ? forecast.events : [];
  const drift = forecast.drift;
  for (const sub of subscriptions) {
    const minConf = typeof sub.minConfidence === "number" ? sub.minConfidence : 0.6;
    const hits = [];
    if (sub.kind === "severe_event" || sub.kind === "any") {
      for (const ev of events) {
        if ((ev.confidence ?? 0) >= minConf) {
          hits.push({ type: "event", summary: ev.summary, eventKind: ev.kind, confidence: ev.confidence, eta_hours: ev.eta_hours });
        }
      }
    }
    if ((sub.kind === "drift" || sub.kind === "any") && drift) {
      const sev = String(drift.severity || "").toLowerCase();
      if (sev === "high" || sev === "critical") {
        hits.push({ type: "drift", driftKind: drift.likely_kind, severity: drift.severity });
      }
    }
    if (sub.kind === "weather" || sub.kind === "any") {
      const wkinds = Array.isArray(sub.weatherKinds) ? sub.weatherKinds : [];
      const w = forecast.weather;
      if (w && wkinds.length && wkinds.includes(w.kind) && (w.confidence ?? 0) >= minConf) {
        hits.push({ type: "weather", weatherKind: w.kind, confidence: w.confidence });
      }
    }
    if (hits.length) triggered.push({ subscriptionId: sub.id, kind: sub.kind, hits });
  }
  return triggered;
}

// ── Alert subscriptions — persisted per user, survive restart ────────────────

function ensureAlertTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS forecast_alert_subs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      world_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      min_confidence REAL NOT NULL DEFAULT 0.6,
      weather_kinds_json TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      last_fired_at INTEGER
    )
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_forecast_subs_user ON forecast_alert_subs(user_id)`);
}

// Create a subscription. kind ∈ severe_event|drift|weather|any.
export function createAlertSub(db, userId, params = {}) {
  if (!db || !userId) return { ok: false, reason: "missing_inputs" };
  try {
    ensureAlertTable(db);
    // An explicitly blank kind refuses (bad_kind below) — the old
    // `|| "severe_event"` silently defaulted it (FIX-forecast-004's
    // "blank kinds accepted"). Only an absent kind defaults.
    const kind = String(params.kind ?? "severe_event").toLowerCase();
    if (!["severe_event", "drift", "weather", "any"].includes(kind)) {
      return { ok: false, reason: "bad_kind" };
    }
    const worldId = String(params.worldId || "concordia-hub");
    // GB-1539 (FIX-forecast-004): minConfidence is a percent-class
    // value (0–1). It used to clamp silently into range; an
    // out-of-range floor now refuses in the bounds policy shape.
    if (params.minConfidence != null) {
      const badConf = checkPercent("minConfidence", Number(params.minConfidence) * 100);
      if (badConf) return badConf;
    }
    const minConfidence = Math.max(0, Math.min(1,
      typeof params.minConfidence === "number" ? params.minConfidence : 0.6));
    const weatherKinds = Array.isArray(params.weatherKinds)
      ? params.weatherKinds.map(String).map((s) => s.trim()).filter(Boolean).slice(0, 12) : [];
    // FIX-forecast-004 (live-walk clause): a weather-kind subscription
    // with no weather kinds is a blank subscription — it can never
    // match a kind, yet it was accepted and stored with a null kinds
    // list (walked live 2026-11-29: 'Weather kind' + empty kinds field
    // added a bare subscription). Refuse it in the bad_kind shape.
    if (kind === "weather" && weatherKinds.length === 0) {
      return { ok: false, reason: "weather_kinds_required" };
    }
    const id = `fas_${Date.now().toString(36)}_${String(strHash(`${userId}:${Date.now()}:${kind}`)).slice(2, 8)}`;
    db.prepare(`
      INSERT INTO forecast_alert_subs (id, user_id, world_id, kind, min_confidence, weather_kinds_json)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, userId, worldId, kind, minConfidence,
      weatherKinds.length ? JSON.stringify(weatherKinds) : null);
    return { ok: true, subscription: { id, worldId, kind, minConfidence, weatherKinds, createdAt: Math.floor(Date.now() / 1000) } };
  } catch (err) { return { ok: false, error: String(err?.message || err) }; }
}

function rowToSub(r) {
  let wk = [];
  try { wk = r.weather_kinds_json ? JSON.parse(r.weather_kinds_json) : []; } catch { /* skip */ }
  return {
    id: r.id,
    worldId: r.world_id,
    kind: r.kind,
    minConfidence: r.min_confidence,
    weatherKinds: wk,
    createdAt: r.created_at,
    lastFiredAt: r.last_fired_at ?? null,
  };
}

export function listAlertSubs(db, userId, worldId = null) {
  if (!db || !userId) return [];
  try {
    ensureAlertTable(db);
    const rows = worldId
      ? db.prepare(`SELECT * FROM forecast_alert_subs WHERE user_id = ? AND world_id = ? ORDER BY created_at DESC`).all(userId, worldId)
      : db.prepare(`SELECT * FROM forecast_alert_subs WHERE user_id = ? ORDER BY created_at DESC`).all(userId);
    return rows.map(rowToSub);
  } catch { return []; }
}

export function deleteAlertSub(db, userId, subId) {
  if (!db || !userId || !subId) return { ok: false, reason: "missing_inputs" };
  try {
    ensureAlertTable(db);
    const info = db.prepare(`DELETE FROM forecast_alert_subs WHERE id = ? AND user_id = ?`).run(subId, userId);
    return { ok: info.changes > 0, removed: info.changes };
  } catch (err) { return { ok: false, error: String(err?.message || err) }; }
}

// Edit a subscription in place (FIX-forecast-004's "no edit" leg). The id,
// world and fire history are the subscription's identity and never change;
// only kind / minConfidence / weatherKinds are editable. Validation mirrors
// createAlertSub exactly: an explicitly invalid kind refuses (bad_kind), an
// out-of-range confidence floor refuses in the bounds policy shape, and
// absent fields keep their current values. Ownership is enforced by the
// (id, user_id) scope on every read and write, as in deleteAlertSub.
export function updateAlertSub(db, userId, subId, params = {}) {
  if (!db || !userId || !subId) return { ok: false, reason: "missing_inputs" };
  try {
    ensureAlertTable(db);
    const row = db.prepare(`SELECT * FROM forecast_alert_subs WHERE id = ? AND user_id = ?`).get(subId, userId);
    if (!row) return { ok: false, reason: "not_found" };
    let kind = row.kind;
    if (params.kind != null) {
      kind = String(params.kind).toLowerCase();
      if (!["severe_event", "drift", "weather", "any"].includes(kind)) {
        return { ok: false, reason: "bad_kind" };
      }
    }
    let minConfidence = row.min_confidence;
    if (typeof params.minConfidence === "number") {
      const badConf = checkPercent("minConfidence", params.minConfidence * 100);
      if (badConf) return badConf;
      minConfidence = Math.max(0, Math.min(1, params.minConfidence));
    }
    let existingKinds = [];
    try { existingKinds = row.weather_kinds_json ? JSON.parse(row.weather_kinds_json) : []; } catch { /* keep [] */ }
    const weatherKinds = Array.isArray(params.weatherKinds)
      ? params.weatherKinds.map(String).slice(0, 12) : existingKinds;
    db.prepare(`
      UPDATE forecast_alert_subs SET kind = ?, min_confidence = ?, weather_kinds_json = ?
      WHERE id = ? AND user_id = ?
    `).run(kind, minConfidence,
      weatherKinds.length ? JSON.stringify(weatherKinds) : null, subId, userId);
    const updated = db.prepare(`SELECT * FROM forecast_alert_subs WHERE id = ? AND user_id = ?`).get(subId, userId);
    return { ok: true, subscription: rowToSub(updated) };
  } catch (err) { return { ok: false, error: String(err?.message || err) }; }
}

function markSubsFired(db, ids) {
  if (!db || !Array.isArray(ids) || !ids.length) return;
  try {
    const stmt = db.prepare(`UPDATE forecast_alert_subs SET last_fired_at = unixepoch() WHERE id = ?`);
    for (const id of ids) stmt.run(id);
  } catch { /* best-effort */ }
}

// Compose a fresh forecast, evaluate the user's subscriptions against it, and
// return the triggered alerts. Stamps last_fired_at on subscriptions that hit.
export async function checkAlerts(db, STATE, userId, worldId) {
  if (!db || !userId) return { ok: false, reason: "missing_inputs" };
  const wid = String(worldId || "concordia-hub");
  const subs = listAlertSubs(db, userId, wid);
  if (!subs.length) return { ok: true, worldId: wid, subscriptionCount: 0, triggered: [], forecastComposedAt: null };
  const base = await composeForecast(db, STATE, wid);
  if (!base.ok) return { ok: false, reason: base.reason || "compose_failed" };
  const triggered = evaluateAlerts(base.forecast, subs);
  markSubsFired(db, triggered.map(t => t.subscriptionId));
  return {
    ok: true,
    worldId: wid,
    subscriptionCount: subs.length,
    triggered,
    forecast: base.forecast,
    forecastComposedAt: base.composedAt,
  };
}

// ── Alert live-delivery sweep (Wave 4) ──────────────────────────────────────
//
// Closes docs/WAVE4_INVENTORY.md's forecast row: `checkAlerts` above was
// pull-only — nothing evaluated a user's subscriptions unless they clicked
// "Check against fresh forecast" in AlertSubscriptions.tsx. This heartbeat
// is the extension point the capability-map doc named explicitly: it calls
// `checkAlerts` per subscribed (user, world) pair on a clock and, on a real
// trigger, pushes a `forecast:alert-triggered` event to that user's socket
// room — the exact same real-time-to-a-connected-tab shape already shipped
// for `productivity:reminder-fired` (server/domains/productivity.js's
// productivity-reminder-sweep). Honest scope, identical to that precedent:
// this codebase has no service-worker Web Push pipeline, so there is no
// OS-level/desktop push here — only a live push to whichever tab(s) the
// user currently has open via socket.io. A user with no connected socket
// still gets their subscription correctly evaluated and `last_fired_at`
// stamped by `checkAlerts`/`markSubsFired` (unchanged) — there is just no
// live delivery for them, matching AlertSubscriptions.tsx's manual "Check
// against fresh forecast" fallback, which remains the correct path for a
// user who was offline when their alert tripped.
//
// Per-user realtime emit — same shape as domains/productivity.js's
// (non-exported, so re-implemented rather than imported) emitToUser and
// domains/collab.js#emitToUser / domains/message.js#emitToUserRoom: push to
// the `user:${userId}` room every authenticated socket auto-joins on
// connect (server.js:8535), reached through the global `_concordREALTIME`
// singleton so this lib-level module needs no import from server.js.
// Best-effort — a disconnected user is a silent no-op, the correct behavior
// of a realtime-only delivery channel.
function emitToUser(userId, name, payload) {
  const REALTIME = globalThis._concordREALTIME;
  try {
    REALTIME?.io?.to(`user:${userId}`).emit(name, { userId, ...payload, ts: Date.now() });
  } catch (_e) { /* best effort — client falls back to the manual "check now" path */ }
}

// Every subscribed (user, world) pair currently on file. `forecast_alert_subs`
// isn't scoped per-world sharding (unlike e.g. faction_strategy_state) — it's
// a small user-owned preferences table, so a single global sweep over all
// rows is the right shape (mirrors productivity-reminder-sweep's scope).
function listDistinctAlertSubscribers(db) {
  ensureAlertTable(db);
  return db.prepare(`
    SELECT DISTINCT user_id, world_id FROM forecast_alert_subs
  `).all();
}

// Cadence: frequency 20 on the 15s governor tick = ~5 minutes. Reasoning:
// unlike productivity reminders (minute-granularity, cheap in-memory Map
// scan), each subscriber checked here re-composes a full forecast
// (embodied-signal reads + faction-strategy + forward-prediction queries),
// so the sweep cost scales with distinct-subscriber count — this needs to
// stay well above the 15s tick floor. Severe-weather-class signals (drift
// severity, faction moves, forward predictions) also don't meaningfully
// change tick-to-tick; they're inputs with hour-scale horizons. 5 minutes
// is frequent enough that a genuinely severe/high-confidence event reaches
// a connected user promptly, without re-composing every subscriber's
// forecast on a cadence the underlying signals can't outrun. Kill-switch:
// CONCORD_FORECAST_ALERT_SWEEP=0.
registerHeartbeat("forecast-alert-sweep", {
  frequency: 20,
  scope: "global",
  handler: async ({ state, db } = {}) => {
    try {
      if (process.env.CONCORD_FORECAST_ALERT_SWEEP === "0") return { ok: true, skipped: "disabled" };
      if (!db) return { ok: true, skipped: "no_db" };
      let subscribers;
      try {
        subscribers = listDistinctAlertSubscribers(db);
      } catch (err) {
        return { ok: false, reason: "query_failed", error: String(err?.message || err) };
      }
      let checked = 0;
      let firedSubs = 0;
      let delivered = 0;
      for (const row of subscribers) {
        try {
          const userId = row && row.user_id;
          const worldId = row && row.world_id;
          if (!userId || !worldId) continue; // malformed row — skip, never abort the sweep
          const result = await checkAlerts(db, state, userId, worldId);
          checked += 1;
          if (!result || !result.ok) continue;
          const triggered = Array.isArray(result.triggered) ? result.triggered : [];
          if (!triggered.length) continue;
          firedSubs += triggered.length;
          try {
            emitToUser(userId, "forecast:alert-triggered", {
              worldId,
              triggered,
              forecastComposedAt: result.forecastComposedAt ?? null,
            });
            delivered += 1;
          } catch (_e) { /* one user's emit failing must not block the rest */ }
        } catch (_e) { /* one malformed subscriber row must not abort the sweep */ }
      }
      return { ok: true, checked, firedSubs, delivered };
    } catch (err) {
      return { ok: false, reason: "sweep_failed", error: String(err?.message || err) };
    }
  },
});

// ═══════════════════════════════════════════════════════════════════
//  The Barograph (approved look 2026-12-22) — saved real-weather
//  places, forecast snapshots with source/freshness, operator
//  observations compared against the snapshot they followed, and
//  decision cards computed from one hourly series. Consistency of
//  the world model stays forecastAccuracy above (model-vs-model,
//  labelled); real forecast-vs-observed lives here and never
//  inflates a single pairing into an accuracy score.
// ═══════════════════════════════════════════════════════════════════

function ensureBaroTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS baro_places (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL,
      lat REAL NOT NULL, lon REAL NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS baro_snapshots (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, place_name TEXT NOT NULL,
      lat REAL NOT NULL, lon REAL NOT NULL, fetched_at INTEGER NOT NULL,
      current_temp_c REAL, max_rain_pct_24h REAL, source TEXT NOT NULL DEFAULT 'Open-Meteo',
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS baro_observations (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, place_name TEXT NOT NULL,
      observed_at INTEGER NOT NULL, temp_c REAL, rained INTEGER, note TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE TABLE IF NOT EXISTS baro_calendar_receipts (
      user_id TEXT NOT NULL, receipt_key TEXT NOT NULL, event_id TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      PRIMARY KEY (user_id, receipt_key)
    );
  `);
}
function baroId(p) { return `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }
// Strict: non-strings and over-long values refuse — never coerced to
// "[object Object]" or silently truncated (standing check).
function baroClean(v, max = 120) {
  if (v == null) return "";
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t.length > max ? null : t;
}
function baroNum(v) {
  // Strict: numbers only. String coercion accepted hex ("0x29" -> 41)
  // as a latitude (audit 7-10 P2); the UI sends real numbers.
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
function baroLatLon(lat, lon) {
  const la = baroNum(lat), lo = baroNum(lon);
  if (la === null || lo === null) return null;
  if (!Number.isFinite(la) || la < -90 || la > 90) return null;
  if (!Number.isFinite(lo) || lo < -180 || lo > 180) return null;
  return { lat: Number(la.toFixed(4)), lon: Number(lo.toFixed(4)) };
}

export function baroPlaceSave(db, userId, params = {}) {
  if (!db || !userId) return { ok: false, error: "missing_inputs" };
  const name = baroClean(params.name, 80);
  if (!name) return { ok: false, error: "Place name required — the drum is labelled with a real place, never 'current location'." };
  const ll = baroLatLon(params.lat, params.lon);
  if (!ll) return { ok: false, error: "Latitude must be -90..90 and longitude -180..180." };
  try {
    ensureBaroTables(db);
    const dup = db.prepare(`SELECT id FROM baro_places WHERE user_id = ? AND lower(name) = lower(?)`).get(userId, name);
    if (dup) return { ok: false, error: `A saved place named "${name}" already exists.` };
    const place = { id: baroId("place"), name, ...ll, createdAt: Math.floor(Date.now() / 1000) };
    db.prepare(`INSERT INTO baro_places (id, user_id, name, lat, lon) VALUES (?, ?, ?, ?, ?)`)
      .run(place.id, userId, place.name, place.lat, place.lon);
    return { ok: true, place, note: `Place "${name}" saved at ${ll.lat}, ${ll.lon}. Real weather reads Open-Meteo for exactly these coordinates.` };
  } catch (err) { return { ok: false, error: String(err?.message || err) }; }
}

export function baroPlaceList(db, userId) {
  if (!db || !userId) return { ok: false, error: "missing_inputs", places: [] };
  try {
    ensureBaroTables(db);
    const places = db.prepare(`SELECT id, name, lat, lon, created_at FROM baro_places WHERE user_id = ? ORDER BY created_at ASC`).all(userId)
      .map(r => ({ id: r.id, name: r.name, lat: r.lat, lon: r.lon, createdAt: r.created_at }));
    return { ok: true, places };
  } catch (err) { return { ok: false, error: String(err?.message || err), places: [] }; }
}

export function baroPlaceDelete(db, userId, placeId) {
  if (!db || !userId || typeof placeId !== "string" || !placeId.trim()) return { ok: false, error: "Place id must be plain text — nothing was removed." };
  try {
    ensureBaroTables(db);
    const info = db.prepare(`DELETE FROM baro_places WHERE id = ? AND user_id = ?`).run(placeId, userId);
    if (!info.changes) return { ok: false, error: "place not found" };
    return { ok: true, removed: info.changes, note: "Saved place removed. Snapshots and observations for it stay in the archive." };
  } catch (err) { return { ok: false, error: String(err?.message || err) }; }
}

export function baroSnapshotSave(db, userId, params = {}) {
  if (!db || !userId) return { ok: false, error: "missing_inputs" };
  const placeName = baroClean(params.placeName, 80);
  if (!placeName) return { ok: false, error: "Place name required for a snapshot." };
  const ll = baroLatLon(params.lat, params.lon);
  if (!ll) return { ok: false, error: "Latitude must be -90..90 and longitude -180..180." };
  const fetchedAt = baroNum(params.fetchedAt);
  if (fetchedAt === null || fetchedAt <= 0) return { ok: false, error: "A snapshot needs the source fetch time as a number — freshness is never invented." };
  if (fetchedAt > Date.now() + 5 * 60 * 1000) return { ok: false, error: "Snapshot fetch time is in the future — a forecast fetched tomorrow cannot be saved today. Nothing was saved." };
  const temp = params.currentTempC == null ? null : baroNum(params.currentTempC);
  if (params.currentTempC != null && (temp === null || !Number.isFinite(temp) || temp < -80 || temp > 60)) return { ok: false, error: "Current temperature out of range (-80..60 °C)." };
  const rain = params.maxRainPct24h == null ? null : baroNum(params.maxRainPct24h);
  if (params.maxRainPct24h != null && (rain === null || !Number.isFinite(rain) || rain < 0 || rain > 100)) return { ok: false, error: "Rain probability must be 0-100%." };
  const sourceClean = baroClean(params.source, 60);
  if (sourceClean === null) return { ok: false, error: "Snapshot source must be plain text of 60 characters or fewer." };
  const source = sourceClean || "Open-Meteo";
  // Only the one real source this lens reads may be named; any other
  // label would be an unverifiable provenance claim (audit 7-10 P2).
  if (source !== "Open-Meteo") return { ok: false, error: "Snapshot source must be Open-Meteo, the source this lens actually reads — other provenance labels are not accepted." };
  try {
    ensureBaroTables(db);
    const dupSnap = db.prepare(`SELECT * FROM baro_snapshots WHERE user_id = ? AND lower(place_name) = lower(?) AND lat = ? AND lon = ? AND fetched_at = ? AND source = ? AND current_temp_c IS ? AND max_rain_pct_24h IS ?`)
      .get(userId, placeName, ll.lat, ll.lon, fetchedAt, source, temp === null ? null : Number(temp.toFixed(1)), rain === null ? null : Math.round(rain));
    if (dupSnap) return { ok: true, deduped: true, snapshot: { id: dupSnap.id, placeName: dupSnap.place_name, lat: dupSnap.lat, lon: dupSnap.lon, fetchedAt: dupSnap.fetched_at, currentTempC: dupSnap.current_temp_c, maxRainPct24h: dupSnap.max_rain_pct_24h, source: dupSnap.source }, note: "That exact snapshot is already saved — no duplicate was made." };
    const snapshot = {
      id: baroId("snap"), placeName, ...ll, fetchedAt,
      currentTempC: temp === null ? null : Number(temp.toFixed(1)),
      maxRainPct24h: rain === null ? null : Math.round(rain),
      source,
    };
    db.prepare(`INSERT INTO baro_snapshots (id, user_id, place_name, lat, lon, fetched_at, current_temp_c, max_rain_pct_24h, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(snapshot.id, userId, placeName, ll.lat, ll.lon, fetchedAt, snapshot.currentTempC, snapshot.maxRainPct24h, source);
    return { ok: true, snapshot, note: `Snapshot saved as reported from ${source} (fetched ${new Date(fetchedAt).toISOString().slice(0, 16).replace("T", " ")} UTC; source as reported by the saving client, not server-verified). Log what actually happens and the pair is compared honestly.` };
  } catch (err) { return { ok: false, error: String(err?.message || err) }; }
}

function baroSnapshotRows(db, userId) {
  return db.prepare(`SELECT * FROM baro_snapshots WHERE user_id = ? ORDER BY fetched_at DESC LIMIT 100`).all(userId)
    .map(r => ({ id: r.id, placeName: r.place_name, lat: r.lat, lon: r.lon, fetchedAt: r.fetched_at, currentTempC: r.current_temp_c, maxRainPct24h: r.max_rain_pct_24h, source: r.source }));
}
function baroObservationRows(db, userId) {
  return db.prepare(`SELECT * FROM baro_observations WHERE user_id = ? ORDER BY observed_at DESC LIMIT 100`).all(userId)
    .map(r => ({ id: r.id, placeName: r.place_name, observedAt: r.observed_at, tempC: r.temp_c, rained: r.rained === null ? null : r.rained === 1, note: r.note }));
}
function baroCompare(snapshot, observation) {
  if (!snapshot || !observation) return null;
  const tempAbsErrorC = snapshot.currentTempC !== null && observation.tempC !== null
    ? Number(Math.abs(snapshot.currentTempC - observation.tempC).toFixed(2)) : null;
  return {
    snapshotId: snapshot.id,
    snapshotFetchedAt: snapshot.fetchedAt,
    snapshotTempC: snapshot.currentTempC,
    snapshotMaxRainPct24h: snapshot.maxRainPct24h,
    observedTempC: observation.tempC,
    rained: observation.rained,
    tempAbsErrorC,
    basis: "Single saved snapshot compared with the observation that followed it — one pairing, not an accuracy score. Rain probability was the maximum over the snapshot's next 24 hours.",
  };
}

export function baroObservationAdd(db, userId, params = {}) {
  if (!db || !userId) return { ok: false, error: "missing_inputs" };
  const placeName = baroClean(params.placeName, 80);
  if (!placeName) return { ok: false, error: "Place name required for an observation." };
  const observedAt = params.observedAt == null ? Date.now() : baroNum(params.observedAt);
  if (observedAt === null || observedAt <= 0) return { ok: false, error: "Observation time must be a real numeric timestamp." };
  if (observedAt > Date.now() + 5 * 60 * 1000) return { ok: false, error: "Observation time is in the future — what has not happened yet cannot be recorded. Nothing was recorded." };
  const temp = params.tempC == null || params.tempC === "" ? null : baroNum(params.tempC);
  if (params.tempC != null && params.tempC !== "" && (temp === null || temp < -60 || temp > 60)) return { ok: false, error: "Observed temperature out of range (-60..60 °C) — nothing was recorded." };
  if (params.rained != null && typeof params.rained !== "boolean") return { ok: false, error: "Rained must be true, false, or left unstated — nothing was recorded." };
  const rained = params.rained === true ? true : params.rained === false ? false : null;
  const noteClean = baroClean(params.note, 300);
  if (noteClean === null) return { ok: false, error: "Observation note must be plain text of 300 characters or fewer — nothing was recorded." };
  try {
    ensureBaroTables(db);
    const dupObs = db.prepare(`SELECT * FROM baro_observations WHERE user_id = ? AND lower(place_name) = lower(?) AND observed_at = ? AND temp_c IS ? AND rained IS ? AND note IS ?`)
      .get(userId, placeName, observedAt, temp === null ? null : Number(temp.toFixed(1)), rained === null ? null : rained ? 1 : 0, noteClean || null);
    if (dupObs) return { ok: true, deduped: true, observation: { id: dupObs.id, placeName: dupObs.place_name, observedAt: dupObs.observed_at, tempC: dupObs.temp_c, rained: dupObs.rained === null ? null : dupObs.rained === 1, note: dupObs.note }, comparison: null, note: "That exact observation is already recorded — no duplicate was made." };
    const observation = {
      id: baroId("obs"), placeName, observedAt,
      tempC: temp === null ? null : Number(temp.toFixed(1)),
      rained, note: noteClean || null,
    };
    db.prepare(`INSERT INTO baro_observations (id, user_id, place_name, observed_at, temp_c, rained, note) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(observation.id, userId, placeName, observedAt, observation.tempC, rained === null ? null : rained ? 1 : 0, observation.note);
    const snapRow = db.prepare(`SELECT * FROM baro_snapshots WHERE user_id = ? AND lower(place_name) = lower(?) AND fetched_at <= ? ORDER BY fetched_at DESC LIMIT 1`)
      .get(userId, placeName, observedAt);
    const snapshot = snapRow ? { id: snapRow.id, fetchedAt: snapRow.fetched_at, currentTempC: snapRow.current_temp_c, maxRainPct24h: snapRow.max_rain_pct_24h } : null;
    const comparison = baroCompare(snapshot, observation);
    return { ok: true, observation, comparison,
      note: comparison
        ? `Observation recorded and compared with the saved snapshot from ${new Date(snapshot.fetchedAt).toISOString().slice(0, 16).replace("T", " ")} UTC.`
        : "Observation recorded. There is no saved snapshot for this place before it, so nothing is compared — save a snapshot first next time." };
  } catch (err) { return { ok: false, error: String(err?.message || err) }; }
}

export function baroBoard(db, userId) {
  if (!db || !userId) return { ok: false, error: "missing_inputs" };
  try {
    ensureBaroTables(db);
    const places = baroPlaceList(db, userId).places;
    const snapshots = baroSnapshotRows(db, userId);
    const observations = baroObservationRows(db, userId);
    const pairs = [];
    for (const obs of observations) {
      const snap = snapshots
        .filter(s => s.placeName.toLowerCase() === obs.placeName.toLowerCase() && s.fetchedAt <= obs.observedAt)
        .sort((a, b) => b.fetchedAt - a.fetchedAt)[0];
      const cmp = baroCompare(snap, obs);
      if (cmp) pairs.push({ observationId: obs.id, placeName: obs.placeName, observedAt: obs.observedAt, ...cmp });
    }
    const tempPairs = pairs.filter(p => p.tempAbsErrorC !== null);
    return {
      ok: true, places, snapshots, observations, pairs,
      comparisonSummary: {
        paired: pairs.length,
        meanTempAbsErrorC: tempPairs.length
          ? Number((tempPairs.reduce((n, p) => n + p.tempAbsErrorC, 0) / tempPairs.length).toFixed(2)) : null,
        basis: pairs.length
          ? `Mean absolute temperature difference over ${tempPairs.length} snapshot-observation pairing${tempPairs.length === 1 ? "" : "s"} — a small-sample record, not an accuracy score. No percent is shown until the sample earns one.`
          : "No snapshot-observation pairings yet — save a real-weather snapshot, then log what actually happens.",
      },
      note: "Real-weather snapshots carry their source (as reported by the saving client, not server-verified) and fetch time; observations are operator-recorded. World-model consistency is measured separately and labelled model-vs-model.",
    };
  } catch (err) { return { ok: false, error: String(err?.message || err) }; }
}

// Decision cards from ONE hourly series + the composed kind/confidence.
// Nothing here invents a rain probability: the world model carries kind
// and confidence, humidity is the dry-window signal and is named as such.
export function baroDecision(forecast, breakdown) {
  const weather = forecast?.weather || null;
  const series = Array.isArray(breakdown) ? breakdown : [];
  const wetKinds = ["rain", "storm", "snow", "drizzle", "thunderstorm", "showers"];
  let umbrella;
  if (!weather?.kind) {
    umbrella = { answer: "Unknown", basis: "No composed weather kind yet — compose the outlook first; no answer is invented." };
  } else if (wetKinds.includes(String(weather.kind).toLowerCase())) {
    umbrella = { answer: "Yes", basis: typeof weather.confidence === "number" ? `Composed kind is ${weather.kind} at ${Math.round(weather.confidence * 100)}% model confidence for the next ${forecast.window_hours || 24} hours. That is a kind + confidence, not a rain probability.` : `Composed kind is ${weather.kind} with no confidence number — none is invented. That is a kind, not a rain probability.` };
  } else {
    umbrella = { answer: "No", basis: typeof weather.confidence === "number" ? `Composed kind is ${weather.kind} at ${Math.round(weather.confidence * 100)}% model confidence — no wet kind in the composed window. Conditions can still change; the archive shows how consistent this model has been.` : `Composed kind is ${weather.kind} with no confidence number — no wet kind in the composed window, and no confidence is invented.` };
  }
  let dryWindow = null;
  const withHumidity = series.filter(h => typeof h.humidity_pct === "number");
  if (withHumidity.length >= 3) {
    let best = null;
    for (let i = 0; i + 3 <= series.length; i++) {
      const win = series.slice(i, i + 3);
      if (win.some(h => typeof h.humidity_pct !== "number")) continue;
      const meanHumidity = win.reduce((n, h) => n + h.humidity_pct, 0) / 3;
      const meanTemp = win.every(h => typeof h.temperature_c === "number")
        ? win.reduce((n, h) => n + h.temperature_c, 0) / 3 : null;
      if (!best || meanHumidity < best.meanHumidity) {
        best = { startOffset: win[0].hour_offset, endOffset: win[2].hour_offset + 1, startClock: win[0].clock_hour, endClock: (win[2].clock_hour + 1) % 24, meanHumidity: Math.round(meanHumidity), meanTempC: meanTemp === null ? null : Number(meanTemp.toFixed(1)) };
      }
    }
    if (best) dryWindow = { ...best, basis: "Driest 3-hour stretch by modelled humidity in the same hourly series — a humidity signal, not a rain guarantee." };
  }
  const confNow = series.length && typeof series[0].confidence === "number" ? series[0].confidence
    : typeof weather?.confidence === "number" ? weather.confidence : null;
  const confLater = series.length && typeof series[series.length - 1].confidence === "number"
    ? series[series.length - 1].confidence : null;
  const confidence = {
    now: confNow, later: confLater,
    words: confNow === null
      ? "No confidence series yet — no baseline, so no confidence number is invented."
      : `Model confidence starts at ${Math.round(confNow * 100)}% and decays to ${Math.round((confLater ?? confNow) * 100)}% by the end of the window — less certain later, shown as a widening band on the drum, never one certain number.`,
  };
  return { umbrella, dryWindow, confidence };
}

export function baroExport(db, userId) {
  if (!db || !userId) return { ok: false, error: "missing_inputs" };
  try {
    ensureBaroTables(db);
    const board = baroBoard(db, userId);
    const payload = {
      provenance: "Provenance: Forecast (The Barograph) export — operator records from Concord. Real-weather snapshots name their source (as reported by the saving client, not server-verified) and fetch time; observations are operator-recorded; world-model consistency is model-vs-model.",
      exportedAt: new Date().toISOString(),
      places: board.places, snapshots: board.snapshots,
      observations: board.observations, pairs: board.pairs,
      comparisonSummary: board.comparisonSummary,
      alertSubscriptions: listAlertSubs(db, userId, null),
      ownArchivedForecasts: ownArchivedForecasts(db, userId, 100),
    };
    return { ok: true, filename: "forecast-barograph.json", content: JSON.stringify(payload, null, 2),
      note: "Export downloaded with provenance — your places, snapshots, observations, alert subscriptions and own archived forecasts only." };
  } catch (err) { return { ok: false, error: String(err?.message || err) }; }
}

export async function baroCalendar(db, userId, params = {}) {
  if (!db || !userId) return { ok: false, error: "missing_inputs" };
  const date = baroClean(params.date, 10);
  const titleClean = baroClean(params.title, 120);
  if (date === null || titleClean === null) return { ok: false, error: "Alert date and title must be plain text (title 120 characters or fewer)." };
  const title = titleClean || "Forecast alert check";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))
    || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) {
    return { ok: false, error: "Alert date must be a real YYYY-MM-DD date." };
  }
  try {
    ensureBaroTables(db);
    const key = `${date}|${title.toLowerCase()}`;
    let existing = db.prepare(`SELECT event_id FROM baro_calendar_receipts WHERE user_id = ? AND receipt_key = ?`).get(userId, key);
    const marker = `forecast-baro:${key}`;
    if (existing) {
      // Stale-receipt heal: only a conclusive search showing the event
      // gone clears the receipt; then exactly one replacement is made.
      // Search unavailable/inconclusive = unverified, NOT confirmed
      // (audit 7-10 P2): no duplicate is made, none is claimed alive.
      const search = globalThis.__concordLensActions?.get?.("calendar.events-search");
      let verifiedAlive = false;
      if (typeof search === "function") {
        let alive = false; let conclusive = true;
        for (const query of [title, marker]) {
          try {
            const sr = await search({ actor: { userId }, userId }, { id: null, data: {}, meta: {} }, { query, limit: 100 });
            if (sr?.ok === false) { conclusive = false; continue; }
            const events = sr?.result?.events || sr?.events || [];
            const total = sr?.result?.total ?? sr?.total;
            if (events.some((e) => String(e.id) === String(existing.event_id))) { alive = true; verifiedAlive = true; }
            if (typeof total !== "number" || total > events.length) conclusive = false;
          } catch { conclusive = false; }
        }
        if (!alive && conclusive) {
          db.prepare(`DELETE FROM baro_calendar_receipts WHERE user_id = ? AND receipt_key = ?`).run(userId, key);
          existing = null;
        }
      }
      if (existing && verifiedAlive) return { ok: true, confirmed: true, deduped: true, eventId: existing.event_id, note: "Already in Calendar for that date and title — verified alive, no duplicate alert block was made." };
      if (existing) return { ok: true, confirmed: false, deduped: false, eventId: existing.event_id, note: "A Calendar receipt exists for that date and title but Calendar search could not verify the block is still there — it may have been moved or deleted. No duplicate was made and no reminder is confirmed." };
    }
    const fn = globalThis.__concordLensActions?.get?.("calendar.events-create");
    if (typeof fn !== "function") {
      return { ok: true, confirmed: false, deduped: false, note: "Calendar dispatch is not available — this alert check is record-only here and no reminder is claimed." };
    }
    const r = await fn({ actor: { userId }, userId }, { id: null, data: {}, meta: {} }, {
      title, description: `Forecast (The Barograph) alert check — open the Alerts room and check subscriptions against a fresh forecast. [${marker}]`,
      start: `${date}T09:00:00.000Z`, end: `${date}T09:30:00.000Z`, allDay: false,
    });
    const eventId = r?.result?.event?.id || r?.result?.id || r?.event?.id || null;
    if (!r?.ok || !eventId) {
      return { ok: true, confirmed: false, deduped: false, note: "Calendar did not confirm — this alert check is record-only here and no reminder is claimed." };
    }
    db.prepare(`INSERT INTO baro_calendar_receipts (user_id, receipt_key, event_id) VALUES (?, ?, ?)`).run(userId, key, String(eventId));
    return { ok: true, confirmed: true, deduped: false, eventId, note: `Alert check block in Calendar on ${date}. No push reminder is claimed.` };
  } catch (err) { return { ok: false, error: String(err?.message || err) }; }
}
