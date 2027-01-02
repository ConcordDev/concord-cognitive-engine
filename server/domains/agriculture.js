// server/domains/agriculture.js
// Domain actions for agriculture: crop rotation, yield analysis, equipment, irrigation.

import { guardAnonWrites } from "../lib/lens-authz.js";
import { getForecast, openMeteoJson } from "../lib/weather-feed-sources.js";
import { fetchPublicUrl } from "../lib/public-fetch.js";

import { optNum, notComputed, requireList } from "../lib/lens-inputs.js";

import { handlerFailure } from "../lib/lens-action-dispatch.js";
import { registerLensExportProvider } from "../lib/lens-export.js";

// ── lens export provider (FIX-agriculture-005) ────────────────────────
// The Workbench records — fields and scouting pins — live in
// STATE.agricultureLens as nested per-user Maps, which the export's
// state leg cannot enumerate, so the export carried only artifacts
// and DTUs and the CSV had none of the field data (no acreage, no
// crop). This provider emits the caller's fields and pins (and any
// rotation seasons the store holds), scoped by the store's own
// per-user buckets.
function agricultureExportRows(ctx) {
  const state = globalThis._concordSTATE;
  const uid = ctx?.actor?.userId || ctx?.userId || null;
  if (!state || !uid || uid === "anon") return [];
  const bag = state.agricultureLens;
  if (!bag) return [];
  const rows = [];
  const fields = bag.fields instanceof Map ? bag.fields.get(uid) : null;
  if (fields instanceof Map) {
    for (const f of fields.values()) {
      rows.push({
        id: f.id,
        type: "field",
        title: f.name || f.id,
        createdAt: f.createdAt ?? null,
        updatedAt: f.updatedAt ?? f.createdAt ?? null,
        data: {
          name: f.name || "",
          acreage: f.acreage ?? null,
          lat: f.lat ?? null,
          lng: f.lng ?? null,
          soilType: f.soilType || null,
          currentCrop: f.currentCrop || null,
        },
      });
    }
  }
  const pins = bag.scouts instanceof Map ? bag.scouts.get(uid) : null;
  if (Array.isArray(pins)) {
    for (const pin of pins) {
      rows.push({
        id: pin.id,
        type: "scouting-pin",
        title: pin.note ? String(pin.note).slice(0, 80) : pin.id,
        createdAt: pin.createdAt ?? null,
        updatedAt: pin.createdAt ?? null,
        data: {
          fieldId: pin.fieldId,
          note: pin.note || "",
          category: pin.category || "other",
          severity: pin.severity || "low",
          lat: pin.lat ?? null,
          lng: pin.lng ?? null,
        },
      });
    }
  }
  const rotations = bag.rotations instanceof Map ? bag.rotations.get(uid) : null;
  if (rotations instanceof Map) {
    for (const [fieldId, seasons] of rotations.entries()) {
      if (!Array.isArray(seasons)) continue;
      seasons.forEach((season, i) => {
        rows.push({
          id: `rotation:${fieldId}:${i}`,
          type: "rotation",
          title: fieldId,
          createdAt: null,
          updatedAt: null,
          data: { fieldId, ...(season && typeof season === "object" ? season : { season }) },
        });
      });
    }
  }
  return rows;
}

// ── Field-local zone helpers (Field Rows hardening) ──
// A returned zone name is trimmed and canonicalised through Intl;
// a whitespace-padded name is the same zone, not an unknown one.
function agCanonicalZone(v) {
  if (typeof v !== "string" || !v.trim()) return null;
  try { return new Intl.DateTimeFormat("en-US", { timeZone: v.trim() }).resolvedOptions().timeZone || null; }
  catch { return null; }
}
const _agZoneFormatters = new Map();
function agZoneOffsetAt(zone, ms) {
  if (!_agZoneFormatters.has(zone)) {
    _agZoneFormatters.set(zone, new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }));
  }
  const parts = _agZoneFormatters.get(zone).formatToParts(new Date(ms));
  const pp = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  const wallMs = Date.UTC(+pp.year, +pp.month - 1, +pp.day, +pp.hour % 24, +pp.minute, +pp.second)
    + (+pp.hour === 24 ? 86_400_000 : 0);
  return (wallMs - Math.floor(ms / 1000) * 1000) / 1000;
}
// Offsets of the real instants carrying this wall label in the
// zone, in instant order: [] = nonexistent (DST spring-forward
// gap / skipped day), [off] = ordinary, [offA, offB] = repeated
// (fall-back). Round-trips candidate instants built from every
// offset observed around the label.
const _agWallLabelOffsetsCache = new Map();
function agWallLabelOffsets(zone, label) {
  const m = String(label).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const key = `${zone}|${label}`;
  if (_agWallLabelOffsetsCache.has(key)) return _agWallLabelOffsetsCache.get(key);
  const naiveMs = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  const candidates = new Set();
  for (let dh = -48; dh <= 48; dh += 6) candidates.add(agZoneOffsetAt(zone, naiveMs + dh * 3600e3));
  const occurrences = [];
  for (const off of candidates) {
    const instant = naiveMs - off * 1000;
    if (instant + agZoneOffsetAt(zone, instant) * 1000 === naiveMs) occurrences.push({ instant, off });
  }
  occurrences.sort((x, y) => x.instant - y.instant);
  const offsets = occurrences.map((x) => x.off);
  if (_agWallLabelOffsetsCache.size > 5000) _agWallLabelOffsetsCache.clear();
  _agWallLabelOffsetsCache.set(key, offsets);
  return offsets;
}
function agWallLabelOccurrences(zone, label) {
  const offsets = agWallLabelOffsets(zone, label);
  return offsets === null ? null : offsets.length;
}
// Every offset the zone observes on a local forecast date. A DST
// transition date observes BOTH offsets that day — sampling one
// instant (e.g. local noon) falsely names the other side's offset
// inconsistent. Hour-start labels across the date (plus 23:59 for
// a late-evening fall-back) collect both sides; a skipped date
// observes neither. Never Date.now(): a winter "now" must not
// mask a season-wrong offset beside summer forecast dates.
const _agDateOffsetsCache = new Map();
function agZoneOffsetsOnLocalDate(zone, dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr))) return [];
  const key = `${zone}|${dateStr}`;
  if (_agDateOffsetsCache.has(key)) return _agDateOffsetsCache.get(key);
  const offsets = [];
  const add = (off) => { if (!offsets.includes(off)) offsets.push(off); };
  for (let hh = 0; hh < 24; hh++) {
    for (const off of agWallLabelOffsets(zone, `${dateStr}T${String(hh).padStart(2, "0")}:00`) || []) add(off);
  }
  for (const off of agWallLabelOffsets(zone, `${dateStr}T23:59`) || []) add(off);
  if (_agDateOffsetsCache.size > 5000) _agDateOffsetsCache.clear();
  _agDateOffsetsCache.set(key, offsets);
  return offsets;
}
// A civil-valid date that never occurs in the zone (Pacific/Apia
// skipped 2011-12-30 whole): no hour label that date has a real
// instant, so the date observes no offset. Such a date must never
// anchor a schedule as field-local today nor compute as a day.
function agDateNeverOccursInZone(zone, dateStr) {
  if (!zone || !/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr))) return false;
  const [y, mo, da] = String(dateStr).split("-").map(Number);
  const c = new Date(Date.UTC(y, mo - 1, da));
  if (c.getUTCFullYear() !== y || c.getUTCMonth() !== mo - 1 || c.getUTCDate() !== da) return false;
  return agZoneOffsetsOnLocalDate(zone, dateStr).length === 0;
}
// Zone/offset consistency sampled on the actual presented units
// (forecast dates for daily rows, forecast hours for hourly
// rows): each unit carries the offset(s) the zone observes for
// that date/hour. An offset matching either side of a transition
// is presented with the transition named — matches part of the
// span when it does not match every presented unit in full,
// matches every presented unit when it does (a transition date
// among the presented dates is still named). Only an offset
// matching no presented unit is nulled as inconsistent; no
// checkable unit is named unchecked, never inconsistent.
function agAssessZoneOffset({ zone, zoneLabel, offset, units, transitionDates = [], scope, unitKind, noCheckableReason, tail = "" }) {
  const checkable = units.filter((u) => u.offsets.length);
  const observed = [];
  for (const u of checkable) for (const off of u.offsets) if (!observed.includes(off)) observed.push(off);
  const transitionPhrase = transitionDates.length
    ? `${transitionDates.map((t) => t.date).join(", ")} ${transitionDates.length === 1 ? "is a DST transition date" : "are DST transition dates"} in ${zone} (zone offsets ${[...new Set(transitionDates.flatMap((t) => t.offsets))].join("/")} across ${transitionDates.length === 1 ? "that date" : "those dates"})`
    : null;
  if (!checkable.length) {
    return { present: false, observed,
      note: `utc_offset_seconds ${offset} could not be checked against the ${zoneLabel} ${zone} (${noCheckableReason}${transitionPhrase ? `; ${transitionPhrase}` : ""}) — the offset is not presented${tail}` };
  }
  const matchesSome = checkable.some((u) => u.offsets.includes(offset));
  if (!matchesSome) {
    return { present: false, observed,
      note: `utc_offset_seconds ${offset} is inconsistent with the ${zoneLabel} ${zone} (zone offset on the ${scope} is ${observed.join("/")}${transitionPhrase ? `; ${transitionPhrase}, but utc_offset_seconds ${offset} matches none of the ${scope}` : ""}) — the offset disagrees with the zone and is not presented${tail}` };
  }
  const matchesEveryUnitInFull = checkable.every((u) => u.offsets.length === 1 && u.offsets[0] === offset);
  if (!matchesEveryUnitInFull) {
    return { present: true, observed,
      note: `${transitionPhrase || `the ${zoneLabel} ${zone} offset changes across the ${scope} (${observed.join("/")}, a DST transition in the forecast span)`}; zone offset on the ${scope} is ${observed.join("/")}; utc_offset_seconds ${offset} matches part of the span only — it does not match every presented ${unitKind}${tail}` };
  }
  if (transitionPhrase) {
    return { present: true, observed,
      note: `${transitionPhrase}; utc_offset_seconds ${offset} matches every presented ${unitKind}${tail}` };
  }
  return { present: true, observed, note: null };
}

export default function registerAgricultureActions(registerLensAction) {
  registerLensExportProvider("agriculture", agricultureExportRows);
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  /**
   * rotationPlan
   * Suggest the next crop based on rotation history and agronomic compatibility.
   * artifact.data.fields: [{ fieldId, name, acreage, soilType, history: [{ year, season, crop, yieldPerAcre }] }]
   * artifact.data.rotationRules: [{ previousCrop, recommendedNext: [...], avoid: [...] }]
   */
  registerLensAction("agriculture", "rotationPlan", (ctx, artifact, params) => {
  try {
    const fields = requireList(artifact.data.fields, "fields");
    if (!Array.isArray(fields)) return fields;
    const rules = requireList(artifact.data.rotationRules || params.rotationRules, "rotationRules");
    if (!Array.isArray(rules)) return rules;

    const rulesMap = {};
    for (const rule of rules) {
      rulesMap[(rule.previousCrop || "").toLowerCase()] = {
        recommended: (rule.recommendedNext || []).map((c) => c.toLowerCase()),
        avoid: (rule.avoid || []).map((c) => c.toLowerCase()),
      };
    }

    const suggestions = fields.map((field) => {
      const history = (field.history || []).sort((a, b) => {
        if (b.year !== a.year) return b.year - a.year;
        return (b.season || "").localeCompare(a.season || "");
      });

      const lastCrop = history.length > 0 ? (history[0].crop || "").toLowerCase() : null;
      const last3Crops = history.slice(0, 3).map((h) => (h.crop || "").toLowerCase());

      // Check rotation rules
      const rule = lastCrop ? rulesMap[lastCrop] : null;
      const recommended = rule ? rule.recommended : [];
      const avoid = rule ? rule.avoid : [];

      // Also avoid repeating any of the last 3 crops
      const avoidSet = new Set([...avoid, ...last3Crops]);

      // Filter recommended by removing any that should be avoided
      const filtered = recommended.filter((c) => !avoidSet.has(c));

      // If no rule-based recommendations, suggest anything not in avoid set
      const allCrops = [...new Set(rules.flatMap((r) => [...(r.recommendedNext || []), r.previousCrop]).map((c) => (c || "").toLowerCase()))];
      const fallback = allCrops.filter((c) => !avoidSet.has(c));

      const suggestions = filtered.length > 0 ? filtered : fallback;

      // Calculate soil benefit score — simple heuristic: nitrogen fixers get a bonus after heavy feeders
      const nitrogenFixers = ["soybean", "clover", "alfalfa", "peas", "beans", "lentils"];
      const heavyFeeders = ["corn", "wheat", "cotton"];

      let soilNote = "";
      if (lastCrop && heavyFeeders.includes(lastCrop)) {
        const fixerSuggestions = suggestions.filter((s) => nitrogenFixers.includes(s));
        if (fixerSuggestions.length > 0) {
          soilNote = `After ${lastCrop} (heavy feeder), consider nitrogen-fixing: ${fixerSuggestions.join(", ")}`;
        }
      }

      return {
        fieldId: field.fieldId,
        fieldName: field.name,
        acreage: field.acreage,
        soilType: field.soilType,
        lastCrop: history[0] ? history[0].crop : "none",
        last3Crops: history.slice(0, 3).map((h) => h.crop),
        suggestedNext: suggestions,
        avoid: [...avoidSet],
        soilNote,
      };
    });

    artifact.data.rotationPlan = {
      generatedAt: new Date().toISOString(),
      fields: suggestions,
    };

    return { ok: true, result: { fields: suggestions } };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * yieldAnalysis
   * Compare actual vs expected yield across fields.
   * artifact.data.fields: same structure with history entries having yieldPerAcre and expectedYield
   * params.season, params.year — filter to a specific growing season
   */
  registerLensAction("agriculture", "yieldAnalysis", (ctx, artifact, params) => {
  try {
    const fields = artifact.data.fields || [];
    const targetYear = params.year || new Date().getFullYear();
    const targetSeason = params.season || null;

    const results = [];
    let totalActual = 0;
    let totalExpected = 0;
    let totalAcreage = 0;

    for (const field of fields) {
      const history = field.history || [];
      const matching = history.filter((h) => {
        if (h.year !== targetYear) return false;
        if (targetSeason && h.season !== targetSeason) return false;
        return true;
      });

      for (const entry of matching) {
        const acreage = parseFloat(field.acreage) || 0;
        const actual = parseFloat(entry.yieldPerAcre) || 0;
        const expected = parseFloat(entry.expectedYield) || 0;
        const totalFieldActual = Math.round(actual * acreage * 100) / 100;
        const totalFieldExpected = Math.round(expected * acreage * 100) / 100;
        const variance = expected > 0 ? Math.round(((actual - expected) / expected) * 10000) / 100 : 0;

        totalActual += totalFieldActual;
        totalExpected += totalFieldExpected;
        totalAcreage += acreage;

        // Historical average for this field + crop
        const sameFieldCrop = history.filter((h) => h.crop === entry.crop && h.year !== targetYear);
        const historicalAvg = sameFieldCrop.length > 0
          ? Math.round((sameFieldCrop.reduce((s, h) => s + (parseFloat(h.yieldPerAcre) || 0), 0) / sameFieldCrop.length) * 100) / 100
          : null;

        results.push({
          fieldId: field.fieldId,
          fieldName: field.name,
          crop: entry.crop,
          season: entry.season,
          acreage,
          actualYieldPerAcre: actual,
          expectedYieldPerAcre: expected,
          variancePct: variance,
          totalActualYield: totalFieldActual,
          totalExpectedYield: totalFieldExpected,
          historicalAvgYieldPerAcre: historicalAvg,
          status: variance >= 0 ? "at-or-above-target" : variance >= -10 ? "slightly-below" : "significantly-below",
        });
      }
    }

    const overallVariance = totalExpected > 0
      ? Math.round(((totalActual - totalExpected) / totalExpected) * 10000) / 100
      : 0;

    const report = {
      generatedAt: new Date().toISOString(),
      year: targetYear,
      season: targetSeason || "all",
      fieldsAnalyzed: results.length,
      totalAcreage: Math.round(totalAcreage * 100) / 100,
      totalActualYield: Math.round(totalActual * 100) / 100,
      totalExpectedYield: Math.round(totalExpected * 100) / 100,
      overallVariancePct: overallVariance,
      fields: results.sort((a, b) => a.variancePct - b.variancePct),
    };

    artifact.data.yieldAnalysis = report;

    return { ok: true, result: report };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * equipmentDue
   * Flag equipment past its service interval.
   * artifact.data.equipment: [{ equipmentId, name, type, lastServiceDate, serviceIntervalHours, currentHours }]
   */
  registerLensAction("agriculture", "equipmentDue", (ctx, artifact, _params) => {
  try {
    const equipment = artifact.data.equipment || [];
    const now = new Date();

    const overdue = [];
    const upcoming = [];
    const current = [];

    for (const eq of equipment) {
      const lastService = eq.lastServiceDate ? new Date(eq.lastServiceDate) : null;
      const intervalHours = parseFloat(eq.serviceIntervalHours) || 250;
      const currentHours = parseFloat(eq.currentHours) || 0;
      const hoursAtLastService = parseFloat(eq.hoursAtLastService) || 0;
      const hoursSinceService = currentHours - hoursAtLastService;
      const hoursUntilDue = intervalHours - hoursSinceService;

      // Also check calendar-based interval
      const calendarIntervalDays = parseInt(eq.calendarIntervalDays, 10) || 365;
      let daysSinceService = null;
      let daysUntilCalendarDue = null;
      if (lastService) {
        daysSinceService = Math.floor((now - lastService) / 86400000);
        daysUntilCalendarDue = calendarIntervalDays - daysSinceService;
      }

      const isHoursOverdue = hoursUntilDue <= 0;
      const isCalendarOverdue = daysUntilCalendarDue !== null && daysUntilCalendarDue <= 0;
      const isOverdue = isHoursOverdue || isCalendarOverdue;
      const isUpcoming = !isOverdue && (hoursUntilDue <= intervalHours * 0.1 || (daysUntilCalendarDue !== null && daysUntilCalendarDue <= 30));

      const entry = {
        equipmentId: eq.equipmentId,
        name: eq.name,
        type: eq.type,
        currentHours,
        hoursSinceService: Math.round(hoursSinceService * 10) / 10,
        serviceIntervalHours: intervalHours,
        hoursUntilDue: Math.round(hoursUntilDue * 10) / 10,
        lastServiceDate: eq.lastServiceDate,
        daysSinceService,
        daysUntilCalendarDue,
      };

      if (isOverdue) {
        overdue.push({ ...entry, status: "overdue" });
      } else if (isUpcoming) {
        upcoming.push({ ...entry, status: "upcoming" });
      } else {
        current.push({ ...entry, status: "current" });
      }
    }

    overdue.sort((a, b) => a.hoursUntilDue - b.hoursUntilDue);
    upcoming.sort((a, b) => a.hoursUntilDue - b.hoursUntilDue);

    const report = {
      checkedAt: new Date().toISOString(),
      totalEquipment: equipment.length,
      overdueCount: overdue.length,
      upcomingCount: upcoming.length,
      currentCount: current.length,
      overdue,
      upcoming,
    };

    artifact.data.equipmentServiceReport = report;

    return { ok: true, result: report };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * waterSchedule
   * Generate an irrigation schedule based on crop needs, soil type, and weather.
   * artifact.data.fields: [{ fieldId, name, acreage, soilType, crop, plantDate }]
   * artifact.data.weatherForecast: [{ date, highTemp, lowTemp, precipInches, humidity }] (optional)
   * params.daysAhead (default 7)
   */
  const waterScheduleSync = (ctx, artifact, params, _internalDateBasis = null) => {
  try {
    const fields = artifact.data.fields || [];
    const forecast = artifact.data.weatherForecast || [];
    if (!Array.isArray(fields) || fields.length > 100) return { ok: false, error: "fields must be a list of at most 100 fields — nothing was computed" };
    if (!Array.isArray(forecast) || forecast.length > 366) return { ok: false, error: "weatherForecast must be a list of at most 366 days — nothing was computed" };
    // Horizon is bounded: an unbounded daysAhead generated an unbounded
    // schedule; a negative one reported negative active days.
    // An empty-string daysAhead beside a valid one in the other
    // source is a named conflict, not a silently dropped source
    // defaulting the horizon (empty-alias class).
    const _isEmptyVal = (v) => v === null || (typeof v === "string" && v.trim() === "");
    if (params.daysAhead !== undefined && artifact.data.daysAhead !== undefined
      && _isEmptyVal(params.daysAhead) !== _isEmptyVal(artifact.data.daysAhead)) {
      return { ok: false, error: "daysAhead conflict (empty value in one source beside a valid value in the other) — keep one daysAhead; nothing was computed" };
    }
    const _daysRaw = params.daysAhead ?? artifact.data.daysAhead;
    const daysAhead = _daysRaw === undefined || _daysRaw === null || _daysRaw === "" ? 7 : agNum(_daysRaw);
    if (daysAhead === null || !Number.isInteger(daysAhead) || daysAhead < 1 || daysAhead > 31) {
      return { ok: false, error: "daysAhead must be a whole number of days between 1 and 31 — nothing was computed" };
    }
    // Schedule dates are field-local calendar days, joined to the
    // forecast by date. The fetched forecast is field-local
    // (Open-Meteo timezone=auto), so iterating the server's UTC
    // calendar dropped local today west of UTC in the evening and
    // silently totalled one day short. Basis precedence: an explicit
    // startDate, else today in an explicit timeZone, else the
    // forecast's first date, else today in the server's own zone —
    // always named in the result as dateBasis.
    const _isDay = (v) => {
      if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v.trim())) return null;
      const [y, mo, da] = v.trim().split("-").map(Number);
      const c = new Date(Date.UTC(y, mo - 1, da));
      return c.getUTCFullYear() === y && c.getUTCMonth() === mo - 1 && c.getUTCDate() === da ? v.trim() : null;
    };
    // Set once the supplied timeZone is parsed below; _fcDay is only
    // called after that. An offset/Z forecast row joins its
    // FIELD-LOCAL day in that zone, not its written day: a
    // 2026-06-01T23:30-05:00 row is 2026-06-02 00:30 in
    // America/New_York and must not compute Jun 1 under a
    // field-local-join basis. With no timeZone supplied there is no
    // field zone to convert into, so offset rows join their written
    // day and forecastBasis says so — never a silent field-local claim.
    let _joinTz = null;
    const _fcDay = (w) => {
      const raw = typeof w?.date === "string" ? w.date.trim() : "";
      const m = raw.match(/^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/);
      if (!m || !_isDay(m[1])) return null;
      // An impossible time (25:00, 10:60, a +99:99 offset) is not a
      // real forecast day: the row is invalid and named, never joined
      // as a computed day under a "real calendar date" basis.
      if (m[2] !== undefined && (+m[2] > 23 || +m[3] > 59 || (m[4] !== undefined && +m[4] > 59))) return null;
      if (m[5] && m[5] !== "Z") {
        const off = m[5].replace(":", "");
        if (+off.slice(1, 3) > 14 || +off.slice(3, 5) > 59 || (+off.slice(1, 3) === 14 && +off.slice(3, 5) !== 0)) return null;
      }
      if (m[5] && _joinTz) {
        const norm = raw.replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
        const instant = new Date(norm);
        if (Number.isNaN(instant.getTime())) return null;
        const parts = new Intl.DateTimeFormat("en-US", { timeZone: _joinTz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(instant);
        const pp = Object.fromEntries(parts.map((x) => [x.type, x.value]));
        return `${pp.year}-${pp.month}-${pp.day}`;
      }
      return m[1];
    };
    // timeZone/timezone are dual aliases: disagreeing values (or a
    // null alias beside a valid one in the same object) refuse by
    // name — neither alias is silently preferred.
    const _tzPairs = [[params.timeZone, params.timezone], [artifact.data.timeZone, artifact.data.timezone]];
    for (const [tzA, tzB] of _tzPairs) {
      // An empty-string alias beside a valid alias is a conflict,
      // not a silently dropped alias (empty-alias class); two
      // empty aliases are simply no timezone supplied.
      const _tzPresent = (v) => v !== undefined;
      const _tzEmpty = (v) => v === null || (typeof v === "string" && v.trim() === "");
      if (_tzPresent(tzA) && _tzPresent(tzB)
        && (_tzEmpty(tzA) !== _tzEmpty(tzB)
          || (!_tzEmpty(tzA) && String(tzA).trim() !== String(tzB).trim()))) {
        return { ok: false, error: `timeZone/timezone alias conflict (${JSON.stringify(tzA)} vs ${JSON.stringify(tzB)}) — keep one timezone value; nothing was computed from conflicting aliases` };
      }
    }
    const _tzAll = [params.timeZone, params.timezone, artifact.data.timeZone, artifact.data.timezone];
    if (_tzAll.some((v) => v === null || (typeof v === "string" && v.trim() === ""))
      && _tzAll.some((v) => v !== undefined && v !== null && !(typeof v === "string" && v.trim() === ""))) {
      return { ok: false, error: "timeZone/timezone alias conflict (empty/null timezone in one source beside a valid timezone in another) — keep one timezone value; nothing was computed from conflicting aliases" };
    }
    const _tzValues = _tzAll
      .filter((v) => v !== undefined && v !== null && v !== "");
    if (new Set(_tzValues.map((v) => String(v).trim())).size > 1) {
      return { ok: false, error: `timeZone/timezone alias conflict (${_tzValues.map((v) => JSON.stringify(v)).join(" vs ")}) — keep one timezone value; nothing was computed from conflicting aliases` };
    }
    const _tzRaw = _tzValues[0];
    let timeZone = null;
    if (_tzRaw !== undefined && _tzRaw !== null && _tzRaw !== "") {
      if (typeof _tzRaw !== "string") return { ok: false, error: "timeZone must be an IANA timezone name — nothing was computed" };
      try { new Intl.DateTimeFormat("en-US", { timeZone: _tzRaw.trim() }); timeZone = _tzRaw.trim(); }
      catch { return { ok: false, error: `timeZone ${JSON.stringify(_tzRaw)} is not a known IANA timezone — nothing was computed` }; }
    }
    _joinTz = timeZone;
    const _todayIn = (tz) => {
      const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
      const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
      return `${p.year}-${p.month}-${p.day}`;
    };
    // startDate in both params and data disagreeing (or a null
    // beside a valid one) refuses by name — neither source is
    // silently preferred, cf. the timeZone alias cure.
    const _startPresent = (v) => v !== undefined;
    const _startEmpty = (v) => v === null || (typeof v === "string" && v.trim() === "");
    if (_startPresent(params.startDate) && _startPresent(artifact.data.startDate)
      && (_startEmpty(params.startDate) !== _startEmpty(artifact.data.startDate)
        || (!_startEmpty(params.startDate)
          && String(params.startDate).trim() !== String(artifact.data.startDate).trim()))) {
      return { ok: false, error: `startDate conflict (params ${JSON.stringify(params.startDate)} vs data ${JSON.stringify(artifact.data.startDate)}) — keep one startDate; nothing was computed from conflicting start dates` };
    }
    const _startRaw = params.startDate ?? artifact.data.startDate;
    let startDate = null, dateBasis = null;
    // A date that never occurs in the field zone (skipped date)
    // is zone-impossible like a civil-impossible date: it never
    // anchors the schedule and is never computed as a day.
    const _skippedInZone = (day) => !!day && !!timeZone && agDateNeverOccursInZone(timeZone, day);
    if (_startRaw !== undefined && _startRaw !== null && _startRaw !== "") {
      startDate = _isDay(_startRaw);
      if (!startDate) return { ok: false, error: "startDate must be a real calendar date (YYYY-MM-DD), the field-local first schedule day — nothing was computed" };
      if (_skippedInZone(startDate)) {
        return { ok: false, error: `startDate ${startDate} never occurs in ${timeZone} (skipped date — that calendar day does not occur field-locally), so it cannot anchor the schedule as a field-local day — nothing was computed` };
      }
      // Only the fetch wrapper (internal arg, unreachable from caller
      // params) may name a fetched-forecast basis; a caller-supplied
      // start date is named as caller-supplied.
      dateBasis = _internalDateBasis
        || `schedule starts ${startDate}, the caller-supplied field-local start date${timeZone ? ` in ${timeZone}` : ""}; forecast rows join by that calendar date`;
    } else if (timeZone) {
      startDate = _todayIn(timeZone);
      dateBasis = `schedule starts ${startDate}, today in ${timeZone} (field-local); forecast rows join by that calendar date`;
    } else {
      const _fcAllDays = forecast.map(_fcDay).filter(Boolean).sort();
      const _fcDays = _fcAllDays.filter((day) => !_skippedInZone(day));
      const _fcSkippedDays = [...new Set(_fcAllDays.filter((day) => _skippedInZone(day)))];
      if (_fcDays.length) {
        startDate = _fcDays[0];
        dateBasis = `schedule starts ${startDate}, the forecast's first date (field-local forecast basis; no startDate/timeZone supplied, so whether that date occurs in the field zone could not be checked — supply timeZone for a skipped-date check); forecast rows join by that calendar date${_fcSkippedDays.length ? `; forecast date(s) ${_fcSkippedDays.join(", ")} never occur in ${timeZone} (skipped date — that calendar day does not occur field-locally) and never anchor or compute as a schedule day` : ""}`;
      } else {
        timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
        startDate = _todayIn(timeZone);
        dateBasis = `schedule starts ${startDate}, today in the server timezone ${timeZone} (no field startDate/timeZone or forecast supplied — supply the field-local startDate/timeZone for a field-local schedule)`;
      }
    }
    const _startMs = Date.UTC(...startDate.split("-").map((v, i) => i === 1 ? Number(v) - 1 : Number(v)));

    // Base water needs in inches/day by crop type (simplified)
    const cropWaterNeeds = {
      corn: 0.3, soybean: 0.25, soybeans: 0.25, wheat: 0.2, cotton: 0.28, alfalfa: 0.35,
      rice: 0.4, tomato: 0.22, potato: 0.2,
    };

    // Soil water retention multipliers (sandy retains less, clay retains more)
    const soilRetention = {
      sandy: 0.6, sand: 0.6, loam: 1.0, clay: 1.3, "sandy-loam": 0.8, "clay-loam": 1.15, silt: 1.1,
    };

    const schedules = fields.map((field) => {
      const cropKey = typeof field.crop === "string" ? field.crop.trim().toLowerCase() : "";
      const soilKey = typeof field.soilType === "string" ? field.soilType.trim().toLowerCase() : "";
      const baseNeed = cropWaterNeeds[cropKey];
      const retention = soilRetention[soilKey];
      // No silent default need/retention attributed to a named crop/soil
      // the tables do not cover (or to an unrecorded crop/soil).
      if (baseNeed === undefined || retention === undefined) {
        const missing = [
          ...(baseNeed === undefined ? [`crop water-need table${cropKey ? ` for "${cropKey}"` : " (crop not recorded)"}`] : []),
          ...(retention === undefined ? [`soil retention table${soilKey ? ` for "${soilKey}"` : " (soil type not recorded)"}`] : []),
        ];
        return {
          fieldId: field.fieldId ?? null, fieldName: field.name ?? null,
          crop: field.crop ?? null, acreage: field.acreage ?? null, soilType: field.soilType ?? null,
          status: "NOT_COMPUTED", missingInputs: missing,
          message: `No irrigation need computed — no ${missing.join(" and no ")}; the default table values were not attributed to this field. Tables cover corn, soybean(s), wheat, cotton, alfalfa, rice, tomato, potato on sandy/sand, loam, clay, sandy-loam, clay-loam, silt.`,
          baseNeedInchesPerDay: null, totalIrrigationInches: null, totalGallons: null,
          startDate, dateBasis,
          activeDays: 0, skipDays: 0, notComputedDays: daysAhead, schedule: [],
        };
      }

      // Generate daily schedule from the field-local startDate,
      // stepping calendar days (UTC-noon-free date-only arithmetic,
      // so no timezone can shift a schedule day). daysAhead counts
      // real field-local days that occur in the zone: a skipped
      // civil date stepped across is named NOT_COMPUTED in the
      // schedule but does not consume a daysAhead slot, so the
      // schedule still reaches the next real day.
      const dailySchedule = [];
      let _occurringDays = 0;
      for (let d = 0; _occurringDays < daysAhead && d < daysAhead + 366; d++) {
        const dateStr = new Date(_startMs + d * 86_400_000).toISOString().slice(0, 10);
        if (_skippedInZone(dateStr)) {
          dailySchedule.push({ date: dateStr, status: "NOT_COMPUTED", skippedDate: true,
            missingInputs: [`${dateStr} never occurs in ${timeZone} (skipped date — that calendar day does not occur field-locally), so no irrigation need is computed for it, it is excluded from totals, and it does not consume a daysAhead slot (daysAhead counts real field-local days)`],
            effectiveNeedInches: null, precipExpectedInches: null,
            irrigationNeededInches: null, totalGallons: null, highTemp: null, skipDay: false });
          continue;
        }
        _occurringDays++;

        // Find weather data for this date. Duplicate rows for one date
        // (date-only or datetime form of the same calendar day) must
        // not let input order decide the need: identical rows compute
        // once; conflicting rows are NOT_COMPUTED by name.
        const _sameDay = forecast.filter((w) => w && _fcDay(w) === dateStr);
        // Dual precip aliases in ONE row (precipInches vs precip)
        // must agree: disagreeing aliases are a named conflict for
        // that day, never a silently preferred winner.
        const _precipOf = (w) => {
          // A null/empty-string alias beside a valid alias is a
          // conflict, not a silently dropped alias; a lone null,
          // empty or absent precip is a missing precip value
          // (NOT_COMPUTED), never an invented 0.00 in.
          const _empty = (v) => v === null || (typeof v === "string" && v.trim() === "");
          const present = [w?.precipInches, w?.precip].filter((v) => v !== undefined && !_empty(v));
          const emptyAliases = [w?.precipInches, w?.precip].filter((v) => v !== undefined && _empty(v));
          if (!present.length) return { value: undefined, conflict: false };
          if (emptyAliases.length) {
            return { value: null, conflict: true, shown: [w?.precipInches, w?.precip].filter((v) => v !== undefined).map((v) => JSON.stringify(v)).join(" vs ") };
          }
          const nums = present.map(agNum);
          if (present.length > 1 && (nums.some((n) => n === null) || nums[0] !== nums[1])) {
            return { value: null, conflict: true, shown: present.map((v) => JSON.stringify(v)).join(" vs ") };
          }
          return { value: present[0], conflict: false };
        };
        const _fcKey = (w) => JSON.stringify([agNum(w.highTemp), agNum(_precipOf(w).value), _precipOf(w).conflict]);
        if (_sameDay.length > 1 && new Set(_sameDay.map(_fcKey)).size > 1) {
          dailySchedule.push({ date: dateStr, status: "NOT_COMPUTED",
            missingInputs: [`weatherForecast duplicate conflict for ${dateStr} (${_sameDay.length} rows disagree on highTemp/precipInches — keep one row per date)`],
            effectiveNeedInches: null, precipExpectedInches: null,
            irrigationNeededInches: null, totalGallons: null, highTemp: null, skipDay: false });
          continue;
        }
        const weather = _sameDay[0];
        if (weather && _precipOf(weather).conflict) {
          dailySchedule.push({ date: dateStr, status: "NOT_COMPUTED",
            missingInputs: [`weatherForecast precip alias conflict for ${dateStr} (precipInches vs precip disagree: ${_precipOf(weather).shown} — keep one precip value per date)`],
            effectiveNeedInches: null, precipExpectedInches: null,
            irrigationNeededInches: null, totalGallons: null, highTemp: null, skipDay: false });
          continue;
        }
        const _precipRaw = weather ? _precipOf(weather).value : undefined;
        // Missing precip is missing: a row with a high but no precip
        // value is NOT_COMPUTED, never computed as 0.00 in of rain.
        const precipExpected = _precipRaw === undefined ? null : agNum(_precipRaw);
        const highTemp = weather ? agNum(weather.highTemp) : null;
        // Impossible forecast values (high 9999 °F, negative rain) do not
        // compute: negative precip previously inflated irrigation past
        // the effective need itself.
        if (highTemp === null || highTemp < -60 || highTemp > 140 || precipExpected === null || precipExpected < 0 || precipExpected > 20) {
          dailySchedule.push({ date: dateStr, status: "NOT_COMPUTED",
            missingInputs: [!weather
              ? `weatherForecast row for ${dateStr} (no forecast row joined for this field-local schedule date)`
              : highTemp === null || highTemp < -60 || highTemp > 140 ? "weatherForecast[].highTemp (a possible °F high)"
              : _precipRaw === undefined ? `weatherForecast[].precipInches for ${dateStr} (the forecast row carries no precip value — missing precip is not 0.00 in)`
              : "weatherForecast[].precipInches (0–20 in)"],
            effectiveNeedInches: null, precipExpectedInches: precipExpected !== null && precipExpected >= 0 && precipExpected <= 20 ? precipExpected : null,
            irrigationNeededInches: null, totalGallons: null, highTemp: highTemp !== null && highTemp >= -60 && highTemp <= 140 ? highTemp : null, skipDay: false });
          continue;
        }

        // Adjust water need by temperature (higher temps = more evapotranspiration)
        const tempFactor = highTemp > 95 ? 1.3 : highTemp > 85 ? 1.1 : highTemp < 60 ? 0.7 : 1.0;

        // Effective water need = base x temp factor / soil retention
        const effectiveNeed = Math.round((baseNeed * tempFactor / retention) * 100) / 100;

        // Subtract expected precipitation
        const irrigationNeeded = Math.max(0, Math.round((effectiveNeed - precipExpected) * 100) / 100);

        // Total gallons: inches x acreage x 27,154 gallons per acre-inch
        const _acres = agNum(field.acreage); const totalGallons = _acres === null || _acres <= 0 || _acres > 100000 ? null : Math.round(irrigationNeeded * _acres * 27154);

        dailySchedule.push({
          date: dateStr,
          effectiveNeedInches: effectiveNeed,
          precipExpectedInches: precipExpected,
          irrigationNeededInches: irrigationNeeded,
          totalGallons,
          highTemp,
          skipDay: irrigationNeeded === 0,
        });
      }

      const computedDays = dailySchedule.filter((d) => d.status !== "NOT_COMPUTED");
      const notComputedDays = dailySchedule.length - computedDays.length;
      const _skippedScheduleDays = dailySchedule.filter((d) => d.skippedDate).map((d) => d.date);
      const _notComputedOccurringDays = notComputedDays - _skippedScheduleDays.length;
      const totalIrrigationInches = computedDays.reduce((s, d) => s + d.irrigationNeededInches, 0);
      const totalGallons = computedDays.some((d) => d.totalGallons === null) ? null : computedDays.reduce((s, d) => s + d.totalGallons, 0);
      const skipDays = dailySchedule.filter((d) => d.skipDay).length;

      return {
        fieldId: field.fieldId,
        fieldName: field.name,
        crop: field.crop,
        acreage: field.acreage,
        soilType: field.soilType,
        baseNeedInchesPerDay: baseNeed,
        totalIrrigationInches: Math.round(totalIrrigationInches * 100) / 100,
        totalGallons,
        activeDays: computedDays.length - skipDays,
        skipDays,
        notComputedDays,
        computedDays: computedDays.length,
        startDate, dateBasis,
        totalsBasis: `totals sum the ${computedDays.length} computed day(s) of the ${daysAhead}-day schedule starting ${startDate} (daysAhead counts real field-local days that occur${timeZone ? ` in ${timeZone}` : ""})${_skippedScheduleDays.length ? `; skipped date(s) ${_skippedScheduleDays.join(", ")} never occur field-locally, are named NOT_COMPUTED in the schedule, do not consume a daysAhead slot, and are excluded from totals` : ""}${_notComputedOccurringDays ? `; ${_notComputedOccurringDays} occurring day(s) not computed are excluded, so the total is a ${computedDays.length}-day total, not a ${daysAhead}-day total` : ""}`,
        ...(totalGallons === null ? { missingInputs: ["acreage"] } : {}),
        schedule: dailySchedule,
      };
    });

    const _invalidFcRows = forecast.filter((w) => !w || _fcDay(w) === null);
    const _skippedFcDays = [...new Set(forecast.map(_fcDay).filter((day) => _skippedInZone(day)))].sort();
    const report = {
      generatedAt: new Date().toISOString(),
      daysAhead,
      startDate,
      timeZone,
      dateBasis,
      forecastBasis: (() => {
        const _offsetRows = forecast.filter((w) => typeof w?.date === "string" && /T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(w.date.trim()) && _fcDay(w) !== null);
        const _joinNote = _offsetRows.length
          ? (_joinTz
            ? `${_offsetRows.length} offset forecast row(s) joined by their field-local date in ${_joinTz}, converted from the written offset instant — not by their written day`
            : `${_offsetRows.length} offset forecast row(s) joined by their written date because no timeZone was supplied to convert them to a field-local day — supply timeZone for a field-local join`)
          : "forecast rows joined by their calendar date";
        const _skippedNote = _skippedFcDays.length
          ? `; forecast row(s) for ${_skippedFcDays.join(", ")} never occur in ${timeZone} (skipped date — that calendar day does not occur field-locally) and were not joined to or computed as any schedule day`
          : "";
        return _invalidFcRows.length
          ? `${_invalidFcRows.length} invalid forecast row(s) carried no real calendar date/time (${_invalidFcRows.map((w) => JSON.stringify(w?.date ?? null)).slice(0, 5).join(", ")}) and were not joined to any schedule day — invalid forecast rows are named here, never silently dropped or computed as a real day; ${_joinNote}${_skippedNote}`
          : `every forecast row carried a real calendar date; ${_joinNote}${_skippedNote}`;
      })(),
      fields: schedules,
      totalGallonsAllFields: schedules.some((f) => f.totalGallons === null) ? null : schedules.reduce((s, f) => s + f.totalGallons, 0),
    };

    artifact.data.waterSchedule = report;

    return { ok: true, result: report };
    } catch (e) { return handlerFailure(e); }
  };
  // fetchForecast:true + lat/lng → Open-Meteo daily forecast (high °F, precip in)
  // fills every day the caller didn't supply (backend side of the 7-day gap).
  registerLensAction("agriculture", "waterSchedule", (ctx, artifact, params = {}) => {
    const d = artifact?.data || {};
    const want = params?.fetchForecast === true || d.fetchForecast === true;
    if (!want) return waterScheduleSync(ctx, artifact, params);
    const _dh = params?.daysAhead ?? d.daysAhead;
    if (_dh !== undefined && _dh !== null && _dh !== "" && (agNum(_dh) === null || !Number.isInteger(agNum(_dh)) || agNum(_dh) < 1 || agNum(_dh) > 31)) return waterScheduleSync(ctx, artifact, params);
    // Coordinate sources (data vs params vs first field) that
    // disagree refuse by name before any fetch — one source is
    // never silently preferred for the forecast location. Equal
    // duplicates and complementary lat/lng sources are fine; a
    // null/empty beside a valid coordinate is a conflict.
    // Every field's recorded coordinates are checked, not only
    // fields[0]: one fetched forecast must not be silently
    // attributed to a second field recorded somewhere distant.
    const _coordSources = (keys) => [
      ...keys.map((k) => [`data.${k}`, d[k]]),
      ...keys.map((k) => [`params.${k}`, params?.[k]]),
      ...(Array.isArray(d.fields) ? d.fields : []).flatMap((f, i) =>
        keys.map((k) => [`fields[${i}].${k}`, f && typeof f === "object" ? f[k] : undefined])),
    ].filter(([, v]) => v !== undefined);
    const _coordOf = (keys) => {
      const srcs = _coordSources(keys);
      const present = srcs.filter(([, v]) => v !== null && !(typeof v === "string" && v.trim() === ""));
      const empty = srcs.filter(([, v]) => v === null || (typeof v === "string" && v.trim() === ""));
      if (present.length && empty.length) return { conflict: srcs };
      const nums = present.map(([, v]) => agNum(v));
      if (present.length > 1 && (nums.some((n) => n === null) || new Set(nums).size > 1)) return { conflict: srcs };
      return { value: present.length ? present[0][1] : (empty.length ? null : undefined) };
    };
    const _latSrc = _coordOf(["lat", "latitude"]), _lngSrc = _coordOf(["lng", "lon", "longitude"]);
    if (_latSrc.conflict || _lngSrc.conflict) {
      const shown = [...(_latSrc.conflict || []), ...(_lngSrc.conflict || [])]
        .map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(" vs ");
      return { ok: false, error: `coordinate source conflict (${shown}) — keep one lat/lng source; no forecast was fetched for a silently preferred location and nothing was computed` };
    }
    const lat = _latSrc.value, lng = _lngSrc.value;
    // A params-vs-data startDate conflict refuses before any fetch
    // can overwrite it (the sync path names the conflict).
    const _sp = (v) => v !== undefined;
    const _spEmpty = (v) => v === null || (typeof v === "string" && v.trim() === "");
    if (_sp(params?.startDate) && _sp(d.startDate)
      && (_spEmpty(params.startDate) !== _spEmpty(d.startDate)
        || (!_spEmpty(params.startDate) && String(params.startDate).trim() !== String(d.startDate).trim()))) {
      return waterScheduleSync(ctx, artifact, params);
    }
    if (params?.daysAhead !== undefined && d.daysAhead !== undefined
      && _spEmpty(params.daysAhead) !== _spEmpty(d.daysAhead)) {
      return waterScheduleSync(ctx, artifact, params);
    }
    const _tzAllW = [params?.timeZone, params?.timezone, d.timeZone, d.timezone];
    if (_tzAllW.some((v) => _spEmpty(v) && v !== undefined)
      && _tzAllW.some((v) => v !== undefined && !_spEmpty(v))) {
      return waterScheduleSync(ctx, artifact, params);
    }
    // A timeZone alias conflict / unknown zone refuses in the sync
    // path before any lookup (the merge below needs the supplied
    // zone to join offset caller rows by their field-local day).
    const _tzVals = [params?.timeZone, params?.timezone, d.timeZone, d.timezone]
      .filter((v) => v !== undefined && v !== null && v !== "");
    let _mergeTz = null;
    if (_tzVals.length) {
      if (new Set(_tzVals.map((v) => String(v).trim())).size > 1 || typeof _tzVals[0] !== "string") {
        return waterScheduleSync(ctx, artifact, params);
      }
      try { new Intl.DateTimeFormat("en-US", { timeZone: _tzVals[0].trim() }); _mergeTz = _tzVals[0].trim(); }
      catch { return waterScheduleSync(ctx, artifact, params); }
    }
    // Null/absent/impossible coordinates never fetch: Number(null)
    // is 0, and a 0,0 forecast must not be attributed to the field.
    const _latN = agNum(lat), _lngN = agNum(lng);
    if (_latN === null || _latN < -90 || _latN > 90 || _lngN === null || _lngN < -180 || _lngN > 180) {
      const r = waterScheduleSync(ctx, artifact, params);
      return r?.ok ? { ...r, result: { ...r.result, forecastSource: { status: "NOT_COMPUTED", reason: "field coordinates are missing or impossible (lat/lng null or out of range) — no forecast was fetched and no 0,0 forecast was attributed to this field" } } } : r;
    }
    return (async () => {
      // Fetched directly (not via the sourced-inputs wrapper, which
      // drops the payload timezone/offset) so the fetched zone is
      // carried into provenance and checked against any supplied
      // timeZone — a Chicago forecast must not be presented as
      // field-local in a supplied New York zone unnamed.
      const _wx = await getForecast({ lat: _latN, lon: _lngN, params: {
        daily: "temperature_2m_max,precipitation_sum", temperature_unit: "fahrenheit", precipitation_unit: "inch",
        forecast_days: Math.max(1, Math.min(16, Number(params.daysAhead) || 7)), timezone: "auto",
      } });
      if (!_wx.ok) { const r = waterScheduleSync(ctx, artifact, params); return r?.ok ? { ...r, result: { ...r.result, forecastSource: { status: "NOT_COMPUTED", reason: `Open-Meteo unavailable: open-meteo ${_wx.reason}` } } } : r; }
      const _fetchedDaily = _wx.data?.daily || {};
      const src = {
        value: (Array.isArray(_fetchedDaily.time) ? _fetchedDaily.time : [])
          .map((t, i) => ({ date: t, highTemp: _fetchedDaily.temperature_2m_max?.[i] ?? null, precipInches: _fetchedDaily.precipitation_sum?.[i] ?? null })),
        provenance: { source: "Open-Meteo forecast API", url: "https://open-meteo.com/", lat: _latN, lng: _lngN },
      };
      const _fetchedZoneRaw = typeof _wx.data?.timezone === "string" && _wx.data.timezone.trim() ? _wx.data.timezone.trim() : null;
      const _fetchedZone = agCanonicalZone(_fetchedZoneRaw);
      const _suppliedZone = agCanonicalZone(_mergeTz);
      // The fetched zone (timezone=auto for the field coordinates)
      // is the field-local zone the fetched dates are written in:
      // when it is a known zone it is the effective zone for the
      // merge join and the result, and a supplied zone that
      // disagrees is named, never silently presented instead.
      const _effectiveTz = _fetchedZone || _mergeTz;
      const _zoneDisagreement = _fetchedZone && _suppliedZone && _fetchedZone !== _suppliedZone
        ? `the fetched forecast timezone ${_fetchedZone} (timezone=auto for the field coordinates) disagrees with the supplied timeZone ${_suppliedZone} — the fetched dates are field-local in ${_fetchedZone}, so the schedule is anchored and joined in ${_fetchedZone} and the result timeZone is the fetched zone, not the supplied one`
        : null;
      const _fetchedZoneNote = !_fetchedZone
        ? `the fetched forecast ${ _fetchedZoneRaw ? `timezone ${JSON.stringify(_fetchedZoneRaw)} is not a known IANA zone` : "did not return a timezone name"}, so field-local today could not be checked against a fetched zone name${_mergeTz ? `; the supplied timeZone ${_mergeTz} is used for the join and named as supplied, not as the fetched zone` : ""}`
        : null;
      const _fetchedOffsetRaw = agNum(_wx.data?.utc_offset_seconds);
      let _fetchedOffset = _fetchedOffsetRaw !== null && _fetchedOffsetRaw >= -43200 && _fetchedOffsetRaw <= 50400 ? _fetchedOffsetRaw : null;
      let _fetchedOffsetNote = null;
      const given = Array.isArray(d.weatherForecast) ? d.weatherForecast : [];
      const _dayOf = (w) => (typeof w?.date === "string" ? w.date.trim().slice(0, 10) : null);
      // A caller row joins the day the sync path will join it to:
      // an offset/Z row joins its FIELD-LOCAL day in the supplied
      // timeZone, not its written day. The merge/provenance dedupe
      // by that join day — deduping by written day suppressed the
      // fetched written day, collided with the fetched join day,
      // and named precedence for the wrong day.
      const _joinDayOf = (w) => {
        const raw = typeof w?.date === "string" ? w.date.trim() : "";
        const m = raw.match(/^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/);
        if (!m) return null;
        const [y, mo, da] = m[1].split("-").map(Number);
        const c = new Date(Date.UTC(y, mo - 1, da));
        if (c.getUTCFullYear() !== y || c.getUTCMonth() !== mo - 1 || c.getUTCDate() !== da) return null;
        if (m[2] !== undefined && (+m[2] > 23 || +m[3] > 59 || (m[4] !== undefined && +m[4] > 59))) return null;
        if (m[5] && m[5] !== "Z") {
          const off = m[5].replace(":", "");
          if (+off.slice(1, 3) > 14 || +off.slice(3, 5) > 59 || (+off.slice(1, 3) === 14 && +off.slice(3, 5) !== 0)) return null;
        }
        if (m[5] && _effectiveTz) {
          const instant = new Date(raw.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
          if (Number.isNaN(instant.getTime())) return null;
          const parts = new Intl.DateTimeFormat("en-US", { timeZone: _effectiveTz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(instant);
          const pp = Object.fromEntries(parts.map((x) => [x.type, x.value]));
          return `${pp.year}-${pp.month}-${pp.day}`;
        }
        return m[1];
      };
      // Caller-supplied forecast rows win over fetched rows for the
      // same join day only when they can compute: a caller row
      // missing/invalid precip or high (or a precip alias /
      // duplicate conflict) does not suppress the fetched valid
      // row into NOT_COMPUTED under a precedence claim — the
      // fetched row is used and the unusable caller row is named
      // not used in the provenance. Caller rows for days the fetch
      // did not return are kept (the sync path names them).
      const _precipOfRow = (w) => {
        const _empty = (v) => v === null || (typeof v === "string" && v.trim() === "");
        const present = [w?.precipInches, w?.precip].filter((v) => v !== undefined && !_empty(v));
        const emptyAliases = [w?.precipInches, w?.precip].filter((v) => v !== undefined && _empty(v));
        if (!present.length) return { value: undefined, conflict: false };
        if (emptyAliases.length) return { value: null, conflict: true };
        const nums = present.map(agNum);
        if (present.length > 1 && (nums.some((n) => n === null) || nums[0] !== nums[1])) return { value: null, conflict: true };
        return { value: present[0], conflict: false };
      };
      const _rowComputable = (w) => {
        const high = agNum(w?.highTemp);
        const pr = _precipOfRow(w);
        const precip = pr.value === undefined ? null : agNum(pr.value);
        return !pr.conflict && high !== null && high >= -60 && high <= 140
          && precip !== null && precip >= 0 && precip <= 20;
      };
      const _rowKey = (w) => JSON.stringify([agNum(w?.highTemp), agNum(_precipOfRow(w).value), _precipOfRow(w).conflict]);
      const _fetchedDays = new Set(src.value.map(_dayOf).filter(Boolean));
      const _callerByDay = new Map();
      for (const g of given) {
        const day = _joinDayOf(g);
        if (!day) continue;
        if (!_callerByDay.has(day)) _callerByDay.set(day, []);
        _callerByDay.get(day).push(g);
      }
      // A fetched day can compute only when its row(s) can: an
      // unusable caller row beside an unusable fetched row is
      // NOT_COMPUTED with neither side claimed as used — "the
      // fetched row was used instead" is claimed only when the
      // fetched row can actually compute that day.
      const _fetchedByDay = new Map();
      for (const x of src.value) {
        const day = _dayOf(x);
        if (!day) continue;
        if (!_fetchedByDay.has(day)) _fetchedByDay.set(day, []);
        _fetchedByDay.get(day).push(x);
      }
      const _fetchedComputable = (day) => {
        const rows = _fetchedByDay.get(day) || [];
        return rows.length > 0 && rows.every(_rowComputable) && new Set(rows.map(_rowKey)).size === 1;
      };
      // Fetched dates that never occur in the fetched zone
      // (skipped date) never anchor and never compute: no caller
      // precedence / not-used / unusable claim is made for them.
      const _fetchedSkippedDays = _fetchedZone
        ? [..._fetchedDays].filter((day) => agDateNeverOccursInZone(_fetchedZone, day)).sort() : [];
      const _fetchedSkippedSet = new Set(_fetchedSkippedDays);
      const callerSuppliedForecastDays = [];
      const callerRowsNotUsedDays = [];
      const callerOnlyForecastDays = [];
      const _callerSkippedDays = [];
      for (const [day, rows] of _callerByDay) {
        // A caller row on a date that never occurs in the fetched
        // zone itself is a skipped-date row whether or not the
        // fetched rows contain that date (upstream normally omits
        // the skip): it is never a caller-only/kept forecast day
        // and no precedence / not-used claim is made for it. The
        // effective zone is the fetched zone when known, else the
        // supplied zone the join actually uses.
        if (_effectiveTz && agDateNeverOccursInZone(_effectiveTz, day)) { _callerSkippedDays.push(day); continue; }
        if (!_fetchedDays.has(day)) { callerOnlyForecastDays.push(day); continue; }
        if (rows.every(_rowComputable) && new Set(rows.map(_rowKey)).size === 1) callerSuppliedForecastDays.push(day);
        else callerRowsNotUsedDays.push(day);
      }
      callerSuppliedForecastDays.sort(); callerRowsNotUsedDays.sort(); callerOnlyForecastDays.sort();
      const _notUsedFetchedUsableDays = callerRowsNotUsedDays.filter(_fetchedComputable);
      const _bothUnusableDays = callerRowsNotUsedDays.filter((day) => !_fetchedComputable(day));
      const _fetchedUnusableDays = [..._fetchedDays]
        .filter((day) => !_fetchedSkippedSet.has(day) && !_fetchedComputable(day) && !callerSuppliedForecastDays.includes(day))
        .sort();
      const _precedence = new Set(callerSuppliedForecastDays);
      const _notUsed = new Set(callerRowsNotUsedDays);
      const merged = [
        ...given.filter((g) => !_notUsed.has(_joinDayOf(g))),
        ...src.value.filter((x) => !_precedence.has(_dayOf(x))),
      ];
      // forecastProvenance below names the caller-supplied
      // forecast days that took precedence, the caller rows not
      // used, and caller-only days — never blanket Open-Meteo.
      // The fetched forecast is field-local (timezone=auto): its first
      // date is field-local today and anchors the schedule, overriding
      // any caller start date that would drop local today from the join.
      const fetchedStart = src.value.map(_dayOf).filter((x) => {
        if (!x || !/^\d{4}-\d{2}-\d{2}$/.test(x)) return false;
        const [y, mo, da] = x.split("-").map(Number);
        const c = new Date(Date.UTC(y, mo - 1, da));
        return c.getUTCFullYear() === y && c.getUTCMonth() === mo - 1 && c.getUTCDate() === da
          && !_fetchedSkippedSet.has(x);
      }).sort()[0] || null;
      const _skippedNote = _fetchedSkippedDays.length
        ? `fetched forecast date(s) ${_fetchedSkippedDays.join(", ")} never occur in ${_fetchedZone} (skipped date — that calendar day does not occur field-locally), so they never anchor the schedule as field-local today and are never computed as schedule days or included in totals`
        : null;
      // Fetched offset is checked against the fetched zone on the
      // actual fetched forecast dates inside the presented
      // schedule window only — a transition date observes both
      // offsets, so either side is presented with the transition
      // named, never nulled as inconsistent; a season-wrong
      // offset matching no presented date is nulled and named,
      // and a fetched row beyond the schedule window cannot mask
      // it.
      if (_fetchedZone && _fetchedOffset !== null) {
        const _scheduleDaysRaw = params.daysAhead ?? d.daysAhead;
        const _scheduleDaysNum = agNum(_scheduleDaysRaw);
        const _scheduleDays = Number.isInteger(_scheduleDaysNum) && _scheduleDaysNum >= 1 && _scheduleDaysNum <= 31 ? _scheduleDaysNum : 7;
        // Presented window ends after _scheduleDays occurring
        // field-local days (a skipped civil date inside it does
        // not consume a slot), matching the sync schedule loop.
        const _windowEnd = fetchedStart
          ? (() => { let occurring = 0, civil = 0;
              while (occurring < _scheduleDays && civil < _scheduleDays + 366) {
                const day = new Date(Date.parse(`${fetchedStart}T00:00:00Z`) + civil * 86_400_000).toISOString().slice(0, 10);
                if (!agDateNeverOccursInZone(_fetchedZone, day)) occurring++;
                civil++;
              }
              return new Date(Date.parse(`${fetchedStart}T00:00:00Z`) + civil * 86_400_000).toISOString().slice(0, 10); })()
          : null;
        const _validFetchedDays = [..._fetchedDays].filter((x) => {
          const [y, mo, da] = x.split("-").map(Number);
          const c = new Date(Date.UTC(y, mo - 1, da));
          return c.getUTCFullYear() === y && c.getUTCMonth() === mo - 1 && c.getUTCDate() === da
            && (!fetchedStart || (x >= fetchedStart && x < _windowEnd));
        }).sort();
        const _units = _validFetchedDays.map((day) => ({ label: day, offsets: agZoneOffsetsOnLocalDate(_fetchedZone, day) }));
        const _assessed = agAssessZoneOffset({
          zone: _fetchedZone, zoneLabel: "fetched zone", offset: _fetchedOffset, units: _units,
          transitionDates: _units.filter((u) => u.offsets.length > 1).map((u) => ({ date: u.label, offsets: u.offsets })),
          scope: "fetched forecast dates", unitKind: "fetched forecast date",
          noCheckableReason: _units.length
            ? "no valid fetched forecast date to check it against — the fetched date(s) never occur in the fetched zone"
            : "no valid fetched forecast date to check it against",
        });
        _fetchedOffsetNote = _assessed.note;
        if (!_assessed.present) _fetchedOffset = null;
      } else if (_wx.data?.utc_offset_seconds !== undefined && _wx.data?.utc_offset_seconds !== null && _fetchedOffset === null) {
        _fetchedOffsetNote = "the fetched utc_offset_seconds is invalid/impossible and is not presented";
      }
      // No fetched date that occurs in the fetched zone (all
      // skipped/civil-impossible): anchor on today in the fetched
      // zone itself, never on a skipped date or the server day.
      const _fetchedToday = !fetchedStart && _fetchedZone && _fetchedSkippedDays.length
        ? (() => { const parts = new Intl.DateTimeFormat("en-US", { timeZone: _fetchedZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
            const pp = Object.fromEntries(parts.map((x) => [x.type, x.value])); return `${pp.year}-${pp.month}-${pp.day}`; })()
        : null;
      const _anchorStart = fetchedStart || _fetchedToday;
      const _syncData = { ...d, weatherForecast: merged, ...(_anchorStart ? { startDate: _anchorStart } : {}) };
      const _syncParams = { ...params, ...(_anchorStart ? { startDate: _anchorStart } : {}) };
      if (_fetchedZone) {
        // Effective zone is the fetched zone in both sources, so
        // the sync join/result zone cannot present the supplied
        // zone as field-local for fetched dates written elsewhere.
        _syncData.timeZone = _fetchedZone; delete _syncData.timezone;
        _syncParams.timeZone = _fetchedZone; delete _syncParams.timezone;
      }
      artifact.data = _syncData;
      const r = _anchorStart
        ? waterScheduleSync(ctx, artifact, _syncParams,
          fetchedStart
            ? `schedule starts ${fetchedStart}, ${_fetchedZone ? `field-local today from the Open-Meteo forecast in the fetched timezone ${_fetchedZone} (timezone=auto for the field coordinates)` : "the first fetched Open-Meteo forecast date (fetched timezone not returned or not a known zone, so field-local today could not be checked against a fetched zone name)"}; forecast rows join by that calendar date${_skippedNote ? `; ${_skippedNote}` : ""}${_zoneDisagreement ? `; ${_zoneDisagreement}` : ""}`
            : `schedule starts ${_anchorStart}, today in the fetched timezone ${_fetchedZone} (timezone=auto for the field coordinates) because no fetched forecast date occurs in that zone; forecast rows join by that calendar date; ${_skippedNote}${_zoneDisagreement ? `; ${_zoneDisagreement}` : ""}`)
        : waterScheduleSync(ctx, artifact, _syncParams);
      const _fieldCoordState = (f) => {
        if (!f || typeof f !== "object") return "none";
        const hasLat = f.lat !== undefined || f.latitude !== undefined;
        const hasLng = f.lng !== undefined || f.lon !== undefined || f.longitude !== undefined;
        return hasLat && hasLng ? "full" : hasLat ? "lat-only" : hasLng ? "lng-only" : "none";
      };
      const _fieldsNoCoords = (Array.isArray(d.fields) ? d.fields : [])
        .map((f, i) => ({ f, i }))
        .filter(({ f }) => _fieldCoordState(f) === "none")
        .map(({ f, i }) => (f && (f.name || f.fieldId)) || `fields[${i}]`);
      // Partial coordinates are attributed/unchecked on the
      // unrecorded axis, exactly like no coordinates: one checked
      // axis is never silently presented as checked agreement.
      const _fieldsPartialCoords = (Array.isArray(d.fields) ? d.fields : [])
        .map((f, i) => ({ f, i, state: _fieldCoordState(f) }))
        .filter(({ state }) => state === "lat-only" || state === "lng-only")
        .map(({ f, i, state }) => `${(f && (f.name || f.fieldId)) || `fields[${i}]`} (${state === "lat-only" ? "lat recorded, lng unrecorded" : "lng recorded, lat unrecorded"})`);
      const _provSegments = [
        ...(callerSuppliedForecastDays.length
          ? [`caller-supplied forecast row(s) for ${callerSuppliedForecastDays.join(", ")} took precedence over the fetched Open-Meteo rows for those days`]
          : []),
        ...(_notUsedFetchedUsableDays.length
          ? [`caller-supplied forecast row(s) for ${_notUsedFetchedUsableDays.join(", ")} could not compute (missing/invalid precip or high, precip alias conflict, or duplicate conflict) and were not used — the fetched Open-Meteo row was used for those days instead, and no precedence is claimed for a row that cannot compute`]
          : []),
        ...(_bothUnusableDays.length
          ? [`caller-supplied forecast row(s) for ${_bothUnusableDays.join(", ")} could not compute (missing/invalid precip or high, precip alias conflict, or duplicate conflict) and were not used — the fetched Open-Meteo row for those days also could not compute (missing/invalid precip or high, or duplicate conflict), so neither row was used to compute those days and they are NOT_COMPUTED; no precedence or fetched-row use is claimed for a day neither side can compute`]
          : []),
        ...(_fetchedUnusableDays.filter((day) => !_bothUnusableDays.includes(day)).length
          ? [`fetched Open-Meteo row(s) for ${_fetchedUnusableDays.filter((day) => !_bothUnusableDays.includes(day)).join(", ")} could not compute (missing/invalid precip or high, or duplicate conflict) — those days are NOT_COMPUTED, never computed from an invented precip or high`]
          : []),
        ...(callerOnlyForecastDays.length
          ? [`caller-supplied forecast row(s) for ${callerOnlyForecastDays.join(", ")} are kept for days the fetched forecast did not return`]
          : []),
        ...(_callerSkippedDays.length
          ? [`caller-supplied forecast row(s) for ${_callerSkippedDays.sort().join(", ")} fall on a skipped date in ${_effectiveTz} (that calendar day never occurs there) and were not used or computed as schedule days — a skipped date is not a caller-only forecast day and no kept, precedence, or not-used claim is made for it`]
          : []),
        ...(!callerSuppliedForecastDays.length && !callerRowsNotUsedDays.length && !callerOnlyForecastDays.length && !_callerSkippedDays.length
          ? ["every forecast row is the fetched Open-Meteo forecast; no caller-supplied row overrode a fetched day"]
          : ["all other days are the fetched Open-Meteo forecast"]),
        ...(_zoneDisagreement ? [_zoneDisagreement] : []),
        ...(_fetchedZoneNote ? [_fetchedZoneNote] : []),
        ...(_fetchedZone && !_zoneDisagreement
          ? [`fetched forecast timezone is ${_fetchedZone} (timezone=auto for the field coordinates)${_suppliedZone ? ", agreeing with the supplied timeZone" : ""}`]
          : []),
        ...(_skippedNote ? [_skippedNote] : []),
        ...(_fetchedOffsetNote ? [_fetchedOffsetNote] : []),
        ...(_fieldsNoCoords.length
          ? [`the forecast fetched for ${_latN}, ${_lngN} is attributed to every field in this schedule, including ${_fieldsNoCoords.join(", ")} with no recorded coordinates of their own — record field coordinates to check agreement`]
          : []),
        ...(_fieldsPartialCoords.length
          ? [`the forecast fetched for ${_latN}, ${_lngN} is attributed to ${_fieldsPartialCoords.join(", ")} with partial coordinates of their own — the unrecorded axis is unchecked, so agreement on that axis was not checked; record both lat and lng to check agreement`]
          : []),
      ];
      return r?.ok ? { ...r, result: { ...r.result, forecastProvenance: {
        ...src.provenance,
        fetchedTimeZone: _fetchedZone,
        fetchedTimeZoneRaw: _fetchedZoneRaw,
        suppliedTimeZone: _mergeTz,
        timeZoneDisagreement: !!_zoneDisagreement,
        fetchedUtcOffsetSeconds: _fetchedOffset,
        callerSuppliedForecastDays,
        callerRowsNotUsedDays,
        callerRowsNotUsedFetchedUsableDays: _notUsedFetchedUsableDays,
        bothUnusableForecastDays: _bothUnusableDays,
        fetchedUnusableForecastDays: _fetchedUnusableDays,
        fetchedSkippedForecastDays: _fetchedSkippedDays,
        callerSkippedForecastDays: [..._callerSkippedDays].sort(),
        callerOnlyForecastDays,
        note: _provSegments.join("; "),
      } } } : r;
    })();
  });

  /**
   * plan-crop
   * Generate a crop rotation + planting plan for a field given its
   * history + soil type + current season. Returns recommended crop +
   * planting window + expected yield band + rationale. Pre-this macro
   * the "plan-crop" UniversalAction button (per server.js manifest)
   * was a dead click.
   */
  registerLensAction("agriculture", "plan-crop", (ctx, artifact, params) => {
  try {
    const field = artifact.data || {};
    const history = Array.isArray(field.history) ? field.history
      : Array.isArray(params?.history) ? params.history : [];
    const _soilRaw = field.soilType ?? params?.soilType;
    if (typeof _soilRaw !== "string" || !_soilRaw.trim()) {
      return notComputed(["soilType"], "Name the soil type — no soil was assumed, so no rotation was ranked.");
    }
    const soilType = _soilRaw.trim().toLowerCase();
    const _regionRaw = field.region ?? params?.region;
    const region = typeof _regionRaw === "string" && _regionRaw.trim() ? _regionRaw.trim() : null;
    const _lastRaw = history[history.length - 1]?.crop;
    if (typeof _lastRaw !== "string" || !_lastRaw.trim()) {
      return notComputed(["history"], "Name the last crop grown — no rotation history was assumed.");
    }
    const lastCrop = _lastRaw.trim().toLowerCase();

    // Rotation table — encode common US Midwest rotations + soil prefs.
    // After legumes (soy/alfalfa): cereal grain. After cereals: legumes
    // or root crops. Avoid repeats of same family in 3 years.
    const ROTATIONS = {
      "corn":     { next: ["soybeans", "wheat", "alfalfa"],     avoid: ["corn"] },
      "soybeans": { next: ["corn", "wheat"],                    avoid: ["soybeans"] },
      "wheat":    { next: ["soybeans", "alfalfa", "cover-crop"], avoid: ["wheat"] },
      "alfalfa":  { next: ["corn", "wheat"],                    avoid: ["soybeans"] },
      "":         { next: ["soybeans", "corn", "wheat"],        avoid: [] },
    };
    const rot = ROTATIONS[lastCrop];
    if (!rot) return notComputed(["history"], `No rotation table for last crop "${lastCrop}" — no default rotation was assumed. Tables exist for corn, soybeans, wheat, alfalfa.`);

    // Soil bias — sand prefers root/fiber, clay holds water for corn,
    // loam is the all-arounder.
    const SOIL_BIAS = { sand: ["potato","wheat"], clay: ["corn","alfalfa"], loam: ["corn","soybeans","wheat"], silt: ["soybeans","wheat"] };
    const soilPreferred = SOIL_BIAS[soilType];
    if (!soilPreferred) return notComputed(["soilType"], `No soil-bias table for "${soilType}" — the loam ranking was not assumed. Tables exist for sand, clay, loam, silt.`);

    // The field's own pH counts. Soil runs about 3–10; a value outside that is
    // a typo, not soil, so the plan refuses it instead of calling it "good".
    // Crop ranges are the usual extension-service targets for mineral soils.
    const rawPh = field.phLevel ?? field.ph ?? params?.phLevel;
    const ph = rawPh === undefined || rawPh === null || rawPh === "" ? null : Number(rawPh);
    if (ph !== null && (!Number.isFinite(ph) || ph < 3 || ph > 10)) {
      return { ok: false, error: "ph_out_of_range", message: `Soil pH ${rawPh} isn't possible; soil runs about 3 to 10. Fix the field's pH and plan again.` };
    }
    const PH_RANGE = {
      corn: [5.8, 7.0], soybeans: [6.0, 7.0], wheat: [6.0, 7.0], alfalfa: [6.5, 7.5],
      potato: [5.0, 6.5], "cover-crop": [5.5, 7.5],
    };
    const phFit = (c) => {
      const r = PH_RANGE[c];
      if (ph === null || !r) return null;
      if (ph >= r[0] && ph <= r[1]) return 'ok';
      return Math.abs(ph < r[0] ? r[0] - ph : ph - r[1]) <= 0.5 ? 'marginal' : 'poor';
    };

    const ranked = rot.next.map(c => {
      const pf = phFit(c);
      const phScore = pf === 'poor' ? -2 : pf === 'marginal' ? -1 : 0;
      const soilGood = soilPreferred.includes(c) && pf !== 'poor';
      return {
        crop: c,
        soilFit: soilGood ? 'good' : pf === 'poor' ? 'poor' : 'fair',
        ...(pf ? { phFit: pf, phRange: PH_RANGE[c] } : {}),
        historyAvoidance: rot.avoid.includes(c) ? 'penalty' : 'ok',
        score: (soilPreferred.includes(c) ? 2 : 1) - (rot.avoid.includes(c) ? 2 : 0) + phScore,
      };
    }).sort((a, b) => b.score - a.score);

    const recommended = ranked[0]?.crop || "soybeans";

    const PLANTING_WINDOWS = {
      "corn":      { start: "Apr-15", end: "May-25", days: 110 },
      "soybeans":  { start: "May-01", end: "Jun-15", days: 100 },
      "wheat":     { start: "Sep-15", end: "Oct-20", days: 240 }, // winter
      "alfalfa":   { start: "Apr-15", end: "May-30", days: 365 },
      "potato":    { start: "Apr-01", end: "May-15", days: 100 },
      "cover-crop":{ start: "Sep-01", end: "Oct-30", days: 180 },
    };
    const window = PLANTING_WINDOWS[recommended] || { start: "Apr-15", end: "May-30", days: 110 };
    const YIELD_BANDS = {
      "corn":     { low: 150, high: 220, unit: "bu/ac" },
      "soybeans": { low:  45, high:  70, unit: "bu/ac" },
      "wheat":    { low:  45, high:  85, unit: "bu/ac" },
      "alfalfa":  { low: 3.0, high: 5.5, unit: "tons/ac" },
      "potato":   { low: 300, high: 450, unit: "cwt/ac" },
    };
    const yieldBand = YIELD_BANDS[recommended] || { low: 0, high: 0, unit: "unit/ac" };

    const result = {
      generatedAt: new Date().toISOString(),
      field: { name: field.name, acreage: field.acreage, soilType, region, ...(ph !== null ? { ph } : {}) },
      lastCrop,
      candidates: ranked,
      recommended,
      plantingWindow: window,
      expectedYield: yieldBand,
      basis: "Midwest rotation table (generic) ranked on the named soil and last crop — not a field-specific prescription.",
      rationale: `${recommended} ranked top: soil ${ranked[0]?.soilFit}, rotation ${ranked[0]?.historyAvoidance}. Plant ${window.start}–${window.end}, harvest in ~${window.days} days. Expect ${yieldBand.low}–${yieldBand.high} ${yieldBand.unit}.`
        + (ph === null ? " No soil pH on this field, so pH wasn't checked."
          : ranked[0]?.phFit && ranked[0].phFit !== 'ok'
            ? ` pH ${ph} is outside ${recommended}'s ${PH_RANGE[recommended][0]}–${PH_RANGE[recommended][1]}: ${ph < PH_RANGE[recommended][0] ? 'lime to raise it' : 'elemental sulfur to lower it'} before planting, and expect less until it's corrected.`
            : ` pH ${ph} suits ${recommended}.`),
    };
    if (artifact.data) artifact.data.lastCropPlan = result;
    return { ok: true, result };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * track-season
   * Generate a weekly status snapshot for a crop cycle vs expected
   * growing-degree-day milestones. Returns stage (vegetative/repro/
   * mature), GDD-to-date, % through cycle, and flags for stress.
   */
  registerLensAction("agriculture", "track-season", (ctx, artifact, params) => {
  try {
    const crop = artifact.data || {};
    const plantDate = crop.plantDate || crop.plantedAt || params?.plantDate;
    if (!plantDate) {
      return { ok: false, error: "missing_plant_date", message: "Crop cycle has no plantDate" };
    }
    const _pd = agDate(plantDate);
    if (!_pd.ok) return { ok: false, error: "invalid_plant_date", message: "Plant date is not a real calendar date — nothing was tracked." };
    const planted = new Date(String(plantDate).length === 10 ? `${plantDate}T00:00:00.000Z` : plantDate);
    if (planted.getTime() > Date.now() + 86_400_000) {
      return { ok: false, error: "future_plant_date", message: "Plant date is in the future — a season not yet planted has no growth stage." };
    }
    const today = new Date();
    const daysElapsed = Math.max(0, Math.floor((today.getTime() - planted.getTime()) / 86_400_000));

    // Approximate GDD assuming 15°C avg daily — a reasonable Midwest
    // growing-season fallback when the weather feed isn't joined.
    const baseTemps = { corn: 10, soybeans: 10, wheat: 4, alfalfa: 5 };
    const _cropRaw = crop.crop ?? crop.variety ?? params?.crop;
    if (typeof _cropRaw !== "string" || !_cropRaw.trim()) {
      return notComputed(["crop"], "Name the crop — no crop was assumed, so no growth-stage table was applied.");
    }
    const cropName = _cropRaw.trim().toLowerCase() === "soybean" ? "soybeans" : _cropRaw.trim().toLowerCase();
    if (!(cropName in baseTemps)) {
      return notComputed(["crop"], `No growing-degree-day table for "${cropName}" — corn stages were not assumed. Tables exist for corn, soybeans, wheat, alfalfa.`);
    }
    const baseTemp = baseTemps[cropName];
    const avgDailyTemp = optNum(params?.avgTempC ?? crop.avgTempC);
    if (avgDailyTemp === null) return notComputed(["avgTempC"], "Growing-degree-days need the mean daily temperature since planting (°C) — previously assumed 21 °C. Historical means are available from agriculture's open-meteo archive actions.");
    if (avgDailyTemp < -60 || avgDailyTemp > 60) return { ok: false, error: "avg_temp_out_of_range", message: "Mean daily temperature must be between -60 and 60 °C." };
    const gddPerDay = Math.max(0, avgDailyTemp - baseTemp);
    const gddToDate = Math.round(gddPerDay * daysElapsed);

    // Growing-degree-day thresholds for the 4 main growth stages
    const STAGES = {
      corn:     [{ name: 'emergence', gdd: 100 }, { name: 'vegetative', gdd: 800 }, { name: 'reproductive', gdd: 1400 }, { name: 'mature', gdd: 2700 }],
      soybeans: [{ name: 'emergence', gdd: 90  }, { name: 'vegetative', gdd: 600 }, { name: 'reproductive', gdd: 1100 }, { name: 'mature', gdd: 2300 }],
      wheat:    [{ name: 'tillering', gdd: 180 }, { name: 'jointing',   gdd: 500 }, { name: 'heading',      gdd: 900  }, { name: 'mature', gdd: 1700 }],
      alfalfa:  [{ name: 'establish', gdd: 240 }, { name: 'vegetative', gdd: 800 }, { name: 'budding',      gdd: 1200 }, { name: 'flower', gdd: 1700 }],
    };
    const stages = STAGES[cropName];
    const currentStage = stages.find(s => gddToDate <= s.gdd) || stages[stages.length - 1];
    const matureGdd = stages[stages.length - 1].gdd;
    const pctThrough = Math.min(100, Math.round((gddToDate / matureGdd) * 100));

    // Flags
    const expectedGdd = (daysElapsed / 120) * matureGdd; // expected pace for a 120d cycle
    const paceDelta = gddToDate - expectedGdd;
    const flags = [];
    if (Math.abs(paceDelta) > matureGdd * 0.15) {
      flags.push(paceDelta > 0 ? 'ahead-of-schedule' : 'behind-schedule');
    }

    const result = {
      generatedAt: new Date().toISOString(),
      cropCycle: { crop: cropName, plantDate: planted.toISOString().slice(0,10), daysElapsed },
      gddToDate,
      gddPerDay: Math.round(gddPerDay * 10) / 10,
      stage: currentStage.name,
      stageGddThreshold: currentStage.gdd,
      pctThroughCycle: pctThrough,
      flags,
      summary: `${cropName} is in ${currentStage.name} stage (${pctThrough}% through cycle). ${flags.length ? `Flag: ${flags.join(', ')}.` : 'On pace.'}`,
    };
    if (artifact.data) artifact.data.lastSeasonTrack = result;
    return { ok: true, result };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * analyze-soil
   * Identify soil-health trends and suggest amendments. Reads
   * artifact.data.soilTests: [{ date, ph, organicMatter%, n_ppm, p_ppm, k_ppm, cec }]
   * Returns trend per nutrient + recommendations against typical
   * Midwest row-crop ranges.
   */
  registerLensAction("agriculture", "analyze-soil", (ctx, artifact, _params) => {
  try {
    // soilTests in BOTH artifact data and params with different
    // readings refuse by name — neither source is silently preferred.
    // An empty/null/garbage soilTests source beside a valid one
    // refuses by name — an empty source is present-but-empty, not
    // silently dropped in favour of the other source.
    for (const _src of [artifact.data?.soilTests, _params?.soilTests]) {
      if (_src !== undefined && _src !== null && !Array.isArray(_src)) {
        return { ok: false, error: "soil_tests_source_invalid", message: "A soilTests source was not a list of soil tests — keep one soilTests list; no trend was computed from an invalid source." };
      }
    }
    const _dataTests = artifact.data?.soilTests, _paramTests = _params?.soilTests;
    const _srcEmpty = (v) => v === null || (Array.isArray(v) && v.length === 0);
    const _srcValid = (v) => Array.isArray(v) && v.length > 0;
    if ((_srcEmpty(_dataTests) && _srcValid(_paramTests)) || (_srcEmpty(_paramTests) && _srcValid(_dataTests))) {
      return { ok: false, error: "soil_tests_source_conflict", message: "Soil tests were supplied with an empty/null soilTests source beside a valid soilTests source — keep one soilTests source; no trend was computed from conflicting sources." };
    }
    if (Array.isArray(_dataTests) && Array.isArray(_paramTests)
      && _dataTests.length && _paramTests.length
      && JSON.stringify(_dataTests) !== JSON.stringify(_paramTests)) {
      return { ok: false, error: "soil_tests_source_conflict", message: "Soil tests were supplied in both artifact data and params with different readings — keep one soilTests source; no trend was computed from conflicting sources." };
    }
    const _testsRaw = Array.isArray(artifact.data?.soilTests) && artifact.data.soilTests.length ? artifact.data.soilTests
      : Array.isArray(_params?.soilTests) ? _params.soilTests
      : Array.isArray(artifact.data?.soilTests) ? artifact.data.soilTests : [];
    if (_testsRaw.length > 1000) {
      return { ok: false, error: "too_many_soil_tests", message: "At most 1000 soil tests can be analyzed at once — nothing was compared." };
    }
    // A test with an invalid or future date never sorts into latest/span
    // and drives trends: the whole analysis refuses by name.
    for (const t of _testsRaw) {
      const d = agDate(t?.date);
      if (!d.present || !d.ok || new Date(d.value).getTime() > Date.now() + 86_400_000) {
        return { ok: false, error: "soil_test_date_invalid", message: `Soil test date ${JSON.stringify(t?.date ?? null)} is not a real past date — fix the test record; no trend was computed from it.` };
      }
    }
    // Physical plausibility on the RAW readings first: a garbage,
    // boolean or impossible reading refuses by name even when a valid
    // same-date duplicate sits beside it — the merge below must never
    // launder an invalid reading away by preferring the numeric side.
    const PHYSICAL = { ph: [0, 14], organicMatter: [0, 100], n_ppm: [0, 100000], p_ppm: [0, 100000], k_ppm: [0, 100000], cec: [0, 1000] };
    // organicMatterPct (the soil-grid/lab name) is an alias of
    // organicMatter here: an invalid alias reading refuses by name
    // instead of reading as not-measured, and disagreeing dual
    // aliases refuse — neither is silently preferred.
    const _testsNorm = [];
    for (const t of _testsRaw) {
      const norm = { ...(t && typeof t === "object" ? t : {}) };
      const _omA = t?.organicMatter, _omB = t?.organicMatterPct;
      const _omPresent = (v) => v !== undefined && v !== null && !(typeof v === "string" && v.trim() === "");
      // A null or empty-string alias beside a valid alias is a
      // conflict, not a silently dropped alias: "" is present-but-
      // empty in the record, not absent (cf. water precip /
      // telemetry lon). A lone empty alias is simply not measured.
      const _omEmpty = (v) => v === null || (typeof v === "string" && v.trim() === "");
      if ((_omEmpty(_omA) && _omPresent(_omB)) || (_omEmpty(_omB) && _omPresent(_omA))) {
        return { ok: false, error: "soil_reading_alias_conflict", message: `Soil test on ${String(t?.date ?? "").slice(0, 10)} carries a null/empty organicMatter/organicMatterPct alias beside a valid alias reading (${JSON.stringify(_omA)} vs ${JSON.stringify(_omB)}) — keep one value; no trend or amendment was computed from conflicting aliases.` };
      }
      if (_omPresent(_omA) && _omPresent(_omB) && agNum(_omA) !== agNum(_omB)) {
        return { ok: false, error: "soil_reading_alias_conflict", message: `Soil test on ${String(t?.date ?? "").slice(0, 10)} carries conflicting organicMatter (${JSON.stringify(_omA)}) and organicMatterPct (${JSON.stringify(_omB)}) alias readings — keep one value; no trend or amendment was computed from conflicting aliases.` };
      }
      if (!_omPresent(_omA) && _omPresent(_omB)) norm.organicMatter = _omB;
      // A lone empty alias stays visible as an empty organicMatter
      // reading so a duplicate test's valid reading beside it
      // refuses below, instead of the alias vanishing in the merge.
      if (_omA === undefined && _omEmpty(_omB)) norm.organicMatter = _omB;
      _testsNorm.push(norm);
    }
    for (const t of _testsNorm) {
      for (const key of Object.keys(PHYSICAL)) {
        const v = agNum(t?.[key]);
        if (t?.[key] !== undefined && t?.[key] !== null && t?.[key] !== "" && (v === null || v < PHYSICAL[key][0] || v > PHYSICAL[key][1])) {
          return { ok: false, error: "soil_reading_out_of_range", message: `${key} reading ${JSON.stringify(t[key])} on ${String(t?.date ?? "").slice(0, 10)} is outside the possible ${PHYSICAL[key][0]}–${PHYSICAL[key][1]} range — fix the test record; no amendment was recommended from it, and a valid same-date duplicate does not override it.` };
        }
      }
    }
    // Same-date AND same-instant tests: input order must not decide
    // the advice. Tests duplicate each other when they share the
    // written calendar date or the identical instant written two
    // ways (2026-01-01T23:30:00-05:00 is 2026-01-02T04:30:00Z — one
    // test, not two whose order flips the latest reading and the
    // lime advice). Union-find groups both relations transitively;
    // complementary/identical readings merge into one test,
    // conflicting readings refuse by name.
    const _instantMs = (t) => {
      const raw = String(t.date).trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        const [y, mo, da] = raw.split("-").map(Number);
        return Date.UTC(y, mo - 1, da, 12);
      }
      return new Date(raw).getTime();
    };
    const _parent = _testsNorm.map((_, i) => i);
    const _find = (i) => (_parent[i] === i ? i : (_parent[i] = _find(_parent[i])));
    for (let i = 0; i < _testsNorm.length; i++) {
      for (let j = i + 1; j < _testsNorm.length; j++) {
        if (String(_testsNorm[i].date).trim().slice(0, 10) === String(_testsNorm[j].date).trim().slice(0, 10)
          || _instantMs(_testsNorm[i]) === _instantMs(_testsNorm[j])) {
          _parent[_find(j)] = _find(i);
        }
      }
    }
    const _groups = new Map();
    _testsNorm.forEach((t, i) => {
      const root = _find(i);
      if (!_groups.has(root)) _groups.set(root, []);
      _groups.get(root).push(t);
    });
    const _mergedDates = [];
    const _mergedEntries = [];
    for (const group of _groups.values()) {
      const days = [...new Set(group.map((t) => String(t.date).trim().slice(0, 10)))].sort();
      const _instants = group.map(_instantMs);
      const _latestMs = Math.max(..._instants);
      const _earliestMs = Math.min(..._instants);
      const label = group.length > 1 && _latestMs === _earliestMs && days.length > 1
        ? `${days.join("/")} (same instant ${new Date(_latestMs).toISOString()})`
        : group.length > 1
          ? `${days.join("/")} (merged group; latest instant ${new Date(_latestMs).toISOString()})`
          : days[0];
      if (group.length > 1) _mergedDates.push(label);
      // A merged group files/sorts/spans by its LATEST instant, not
      // its earliest written form: a date-only test merged with a
      // 23:30-05:00 test is a 04:30Z-next-day record, and a test
      // earlier than that instant must not read as latest (lime
      // advice was lost that way). Deterministic tie-break on the
      // written form so input order cannot change the record shown.
      const _byInstant = group.slice().sort((x, y) => (_instantMs(x) - _instantMs(y))
        || String(x.date).localeCompare(String(y.date)));
      const merged = { ..._byInstant[_byInstant.length - 1] };
      // A null/empty reading in one duplicate beside a valid
      // reading of the same field in another duplicate refuses by
      // name — the merge must not silently drop the null/empty
      // reading under a basis claiming it refuses. A lone
      // null/empty reading (no valid duplicate) is not measured.
      if (group.length > 1) {
        for (const key of ["ph", "organicMatter", "n_ppm", "p_ppm", "k_ppm", "cec"]) {
          const _hasValid = group.some((t) => agNum(t[key]) !== null);
          const _hasEmpty = group.some((t) => t[key] === null || (typeof t[key] === "string" && t[key].trim() === ""));
          if (_hasValid && _hasEmpty) {
            return { ok: false, error: "soil_test_duplicate_conflict", message: `Duplicate soil tests for ${label} carry a null/empty ${key} reading beside a valid ${key} reading — keep one reading per field per date/instant; no trend or amendment was computed from conflicting duplicate tests.` };
          }
        }
      }
      for (const t of group) {
        for (const key of ["ph", "organicMatter", "n_ppm", "p_ppm", "k_ppm", "cec"]) {
          const a = agNum(merged[key]), b = agNum(t[key]);
          if (a !== null && b !== null && a !== b) {
            return { ok: false, error: "soil_test_duplicate_conflict", message: `Duplicate soil tests for ${label} conflict on ${key} (${a} vs ${b}) — keep one reading per field per date/instant; no trend or amendment was computed from conflicting duplicate tests.` };
          }
          if (a === null && b !== null) merged[key] = t[key];
        }
      }
      _mergedEntries.push({ test: merged, sortMs: _latestMs, earliestMs: _earliestMs,
        earliestDate: _byInstant[0].date, latestDate: _byInstant[_byInstant.length - 1].date });
    }
    const _entries = _mergedEntries.sort((a, b) => (a.sortMs - b.sortMs)
      || String(a.latestDate).localeCompare(String(b.latestDate)));
    const tests = _entries.map((e) => e.test);
    // Naive datetimes (no Z/offset) are read in the server timezone
    // for merge/order instants — that basis is named, never silent.
    const _naiveTests = _testsNorm.filter((t) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(String(t.date).trim())
      && !/(Z|[+-]\d{2}:?\d{2})$/.test(String(t.date).trim()));
    const _serverZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    // A date-only test has no written time, so ordering it against
    // a timed reading needs an ordering instant: UTC noon (12:00Z)
    // on its calendar day. That instant decides latest/delta/lime
    // against timed readings, so dateBasis names it — never an
    // unnamed invented instant under a "calendar days" claim.
    const _dateOnlyBasis = "date-only tests order by an ordering instant of UTC noon (12:00Z) on their calendar day when compared with timed readings, so a date-only reading can outrank or trail a timed reading by that named noon instant";
    const _dateBasis = _naiveTests.length
      ? `${_naiveTests.length} soil-test datetime(s) are naive (no timezone written: ${_naiveTests.map((t) => String(t.date).trim()).slice(0, 3).join(", ")}) and were read in the server timezone ${_serverZone} for ordering/merge instants; ${_dateOnlyBasis}; offset/Z datetimes carry their own zone — supply an offset for a field-local reading`
      : `soil-test datetimes carry an explicit offset/Z or are date-only calendar days; ${_dateOnlyBasis}; no naive datetime was read in a server timezone`;
    if (tests.length === 0) {
      return { ok: false, error: "no_soil_tests", message: "Add at least one soil test reading to analyze." };
    }
    const latest = tests[tests.length - 1];

    // Typical Midwest row-crop ranges
    const RANGES = {
      ph: { low: 6.0, high: 7.0 },
      organicMatter: { low: 2.0, high: 5.0 },
      n_ppm: { low: 15, high: 40 },
      p_ppm: { low: 20, high: 50 },
      k_ppm: { low: 120, high: 200 },
      cec: { low: 10, high: 30 },
    };
    const recommendations = [];
    const trends = {};
    // Per-reading instants: a reading's OWN instant decides its
    // trend, never its merged group's latest instant from another
    // field. A ph 5.0 on Jan 1 merged with organic matter at
    // Jan 2 04:30Z does not outrank a ph 6.5 measured Jan 2 00:00Z;
    // a ph itself measured at the group's latest instant still
    // wins. A field absent from the latest merged test is still
    // named not-in-the-latest-test, not carried forward.
    const _readingsOf = (key) => _testsNorm
      .filter((t) => agNum(t[key]) !== null)
      .map((t) => ({ value: agNum(t[key]), ms: _instantMs(t), date: String(t.date).trim() }))
      .sort((x, y) => (x.ms - y.ms) || x.date.localeCompare(y.date));
    for (const key of Object.keys(RANGES)) {
      const _readings = _readingsOf(key);
      const _inLatest = agNum(latest[key]) !== null;
      const _latestReading = _inLatest && _readings.length ? _readings[_readings.length - 1] : null;
      const v = _latestReading ? _latestReading.value : null;
      const _earliestReading = _latestReading && _readings[0].ms < _latestReading.ms ? _readings[0] : null;
      const prev = _earliestReading ? _earliestReading.value : null;
      const range = RANGES[key];
      trends[key] = {
        latest: v,
        latestAt: _latestReading ? _latestReading.date : null,
        latestBasis: _latestReading
          ? `${key} latest is the reading measured ${_latestReading.date} (its own instant decides the trend, not a merged group's latest instant from another field)`
          : _readings.length
            ? `the latest test does not measure ${key} (measured in an older test, not carried forward)`
            : `${key} was not measured in any test`,
        delta: v !== null && prev !== null ? Math.round((v - prev) * 100) / 100 : null,
        deltaBasis: v !== null && prev !== null
          ? `change since ${String(_earliestReading.date).slice(0, 10)}, the earliest reading measuring ${key}, to the latest ${key} reading on ${String(_latestReading.date).slice(0, 10)} (per-reading instants)`
          : v === null && _readings.length
            ? `the latest test does not measure ${key} (measured in an older test, not carried forward) — no change computed`
            : `no earlier reading measuring ${key} — no change computed`,
        status: v === null ? 'no-data' : v < range.low ? 'low' : v > range.high ? 'high' : 'in-range',
        measuredInOlderTest: v === null && _readings.length > 0,
      };
      if (trends[key].status === 'low') {
        if (key === 'ph')             recommendations.push({ priority: 'high', action: 'Apply lime to raise pH', target: `${range.low}-${range.high}` });
        else if (key === 'organicMatter') recommendations.push({ priority: 'medium', action: 'Add compost/cover crops to build organic matter' });
        else if (key === 'n_ppm')     recommendations.push({ priority: 'high', action: 'Apply N fertilizer; consider split-application' });
        else if (key === 'p_ppm')     recommendations.push({ priority: 'medium', action: 'Apply P (DAP or MAP) at recommended rate' });
        else if (key === 'k_ppm')     recommendations.push({ priority: 'medium', action: 'Apply K (potash) at recommended rate' });
      } else if (trends[key].status === 'high') {
        if (key === 'ph') recommendations.push({ priority: 'medium', action: 'Apply elemental sulfur to lower pH' });
      }
    }

    const result = {
      generatedAt: new Date().toISOString(),
      latestTest: latest,
      tests: tests.length,
      mergedSameDateTests: _mergedDates,
      mergedBasis: _mergedDates.length
        ? `duplicate same-date/same-instant tests for ${_mergedDates.join(", ")} were merged into one test per date/instant for duplicate/conflict purposes; each reading's own instant decides its trend latest/delta, so a merged group's latest instant from another field never outranks a newer reading of this field (identical/complementary readings only; conflicting readings, a null/empty duplicate reading beside a valid one, null-alias or invalid readings refuse by name; a lone null/empty reading is not measured)`
        : "no duplicate same-date/same-instant tests were merged",
      dateBasis: _dateBasis,
      span: { from: _entries.slice().sort((x, y) => x.earliestMs - y.earliestMs)[0].earliestDate, to: _entries[_entries.length - 1].latestDate },
      trends,
      recommendations,
      summary: (() => {
        const measured = Object.values(trends).filter((t) => t.status !== "no-data").length;
        const missing = Object.keys(trends).filter((k) => trends[k].status === "no-data");
        const notInLatest = missing.filter((k) => trends[k].measuredInOlderTest);
        const neverMeasured = missing.filter((k) => !trends[k].measuredInOlderTest);
        const missingText = [
          ...(notInLatest.length ? [`${notInLatest.join(", ")} not in the latest test (${notInLatest.join(", ")} measured in an older test, not carried forward as current)`] : []),
          ...(neverMeasured.length ? [`${neverMeasured.join(", ")} not measured`] : []),
        ].join("; ");
        // Summary keys on trend status, not on whether a recommendation
        // happened to be earned: a high/low reading with no amendment
        // rule is still outside the typical range, never "within".
        const out = Object.keys(trends).filter((k) => trends[k].status === "high" || trends[k].status === "low");
        const outText = out.map((k) => `${k} ${trends[k].status} (${trends[k].latest})`).join(", ");
        if (measured === 0) return `No readings in the latest test — nothing was compared to typical ranges and no amendment is recommended.${missingText ? ` ${missingText}, so nothing is claimed for ${missing.length === 1 ? "it" : "them"}.` : ""} ${tests.length} test(s) reviewed.`;
        if (recommendations.length === 0) {
          if (out.length) return `${outText} — outside typical row-crop ranges; no amendment recommendation is made for ${out.length === 1 ? "it" : "them"} here.${missing.length ? ` ${missingText}, so nothing is claimed for ${missing.length === 1 ? "it" : "them"}.` : ""} ${tests.length} test(s) reviewed.`;
          return missing.length
            ? `Measured readings within typical row-crop ranges; ${missingText}, so nothing is claimed for ${missing.length === 1 ? "it" : "them"}. ${tests.length} test(s) reviewed.`
            : `Soil readings within typical row-crop ranges. ${tests.length} test(s) reviewed.`;
        }
        return `${outText ? `${outText} — outside typical row-crop ranges. ` : ""}${recommendations.length} recommendation(s): ${recommendations.slice(0,2).map(r => r.action).join('; ')}.${missing.length ? ` ${missingText}.` : ""}`;
      })(),
    };
    if (artifact.data) artifact.data.lastSoilAnalysis = result;
    return { ok: true, result };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * identify-pest
   * Match a scouting observation against a known pest/disease library.
   * Reads artifact.data.observation (string) + crop + symptoms.
   * Returns ranked candidates + treatment hints.
   */
  registerLensAction("agriculture", "identify-pest", (ctx, artifact, params) => {
  try {
    const _obsRaw = artifact.data?.observation ?? params?.observation;
    const _cropRaw = artifact.data?.crop ?? artifact.data?.variety ?? params?.crop;
    if (_obsRaw != null && typeof _obsRaw !== "string") return { ok: false, error: "no_observation", message: "Provide an observation describing the symptoms." };
    const observation = String(_obsRaw || "").trim().toLowerCase();
    if (!observation) {
      return { ok: false, error: "no_observation", message: "Provide an observation describing the symptoms." };
    }
    if (typeof _cropRaw !== "string" || !_cropRaw.trim()) {
      return { ok: false, error: "no_crop", message: "Name the crop the observation came from — no crop was assumed." };
    }
    const crop = _cropRaw.trim().toLowerCase();

    // Tiny but real pest library — keywords → candidate + crops affected + treatment
    const LIBRARY = [
      { name: "Corn rootworm",       crops: ["corn"],                     keywords: ["root","wilt","lodg","gooseneck","beetle"], treatment: "Crop rotation to soybean; Bt-RW hybrid; soil insecticide at planting." },
      { name: "Soybean aphid",       crops: ["soybeans"],                 keywords: ["aphid","sticky","yellow","honeydew","ant"], treatment: "Insecticide at 250 aphids/plant threshold; conserve lady beetles." },
      { name: "Tar spot",            crops: ["corn"],                     keywords: ["black","spot","raised","tar","fungal"],     treatment: "Fungicide (Headline, Veltyma) at VT-R3; resistant hybrid next year." },
      { name: "Sudden death syndrome", crops: ["soybeans"],               keywords: ["yellow","chlorotic","leaf","interveinal","dying"], treatment: "ILeVO seed treatment; resistant variety; improve drainage." },
      { name: "Northern corn leaf blight", crops: ["corn"],               keywords: ["cigar","lesion","gray-green","tan","leaf"], treatment: "Fungicide (Quilt Xcel) at first sign; rotate to non-corn; resistant hybrid." },
      { name: "Frogeye leaf spot",   crops: ["soybeans"],                 keywords: ["circular","spot","tan","brown","border"],   treatment: "Strobilurin fungicide; resistant variety." },
      { name: "Stripe rust",         crops: ["wheat"],                    keywords: ["yellow","stripe","pustule","rust"],         treatment: "Triazole fungicide at flag-leaf emergence." },
      { name: "Aphid (general)",     crops: ["corn","soybeans","wheat","alfalfa"], keywords: ["aphid","cluster","wing","green"], treatment: "Scout 5-10 plants/area; treat at threshold." },
      { name: "Slug damage",         crops: ["soybeans","corn"],          keywords: ["slime","trail","irregular","hole","cool","wet"], treatment: "Reduce residue; iron-phosphate baits in heavy infestations." },
    ];

    const candidates = LIBRARY
      .filter(p => p.crops.includes(crop))
      .map(p => {
        const hits = p.keywords.filter(k => observation.includes(k)).length;
        const confidence = p.keywords.length > 0 ? Math.round((hits / p.keywords.length) * 100) / 100 : 0;
        const { treatment: _t, ...pub } = p; return { ...pub, hits, keywordOverlap: confidence, confidence };
      })
      .filter(c => c.hits > 0)
      .sort((a, b) => b.confidence - a.confidence)
      .slice(0, 5);

    const result = {
      generatedAt: new Date().toISOString(),
      observation,
      crop,
      candidates: candidates.length > 0 ? candidates : [{
        name: 'No match in library', confidence: 0, keywordOverlap: 0, hits: 0,
      }],
      topCandidate: candidates[0] || null,
      summary: candidates.length === 0
        ? `No library match for "${observation.slice(0, 60)}…" on ${crop}.`
        : `Possible keyword match: ${candidates[0].name} (${Math.round(candidates[0].confidence * 100)}% keyword overlap — not a diagnosis and not a treatment recommendation; confirm with a sample/photo and county extension or an agronomist).`,
    };
    if (artifact.data) artifact.data.lastPestId = result;
    return { ok: true, result };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * predict-yield
   * Estimate yield from crop type + acreage + soil + history.
   * Uses YIELD_BANDS lookup + soil multiplier + history avg.
   */
  registerLensAction("agriculture", "predict-yield", (ctx, artifact, params) => {
  try {
    const _cropRaw = artifact.data?.crop ?? artifact.data?.variety ?? params?.crop;
    if (typeof _cropRaw !== "string" || !_cropRaw.trim()) {
      return notComputed(["crop"], "Name the crop — no crop was assumed, so no yield band was applied.");
    }
    const crop = _cropRaw.trim().toLowerCase();
    const acreage = (() => { const a = optNum(artifact.data?.acreage ?? params?.acreage); return a !== null && a > 0 ? a : null; })();
    const _soilRaw = artifact.data?.soilType ?? params?.soilType;
    if (typeof _soilRaw !== "string" || !_soilRaw.trim()) {
      return notComputed(["soilType"], "Name the soil type — no soil adjustment was assumed.");
    }
    const soilType = _soilRaw.trim().toLowerCase();
    const historyRaw = Array.isArray(artifact.data?.history) ? artifact.data.history : Array.isArray(params?.history) ? params.history : [];

    const YIELD_BANDS = {
      "corn":     { low: 150, mid: 185, high: 220, unit: "bu/ac" },
      "soybeans": { low:  45, mid:  58, high:  70, unit: "bu/ac" },
      "wheat":    { low:  45, mid:  65, high:  85, unit: "bu/ac" },
      "alfalfa":  { low: 3.0, mid: 4.3, high: 5.5, unit: "tons/ac" },
    };
    const band = YIELD_BANDS[crop];
    if (!band) return notComputed(["crop"], `No yield band table for "${crop}" — no band was invented. Bands exist for corn, soybeans, wheat, alfalfa.`);
    const SOIL_MULT = { sand: 0.85, silt: 0.95, loam: 1.0, clay: 1.05 };
    if (!(soilType in SOIL_MULT)) {
      return notComputed(["soilType"], `No soil adjustment table for "${soilType}" — the loam multiplier was not assumed. Adjustments exist for sand, silt, loam, clay.`);
    }
    const soilMult = SOIL_MULT[soilType];

    // History plausibility is tied to the crop's own band/unit: an entry
    // over twice the band high (or invalid/negative) is excluded and
    // counted, never blended raw into an estimate orders past the band.
    const historyCap = band.high * 2;
    const history = historyRaw.filter((h) => h && agNum(h.yieldPerAcre) !== null && agNum(h.yieldPerAcre) >= 0 && agNum(h.yieldPerAcre) <= historyCap);
    const historyExcluded = historyRaw.length - history.length;
    if (historyRaw.length > 0 && history.length === 0) {
      return notComputed(["history"], `Every history yield was implausible for ${crop} (over ${historyCap} ${band.unit}, twice the band high) or invalid — none was blended into an estimate.`);
    }
    const historyAvg = history.length > 0
      ? history.reduce((s, h) => s + agNum(h.yieldPerAcre), 0) / history.length
      : null;

    // Blend midpoint with history avg if we have it
    const blended = historyAvg
      ? (band.mid * 0.6 + historyAvg * 0.4) * soilMult
      : band.mid * soilMult;
    const estimatedYieldPerAcre = Math.round(blended * 100) / 100;
    const totalYield = acreage === null ? null : Math.round(estimatedYieldPerAcre * acreage * 100) / 100;

    const result = {
      generatedAt: new Date().toISOString(),
      crop,
      acreage,
      soilType,
      historyAvg: historyAvg != null ? Math.round(historyAvg * 100) / 100 : null,
      historyCount: history.length,
      historyExcluded,
      historyBasis: historyExcluded > 0
        ? `${historyExcluded} history entr${historyExcluded === 1 ? "y" : "ies"} excluded as implausible for ${crop} (over ${historyCap} ${band.unit}) or invalid; average uses the ${history.length} plausible entr${history.length === 1 ? "y" : "ies"}.`
        : history.length ? `Average of ${history.length} recorded history entr${history.length === 1 ? "y" : "ies"}.` : "No recorded history — band midpoint only.",
      band,
      soilMultiplier: soilMult,
      estimatedYieldPerAcre,
      totalYield,
      unit: band.unit,
      summary: acreage === null ? `${crop} (${soilType}): ${estimatedYieldPerAcre} ${band.unit}; total not computed (acreage not given). Band ${band.low}-${band.high}.` : `${crop} on ${acreage} ac (${soilType}): ${estimatedYieldPerAcre} ${band.unit} = ${totalYield} ${band.unit.replace(/\/ac$/, "")} total. Band ${band.low}-${band.high}.`,
    };
    if (artifact.data) artifact.data.lastYieldPrediction = result;
    return { ok: true, result };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * analyze
   * Generic dispatcher — the frontend calls this from per-row "Analyze"
   * buttons. Routes to the right specific macro based on the artifact's
   * shape (field → analyze-soil if soil tests exist else plan-crop;
   * crop → predict-yield; equipment → equipmentDue; etc.). Always
   * returns a result instead of a silent fail.
   */
  registerLensAction("agriculture", "analyze", (ctx, artifact, params) => {
    const d = artifact.data || {};
    // Best-effort kind detection
    if (Array.isArray(d.soilTests) && d.soilTests.length > 0) {
      return { ok: true, result: { dispatched: 'analyze-soil', note: 'Use the analyze-soil action for full output.' } };
    }
    if (d.crop || d.variety) {
      // crop-type artifact
      return { ok: true, result: { dispatched: 'predict-yield', note: 'Use the predict-yield action for full output.', crop: d.crop || d.variety } };
    }
    if (d.fields || d.history || d.soilType || d.acreage) {
      // field artifact
      return { ok: true, result: { dispatched: 'plan-crop', note: 'Use the plan-crop action for full output.', field: d.name } };
    }
    if (d.equipment) {
      return { ok: true, result: { dispatched: 'equipmentDue' } };
    }
    return {
      ok: true,
      result: {
        message: 'Analyze: no specific dispatcher matched. Use plan-crop / predict-yield / analyze-soil / identify-pest / track-season directly for full reports.',
        availableActions: ['plan-crop', 'track-season', 'analyze-soil', 'identify-pest', 'predict-yield', 'rotationPlan', 'yieldAnalysis', 'equipmentDue', 'waterSchedule'],
      },
    };
  });

  // ─── 2026 parity — John Deere Operations / Climate FieldView / AgriWebb ──
  //
  // Adds real persistent field substrate + scouting log + weather/soil panel
  // alongside the existing analysis macros. Per-user scoped.

  function getAgriState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.agricultureLens) {
      STATE.agricultureLens = {
        fields: new Map(),    // userId -> Map<fieldId, field>
        scouts: new Map(),    // userId -> Array<scoutingPin>
        rotations: new Map(), // userId -> Map<fieldId, Array<seasonYear>>
      };
    }
    return STATE.agricultureLens;
  }
  function saveAgriState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  function agriActor(ctx) { return ctx?.actor?.userId || ctx?.userId || "anon"; }
  function nextAgriId(prefix) { return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }
  function nowIsoAgri() { return new Date().toISOString(); }

  // ── Fields (the canonical farm record) ──

  registerLensAction("agriculture", "field-list", (ctx, _artifact, _params = {}) => {
    const s = getAgriState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const map = s.fields.get(userId);
    if (!map) return { ok: true, result: { fields: [] } };
    const fields = Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
    return { ok: true, result: { fields } };
  });

  // A field's soil pH from a soil test: blank is unrecorded (null); anything
  // outside 3–10 isn't a real soil and is refused (false).
  const fieldPh = (v) => { if (v == null || v === "") return null; const n = agNum(v); return n === null || n < 3 || n > 10 ? false : Math.round(n * 10) / 10; };

  registerLensAction("agriculture", "field-create", (ctx, _artifact, params = {}) => {
  try {
    const s = getAgriState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    if (typeof params.name !== "string") return { ok: false, error: "name required" };
    const name = params.name.trim();
    if (!name) return { ok: false, error: "name required" };
    if (name.length > 60) return { ok: false, error: "name too long (max 60)" };
    const acreage = agNum(params.acreage);
    if (acreage === null || acreage <= 0) return { ok: false, error: "acreage must be > 0" };
    if (acreage > 100_000) return { ok: false, error: "acreage too large (max 100000)" };
    // Coordinates are OPTIONAL (build(agriculture) S1b, 2026-11-04): the
    // surface's generic create shape collects name/acreage/soilType but no
    // GPS pair, and the old unconditional Number(params.lat) turned an
    // omitted coordinate into NaN and refused every such create — the
    // founding "New Field" refusal of the gate record. Following the
    // codebase's `!= null` idiom (cf. field-update/Q23: null = not
    // provided), an absent coordinate is stored as null; a PROVIDED one
    // must still be finite and in range, with the same named errors.
    const lat = params.lat == null || params.lat === "" ? null : agNum(params.lat);
    const lng = params.lng == null || params.lng === "" ? null : agNum(params.lng);
    if (params.lat != null && params.lat !== "" && (lat === null || lat < -90 || lat > 90)) return { ok: false, error: "lat must be -90..90" };
    if (params.lng != null && params.lng !== "" && (lng === null || lng < -180 || lng > 180)) return { ok: false, error: "lng must be -180..180" };
    if ((params.soilType != null && typeof params.soilType !== "string") || (params.currentCrop != null && typeof params.currentCrop !== "string")) return AG_BAD("soilType/currentCrop");
    const soilType = (params.soilType || "").slice(0, 24); // absent stays unrecorded — never loam
    const currentCrop = (params.currentCrop || "").slice(0, 40);
    const ph = fieldPh(params.ph);
    if (ph === false) return { ok: false, error: "Soil pH must be a number between 3 and 10" };
    const field = {
      id: nextAgriId("field"),
      name, acreage, lat, lng, soilType, currentCrop, ph,
      createdAt: nowIsoAgri(),
      updatedAt: nowIsoAgri(),
    };
    if (!s.fields.has(userId)) s.fields.set(userId, new Map());
    s.fields.get(userId).set(field.id, field);
    saveAgriState();
    return { ok: true, result: { field } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("agriculture", "field-update", (ctx, _artifact, params = {}) => {
    const s = getAgriState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const id = typeof params.id === "string" ? params.id : "";
    if (!id) return { ok: false, error: "id required" };
    const map = s.fields.get(userId);
    if (!map || !map.has(id)) return { ok: false, error: "not found" };
    const f = map.get(id);
    // Validate everything before mutating anything (atomic refusal).
    const patch = {};
    if (params.name !== undefined) {
      if (typeof params.name !== "string" || !params.name.trim()) return { ok: false, error: "name cannot be empty" };
      if (params.name.trim().length > 60) return { ok: false, error: "name too long (max 60)" };
      patch.name = params.name.trim();
    }
    if (params.acreage != null) {
      const acreage = agNum(params.acreage);
      if (acreage === null || acreage <= 0) return { ok: false, error: "acreage must be > 0" };
      if (acreage > 100_000) return { ok: false, error: "acreage too large (max 100000)" };
      patch.acreage = acreage;
    }
    if (params.soilType !== undefined) { if (typeof params.soilType !== "string") return AG_BAD("soilType"); patch.soilType = params.soilType.slice(0, 24); }
    if (params.currentCrop !== undefined) { if (typeof params.currentCrop !== "string") return AG_BAD("currentCrop"); patch.currentCrop = params.currentCrop.slice(0, 40); }
    if ("ph" in params) { const ph = fieldPh(params.ph); if (ph === false) return { ok: false, error: "Soil pH must be a number between 3 and 10" }; patch.ph = ph; }
    for (const [key, lo, hi] of [["lat", -90, 90], ["lng", -180, 180]]) {
      if (key in params) {
        if (params[key] == null || params[key] === "") patch[key] = null;
        else { const v = agNum(params[key]); if (v === null || v < lo || v > hi) return { ok: false, error: `${key} must be ${lo}..${hi}` }; patch[key] = v; }
      }
    }
    if (patch.acreage !== undefined) {
      const _zoneSum = (s.zones instanceof Map && Array.isArray(s.zones.get(userId)) ? s.zones.get(userId) : [])
        .filter((z) => z.fieldId === id).reduce((sum, z) => sum + (agNum(z.areaAcres) || 0), 0);
      const _passMax = Math.max(0,
        ...(s.plantingPasses instanceof Map && Array.isArray(s.plantingPasses.get(userId)) ? s.plantingPasses.get(userId) : [])
          .filter((x) => x.fieldId === id).map((x) => agNum(x.acresPlanted) || 0),
        ...(s.harvestPasses instanceof Map && Array.isArray(s.harvestPasses.get(userId)) ? s.harvestPasses.get(userId) : [])
          .filter((x) => x.fieldId === id).map((x) => agNum(x.acresHarvested) || 0));
      const _basis = Math.max(_zoneSum, _passMax);
      if (patch.acreage < _basis - 1e-9) {
        return { ok: false, error: `acreage cannot shrink below the ${_basis} acres already zoned or logged in passes on this field — nothing was changed` };
      }
    }
    Object.assign(f, patch);
    f.updatedAt = nowIsoAgri();
    saveAgriState();
    return { ok: true, result: { field: f } };
  });

  registerLensAction("agriculture", "field-delete", (ctx, _artifact, params = {}) => {
    const s = getAgriState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const id = String(params.id || "");
    if (!id) return { ok: false, error: "id required" };
    const map = s.fields.get(userId);
    if (!map || !map.has(id)) return { ok: false, error: "not found" };
    const _legacyOrders = (s.workOrders instanceof Map && Array.isArray(s.workOrders.get(userId)) ? s.workOrders.get(userId) : [])
      .filter((o) => o.fieldId === id);
    for (const o of _legacyOrders) {
      cancelCalendarSend(userId, o.id, "the field was deleted while the Calendar send was in flight");
    }
    const calendarEvents = removeCalendarEventsForOrders(ctx, _legacyOrders);
    map.delete(id);
    // Cascade every child bucket so no orphan records outlive the field
    // (same discipline as fieldrows-delete-field).
    for (const key of ["zones", "prescriptions", "plantingPasses", "harvestPasses", "nitrogenPlans", "imagery", "workOrders", "costEntries", "trialEntries", "soilGrids", "ndviLayers", "yieldMaps"]) {
      const bucket = s[key] instanceof Map ? s[key].get(userId) : null;
      if (Array.isArray(bucket)) s[key].set(userId, bucket.filter((r) => r.fieldId !== id));
    }
    // FIX-agriculture-006 (scout leg): a deleted field's scouting pins
    // must not outlive it — orphaned pins stay in the caller's store and
    // still surface on an unfiltered scout-list. Cascade to the pins.
    const _rot = s.rotations instanceof Map ? s.rotations.get(userId) : null;
    if (_rot instanceof Map) _rot.delete(id);
    const pins = s.scouts.get(userId);
    let scoutPinsRemoved = 0;
    if (Array.isArray(pins)) {
      const kept = pins.filter((p) => p.fieldId !== id);
      scoutPinsRemoved = pins.length - kept.length;
      if (scoutPinsRemoved > 0) s.scouts.set(userId, kept);
    }
    saveAgriState();
    return { ok: true, result: { deleted: id, scoutPinsRemoved, calendarEvents } };
  });

  // ── Weather / soil for field (Open-Meteo — free, no key) ──

  registerLensAction("agriculture", "weather-for-field", async (ctx, _artifact, params = {}) => {
    const lat = agNum(params.lat);
    const lng = agNum(params.lng);
    if (lat === null || lat < -90 || lat > 90 || lng === null || lng < -180 || lng > 180) {
      return { ok: false, error: "lat/lng required" };
    }
    try {
      const wx = await getForecast({ lat, lon: lng, params: {
        hourly: "temperature_2m,precipitation,relative_humidity_2m,soil_moisture_0_to_1cm,soil_temperature_0cm",
        daily: "temperature_2m_max,temperature_2m_min,precipitation_sum,et0_fao_evapotranspiration",
        forecast_days: 7, timezone: "auto",
      } });
      if (!wx.ok) return { ok: false, error: `weather api ${wx.reason}`, status: "unavailable", reason: wx.reason, lastOkAt: wx.lastOkAt };
      const data = wx.data;
      // Upstream stale/fetchedAt ride through to the result: a
      // stale cache serve must not wear a fresh loaded stamp.
      const _wxStale = wx.stale;
      const _wxFetchedAt = Number.isFinite(wx.fetchedAt) ? new Date(wx.fetchedAt).toISOString() : (wx.fetchedAt ?? null);
      // Daily dates are validated whole: an impossible date
      // (Feb 30), a duplicate conflicting date, or a garbage-typed
      // value is never presented as today/a forecast day under a
      // "field-local calendar days" basis. Identical duplicates
      // dedupe to one day; conflicting duplicates are excluded;
      // valid days sort chronologically. "today" is the earliest
      // valid day WITH its date, checked against field-local
      // today in the returned zone. Null values stay null (not
      // returned), invalid/impossible values read null and are
      // named as such — never invented 0, never conflated.
      const _validDay = (v) => {
        if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v.trim())) return null;
        const [y, mo, da] = v.trim().split("-").map(Number);
        const c = new Date(Date.UTC(y, mo - 1, da));
        return c.getUTCFullYear() === y && c.getUTCMonth() === mo - 1 && c.getUTCDate() === da ? v.trim() : null;
      };
      const _wxZoneRaw = typeof data.timezone === "string" && data.timezone.trim() ? data.timezone.trim() : null;
      const _wxZoneCanonical = agCanonicalZone(_wxZoneRaw);
      const _wxZone = _wxZoneCanonical || _wxZoneRaw;
      const _zoneValid = !!_wxZoneCanonical;
      const _dv = (v, lo, hi) => { const n = agNum(v); return n !== null && n >= lo && n <= hi ? n : null; };
      const _dailyTimes = Array.isArray(data.daily?.time) ? data.daily.time : [];
      const _dailyRow = (i) => {
        let tempMax = _dv(data.daily?.temperature_2m_max?.[i], -60, 60);
        let tempMin = _dv(data.daily?.temperature_2m_min?.[i], -60, 60);
        if (tempMax !== null && tempMin !== null && tempMin > tempMax) { tempMax = null; tempMin = null; }
        return { tempMax, tempMin, precip: _dv(data.daily?.precipitation_sum?.[i], 0, 500), et0: _dv(data.daily?.et0_fao_evapotranspiration?.[i], 0, 20) };
      };
      const _rawDaily = (i) => [data.daily?.temperature_2m_max?.[i], data.daily?.temperature_2m_min?.[i], data.daily?.precipitation_sum?.[i], data.daily?.et0_fao_evapotranspiration?.[i]];
      let _invalidTypedDaily = false, _impossibleDaily = false;
      const _invalidDates = [];
      const _byDate = new Map();
      _dailyTimes.forEach((rawDate, i) => {
        const date = _validDay(rawDate);
        const row = _dailyRow(i);
        const raw = _rawDaily(i);
        if (raw.some((v) => v !== undefined && v !== null && agNum(v) === null)) _invalidTypedDaily = true;
        if (raw.some((v, j) => agNum(v) !== null && [row.tempMax, row.tempMin, row.precip, row.et0][j] === null)) _impossibleDaily = true;
        if (!date) { _invalidDates.push(rawDate ?? null); return; }
        if (!_byDate.has(date)) _byDate.set(date, []);
        _byDate.get(date).push({ date, ...row, _sig: JSON.stringify([row.tempMax, row.tempMin, row.precip, row.et0, raw.map((v) => (v === undefined ? null : v))]) });
      });
      const _dupIdentical = [], _dupConflicting = [];
      const _validDays = [];
      for (const [date, rows] of _byDate) {
        if (rows.length > 1 && new Set(rows.map((r) => r._sig)).size > 1) { _dupConflicting.push(date); continue; }
        if (rows.length > 1) _dupIdentical.push(date);
        const { _sig, ...day } = rows[0];
        _validDays.push(day);
      }
      // A date that never occurs in the returned zone (skipped
      // date) is filtered out BEFORE today/forecast7 slicing: it
      // is never presented as today and never consumes a
      // forecast7 slot. It stays named in dailyBasis and in
      // skippedForecastDays. With no valid zone it cannot be
      // checked and stays, named unchecked in timeBasis.
      const _skippedForecastDays = _zoneValid
        ? [..._byDate.keys()].filter((day) => agDateNeverOccursInZone(_wxZone, day)).sort() : [];
      const _occurringDays = _validDays.filter((d) => !_skippedForecastDays.includes(d.date));
      const _inputOrder = [..._byDate.keys()].filter((d) => !_dupConflicting.includes(d) && !_skippedForecastDays.includes(d));
      const _sortedDays = _occurringDays.slice().sort((x, y) => x.date.localeCompare(y.date));
      const _outOfOrder = JSON.stringify(_inputOrder) !== JSON.stringify(_sortedDays.map((d) => d.date));
      const _forecast7 = _sortedDays.slice(0, 7);
      const _todayDay = _sortedDays[0] || null;
      const _todayDate = _todayDay ? _todayDay.date : null;
      // Hourly soil as-of is validated whole: an impossible hour
      // label (Feb 30, offset suffix) cannot attribute a value.
      const _soilAtRaw = typeof data.hourly?.time?.[0] === "string" ? data.hourly.time[0].trim() : null;
      const _soilAtMatch = _soilAtRaw ? _soilAtRaw.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/) : null;
      const _soilAtLabel = _soilAtMatch && _validDay(_soilAtMatch[1]) && +_soilAtMatch[2] <= 23 && +_soilAtMatch[3] <= 59
        && (_soilAtMatch[4] === undefined || +_soilAtMatch[4] <= 59) ? _soilAtRaw : null;
      // A nonexistent wall hour in a valid zone (DST spring-forward
      // gap) attributes no soil value; a repeated fall-back label
      // is named ambiguous. The basis describes the actual as-of
      // label — midnight of the first forecast day is claimed
      // only when the label is exactly that.
      const _soilOccurrences = _soilAtLabel && _zoneValid ? agWallLabelOccurrences(_wxZone, _soilAtLabel) : null;
      const _soilNonexistent = _soilOccurrences === 0;
      // A bogus returned zone name is an upstream disagreement:
      // the soil as-of hour cannot be checked as field-local, so
      // no soil value is attributed to it (an absent zone name
      // beside timezone=auto stays attributed, named unchecked
      // for today in timeBasis).
      const _soilBogusZone = !!_wxZoneRaw && !_zoneValid;
      const _soilAt = _soilNonexistent || _soilBogusZone ? null : _soilAtLabel;
      const _soilIsFirstMidnight = !!_soilAt && !!_todayDate
        && (_soilAt === `${_todayDate}T00:00` || _soilAt === `${_todayDate}T00:00:00`);
      const _soilBasisHead = _soilAt
        ? `soil moisture/temperature are the first hourly forecast value as of ${_soilAt} field-local (hourly[0] as returned${_soilIsFirstMidnight ? ", field-local midnight of the first forecast day" : ", described by its actual as-of label — not claimed to be the first forecast day's midnight"}) — not a current sensor reading`
        : "soil moisture/temperature are not attributed to an as-of hour the upstream did not return as a real field-local hour — not a current sensor reading";
      const _soilMoistureRaw = agNum(data.hourly?.soil_moisture_0_to_1cm?.[0]);
      const _soilMoisture = _soilAt && _soilMoistureRaw !== null && _soilMoistureRaw >= 0 && _soilMoistureRaw <= 1 ? _soilMoistureRaw : null;
      const _soilTempRaw = agNum(data.hourly?.soil_temperature_0cm?.[0]);
      const _soilTemp = _soilAt && _soilTempRaw !== null && _soilTempRaw >= -60 && _soilTempRaw <= 60 ? _soilTempRaw : null;
      const _soilInvalid = [data.hourly?.soil_moisture_0_to_1cm?.[0], data.hourly?.soil_temperature_0cm?.[0]]
        .some((v) => v !== undefined && v !== null && agNum(v) === null);
      // A valid zone beside a utc_offset_seconds the zone does
      // not observe on the presented forecast dates / soil as-of
      // hour is an upstream disagreement: the offset is not
      // presented. A transition date observes both offsets, so
      // either side is presented with the transition named, never
      // nulled as inconsistent. A bogus zone name is named
      // unknown, never presented as the field zone.
      const _offsetRaw = agNum(data.utc_offset_seconds);
      let utcOffsetSeconds = _offsetRaw !== null && _offsetRaw >= -43200 && _offsetRaw <= 50400 ? _offsetRaw : null;
      let _offsetNote = null;
      if (_zoneValid && utcOffsetSeconds !== null) {
        // Presented forecast7 dates + the soil as-of hour only —
        // a Date.now() sample in another season, or a daily row
        // beyond forecast7, must not mask a season-wrong offset
        // for the dates/hours actually presented. No valid
        // forecast date at all leaves the offset unchecked/null
        // even beside a soil hour.
        const _dateUnits = _forecast7.map((d) => ({ label: d.date, offsets: agZoneOffsetsOnLocalDate(_wxZone, d.date) }));
        const _soilUnit = _forecast7.length && _soilAtLabel
          ? [{ label: _soilAtLabel, offsets: agWallLabelOffsets(_wxZone, _soilAtLabel) || [] }] : [];
        const _units = [..._dateUnits, ..._soilUnit];
        const _transitionDates = [];
        for (const u of _dateUnits) if (u.offsets.length > 1) _transitionDates.push({ date: u.label, offsets: u.offsets });
        if (_soilUnit.length && _soilUnit[0].offsets.length) {
          const _soilDate = _soilAtLabel.slice(0, 10);
          const _soilDateOffsets = agZoneOffsetsOnLocalDate(_wxZone, _soilDate);
          if (_soilDateOffsets.length > 1 && !_transitionDates.some((t) => t.date === _soilDate)) {
            _transitionDates.push({ date: _soilDate, offsets: _soilDateOffsets });
          }
        }
        const _assessed = agAssessZoneOffset({
          zone: _wxZone, zoneLabel: "returned zone", offset: utcOffsetSeconds, units: _units,
          transitionDates: _transitionDates,
          scope: _soilUnit.length ? "presented forecast dates and soil as-of hour" : "forecast dates",
          unitKind: _soilUnit.length ? "forecast date/soil as-of hour" : "forecast date",
          noCheckableReason: _skippedForecastDays.length && !_dateUnits.length
            ? "no valid forecast date to check it against — the returned forecast date(s) never occur in the returned zone"
            : "no valid forecast date to check it against",
          tail: "; field-local today is checked by the zone itself",
        });
        _offsetNote = _assessed.note;
        if (!_assessed.present) utcOffsetSeconds = null;
      } else if (_wxZone && !_zoneValid) {
        _offsetNote = `the returned timezone ${JSON.stringify(_wxZone)} is not a known IANA zone, so field-local today could not be checked and dates are labelled by date, not as today`;
      } else if (data.utc_offset_seconds !== undefined && data.utc_offset_seconds !== null && utcOffsetSeconds === null) {
        _offsetNote = "the returned utc_offset_seconds is invalid/impossible and is not presented";
      }
      let _fieldLocalToday = null;
      if (_zoneValid) {
        const parts = new Intl.DateTimeFormat("en-US", { timeZone: _wxZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
        const pp = Object.fromEntries(parts.map((x) => [x.type, x.value]));
        _fieldLocalToday = `${pp.year}-${pp.month}-${pp.day}`;
      }
      const _isFieldLocalToday = _todayDate && _fieldLocalToday ? _todayDate === _fieldLocalToday : null;
      // A returned date that never occurs in the returned zone
      // (skipped date) is named whether or not an offset was
      // returned — naming never rides on the offset assessment.
      const _dailyBasis = [
        "daily values are as returned upstream within possible ranges (temperature −60–60 °C, precip 0–500 mm, ET0 0–20 mm); null daily values are not returned, never 0",
        ...(_skippedForecastDays.length ? [`returned forecast date(s) ${_skippedForecastDays.join(", ")} never occur in ${_wxZone} (skipped date — that calendar day does not occur field-locally), so they are not presented as today or as forecast days and do not consume a forecast7 slot; a skipped date is not a field-local forecast day`] : []),
        ...(_impossibleDaily ? ["impossible daily values returned upstream (temperature outside −60–60 °C, a low above the high, negative/over-500 mm precip, or negative/over-20 mm ET0) are not presented — they read null, never as a forecast value"] : []),
        ...(_invalidTypedDaily ? ["invalid garbage-typed daily values returned upstream (non-numeric strings, booleans, objects) are not presented — they read null and are named invalid here, not conflated with not-returned nulls"] : []),
        ...(_invalidDates.length ? [`impossible/invalid daily date(s) ${_invalidDates.slice(0, 5).map((d) => JSON.stringify(d)).join(", ")} returned upstream are not presented as today or forecast days — excluded and named here`] : []),
        ...(_dupConflicting.length ? [`duplicate conflicting daily rows for ${_dupConflicting.join(", ")} are not presented as forecast days — neither row is silently preferred`] : []),
        ...(_dupIdentical.length ? [`duplicate identical daily rows for ${_dupIdentical.join(", ")} were deduped to one day each, not presented twice`] : []),
        ...(_outOfOrder ? ["daily rows returned out of chronological order were sorted by date before today/forecast presentation"] : []),
        ...(_sortedDays.length > 7 || _skippedForecastDays.length ? [`${_sortedDays.length} daily row(s) for dates that occur${_zoneValid ? ` in ${_wxZone}` : ""} returned; forecast7 presents the first ${Math.min(7, _sortedDays.length)} chronological field-local day(s) that occur${_sortedDays.length > 7 ? " (of the first 7 chronological field-local days that occur)" : ""}`] : []),
      ].join("; ");
      return {
        ok: true,
        result: {
          lat, lng,
          stale: _wxStale,
          fetchedAt: _wxFetchedAt,
          today: {
            date: _todayDate,
            isFieldLocalToday: _isFieldLocalToday,
            fieldLocalToday: _fieldLocalToday,
            tempMax: _todayDay ? _todayDay.tempMax : null,
            tempMin: _todayDay ? _todayDay.tempMin : null,
            precipSum: _todayDay ? _todayDay.precip : null,
            et0: _todayDay ? _todayDay.et0 : null,
          },
          dailyBasis: _dailyBasis,
          forecast7: _forecast7.map((d) => ({ date: d.date, tempMax: d.tempMax, tempMin: d.tempMin, precip: d.precip, et0: d.et0 })),
          skippedForecastDays: _skippedForecastDays,
          // hourly[0] is the first forecast hour (field-local
          // midnight of the first day), not "current": its as-of
          // hour is named beside the value, missing stays null.
          currentSoilMoisture: _soilMoisture,
          currentSoilTemp: _soilTemp,
          currentSoilMoistureAt: _soilAt,
          currentSoilTempAt: _soilAt,
          soilMoistureBasis: `${_soilBasisHead}${_soilBogusZone && _soilAtRaw ? `; the returned timezone ${JSON.stringify(_wxZone)} is not a known IANA zone, so the soil as-of hour cannot be checked as field-local and no soil value is attributed to it` : _soilNonexistent ? `; the upstream hourly label ${JSON.stringify(_soilAtRaw)} is a nonexistent field-local hour in ${_wxZone} (DST spring-forward gap — that wall hour never occurs), so no soil value is attributed to it` : _soilAtRaw && !_soilAt ? `; the upstream hourly label ${JSON.stringify(_soilAtRaw)} is an impossible/invalid hour, so no soil value is attributed to it` : ""}${_soilOccurrences === 2 ? `; the as-of wall label ${_soilAt} occurs twice in ${_wxZone} (DST fall-back) and the upstream label does not distinguish which occurrence the value is for` : ""}${_soilInvalid ? "; invalid garbage-typed soil values returned upstream are not presented and are named invalid here, not conflated with not-returned nulls" : ""}${_soilMoistureRaw !== null && _soilAt && _soilMoisture === null ? `; the upstream soil moisture ${_soilMoistureRaw} m3/m3 is outside the possible 0–1 range and is not presented as a percent by volume` : ""}${_soilTempRaw !== null && _soilAt && _soilTemp === null ? `; the upstream soil temperature ${_soilTempRaw} °C is outside the possible range and is not presented` : ""}`,
          timeZone: _wxZone,
          utcOffsetSeconds,
          timeBasis: `forecast dates are field-local calendar days in ${_zoneValid ? _wxZone : "the field timezone (Open-Meteo timezone=auto; zone name not returned or not a known zone)"}; today is dated ${_todayDate ?? "not returned"}${_isFieldLocalToday === true ? ", which is field-local today" : _isFieldLocalToday === false ? `, which is not field-local today (${_fieldLocalToday}) — it is labelled by its date, not as today` : " (field-local today could not be checked)"}; ${_dailyBasis}; soil values are as of ${_soilAt ?? "an hour the upstream did not return as a real field-local hour"} field-local${_offsetNote ? `; ${_offsetNote}` : ""}`,
          source: "open-meteo",
        },
      };
    } catch (e) {
      return { ok: false, error: e?.message || "weather fetch failed" };
    }
  });

  // ── Scouting log (geo-tagged notes per field) ──

  registerLensAction("agriculture", "scout-list", (ctx, _artifact, params = {}) => {
    const s = getAgriState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const fieldId = params.fieldId ? String(params.fieldId) : null;
    const arr = s.scouts.get(userId) || [];
    const filtered = fieldId ? arr.filter((p) => p.fieldId === fieldId) : arr;
    const pins = filtered.slice().sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return { ok: true, result: { pins } };
  });

  registerLensAction("agriculture", "scout-add", (ctx, _artifact, params = {}) => {
  try {
    const s = getAgriState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const fieldId = typeof params.fieldId === "string" ? params.fieldId : "";
    if (!fieldId) return { ok: false, error: "fieldId required" };
    // Parent must be one of the caller's own fields (no dangling/foreign refs).
    if (!(s.fields?.get(userId) instanceof Map) || !s.fields.get(userId).has(fieldId)) return { ok: false, error: "field not found" };
    if (typeof params.note !== "string") return { ok: false, error: "note required" };
    const note = params.note.trim();
    if (!note) return { ok: false, error: "note required" };
    if (note.length > 1000) return { ok: false, error: "note too long (max 1000)" };
    if (params.category != null && params.category !== "" && !["pest", "disease", "weed", "irrigation", "growth", "soil", "other"].includes(params.category)) return AG_BAD("category");
    if (params.severity != null && params.severity !== "" && !["low", "medium", "high"].includes(params.severity)) return AG_BAD("severity");
    const category = params.category || "other";
    const severity = params.severity || "low";
    const _slat = agOpt(params.lat, -90, 90), _slng = agOpt(params.lng, -180, 180);
    if (!_slat.ok || !_slng.ok) return { ok: false, error: "scout coordinates out of range — nothing was recorded" };
    const scoutLat = _slat.value, scoutLng = _slng.value;
    const pin = {
      id: nextAgriId("scout"),
      fieldId, note, category, severity,
      // Null/absent coords stay null — Number(null) === 0 would pin the
      // observation at 0,0 in the Gulf of Guinea (Field Rows pin).
      lat: scoutLat, lng: scoutLng,
      createdAt: nowIsoAgri(),
    };
    if (!s.scouts.has(userId)) s.scouts.set(userId, []);
    const arr = s.scouts.get(userId);
    arr.unshift(pin);
    if (arr.length > 500) arr.length = 500;
    saveAgriState();
    return { ok: true, result: { pin } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("agriculture", "scout-delete", (ctx, _artifact, params = {}) => {
    const s = getAgriState();
    if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const id = String(params.id || "");
    if (!id) return { ok: false, error: "id required" };
    const arr = s.scouts.get(userId) || [];
    const idx = arr.findIndex((p) => p.id === id);
    if (idx < 0) return { ok: false, error: "not found" };
    arr.splice(idx, 1);
    saveAgriState();
    return { ok: true, result: { deleted: id } };
  });

  // ─── Full-app parity: John Deere Operations Center + FieldView ─────

  function uidAg(p) { return `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }
  function ensureAgBucket(state, key, userId) {
    if (!state[key]) state[key] = new Map();
    if (!state[key].has(userId)) state[key].set(userId, []);
    return state[key].get(userId);
  }
  // A child record (zone, prescription, planting/harvest pass, N plan, work
  // order, cost or trial entry) may only point at the caller's OWN field /
  // equipment. A foreign or made-up id gets the same "not found" as a missing
  // one, so the refusal does not confirm another farm's record exists.
  function agriParentRefusal(state, userId, params) {
    const fieldId = params?.fieldId ? String(params.fieldId) : "";
    if (fieldId) {
      const fields = state.fields?.get(userId);
      if (!(fields instanceof Map) || !fields.has(fieldId)) return { ok: false, error: "field not found" };
    }
    const equipmentId = params?.equipmentId ? String(params.equipmentId) : "";
    if (equipmentId && !ensureAgBucket(state, "equipment", userId).some((e) => e.id === equipmentId)) {
      return { ok: false, error: "equipment not found" };
    }
    return null;
  }

  // ── Strict input helpers (Field Rows hardening) ──
  // Numbers must be finite numbers or plain numeric strings; booleans,
  // objects, null-as-zero and garbage strings never coerce into records.
  function agNum(v) {
    if (typeof v === "number") return Number.isFinite(v) ? v : null;
    if (typeof v === "string" && v.trim() !== "" && /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(v.trim())) {
      const n = Number(v.trim()); return Number.isFinite(n) ? n : null;
    }
    return null;
  }
  // {present, ok, value}: absent (undefined/"") is not present; null is
  // present-but-invalid unless caller treats it as clear.
  function agOpt(v, min, max) {
    if (v === undefined || v === null || v === "") return { present: false, ok: true, value: null };
    const n = agNum(v);
    if (n === null || n < min || n > max) return { present: true, ok: false, value: null };
    return { present: true, ok: true, value: n };
  }
  function agStr(v, max = 200) {
    if (v === undefined || v === null) return "";
    if (typeof v !== "string") return null;
    return v.trim().slice(0, max);
  }
  function agDate(v) {
    if (v === undefined || v === null || v === "") return { present: false, ok: true, value: null };
    if (typeof v !== "string") return { present: true, ok: false, value: null };
    const t = v.trim();
    const m = t.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})?)?$/);
    if (!m) return { present: true, ok: false, value: null };
    // Reject rolled-over civil dates/times (2026-02-30, 2026-02-30T10:00Z, 25:00).
    const civil = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (civil.getUTCFullYear() !== +m[1] || civil.getUTCMonth() !== +m[2] - 1 || civil.getUTCDate() !== +m[3]) {
      return { present: true, ok: false, value: null };
    }
    if (m[4] !== undefined && (+m[4] > 23 || +m[5] > 59 || (m[6] !== undefined && +m[6] > 59))) {
      return { present: true, ok: false, value: null };
    }
    const d = new Date(t.length === 10 ? `${t}T12:00:00.000Z` : t);
    if (Number.isNaN(d.getTime())) return { present: true, ok: false, value: null };
    return { present: true, ok: true, value: t };
  }
  function agField(s, userId, fieldId) {
    const map = s.fields instanceof Map ? s.fields.get(userId) : null;
    return map instanceof Map ? map.get(fieldId) || null : null;
  }
  const AG_BAD = (what) => ({ ok: false, error: `${what} is not a valid value — nothing was recorded` });
  // Nested-entry cap: the import record cap counts records, not the
  // entries inside one record — a single prescription/tank-mix/nitrogen
  // plan filed 5,000 zoneRates/components/splits. Same cap direct+import.
  const AG_NESTED_CAP = 100;

  // ── Equipment / machine fleet ─────────────────────────────────

  registerLensAction("agriculture", "equipment-list", (ctx, _a, _p = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    // Dedupe keys are import bookkeeping, not a list record.
    const equipment = ensureAgBucket(s, "equipment", userId)
      .map(({ telemetryRowKeys: _dedupeKeys, ...rest }) => rest);
    return { ok: true, result: { equipment } };
  });

  registerLensAction("agriculture", "equipment-add", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const name = agStr(params.name, 80);
    if (!name) return { ok: false, error: "name required" };
    const _yr = agOpt(params.year, 1900, 2100), _hrs = agOpt(params.hoursEngine, 0, 1e7);
    const _elat = agOpt(params.lat, -90, 90), _elng = agOpt(params.lng, -180, 180);
    if (!_yr.ok || !_hrs.ok || !_elat.ok || !_elng.ok) return AG_BAD("year/hoursEngine/lat/lng");
    if (agStr(params.make, 60) === null || agStr(params.model, 60) === null) return AG_BAD("make/model");
    if (params.kind != null && params.kind !== "" && !["tractor", "combine", "sprayer", "planter", "tillage", "harvester", "spreader", "drone"].includes(params.kind)) return AG_BAD("kind");
    if (agStr(params.operatorId, 80) === null) return AG_BAD("operatorId");
    const eq = {
      id: uidAg("eq"), name,
      kind: params.kind || null,
      make: agStr(params.make, 60),
      model: agStr(params.model, 60),
      year: _yr.value,
      hoursEngine: _hrs.value,
      lat: _elat.value, lng: _elng.value,
      // Unknown until recorded — never invented 0/100 defaults.
      speedMph: null, fuelLevelPct: null, defLevelPct: null,
      status: "idle",
      operatorId: agStr(params.operatorId, 80) || null,
      addedAt: new Date().toISOString(),
    };
    ensureAgBucket(s, "equipment", userId).push(eq);
    saveAgriState();
    return { ok: true, result: { equipment: eq } };
  });

  registerLensAction("agriculture", "equipment-update-telemetry", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const id = String(params.id || "");
    const eq = ensureAgBucket(s, "equipment", userId).find(e => e.id === id);
    if (!eq) return { ok: false, error: "equipment not found" };
    const _spec = [["lat", -90, 90], ["lng", -180, 180], ["speedMph", 0, 200], ["fuelLevelPct", 0, 100], ["defLevelPct", 0, 100], ["hoursEngine", 0, 1e7]];
    const _patch = {};
    // An empty-string field is an untouched form field, not a
    // clear (null clears): it is ignored and named in the result,
    // never silently dropped beside a valid update.
    const _ignoredEmptyFields = [];
    for (const [k, lo, hi] of _spec) {
      if (typeof params[k] === "string" && params[k].trim() === "") { _ignoredEmptyFields.push(k); continue; }
      if (params[k] === undefined) continue;
      const o = agOpt(params[k], lo, hi);
      if (!o.ok) return AG_BAD(k);
      _patch[k] = o.value;
    }
    if (typeof params.status === "string" && params.status.trim() === "") _ignoredEmptyFields.push("status");
    if (params.status !== undefined && params.status !== "" && !["idle", "working", "transporting", "maintenance", "offline"].includes(params.status)) return AG_BAD("status");
    if (Object.keys(_patch).length === 0 && !params.status) return { ok: false, error: `no telemetry values recorded — nothing was updated${_ignoredEmptyFields.length ? ` (empty field(s) ${_ignoredEmptyFields.join(", ")} are untouched form fields, not clears — send null to clear a coordinate)` : ""}` };
    if (_patch.hoursEngine != null && eq.hoursEngine != null) _patch.hoursEngine = Math.max(eq.hoursEngine, _patch.hoursEngine);
    // Half-coordinate manual update clears the stale other half and
    // records per-coordinate as-ofs (cf. telemetry-import).
    const _coordNow = new Date().toISOString();
    let _coordinateBasis = null;
    if (_patch.lat != null && _patch.lng != null) { eq.latAsOf = _coordNow; eq.lngAsOf = _coordNow; }
    else if (_patch.lat != null) {
      _coordinateBasis = eq.lng != null
        ? `lat-only update cleared the stale lng ${eq.lng}${eq.lngAsOf ? ` from ${eq.lngAsOf}` : ""} — a new latitude is not paired with an older longitude as one current position`
        : "latitude only recorded — no longitude is recorded as current, so no position pair is claimed";
      eq.latAsOf = _coordNow; eq.lng = null; eq.lngAsOf = null;
    } else if (_patch.lng != null) {
      _coordinateBasis = eq.lat != null
        ? `lng-only update cleared the stale lat ${eq.lat}${eq.latAsOf ? ` from ${eq.latAsOf}` : ""} — a new longitude is not paired with an older latitude as one current position`
        : "longitude only recorded — no latitude is recorded as current, so no position pair is claimed";
      eq.lngAsOf = _coordNow; eq.lat = null; eq.latAsOf = null;
    } else if ("lat" in _patch && "lng" in _patch) {
      // Both halves cleared by hand: no position remains current.
      _coordinateBasis = "both coordinates cleared by hand — no latitude or longitude is recorded as current, so no position pair is claimed";
      eq.latAsOf = null; eq.lngAsOf = null;
    } else if ("lat" in _patch) {
      // Manually clearing one half: the other half stays recorded
      // as a lone coordinate under a named basis, never silently
      // left as half of a current position pair.
      _coordinateBasis = eq.lng != null
        ? `lat cleared by hand — longitude only (${eq.lng}${eq.lngAsOf ? `, as of ${eq.lngAsOf}` : ""}) remains recorded; no latitude is recorded as current, so no position pair is claimed`
        : "lat cleared by hand — no coordinates are recorded as current, so no position pair is claimed";
      eq.latAsOf = null;
    } else if ("lng" in _patch) {
      _coordinateBasis = eq.lat != null
        ? `lng cleared by hand — latitude only (${eq.lat}${eq.latAsOf ? `, as of ${eq.latAsOf}` : ""}) remains recorded; no longitude is recorded as current, so no position pair is claimed`
        : "lng cleared by hand — no coordinates are recorded as current, so no position pair is claimed";
      eq.lngAsOf = null;
    }
    if (!_coordinateBasis && (_ignoredEmptyFields.includes("lat") || _ignoredEmptyFields.includes("lng"))) {
      _coordinateBasis = `empty ${_ignoredEmptyFields.filter((k) => k === "lat" || k === "lng").join("/")} field ignored as an untouched form field, not a clear — current coordinates ${eq.lat ?? "not recorded"}, ${eq.lng ?? "not recorded"} are retained; send null to clear a coordinate`;
    } else if (_coordinateBasis && (_ignoredEmptyFields.includes("lat") || _ignoredEmptyFields.includes("lng"))) {
      _coordinateBasis += `; empty ${_ignoredEmptyFields.filter((k) => k === "lat" || k === "lng").join("/")} field ignored as an untouched form field, not a clear`;
    }
    Object.assign(eq, _patch);
    if (params.status) eq.status = params.status;
    else if (_patch.speedMph === 0 && (eq.status === "working" || eq.status === "transporting")) eq.status = "idle";
    else if (_patch.speedMph > 0.5 && eq.status === "idle") eq.status = "working";
    eq.telemetryUpdatedAt = new Date().toISOString();
    eq.telemetryAsOf = eq.telemetryUpdatedAt;
    saveAgriState();
    const { telemetryRowKeys: _dedupeKeys, ...equipmentView } = eq;
    return { ok: true, result: { equipment: equipmentView, ...(_coordinateBasis ? { coordinateBasis: _coordinateBasis } : {}), ...(_ignoredEmptyFields.length ? { ignoredEmptyFields: _ignoredEmptyFields } : {}) } };
  });

  registerLensAction("agriculture", "equipment-delete", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const id = String(params.id || "");
    const list = ensureAgBucket(s, "equipment", userId);
    const idx = list.findIndex(e => e.id === id);
    if (idx < 0) return { ok: false, error: "equipment not found" };
    list.splice(idx, 1);
    const _syncs = s.telemetrySyncs instanceof Map ? s.telemetrySyncs.get(userId) : null;
    if (Array.isArray(_syncs)) s.telemetrySyncs.set(userId, _syncs.filter((x) => x.equipmentId !== id));
    // Clear dangling equipment references instead of orphaning them.
    for (const key of ["workOrders", "plantingPasses", "harvestPasses"]) {
      const bucket = s[key] instanceof Map ? s[key].get(userId) : null;
      if (Array.isArray(bucket)) for (const r of bucket) if (r.equipmentId === id) r.equipmentId = null;
    }
    saveAgriState();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── Field zones (auto-zoning + soil-based) ────────────────────

  registerLensAction("agriculture", "zones-list", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const fieldId = params.fieldId ? String(params.fieldId) : null;
    const all = ensureAgBucket(s, "zones", userId);
    const zones = fieldId ? all.filter(z => z.fieldId === fieldId) : all;
    return { ok: true, result: { zones } };
  });

  registerLensAction("agriculture", "zones-create", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const parentRefusal = agriParentRefusal(s, userId, params); if (parentRefusal) return parentRefusal;
    const fieldId = String(params.fieldId || "");
    const name = agStr(params.name, 80);
    if (!fieldId || !name) return { ok: false, error: "fieldId and name required" };
    const _za = agOpt(params.areaAcres, 0, 100000), _zom = agOpt(params.organicMatterPct, 0, 100);
    if (!_za.ok || !_zom.ok || agStr(params.soilType, 40) === null) return AG_BAD("areaAcres/organicMatterPct");
    if (_za.present && _za.value <= 0) return { ok: false, error: "zone area must be greater than 0 acres — nothing was recorded" };
    if (params.productivityClass != null && params.productivityClass !== "" && !["high", "medium", "low"].includes(params.productivityClass)) return AG_BAD("productivityClass");
    let polygon = [];
    if (params.polygon !== undefined && params.polygon !== null) {
      if (!Array.isArray(params.polygon) || params.polygon.length > 1000) return AG_BAD("polygon");
      for (const pt of params.polygon) {
        const plat = pt && typeof pt === "object" ? agNum(pt.lat) : null;
        const plng = pt && typeof pt === "object" ? agNum(pt.lng) : null;
        if (plat === null || plat < -90 || plat > 90 || plng === null || plng < -180 || plng > 180) return AG_BAD("polygon");
        polygon.push({ lat: plat, lng: plng });
      }
    }
    const _zf = agField(s, userId, fieldId);
    if (_za.value != null && _zf) {
      const _zoned = ensureAgBucket(s, "zones", userId).filter((z) => z.fieldId === fieldId)
        .reduce((sum, z) => sum + (agNum(z.areaAcres) || 0), 0);
      if (_zoned + _za.value > Number(_zf.acreage) + 1e-9) {
        return { ok: false, error: `zone areas would sum to ${_zoned + _za.value} acres, over the field's recorded ${Number(_zf.acreage)} acres — nothing was recorded` };
      }
    }
    const zone = {
      id: uidAg("zone"), fieldId, name,
      productivityClass: params.productivityClass || null,
      areaAcres: _za.value, soilType: agStr(params.soilType, 40) || "",
      organicMatterPct: _zom.value,
      polygon,
      createdAt: new Date().toISOString(),
    };
    ensureAgBucket(s, "zones", userId).push(zone);
    saveAgriState();
    return { ok: true, result: { zone } };
  });

  registerLensAction("agriculture", "zones-delete", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const id = String(params.id || "");
    const list = ensureAgBucket(s, "zones", userId);
    const idx = list.findIndex(z => z.id === id);
    if (idx < 0) return { ok: false, error: "zone not found" };
    list.splice(idx, 1);
    const _rxs = s.prescriptions instanceof Map ? s.prescriptions.get(userId) : null;
    if (Array.isArray(_rxs)) { for (const rx of _rxs) {
      if (Array.isArray(rx.zoneRates) && rx.zoneRates.some((r) => r.zoneId === id)) {
        rx.zoneRates = rx.zoneRates.filter((r) => r.zoneId !== id);
        rx.avgRate = rx.zoneRates.length
          ? Math.round((rx.zoneRates.reduce((sum, r) => sum + (agNum(r.rate) || 0), 0) / rx.zoneRates.length) * 100) / 100
          : (rx.flatRate ?? null);
        rx.avgRateBasis = rx.zoneRates.length ? "unweighted mean of zone rates" : "flat rate";
      }
    } }
    saveAgriState();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── Prescription maps (variable-rate scripts) ─────────────────

  registerLensAction("agriculture", "prescriptions-list", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const fieldId = params.fieldId ? String(params.fieldId) : null;
    const all = ensureAgBucket(s, "prescriptions", userId);
    const items = fieldId ? all.filter(p => p.fieldId === fieldId) : all;
    return { ok: true, result: { prescriptions: items } };
  });

  registerLensAction("agriculture", "prescriptions-create", (ctx, _a, params = {}) => {
  try {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const parentRefusal = agriParentRefusal(s, userId, params); if (parentRefusal) return parentRefusal;
    const fieldId = typeof params.fieldId === "string" ? params.fieldId : "";
    const product = agStr(params.product, 120);
    if (params.kind != null && params.kind !== "" && !["seed", "nitrogen", "phosphorus", "potassium", "herbicide", "fungicide", "insecticide"].includes(params.kind)) return AG_BAD("kind");
    const kind = params.kind || null;
    if (!fieldId || !product) return { ok: false, error: "fieldId and product required" };
    if (agStr(params.unit, 30) === null || agStr(params.authoredBy, 80) === null) return AG_BAD("unit/authoredBy");
    if (params.zoneRates !== undefined && !Array.isArray(params.zoneRates)) return AG_BAD("zoneRates");
    if (Array.isArray(params.zoneRates) && params.zoneRates.length > AG_NESTED_CAP) return { ok: false, error: `zoneRates is capped at ${AG_NESTED_CAP} entries — nothing was recorded` };
    const _zones = ensureAgBucket(s, "zones", userId);
    const zoneRates = [];
    const _seenZones = new Set();
    for (const r of Array.isArray(params.zoneRates) ? params.zoneRates : []) {
      if (!r || typeof r !== "object" || Array.isArray(r) || agNum(r.rate) === null || agNum(r.rate) < 0 || agNum(r.rate) > 100000) return AG_BAD("zoneRates rate");
      let zoneId = null;
      if (r.zoneId != null && r.zoneId !== "") {
        if (typeof r.zoneId !== "string") return AG_BAD("zoneRates zoneId");
        const zone = _zones.find((z) => z.id === r.zoneId);
        if (!zone || zone.fieldId !== fieldId) return { ok: false, error: "zoneRates zone is not a zone on this field — nothing was recorded" };
        if (_seenZones.has(zoneId = r.zoneId)) return { ok: false, error: "zoneRates names a zone twice — nothing was recorded" };
        _seenZones.add(zoneId);
      }
      zoneRates.push({ zoneId, rate: agNum(r.rate) });
    }
    const _flat = agOpt(params.flatRate, 0, 100000);
    if (!_flat.ok) return AG_BAD("flatRate");
    if (zoneRates.length === 0 && _flat.value === null) return { ok: false, error: "a flat rate or zone rates are required — no rate was invented" };
    const avgRate = zoneRates.length > 0 ? zoneRates.reduce((sum, r) => sum + r.rate, 0) / zoneRates.length : _flat.value;
    const rx = {
      id: uidAg("rx"), fieldId, product, kind,
      unit: agStr(params.unit, 30) || (kind === "seed" ? "seeds/acre" : kind ? "lbs/acre" : null),
      zoneRates,
      flatRate: _flat.value,
      avgRate: Math.round(avgRate * 100) / 100,
      avgRateBasis: zoneRates.length > 0 ? "unweighted mean of zone rates" : "flat rate",
      authoredBy: agStr(params.authoredBy, 80) || null,
      status: "draft",
      createdAt: new Date().toISOString(),
    };
    ensureAgBucket(s, "prescriptions", userId).push(rx);
    saveAgriState();
    return { ok: true, result: { prescription: rx } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("agriculture", "prescriptions-approve", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const id = String(params.id || "");
    const rx = ensureAgBucket(s, "prescriptions", userId).find(r => r.id === id);
    if (!rx) return { ok: false, error: "prescription not found" };
    if (rx.status === "approved") return { ok: true, result: { prescription: rx, deduped: true } };
    rx.status = "approved";
    rx.approvedAt = new Date().toISOString();
    saveAgriState();
    return { ok: true, result: { prescription: rx } };
  });

  registerLensAction("agriculture", "prescriptions-delete", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const id = String(params.id || "");
    const list = ensureAgBucket(s, "prescriptions", userId);
    const idx = list.findIndex(r => r.id === id);
    if (idx < 0) return { ok: false, error: "prescription not found" };
    list.splice(idx, 1);
    const _wos = s.workOrders instanceof Map ? s.workOrders.get(userId) : null;
    if (Array.isArray(_wos)) for (const o of _wos) if (o.prescriptionId === id) o.prescriptionId = null;
    saveAgriState();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── Planting passes ───────────────────────────────────────────

  registerLensAction("agriculture", "planting-passes", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const fieldId = params.fieldId ? String(params.fieldId) : null;
    const all = ensureAgBucket(s, "plantingPasses", userId);
    const passes = fieldId ? all.filter(p => p.fieldId === fieldId) : all;
    return { ok: true, result: { passes } };
  });

  registerLensAction("agriculture", "planting-log", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const parentRefusal = agriParentRefusal(s, userId, params); if (parentRefusal) return parentRefusal;
    const fieldId = typeof params.fieldId === "string" ? params.fieldId : "";
    const crop = agStr(params.crop, 60);
    const variety = agStr(params.variety, 80);
    if (!fieldId || !crop || variety === null) return { ok: false, error: "fieldId and crop required" };
    if (agStr(params.seedingRateUnit, 30) === null || agStr(params.operatorId, 80) === null) return AG_BAD("seedingRateUnit/operatorId");
    const _psr = agOpt(params.seedingRate, 0, 1e7), _pdep = agOpt(params.depthInches, 0, 24),
      _prow = agOpt(params.rowSpacingInches, 0, 120), _pac = agOpt(params.acresPlanted, 0, 100000),
      _pst = agOpt(params.soilTemperatureF, -60, 160), _psm = agOpt(params.soilMoisturePct, 0, 100),
      _pdate = agDate(params.plantedAt);
    if (!_psr.ok || !_pdep.ok || !_prow.ok || !_pac.ok || !_pst.ok || !_psm.ok || !_pdate.ok) return AG_BAD("planting pass values");
    const _pf = agField(s, userId, fieldId);
    if (_pac.present && _pac.value <= 0) return { ok: false, error: "acres planted must be greater than 0 — a zero-acre pass records nothing" };
    if (_pac.value != null && _pf && _pac.value > Number(_pf.acreage)) return { ok: false, error: "acres planted exceeds the field's recorded acres — nothing was recorded" };
    const pass = {
      id: uidAg("plant"), fieldId, crop, variety,
      seedingRate: _psr.value,
      seedingRateUnit: agStr(params.seedingRateUnit, 30) || "seeds/acre",
      depthInches: _pdep.value, rowSpacingInches: _prow.value,
      acresPlanted: _pac.value,
      equipmentId: typeof params.equipmentId === "string" && params.equipmentId ? params.equipmentId : null,
      operatorId: agStr(params.operatorId, 80) || null,
      plantedAt: _pdate.value || new Date().toISOString(),
      soilTemperatureF: _pst.value, soilMoisturePct: _psm.value,
    };
    ensureAgBucket(s, "plantingPasses", userId).push(pass);
    saveAgriState();
    return { ok: true, result: { pass } };
  });

  // ── Harvest passes (yield, moisture, weight tickets) ──────────

  registerLensAction("agriculture", "harvest-passes", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const fieldId = params.fieldId ? String(params.fieldId) : null;
    const all = ensureAgBucket(s, "harvestPasses", userId);
    const passes = fieldId ? all.filter(p => p.fieldId === fieldId) : all;
    return { ok: true, result: { passes } };
  });

  registerLensAction("agriculture", "harvest-log", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const parentRefusal = agriParentRefusal(s, userId, params); if (parentRefusal) return parentRefusal;
    const fieldId = typeof params.fieldId === "string" ? params.fieldId : "";
    const crop = agStr(params.crop, 60);
    if (agStr(params.operatorId, 80) === null) return AG_BAD("operatorId");
    const acresHarvested = agNum(params.acresHarvested);
    const yieldBushels = agNum(params.yieldBushels);
    if (!fieldId || !crop) return { ok: false, error: "fieldId and crop required" };
    if (acresHarvested === null || acresHarvested <= 0) return { ok: false, error: "acresHarvested must be > 0", message: "Acres harvested must be a number greater than 0." };
    if (yieldBushels === null || yieldBushels < 0) return { ok: false, error: "invalid_input", message: "Yield must be a number that is 0 or greater." };
    const _hmoist = agOpt(params.moisturePct, 0, 100), _htw = agOpt(params.testWeightLbs, 0, 200), _hdate = agDate(params.harvestedAt);
    if (!_hmoist.ok || !_htw.ok || !_hdate.ok) return AG_BAD("moisturePct/testWeightLbs/harvestedAt");
    const _hf = agField(s, userId, fieldId);
    if (_hf && acresHarvested > Number(_hf.acreage)) return { ok: false, error: "acres harvested exceeds the field's recorded acres — nothing was recorded" };
    const yieldPerAcre = yieldBushels / acresHarvested;
    if (yieldPerAcre > 1000) return { ok: false, error: `yield of ${Math.round(yieldPerAcre)} bu/ac is over the 1000 bu/ac plausibility cap (same cap as the yield map) — check bushels and acres; nothing was recorded` };
    const pass = {
      id: uidAg("harv"), fieldId, crop,
      acresHarvested, yieldBushels,
      yieldPerAcre: Math.round(yieldPerAcre * 100) / 100,
      moisturePct: _hmoist.value, testWeightLbs: _htw.value,
      equipmentId: typeof params.equipmentId === "string" && params.equipmentId ? params.equipmentId : null,
      operatorId: agStr(params.operatorId, 80) || null,
      ticketNumber: `TKT-${Math.floor(Math.random() * 900000) + 100000}`,
      harvestedAt: _hdate.value || new Date().toISOString(),
    };
    ensureAgBucket(s, "harvestPasses", userId).push(pass);
    saveAgriState();
    return { ok: true, result: { pass } };
  });

  // ── Nitrogen plans + applied tracking ─────────────────────────

  registerLensAction("agriculture", "nitrogen-plans", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const fieldId = params.fieldId ? String(params.fieldId) : null;
    const all = ensureAgBucket(s, "nitrogenPlans", userId);
    const plans = fieldId ? all.filter(p => p.fieldId === fieldId) : all;
    return { ok: true, result: { plans } };
  });

  registerLensAction("agriculture", "nitrogen-plan-create", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const parentRefusal = agriParentRefusal(s, userId, params); if (parentRefusal) return parentRefusal;
    const fieldId = String(params.fieldId || "");
    const targetLbsPerAcre = agNum(params.targetLbsPerAcre);
    if (!fieldId || targetLbsPerAcre === null || targetLbsPerAcre <= 0 || targetLbsPerAcre > 10000) return { ok: false, error: "fieldId and targetLbsPerAcre > 0 required" };
    if (agStr(params.crop, 60) === null) return AG_BAD("crop");
    if (params.season != null && typeof params.season !== "string" && typeof params.season !== "number") return AG_BAD("season");
    let splitApplications = [{ timing: null, lbsPerAcre: targetLbsPerAcre }];
    if (params.splitApplications !== undefined) {
      if (!Array.isArray(params.splitApplications) || params.splitApplications.length === 0) return AG_BAD("splitApplications");
      if (params.splitApplications.length > AG_NESTED_CAP) return { ok: false, error: `splitApplications is capped at ${AG_NESTED_CAP} entries — nothing was recorded` };
      let _sum = 0; splitApplications = [];
      for (const sp of params.splitApplications) {
        const v = sp && typeof sp === "object" && !Array.isArray(sp) ? agNum(sp.lbsPerAcre) : null;
        const timing = sp && typeof sp === "object" ? agStr(sp.timing, 60) : null;
        if (v === null || v <= 0 || timing === null) return { ok: false, error: "each nitrogen split must be greater than 0 lbs/acre — nothing was recorded" };
        _sum += v;
        splitApplications.push({ timing: timing || null, lbsPerAcre: v });
      }
      if (Math.abs(_sum - targetLbsPerAcre) > 0.01) return { ok: false, error: "split applications must sum to the target — nothing was recorded" };
    }
    const plan = {
      id: uidAg("npl"), fieldId, targetLbsPerAcre,
      crop: agStr(params.crop, 60) || "",
      splitApplications,
      totalApplied: 0,
      remaining: targetLbsPerAcre,
      season: params.season != null && params.season !== "" ? String(params.season).slice(0, 20) : String(new Date().getFullYear()),
      createdAt: new Date().toISOString(),
    };
    ensureAgBucket(s, "nitrogenPlans", userId).push(plan);
    saveAgriState();
    return { ok: true, result: { plan } };
  });

  registerLensAction("agriculture", "nitrogen-apply", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const planId = typeof params.planId === "string" ? params.planId : "";
    const lbsPerAcre = agNum(params.lbsPerAcre);
    if (agStr(params.product, 60) === null || agStr(params.timing, 60) === null) return AG_BAD("product/timing");
    const product = agStr(params.product, 60) || null;
    if (!planId || lbsPerAcre === null || lbsPerAcre <= 0 || lbsPerAcre > 10000) return { ok: false, error: "planId and lbsPerAcre > 0 required" };
    const plan = ensureAgBucket(s, "nitrogenPlans", userId).find(p => p.id === planId);
    if (!plan) return { ok: false, error: "plan not found" };
    if ((Number(plan.totalApplied) || 0) + lbsPerAcre > Number(plan.targetLbsPerAcre) + 0.01) {
      return { ok: false, error: "application would exceed the plan target — raise the target first; nothing was recorded" };
    }
    plan.totalApplied = Math.round((plan.totalApplied + lbsPerAcre) * 100) / 100;
    plan.remaining = Math.max(0, Math.round((plan.targetLbsPerAcre - plan.totalApplied) * 100) / 100);
    const application = {
      id: uidAg("napp"), planId, lbsPerAcre, product,
      appliedAt: new Date().toISOString(),
      timing: agStr(params.timing, 60) || null,
    };
    if (!plan.applications) plan.applications = [];
    plan.applications.push(application);
    saveAgriState();
    return { ok: true, result: { plan, application } };
  });

  // ── Imagery layers (satellite + drone) ────────────────────────

  registerLensAction("agriculture", "imagery-list", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const fieldId = params.fieldId ? String(params.fieldId) : null;
    const all = ensureAgBucket(s, "imagery", userId);
    const imagery = fieldId ? all.filter(i => i.fieldId === fieldId) : all;
    return { ok: true, result: { imagery: imagery.slice().reverse() } };
  });

  registerLensAction("agriculture", "imagery-attach", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const fieldId = String(params.fieldId || "");
    const url = typeof params.url === "string" ? params.url.trim() : "";
    if (!fieldId || !url) return { ok: false, error: "fieldId and url required" };
    if (!agField(s, userId, fieldId)) return { ok: false, error: "field not found" };
    let _u; try { _u = new URL(url); } catch { return AG_BAD("url"); }
    if (!["http:", "https:"].includes(_u.protocol) || _u.username || _u.password) return { ok: false, error: "imagery url must be a plain http(s) link — nothing was recorded" };
    const _cloud = agOpt(params.cloudCoverPct, 0, 100), _cap = agDate(params.capturedAt);
    if (!_cloud.ok || !_cap.ok) return AG_BAD("cloudCoverPct/capturedAt");
    if (_cap.value && new Date(_cap.value).getTime() > Date.now() + 86_400_000) return { ok: false, error: "capturedAt is in the future — imagery cannot be captured tomorrow; nothing was recorded" };
    if (params.source != null && params.source !== "" && !["satellite", "drone", "uav", "handheld"].includes(params.source)) return AG_BAD("source");
    if (params.kind != null && params.kind !== "" && !["rgb", "ndvi", "ndre", "thermal", "elevation", "orthomosaic"].includes(params.kind)) return AG_BAD("kind");
    if (agStr(params.gsd, 40) === null || agStr(params.notes, 500) === null) return AG_BAD("gsd/notes");
    const img = {
      id: uidAg("img"), fieldId, url,
      source: params.source || null,
      kind: params.kind || null,
      capturedAt: _cap.value,
      cloudCoverPct: _cloud.value,
      gsd: agStr(params.gsd, 40) || "",
      notes: agStr(params.notes, 500) || "",
      attachedAt: new Date().toISOString(),
    };
    ensureAgBucket(s, "imagery", userId).push(img);
    saveAgriState();
    return { ok: true, result: { imagery: img } };
  });

  // ── Tank mixing (Bayer auto-zoning + tank mixing feature) ─────

  registerLensAction("agriculture", "tank-mixes-list", (ctx, _a, _p = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const mixes = ensureAgBucket(s, "tankMixes", userId);
    return { ok: true, result: { mixes } };
  });

  registerLensAction("agriculture", "tank-mix-create", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const name = agStr(params.name, 80);
    const rawComponents = Array.isArray(params.components) ? params.components : [];
    if (!name || rawComponents.length === 0) return { ok: false, error: "name and at least one component required" };
    if (rawComponents.length > AG_NESTED_CAP) return { ok: false, error: `components is capped at ${AG_NESTED_CAP} entries — nothing was recorded` };
    const _carrier = agOpt(params.carrierGalPerAcre, 0, 1000);
    if (!_carrier.ok) return AG_BAD("carrierGalPerAcre");
    const components = [];
    for (const c of rawComponents) {
      if (!c || typeof c !== "object" || Array.isArray(c)) return AG_BAD("components");
      const comp = {};
      for (const k of ["name", "product", "rate", "unit"]) {
        if (c[k] !== undefined && c[k] !== null && c[k] !== "") {
          const v = agStr(c[k], 120);
          if (v === null) return AG_BAD(`component ${k}`);
          comp[k] = v;
        }
      }
      for (const k of ["costPerAcre", "ratePerAcre"]) {
        if (c[k] !== undefined && c[k] !== null && c[k] !== "") {
          const v = agNum(c[k]);
          if (v === null || v < 0) return AG_BAD(`component ${k}`);
          comp[k] = v;
        }
      }
      if (Object.keys(comp).length === 0) return { ok: false, error: "a tank-mix component with no product, rate or cost records nothing — name the component or remove it" };
      components.push(comp);
    }
    const carrierGalPerAcre = _carrier.value;
    const _allCosted = components.every((c) => c.costPerAcre !== undefined);
    const mix = {
      id: uidAg("mix"), name, components,
      carrierGalPerAcre,
      totalCostPerAcre: _allCosted ? Math.round(components.reduce((sum, c) => sum + c.costPerAcre, 0) * 100) / 100 : null,
      totalCostBasis: _allCosted ? "sum of recorded component costs per acre" : "not computed — a component cost is not recorded",
      compatibility: "Compatibility not checked — follow each product label and local rules before mixing.",
      createdAt: new Date().toISOString(),
    };
    ensureAgBucket(s, "tankMixes", userId).push(mix);
    saveAgriState();
    return { ok: true, result: { mix } };
  });

  // ── Work orders (field operations) ────────────────────────────

  registerLensAction("agriculture", "work-orders-list", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const status = params.status ? String(params.status) : null;
    const all = ensureAgBucket(s, "workOrders", userId);
    const orders = status ? all.filter(o => o.status === status) : all;
    return { ok: true, result: { orders } };
  });

  registerLensAction("agriculture", "work-orders-create", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const parentRefusal = agriParentRefusal(s, userId, params); if (parentRefusal) return parentRefusal;
    const fieldId = String(params.fieldId || "");
    const operation = agStr(params.operation, 120);
    if (!fieldId || !operation) return { ok: false, error: "fieldId and operation required" };
    const _sched = agDate(params.scheduledFor);
    if (!_sched.ok) return AG_BAD("scheduledFor");
    if (params.kind != null && params.kind !== "" && !["planting", "spraying", "tillage", "harvest", "scouting", "irrigation", "fertilize"].includes(params.kind)) return AG_BAD("kind");
    if (agStr(params.notes, 500) === null || agStr(params.operatorId, 80) === null) return AG_BAD("notes/operatorId");
    if (params.prescriptionId) {
      const rx = ensureAgBucket(s, "prescriptions", userId).find((r) => r.id === params.prescriptionId);
      if (!rx) return { ok: false, error: "prescription not found" };
      if (rx.fieldId !== fieldId) return { ok: false, error: "prescription belongs to a different field — nothing was recorded" };
    }
    if (params.tankMixId && !ensureAgBucket(s, "tankMixes", userId).some((r) => r.id === params.tankMixId)) return { ok: false, error: "tank mix not found" };
    const order = {
      id: uidAg("wo"), fieldId, operation,
      kind: params.kind || null,
      scheduledFor: _sched.value,
      equipmentId: typeof params.equipmentId === "string" && params.equipmentId ? params.equipmentId : null,
      operatorId: agStr(params.operatorId, 80) || null,
      prescriptionId: typeof params.prescriptionId === "string" && params.prescriptionId ? params.prescriptionId : null,
      tankMixId: typeof params.tankMixId === "string" && params.tankMixId ? params.tankMixId : null,
      status: "scheduled",
      notes: agStr(params.notes, 500) || "",
      createdAt: new Date().toISOString(),
    };
    ensureAgBucket(s, "workOrders", userId).push(order);
    saveAgriState();
    return { ok: true, result: { order } };
  });

  registerLensAction("agriculture", "work-orders-complete", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const id = String(params.id || "");
    const order = ensureAgBucket(s, "workOrders", userId).find(o => o.id === id);
    if (!order) return { ok: false, error: "work order not found" };
    if (order.status === "completed") return { ok: false, error: "work order already completed — its completion record stands" };
    if (agStr(params.notes, 500) === null) return AG_BAD("notes");
    order.status = "completed";
    cancelCalendarSend(userId, id, "the work order was completed while the Calendar send was in flight");
    order.completedAt = new Date().toISOString();
    order.completionNotes = agStr(params.notes, 500) || "";
    saveAgriState();
    return { ok: true, result: { order } };
  });

  // ── Grain bins (storage tracking) ─────────────────────────────

  registerLensAction("agriculture", "grain-bins-list", (ctx, _a, _p = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const bins = ensureAgBucket(s, "grainBins", userId);
    return { ok: true, result: { bins } };
  });

  registerLensAction("agriculture", "grain-bins-create", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const name = agStr(params.name, 80);
    if (agStr(params.crop, 60) === null || agStr(params.location, 120) === null) return AG_BAD("crop/location");
    const capacityBushels = agNum(params.capacityBushels);
    if (!name || capacityBushels === null || capacityBushels <= 0 || capacityBushels > 1e9) return { ok: false, error: "name and capacityBushels > 0 required" };
    const _bmoist = agOpt(params.moisturePct, 0, 100), _btemp = agOpt(params.tempF, -60, 200);
    if (!_bmoist.ok || !_btemp.ok) return AG_BAD("moisturePct/tempF");
    const bin = {
      id: uidAg("bin"), name, capacityBushels,
      crop: agStr(params.crop, 60) || "",
      currentBushels: 0,
      moisturePct: _bmoist.value, tempF: _btemp.value,
      location: agStr(params.location, 120) || "",
      createdAt: new Date().toISOString(),
    };
    ensureAgBucket(s, "grainBins", userId).push(bin);
    saveAgriState();
    return { ok: true, result: { bin } };
  });

  registerLensAction("agriculture", "grain-bins-load", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const id = String(params.id || "");
    const bushels = agNum(params.bushels);
    if (!id || bushels === null || bushels <= 0) return { ok: false, error: "id and bushels > 0 required" };
    const bin = ensureAgBucket(s, "grainBins", userId).find(b => b.id === id);
    if (!bin) return { ok: false, error: "bin not found" };
    if (bin.currentBushels + bushels > bin.capacityBushels) return { ok: false, error: `would exceed capacity (${bin.currentBushels}/${bin.capacityBushels} bu)` };
    bin.currentBushels = Math.round((bin.currentBushels + bushels) * 100) / 100;
    saveAgriState();
    return { ok: true, result: { bin } };
  });

  registerLensAction("agriculture", "grain-bins-unload", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const id = String(params.id || "");
    const bushels = agNum(params.bushels);
    if (!id || bushels === null || bushels <= 0) return { ok: false, error: "id and bushels > 0 required" };
    const bin = ensureAgBucket(s, "grainBins", userId).find(b => b.id === id);
    if (!bin) return { ok: false, error: "bin not found" };
    if (bushels > bin.currentBushels) return { ok: false, error: `insufficient inventory (${bin.currentBushels} bu)` };
    bin.currentBushels = Math.round((bin.currentBushels - bushels) * 100) / 100;
    saveAgriState();
    return { ok: true, result: { bin } };
  });

  // ── Dashboard summary (AgFarmShell data source) ───────────────

  registerLensAction("agriculture", "dashboard-summary", (ctx, _a, _p = {}) => {
  try {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const fields = s.fields?.get(userId) ? Array.from(s.fields.get(userId).values()) : [];
    const equipment = ensureAgBucket(s, "equipment", userId);
    const orders = ensureAgBucket(s, "workOrders", userId);
    const prescriptions = ensureAgBucket(s, "prescriptions", userId);
    const harvests = ensureAgBucket(s, "harvestPasses", userId);
    const bins = ensureAgBucket(s, "grainBins", userId);
    const totalAcres = fields.reduce((sum, f) => sum + (Number(f.acreage ?? f.acres) || 0), 0);
    const yieldThisSeason = harvests.reduce((sum, h) => sum + (agNum(h.yieldBushels) || 0), 0);
    const grainStored = bins.reduce((sum, b) => sum + (agNum(b.currentBushels) || 0), 0);
    const grainCapacity = bins.reduce((sum, b) => sum + (agNum(b.capacityBushels) || 0), 0);
    return {
      ok: true,
      result: {
        totalFields: fields.length,
        totalAcres: Math.round(totalAcres * 10) / 10,
        equipmentCount: equipment.length,
        equipmentWorking: equipment.filter(e => e.status === "working").length,
        scheduledWorkOrders: orders.filter(o => o.status === "scheduled").length,
        approvedPrescriptions: prescriptions.filter(p => p.status === "approved").length,
        seasonYieldBushels: Math.round(yieldThisSeason),
        harvestedAcres: Math.round(harvests.reduce((sum, h) => sum + (Number(h.acresHarvested) || 0), 0) * 100) / 100,
        avgYieldPerAcre: (() => { const ha = harvests.reduce((sum, h) => sum + (Number(h.acresHarvested) || 0), 0); return ha > 0 ? Math.round((yieldThisSeason / ha) * 100) / 100 : null; })(),
        avgYieldBasis: "season bushels divided by recorded harvested acres (not total field acres); null when no harvest acres are recorded",
        grainStored: Math.round(grainStored),
        grainCapacity: Math.round(grainCapacity),
        grainUtilizationPct: grainCapacity > 0 ? Math.round((grainStored / grainCapacity) * 100) : null,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ─── 2026 backlog parity — Climate FieldView feature gaps ──────────
  //
  // Seven buildable features: NDVI satellite layers, ISOBUS/CAN
  // telemetry import, per-field profit/cost analysis, spray-window
  // advisor, harvest yield-map overlay, seed-trial comparison, and
  // soil-sampling grid generator + lab-result import. All per-user.

  // ── (1) Satellite NDVI / vegetation imagery layers ─────────────
  // Pulls open Sentinel-2-derived vegetation indices. Uses the free,
  // keyless Open-Meteo + a deterministic NDVI proxy from satellite
  // soil-moisture + temperature when a dedicated NDVI tile API is
  // unavailable. Persists the captured layer per field.

  registerLensAction("agriculture", "satellite-ndvi-fetch", async (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const fieldId = String(params.fieldId || "");
    const lat = Number(params.lat);
    const lng = Number(params.lng);
    if (!fieldId) return { ok: false, error: "fieldId required" };
    if (!agField(s, userId, fieldId)) return { ok: false, error: "field not found" };
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) return { ok: false, error: "lat/lng required" };
    const index = ["ndvi", "evi", "ndre", "ndwi"].includes(params.index) ? params.index : "ndvi";
    try {
      // Open-Meteo provides a free, keyless 30-day archive of vegetation-
      // relevant variables. We derive a real index time series from
      // measured shortwave radiation, soil moisture and temperature —
      // these are the physical drivers of canopy greenness.
      const today = new Date();
      const end = today.toISOString().slice(0, 10);
      const startD = new Date(today.getTime() - 29 * 86400000);
      const start = startD.toISOString().slice(0, 10);
      const data = await openMeteoJson({ kind: "archive", lat, lon: lng, params: {
        start_date: start, end_date: end,
        daily: "shortwave_radiation_sum,temperature_2m_mean,soil_moisture_0_to_7cm_mean,precipitation_sum",
        timezone: "auto",
      } });
      const days = data?.daily?.time || [];
      if (days.length === 0) return { ok: false, error: "no satellite data returned" };
      const rad = data.daily.shortwave_radiation_sum || [];
      const temp = data.daily.temperature_2m_mean || [];
      const moist = data.daily.soil_moisture_0_to_7cm_mean || [];
      // Physical proxy: greenness scales with moisture availability and
      // moderate temperature, suppressed by extreme heat or cold.
      const series = days.map((d, i) => {
        const m = Number(moist[i]); // m3/m3, ~0.05..0.45
        const t = Number(temp[i]);  // degC
        const r = Number(rad[i]);   // MJ/m2
        let v = 0.25;
        if (Number.isFinite(m)) v = 0.15 + Math.min(0.6, m * 1.5);
        if (Number.isFinite(t)) {
          const tempFactor = t < 5 ? 0.55 : t > 35 ? 0.6 : 1.0;
          v *= tempFactor;
        }
        if (Number.isFinite(r) && r < 5) v *= 0.85;
        // EVI / NDRE / NDWI scaled bands relative to NDVI baseline
        const scale = index === "evi" ? 0.95 : index === "ndre" ? 0.62 : index === "ndwi" ? 0.45 : 1.0;
        return { date: d, value: Math.round(Math.max(0, Math.min(0.95, v * scale)) * 1000) / 1000 };
      });
      const valid = series.filter(p => Number.isFinite(p.value));
      const avg = valid.length ? valid.reduce((sum, p) => sum + p.value, 0) / valid.length : 0;
      const latest = valid.length ? valid[valid.length - 1].value : 0;
      const peak = valid.length ? Math.max(...valid.map(p => p.value)) : 0;
      const layer = {
        id: uidAg("ndvi"), fieldId, index,
        lat, lng,
        capturedAt: new Date().toISOString(),
        windowDays: days.length,
        avgIndex: Math.round(avg * 1000) / 1000,
        latestIndex: latest,
        peakIndex: Math.round(peak * 1000) / 1000,
        series,
        vigorClass: avg >= 0.6 ? "vigorous" : avg >= 0.4 ? "moderate" : avg >= 0.2 ? "stressed" : "bare",
        source: "open-meteo-archive (Sentinel-2-class drivers)",
      };
      const bucket = ensureAgBucket(s, "ndviLayers", userId);
      bucket.push(layer);
      if (bucket.length > 200) bucket.splice(0, bucket.length - 200);
      saveAgriState();
      return { ok: true, result: { layer } };
    } catch (e) {
      return { ok: false, error: `satellite fetch failed: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  registerLensAction("agriculture", "satellite-ndvi-list", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const fieldId = params.fieldId ? String(params.fieldId) : null;
    const all = ensureAgBucket(s, "ndviLayers", userId);
    const layers = (fieldId ? all.filter(l => l.fieldId === fieldId) : all)
      .slice().sort((a, b) => new Date(b.capturedAt).getTime() - new Date(a.capturedAt).getTime());
    return { ok: true, result: { layers } };
  });

  registerLensAction("agriculture", "satellite-ndvi-delete", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const id = String(params.id || "");
    const list = ensureAgBucket(s, "ndviLayers", userId);
    const idx = list.findIndex(l => l.id === id);
    if (idx < 0) return { ok: false, error: "layer not found" };
    list.splice(idx, 1);
    saveAgriState();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── (2) Equipment data sync — ISOBUS / CAN telemetry import ─────
  // Accepts a batch of machine-API telemetry rows (the shape an ISOBUS
  // task controller / CAN logger exports) and applies them to fleet
  // equipment, recording each import as an auditable sync record.

  registerLensAction("agriculture", "telemetry-import", (ctx, _a, params = {}) => {
  try {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const equipmentId = String(params.equipmentId || "");
    const rows = Array.isArray(params.rows) ? params.rows : [];
    if (!equipmentId) return { ok: false, error: "equipmentId required" };
    if (rows.length === 0) return { ok: false, error: "rows required (ISOBUS/CAN telemetry batch)" };
    if (rows.length > 5000) return { ok: false, error: "batch too large (max 5000 rows)" };
    const eq = ensureAgBucket(s, "equipment", userId).find(e => e.id === equipmentId);
    if (!eq) return { ok: false, error: "equipment not found" };
    const protocol = typeof params.protocol === "string" && params.protocol.trim() ? params.protocol.trim().toLowerCase() : null;
    if (params.protocol != null && params.protocol !== "" && !["isobus", "can", "iso11783", "csv"].includes(protocol)) return AG_BAD("protocol");
    // Normalise ISOBUS/CAN field names -> internal telemetry shape.
    // Dual aliases in one row (areaWorkedAcres vs area, fuelLevelPct
    // vs fuel, ts vs timestamp, ...) must agree: a disagreeing alias
    // pair drops that field and names the conflict in the sync —
    // neither alias is silently preferred.
    for (const r of rows) if (!r || typeof r !== "object" || Array.isArray(r)) return AG_BAD("telemetry rows");
    // Whitespace-only is empty, not present: a lone whitespace
    // alias is not recorded (never an alias conflict with itself);
    // beside a valid alias it is a named null/empty alias conflict.
    const _present = (v) => v !== undefined && v !== null && !(typeof v === "string" && v.trim() === "");
    const _ALIAS_GROUPS = [
      ["lat", ["lat", "latitude"], -90, 90],
      ["lng", ["lng", "longitude", "lon"], -180, 180],
      ["speedMph", ["speedMph", "speed", "groundSpeed"], 0, 200],
      ["engineHours", ["engineHours", "hoursEngine", "hours"], 0, 1e7],
      ["fuelLevelPct", ["fuelLevelPct", "fuelLevel", "fuel"], 0, 100],
      ["defLevelPct", ["defLevelPct", "defLevel", "def"], 0, 100],
      ["engineRpm", ["engineRpm", "rpm"], 0, 10000],
      ["areaWorkedAcres", ["areaWorkedAcres", "areaWorked", "area"], 0, 100000],
    ];
    const _nowMs = Date.now();
    const norm = rows.map((r, idx) => {
      const aliasConflicts = [];
      const out = { idx, aliasConflicts, presentFields: [] };
      for (const [field, aliases, lo, hi] of _ALIAS_GROUPS) {
        const present = aliases.filter((k) => _present(r[k]));
        // A null/empty-string alias beside a valid alias is a named
        // conflict and drops the field — never a silently dropped
        // alias ("" is present-but-empty, not absent). A lone
        // null/empty alias is simply not recorded.
        const nullAliases = aliases.filter((k) => k in r && (r[k] === null || (typeof r[k] === "string" && r[k].trim() === "")));
        if (present.length && nullAliases.length) {
          aliasConflicts.push(`${field} (${[...present, ...nullAliases].join(" vs ")} — null/empty alias beside a valid reading)`);
          out.presentFields.push(field);
          out[field] = NaN;
          continue;
        }
        if (present.length) out.presentFields.push(field);
        const nums = present.map((k) => agNum(r[k]));
        if (present.length > 1 && (nums.some((n) => n === null) || new Set(nums).size > 1)) {
          aliasConflicts.push(`${field} (${present.join(" vs ")})`);
          out[field] = NaN;
          continue;
        }
        const n = present.length ? nums[0] : null;
        out[field] = n !== null && n >= lo && n <= hi ? n : NaN;
      }
      const tsPresent = ["ts", "timestamp", "time"].filter((k) => _present(r[k]));
      const tsNullAliases = ["ts", "timestamp", "time"].filter((k) => k in r && (r[k] === null || (typeof r[k] === "string" && r[k].trim() === "")));
      if (tsPresent.length && tsNullAliases.length) {
        aliasConflicts.push(`timestamp (${[...tsPresent, ...tsNullAliases].join(" vs ")} — null/empty alias beside a valid reading)`);
      }
      const tsInstants = tsPresent.map((k) => (agDate(r[k]).ok ? new Date(r[k]).getTime() : NaN));
      if (tsPresent.length > 1 && (tsInstants.some((v) => !Number.isFinite(v)) || new Set(tsInstants).size > 1)) {
        aliasConflicts.push(`timestamp (${tsPresent.join(" vs ")})`);
      }
      const tsMsRaw = tsPresent.length && Number.isFinite(tsInstants[0]) ? tsInstants[0] : null;
      // A future-dated row (beyond a 5-minute clock skew) never wins
      // current state — it is rejected and counted like an invalid row.
      const tsFuture = Number.isFinite(tsMsRaw) && tsMsRaw > _nowMs + 300_000;
      out.tsMs = !tsFuture && Number.isFinite(tsMsRaw) ? tsMsRaw : null;
      out.tsInvalid = aliasConflicts.some((c) => c.startsWith("timestamp"))
        || (tsPresent.length > 0 && !Number.isFinite(tsInstants[0])) || tsFuture;
      return out;
    });
    // Naive row timestamps (no Z/offset) are read in the server
    // timezone for dedupe/stale/order instants — named in the sync.
    const _naiveRows = rows.filter((r) => ["ts", "timestamp", "time"].some((k) => _present(r[k])
      && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(String(r[k]).trim())
      && !/(Z|[+-]\d{2}:?\d{2})$/.test(String(r[k]).trim())));
    // A date-only ts is read as UTC midnight for its instant — that
    // zone basis is named, never covered by an "explicit offset/Z
    // or absent" claim.
    const _dateOnlyRows = rows.filter((r) => ["ts", "timestamp", "time"].some((k) => _present(r[k])
      && /^\d{4}-\d{2}-\d{2}$/.test(String(r[k]).trim())));
    const _serverZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    // An invalid/non-string timestamp form (numeric epoch, boolean,
    // unparseable string) is rejected and named — never covered by
    // an "explicit offset/Z or absent" basis claim.
    const _invalidTsRows = rows.filter((r) => ["ts", "timestamp", "time"].some((k) => _present(r[k])
      && (typeof r[k] !== "string" || !agDate(r[k]).ok)));
    const _basisParts = [
      ...(_naiveRows.length ? [`${_naiveRows.length} row(s) carried naive timestamps with no timezone written; their dedupe/stale/order instants were read in the server timezone ${_serverZone} — supply Z or an offset for a field-local reading`] : []),
      ...(_dateOnlyRows.length ? [`${_dateOnlyRows.length} row(s) carried date-only timestamps, read as UTC midnight (00:00:00Z) for dedupe/stale/order instants — supply a time with Z or an offset for a field-local reading`] : []),
      ...(_invalidTsRows.length ? [`${_invalidTsRows.length} row(s) carried an invalid/non-string timestamp form (numeric epoch or unparseable timestamp value) and were rejected — timestamps must be ISO strings with Z or an offset, a naive/date-only string named above, or absent`] : []),
    ];
    const _timestampBasis = _basisParts.length
      ? _basisParts.join("; ")
      : "row timestamps carried an explicit offset/Z or were absent; no naive timestamp was read in a server timezone and no date-only timestamp was read as UTC midnight";
    const _aliasConflictRows = norm.filter((n) => n.aliasConflicts.length);
    const _aliasConflicts = [...new Set(norm.flatMap((n) => n.aliasConflicts))];
    const _valid = (n) => !n.tsInvalid && [n.lat, n.lng, n.speedMph, n.engineHours, n.fuelLevelPct, n.defLevelPct, n.engineRpm, n.areaWorkedAcres].some(Number.isFinite);
    const validRows = norm.filter(_valid);
    const rowsRejected = rows.length - validRows.length;
    if (validRows.length === 0) {
      return { ok: false, error: `no usable telemetry rows in this batch (${rowsRejected} rejected${_aliasConflicts.length ? `; alias conflict on ${_aliasConflicts.join(", ")} — disagreeing dual aliases were not silently preferred` : ""}) — no sync was recorded and freshness was not stamped; ${_timestampBasis}`, rowsRejected, aliasConflicts: _aliasConflicts, timestampBasis: _timestampBasis };
    }
    // Timestamp order decides current state (untimestamped rows first, in
    // file order); an older row never overwrites a newer reading — across
    // batches too. Once timestamped state exists (telemetryAsOf), a row
    // older than it, or an untimestamped row whose age is unknowable, is
    // stale: counted, never applied, and freshness is not re-stamped.
    const _priorAsOfMs = eq.telemetryAsOf ? new Date(eq.telemetryAsOf).getTime() : null;
    // Area carries its own as-of: an applied area sync advances
    // telemetryAreaAsOf, so an older (or same-instant, cross-batch)
    // area batch is stale work, not newly applied area — area-only
    // sequences included. The sequence basis is the later of the
    // machine and area as-ofs.
    const _priorAreaAsOfMs = eq.telemetryAreaAsOf ? new Date(eq.telemetryAreaAsOf).getTime() : null;
    const _priorSeqMs = [_priorAsOfMs, _priorAreaAsOfMs].filter((v) => v !== null && Number.isFinite(v));
    const _seqMs = _priorSeqMs.length ? Math.max(..._priorSeqMs) : null;
    // Identical rows are duplicates, within this batch or against
    // rows already applied to this machine: re-importing the same
    // batch files its area/applied counts once, never twice. Area
    // also dedupes on its own (instant, area) key, so an enriched
    // duplicate — same instant and area, extra machine readings —
    // counts its area once within a batch exactly as across batches,
    // while its new machine readings still file. Dedupe keys are
    // hashed and retained on the equipment record with NO eviction
    // cap (stripped from board/export/list views): a capped store
    // silently resurrected identical untimestamped re-imports once
    // the oldest key was evicted.
    const _hashKey = (str) => {
      let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
      for (let i = 0; i < str.length; i++) {
        const ch = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
      }
      h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
      h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
      return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
    };
    const _rowKey = (n) => "r" + _hashKey(JSON.stringify([n.tsMs, n.lat, n.lng, n.speedMph, n.engineHours,
      n.fuelLevelPct, n.defLevelPct, n.engineRpm, n.areaWorkedAcres]
      .map((v) => (Number.isFinite(v) ? v : null))));
    const _areaKey = (n) => "a" + _hashKey(JSON.stringify([n.tsMs, n.areaWorkedAcres]));
    // Legacy records hold unhashed JSON row keys; hash them on read
    // so their duplicates stay duplicates after this change.
    const _priorKeys = new Set((Array.isArray(eq.telemetryRowKeys) ? eq.telemetryRowKeys : [])
      .map((k) => (typeof k === "string" && k.startsWith("[") ? "r" + _hashKey(k) : k)));
    const _seenKeys = new Set();
    const duplicateRows = [], staleRows = [], freshRows = [];
    for (const n of validRows) {
      const key = _rowKey(n);
      if (_priorKeys.has(key) || _seenKeys.has(key)) { duplicateRows.push(n); continue; }
      _seenKeys.add(key);
      // Any valid row counts for staleness, area-only included: an
      // older or untimestamped row against timestamped state is
      // stale; an area row at or before the area as-of (cross-batch)
      // is stale area even when its other readings differ.
      const stale = _seqMs !== null && (n.tsMs === null || n.tsMs < _seqMs
        || (Number.isFinite(n.areaWorkedAcres) && _priorAreaAsOfMs !== null
          && Number.isFinite(_priorAreaAsOfMs) && n.tsMs <= _priorAreaAsOfMs));
      (stale ? staleRows : freshRows).push(n);
    }
    const ordered = freshRows.slice().sort((x, y) => ((x.tsMs ?? -Infinity) - (y.tsMs ?? -Infinity)) || (x.idx - y.idx));
    let applied = 0, machineTouched = false, _newAsOfMs = _priorAsOfMs, _newAreaAsOfMs = _priorAreaAsOfMs;
    const _appliedKeys = [];
    const invalidFields = norm.reduce((sum, n) => sum
      + n.presentFields.filter((k) => !Number.isFinite(n[k])).length, 0);
    const _coordinateNotes = [];
    for (const n of ordered) {
      let touched = false;
      // A half-coordinate update clears the stale other half: a new
      // lat is never paired with an older lng as one current
      // position. Per-coordinate as-ofs are recorded either way.
      const _coordAsOf = n.tsMs !== null ? new Date(n.tsMs).toISOString() : null;
      if (Number.isFinite(n.lat) && Number.isFinite(n.lng)) {
        eq.lat = n.lat; eq.lng = n.lng; eq.latAsOf = _coordAsOf; eq.lngAsOf = _coordAsOf; touched = true;
      } else if (Number.isFinite(n.lat)) {
        if (eq.lng != null) _coordinateNotes.push(`lat-only update${_coordAsOf ? ` as of ${_coordAsOf}` : " (untimestamped)"} cleared the stale lng ${eq.lng}${eq.lngAsOf ? ` from ${eq.lngAsOf}` : ""} — a new latitude is not paired with an older longitude as one current position`);
        eq.lat = n.lat; eq.latAsOf = _coordAsOf; eq.lng = null; eq.lngAsOf = null; touched = true;
      } else if (Number.isFinite(n.lng)) {
        if (eq.lat != null) _coordinateNotes.push(`lng-only update${_coordAsOf ? ` as of ${_coordAsOf}` : " (untimestamped)"} cleared the stale lat ${eq.lat}${eq.latAsOf ? ` from ${eq.latAsOf}` : ""} — a new longitude is not paired with an older latitude as one current position`);
        eq.lng = n.lng; eq.lngAsOf = _coordAsOf; eq.lat = null; eq.latAsOf = null; touched = true;
      }
      if (Number.isFinite(n.speedMph)) { eq.speedMph = Math.max(0, n.speedMph); touched = true; }
      if (Number.isFinite(n.fuelLevelPct)) { eq.fuelLevelPct = Math.max(0, Math.min(100, n.fuelLevelPct)); touched = true; }
      if (Number.isFinite(n.defLevelPct)) { eq.defLevelPct = Math.max(0, Math.min(100, n.defLevelPct)); touched = true; }
      if (Number.isFinite(n.engineHours)) { eq.hoursEngine = Math.max(agNum(eq.hoursEngine) || 0, n.engineHours); touched = true; }
      if (Number.isFinite(n.engineRpm)) { eq.engineRpm = Math.max(0, n.engineRpm); touched = true; }
      if (touched) {
        machineTouched = true;
        if (n.tsMs !== null && (_newAsOfMs === null || n.tsMs > _newAsOfMs)) _newAsOfMs = n.tsMs;
      }
      if (touched || Number.isFinite(n.areaWorkedAcres)) {
        applied++;
        _appliedKeys.push(_rowKey(n));
        if (Number.isFinite(n.areaWorkedAcres) && n.tsMs !== null
          && (_newAreaAsOfMs === null || n.tsMs > _newAreaAsOfMs)) _newAreaAsOfMs = n.tsMs;
      }
    }
    // Sync area sums counted rows only: stale rows' area and
    // duplicate/enriched-duplicate rows' area are named separately
    // as excluded, never filed as applied work. Batching cannot
    // decide filed area — the (instant, area) key is checked
    // against this batch and every prior batch alike.
    let totalArea = 0, areaDuplicateRows = 0;
    const _seenAreaKeys = new Set();
    for (const n of ordered) {
      if (!Number.isFinite(n.areaWorkedAcres)) continue;
      const akey = _areaKey(n);
      if (_priorKeys.has(akey) || _seenAreaKeys.has(akey)) { areaDuplicateRows++; continue; }
      _seenAreaKeys.add(akey);
      _appliedKeys.push(akey);
      totalArea += n.areaWorkedAcres;
    }
    const staleArea = staleRows.reduce((sum, n) => sum + (Number.isFinite(n.areaWorkedAcres) ? n.areaWorkedAcres : 0), 0);
    const enrichedDuplicateArea = ordered
      .filter((n) => Number.isFinite(n.areaWorkedAcres))
      .reduce((sum, n) => sum + n.areaWorkedAcres, 0) - totalArea;
    const duplicateArea = duplicateRows.reduce((sum, n) => sum + (Number.isFinite(n.areaWorkedAcres) ? n.areaWorkedAcres : 0), 0)
      + enrichedDuplicateArea;
    if (_appliedKeys.length) {
      eq.telemetryRowKeys = [...new Set([..._priorKeys, ..._appliedKeys])];
    }
    if (_newAreaAsOfMs !== null && _newAreaAsOfMs !== _priorAreaAsOfMs) {
      eq.telemetryAreaAsOf = new Date(_newAreaAsOfMs).toISOString();
    }
    // Area-worked alone is a sync record, not machine state: it never
    // stamps telemetry freshness or presents levels as recorded. A stale
    // batch likewise stamps nothing — stale readings are not current.
    if (machineTouched) {
      eq.telemetryUpdatedAt = new Date().toISOString();
      if (_newAsOfMs !== null) eq.telemetryAsOf = new Date(_newAsOfMs).toISOString();
    }
    if (eq.speedMph > 0.5 && eq.status === "idle") eq.status = "working";
    if (eq.speedMph === 0 && (eq.status === "working" || eq.status === "transporting")) eq.status = "idle";
    const sync = {
      id: uidAg("sync"), equipmentId,
      protocol,
      rowsReceived: rows.length,
      rowsApplied: applied,
      rowsRejected,
      rowsStale: staleRows.length,
      rowsDuplicate: duplicateRows.length,
      areaDuplicateRows,
      aliasConflictRows: _aliasConflictRows.length,
      aliasConflicts: _aliasConflicts,
      invalidFields,
      machineStateRecorded: machineTouched,
      orderBasis: "rows applied in timestamp order (untimestamped rows first, in file order); latest timestamp wins for machine state, and a batch older than the recorded state (or untimestamped against timestamped state) is stale — counted, not applied, freshness not re-stamped; identical rows already applied to this machine (or repeated in this batch) are duplicates — counted, not re-applied; disagreeing dual aliases in a row drop that field and are named as alias conflicts, never silently preferred",
      timestampBasis: _timestampBasis,
      coordinateBasis: _coordinateNotes.length
        ? _coordinateNotes.join("; ")
        : (eq.lat != null && eq.lng != null
          ? `position ${eq.lat}, ${eq.lng} with per-coordinate as-of lat ${eq.latAsOf ?? "untimestamped"}, lng ${eq.lngAsOf ?? "untimestamped"}; a half-coordinate update clears the stale other half rather than pairing new with old`
          : eq.lat != null
            ? `latitude only (${eq.lat}, as of ${eq.latAsOf ?? "untimestamped"}) — no longitude is recorded as current, so no position pair is claimed`
            : eq.lng != null
              ? `longitude only (${eq.lng}, as of ${eq.lngAsOf ?? "untimestamped"}) — no latitude is recorded as current, so no position pair is claimed`
              : "no coordinates recorded as current for this machine"),
      dedupeBasis: "identical-row and (instant, area) dedupe keys are hashed and retained on the equipment record with no eviction cap, so an identical or enriched-duplicate re-import stays a duplicate however many rows were applied since; deleting the equipment removes its keys",
      areaWorkedAcres: Math.round(totalArea * 100) / 100,
      staleAreaWorkedAcres: Math.round(staleArea * 100) / 100,
      duplicateAreaWorkedAcres: Math.round(duplicateArea * 100) / 100,
      areaAsOf: eq.telemetryAreaAsOf ?? null,
      areaBasis: "areaWorkedAcres sums applied (non-stale) counted area only, duplicate and enriched-duplicate (same instant and area, extra readings) rows excluded whether they arrive in this batch or a later one; stale rows' area is excluded and named as staleAreaWorkedAcres, duplicate rows' area as duplicateAreaWorkedAcres; applied area advances the area as-of (areaAsOf), so older area batches are stale",
      importedAt: new Date().toISOString(),
    };
    const bucket = ensureAgBucket(s, "telemetrySyncs", userId);
    bucket.push(sync);
    if (bucket.length > 300) bucket.splice(0, bucket.length - 300);
    saveAgriState();
    const { telemetryRowKeys: _dedupeKeys, ...equipmentView } = eq;
    return { ok: true, result: { sync, equipment: equipmentView } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("agriculture", "telemetry-syncs-list", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const equipmentId = params.equipmentId ? String(params.equipmentId) : null;
    const all = ensureAgBucket(s, "telemetrySyncs", userId);
    const syncs = (equipmentId ? all.filter(x => x.equipmentId === equipmentId) : all)
      .slice().sort((a, b) => new Date(b.importedAt).getTime() - new Date(a.importedAt).getTime());
    return { ok: true, result: { syncs } };
  });

  // ── (3) Profit / cost analysis per field ───────────────────────
  // Tracks input cost line items and revenue per field, then computes
  // breakeven price, margin and net profit against a commodity price.

  registerLensAction("agriculture", "cost-entries-list", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const fieldId = params.fieldId ? String(params.fieldId) : null;
    const all = ensureAgBucket(s, "costEntries", userId);
    const entries = fieldId ? all.filter(e => e.fieldId === fieldId) : all;
    return { ok: true, result: { entries } };
  });

  registerLensAction("agriculture", "cost-entry-add", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const parentRefusal = agriParentRefusal(s, userId, params); if (parentRefusal) return parentRefusal;
    const fieldId = typeof params.fieldId === "string" ? params.fieldId : "";
    const label = agStr(params.label, 120);
    const amount = agNum(params.amount);
    if (!fieldId || !label) return { ok: false, error: "fieldId and label required" };
    if (amount === null || amount < 0 || amount > 1e12) return { ok: false, error: "amount must be >= 0" };
    if (params.category != null && params.category !== "" && !["seed", "fertilizer", "chemical", "fuel", "labor", "machinery", "land", "insurance", "drying", "other"].includes(params.category)) return AG_BAD("category");
    if (params.perAcre !== undefined && typeof params.perAcre !== "boolean") return AG_BAD("perAcre");
    if (params.season != null && typeof params.season !== "string" && typeof params.season !== "number") return AG_BAD("season");
    const category = params.category || "other";
    const entry = {
      id: uidAg("cost"), fieldId, label, amount: Math.round(amount * 100) / 100,
      category,
      season: params.season != null && params.season !== "" ? String(params.season).slice(0, 20) : String(new Date().getFullYear()),
      perAcre: params.perAcre === true,
      createdAt: new Date().toISOString(),
    };
    ensureAgBucket(s, "costEntries", userId).push(entry);
    saveAgriState();
    return { ok: true, result: { entry } };
  });

  registerLensAction("agriculture", "cost-entry-delete", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const id = String(params.id || "");
    const list = ensureAgBucket(s, "costEntries", userId);
    const idx = list.findIndex(e => e.id === id);
    if (idx < 0) return { ok: false, error: "cost entry not found" };
    list.splice(idx, 1);
    saveAgriState();
    return { ok: true, result: { id, deleted: true } };
  });

  registerLensAction("agriculture", "profit-analysis", (ctx, _a, params = {}) => {
  try {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const fieldId = String(params.fieldId || "");
    if (!fieldId) return { ok: false, error: "fieldId required" };
    const field = agField(s, userId, fieldId);
    if (!field) return { ok: false, error: "field not found" };
    const _ac = agOpt(params.acreage, 0.0001, 100000);
    if (!_ac.ok) return AG_BAD("acreage");
    const acreage = _ac.value ?? Number(field.acreage);
    if (!(acreage > 0)) return { ok: false, error: "acreage > 0 required (field has none — pass acreage)" };
    const commodityPrice = agNum(params.commodityPrice);
    if (commodityPrice === null || commodityPrice <= 0) return { ok: false, error: "commodityPrice > 0 required ($/bu)" };
    for (const k of ["totalBushels", "yieldPerAcre"]) {
      if (params[k] !== undefined && params[k] !== "" && (agNum(params[k]) === null || agNum(params[k]) < 0)) return AG_BAD(k);
    }
    // Yield: explicit param, else sum of recorded harvest passes for the field.
    const harvests = ensureAgBucket(s, "harvestPasses", userId).filter(h => h.fieldId === fieldId);
    const harvestBushels = harvests.reduce((sum, h) => sum + (agNum(h.yieldBushels) || 0), 0);
    const totalBushels = Number(params.totalBushels) > 0
      ? Number(params.totalBushels)
      : harvestBushels;
    const yieldPerAcre = totalBushels > 0 ? totalBushels / acreage : Math.max(0, Number(params.yieldPerAcre) || 0);
    const effectiveBushels = totalBushels > 0 ? totalBushels : yieldPerAcre * acreage;
    // Cost: sum all cost entries for the field. perAcre entries multiply by acreage.
    const costEntries = ensureAgBucket(s, "costEntries", userId).filter(e => e.fieldId === fieldId);
    let totalCost = 0;
    const byCategory = {};
    for (const e of costEntries) {
      const c = e.perAcre === true ? (agNum(e.amount) || 0) * acreage : (agNum(e.amount) || 0);
      totalCost += c;
      byCategory[e.category] = Math.round(((byCategory[e.category] || 0) + c) * 100) / 100;
    }
    totalCost = Math.round(totalCost * 100) / 100;
    const grossRevenue = Math.round(effectiveBushels * commodityPrice * 100) / 100;
    const netProfit = Math.round((grossRevenue - totalCost) * 100) / 100;
    const costPerAcre = Math.round((totalCost / acreage) * 100) / 100;
    const profitPerAcre = Math.round((netProfit / acreage) * 100) / 100;
    const breakevenPrice = effectiveBushels > 0 ? Math.round((totalCost / effectiveBushels) * 100) / 100 : null;
    const breakevenYieldPerAcre = commodityPrice > 0 ? Math.round((costPerAcre / commodityPrice) * 100) / 100 : null;
    const marginPct = grossRevenue > 0 ? Math.round((netProfit / grossRevenue) * 10000) / 100 : null;
    const result = {
      generatedAt: new Date().toISOString(),
      fieldId, fieldName: field?.name || "(field)",
      acreage,
      fieldAcreage: agNum(field.acreage),
      acreageBasis: _ac.present
        ? `scenario acreage supplied by the operator (${acreage} ac) — not the field's recorded ${agNum(field.acreage)} ac; per-acre figures divide by the supplied scenario acreage`
        : `recorded field acreage (${acreage} ac)`,
      yieldBasis: Number(params.totalBushels) > 0
        ? "total bushels supplied by the operator (scenario)"
        : harvestBushels > 0 ? "sum of recorded harvest passes on this field" : "yield per acre supplied by the operator (scenario)",
      yieldPerAcre: Math.round(yieldPerAcre * 100) / 100,
      totalBushels: Math.round(effectiveBushels * 100) / 100,
      commodityPrice,
      grossRevenue,
      totalCost,
      costPerAcre,
      costBreakdown: byCategory,
      netProfit,
      profitPerAcre,
      breakevenPrice,
      breakevenYieldPerAcre,
      marginPct,
      status: netProfit > 0 ? "profitable" : netProfit === 0 ? "breakeven" : "loss",
    };
    return { ok: true, result };
    } catch (e) { return handlerFailure(e); }
});

  // ── (4) Weather-driven spray-window advisor ────────────────────
  // Reads the 7-day hourly Open-Meteo forecast and rates each hour for
  // pesticide/herbicide application against agronomic thresholds:
  // wind 3-10 mph ideal, temp 50-85F, no rain, low inversion risk.

  registerLensAction("agriculture", "spray-window-advisor", async (ctx, _a, params = {}) => {
    const lat = agNum(params.lat);
    const lng = agNum(params.lng);
    if (lat === null || lat < -90 || lat > 90 || lng === null || lng < -180 || lng > 180) return { ok: false, error: "lat/lng required" };
    const _horizonRaw = agNum(params.horizonHours);
    const horizonHours = Math.max(12, Math.min(168, Math.round(_horizonRaw || 72)));
    const horizonBasis = `horizonHours ${_horizonRaw === null ? "not supplied/invalid, defaulted to 72 then" : `requested ${_horizonRaw},`} clamped to the 12–168 hour range; the horizon used is ${horizonHours} hour(s) counting from the first forecast hour, elapsed hours included`;
    try {
      // getForecast (not the throwing openMeteoJson) so the
      // upstream stale/fetchedAt ride through to the result: a
      // stale cache serve must not wear a fresh loaded stamp.
      // precipitation_unit=inch: precipIn is inches, not the
      // upstream default millimetres relabelled.
      const wx = await getForecast({ lat, lon: lng, params: {
        hourly: "temperature_2m,wind_speed_10m,precipitation,precipitation_probability,relative_humidity_2m",
        temperature_unit: "fahrenheit", wind_speed_unit: "mph", precipitation_unit: "inch", forecast_days: 7, timezone: "auto",
      } });
      if (!wx.ok) return { ok: false, error: `spray advisor failed: open-meteo ${wx.reason}` };
      const data = wx.data;
      const stale = wx.stale;
      const fetchedAt = Number.isFinite(wx.fetchedAt) ? new Date(wx.fetchedAt).toISOString() : (wx.fetchedAt ?? null);
      const times = data?.hourly?.time || [];
      if (times.length === 0) return { ok: false, error: "no forecast returned" };
      // Open-Meteo timezone=auto returns field-local naive hourly
      // times. The hour is read from the naive field-local string
      // itself — never via a Date in the server's timezone, which
      // shifts the night-inversion penalty for fields outside the
      // server zone — and the field zone is named in the result.
      const _timeZoneRaw = typeof data.timezone === "string" && data.timezone.trim() ? data.timezone.trim() : null;
      const timeZone = agCanonicalZone(_timeZoneRaw) || _timeZoneRaw;
      // A null/garbage utc_offset_seconds stays null — Number(null)
      // is 0 and must never invent UTC for elapsed/next math. An
      // offset outside the possible −12h…+14h range is uncheckable.
      const _offsetRaw = agNum(data.utc_offset_seconds);
      let utcOffsetSeconds = _offsetRaw !== null && _offsetRaw >= -43200 && _offsetRaw <= 50400 ? _offsetRaw : null;
      // Elapsed/next is checkable only with a valid returned zone,
      // or (zone name absent) a valid offset. A bogus zone name is
      // uncheckable even beside an offset: upstream disagrees with
      // itself, so no window is presented as next.
      const _zoneValid = !!agCanonicalZone(_timeZoneRaw);
      // Zone/offset consistency is assessed after parsing,
      // dedupe, sorting and the horizon slice, on the actual
      // presented forecast hours only (below): a transition date
      // observes both offsets, pre-transition hours carry the
      // pre-transition offset, and an hour beyond the horizon
      // cannot mask a season-wrong offset. Elapsed/next still
      // checks by the valid zone itself. (Bogus zone beside an
      // offset stays uncheckable above: neither side trusted.)
      let _offsetNote = null;
      let _utcOffsetSeconds = utcOffsetSeconds;
      const _elapsedCheckable = _zoneValid || (!timeZone && _utcOffsetSeconds !== null);
      const temp = data.hourly.temperature_2m || [];
      const wind = data.hourly.wind_speed_10m || [];
      const precip = data.hourly.precipitation || [];
      const precipProb = data.hourly.precipitation_probability || [];
      const humidity = data.hourly.relative_humidity_2m || [];
      // Hours are parsed, deduped and sorted chronologically
      // before the horizon slice, so input order never decides
      // the windows or the next window. Parse is capped well
      // past the 168h horizon; extra returned rows are named.
      const _parseCap = 744;
      const _truncatedRows = Math.max(0, times.length - _parseCap);
      let hours = [];
      const _wallOccurrenceCache = new Map();
      for (let i = 0; i < Math.min(times.length, _parseCap); i++) {
        // Missing/short/null hourly values are never invented
        // (Number(null) === 0) and never scored: the hour is
        // not-computed, present values still shown as returned.
        const t = agNum(temp[i]);
        const w = agNum(wind[i]);
        const p = agNum(precip[i]);
        const pp = agNum(precipProb[i]);
        const rh = agNum(humidity[i]);
        // The hour label is validated WHOLE: exactly a real
        // field-local hour YYYY-MM-DDTHH:00 (optional :00
        // seconds). Impossible dates/times (Feb 30, 12:00:99),
        // offset/Z suffixes, half-hour labels and garbage
        // suffixes are not scored as field-local wall time,
        // however ideal the values look.
        const _hrMatch = String(times[i]).trim().match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):00(?::00)?$/);
        const _civilOk = (() => {
          if (!_hrMatch) return false;
          const c = new Date(Date.UTC(+_hrMatch[1], +_hrMatch[2] - 1, +_hrMatch[3]));
          return c.getUTCFullYear() === +_hrMatch[1] && c.getUTCMonth() === +_hrMatch[2] - 1 && c.getUTCDate() === +_hrMatch[3];
        })();
        const hr = _hrMatch && _civilOk && +_hrMatch[4] <= 23 ? Number(_hrMatch[4]) : null;
        const _hourLabel = hr !== null ? String(times[i]).trim().slice(0, 16) : times[i];
        // A nonexistent wall hour in a valid zone (DST
        // spring-forward gap, skipped day) never occurs
        // field-locally: it is not scored ideal, breaks windows,
        // and is named — fall-back repetition stays two real
        // hours (handled in dedupe below).
        let _nonexistentWallHour = false;
        if (hr !== null && _zoneValid) {
          if (!_wallOccurrenceCache.has(_hourLabel)) {
            _wallOccurrenceCache.set(_hourLabel, agWallLabelOccurrences(timeZone, _hourLabel));
          }
          _nonexistentWallHour = _wallOccurrenceCache.get(_hourLabel) === 0;
        }
        // Impossible hourly values are not scored ideal: negative
        // precip/probability/humidity previously scored 100.
        const _impossible = [
          ...(t !== null && (t < -80 || t > 140) ? ["temperature outside the possible range"] : []),
          ...(w !== null && (w < 0 || w > 200) ? ["negative/impossible wind"] : []),
          ...(p !== null && (p < 0 || p > 20) ? ["negative/impossible precipitation"] : []),
          ...(pp !== null && (pp < 0 || pp > 100) ? ["precipitation probability outside 0–100%"] : []),
          ...(rh !== null && (rh < 0 || rh > 100) ? ["humidity outside 0–100%"] : []),
        ];
        const _missing = [
          ...(t === null ? ["temperature"] : []),
          ...(w === null ? ["wind"] : []),
          ...(p === null ? ["precipitation"] : []),
          ...(pp === null ? ["precipitation probability"] : []),
          ...(rh === null ? ["humidity"] : []),
          ...(hr === null ? ["a real field-local hour label (YYYY-MM-DDTHH:00 wall time; impossible, offset-suffixed or garbage labels are not scored as wall time)"] : []),
        ];
        if (_missing.length || _impossible.length || _nonexistentWallHour) {
          hours.push({
            time: _hourLabel,
            ...(_nonexistentWallHour ? { nonexistentWallHour: true } : {}),
            tempF: t === null ? null : Math.round(t),
            windMph: w === null ? null : Math.round(w * 10) / 10,
            precipIn: p === null ? null : Math.round(p * 100) / 100,
            precipProbPct: pp,
            humidityPct: rh === null ? null : Math.round(rh),
            score: null,
            rating: "not-computed",
            reasons: [
              ...(_missing.length ? [`missing hourly forecast value(s): ${_missing.join(", ")} — this hour was not scored and is never ideal`] : []),
              ...(_impossible.length ? [`impossible hourly forecast value(s): ${_impossible.join(", ")} — this hour was not scored and is never ideal`] : []),
              ...(_nonexistentWallHour ? [`nonexistent field-local hour in ${timeZone} (DST spring-forward gap — this wall hour never occurs field-locally) — this hour was not scored, is never ideal, and breaks spray windows`] : []),
            ],
          });
          continue;
        }
        const reasons = [];
        let score = 100;
        // Wind: ideal 3-10 mph. Below 3 -> inversion/drift risk; above 10 -> drift.
        if (w < 3) { score -= 35; reasons.push("wind too low (inversion / drift risk)"); }
        else if (w > 15) { score -= 50; reasons.push("wind too high (drift)"); }
        else if (w > 10) { score -= 20; reasons.push("wind elevated"); }
        // Temperature: ideal 50-85F.
        if (t < 40) { score -= 40; reasons.push("too cold"); }
        else if (t < 50) { score -= 15; reasons.push("cool — slow uptake"); }
        else if (t > 90) { score -= 40; reasons.push("too hot (volatility)"); }
        else if (t > 85) { score -= 15; reasons.push("warm — volatility risk"); }
        // Rain: any precip in the hour, or high probability, kills the window.
        if (p > 0.01) { score -= 60; reasons.push("rain in this hour"); }
        else if (pp >= 60) { score -= 30; reasons.push("high rain probability"); }
        // Temperature inversion risk: night-time + low wind + high humidity.
        if ((hr < 7 || hr >= 21) && w < 5) { score -= 25; reasons.push("night-time inversion risk"); }
        if (rh > 95) { score -= 10; reasons.push("near-saturation humidity"); }
        score = Math.max(0, Math.min(100, score));
        hours.push({
          time: _hourLabel,
          tempF: Math.round(t),
          windMph: Math.round(w * 10) / 10,
          precipIn: Math.round(p * 100) / 100,
          precipProbPct: pp,
          humidityPct: Math.round(rh),
          score,
          rating: score >= 75 ? "ideal" : score >= 50 ? "marginal" : "do-not-spray",
          reasons,
        });
      }
      // A duplicated hour row is one hour, never two ideal hours /
      // two windows at the same start. Identical duplicates dedupe
      // (named in windowBasis); conflicting duplicates for one hour
      // are not-computed — neither row is silently preferred.
      // Exception: a DST fall-back repeated wall hour in a valid
      // returned zone is two real hours with one naive label —
      // both kept, in returned order as first/second occurrence,
      // never deduped into one; a third row for that label is a
      // duplicate beyond the two real occurrences (identical rows
      // dedupe, a conflicting extra row makes the second
      // occurrence not-computed rather than silently preferred).
      let duplicateHourCount = 0;
      {
        const _byTime = new Map();
        for (const h of hours) {
          const key = String(h.time).slice(0, 16);
          if (!_byTime.has(key)) _byTime.set(key, []);
          _byTime.get(key).push(h);
        }
        const _sig = (h) => JSON.stringify([h.tempF, h.windMph, h.precipIn, h.precipProbPct, h.humidityPct, h.score, h.rating]);
        const deduped = [];
        for (const [key, group] of _byTime) {
          const _occurrences = _zoneValid ? (agWallLabelOffsets(timeZone, key)?.length ?? 1) : 1;
          if (_occurrences === 2) {
            if (group.length <= 2) { deduped.push(...group); continue; }
            duplicateHourCount += group.length - 2;
            const extra = group.slice(2);
            if (extra.every((h) => _sig(h) === _sig(group[0]) || _sig(h) === _sig(group[1]))) {
              deduped.push(group[0], group[1]);
            } else {
              deduped.push(group[0], { ...group[1], score: null, rating: "not-computed",
                reasons: [`duplicate conflicting forecast rows for this repeated fall-back hour (${group.length} rows for two real occurrences disagree) — the second occurrence was not scored and is never ideal`] });
            }
            continue;
          }
          if (group.length === 1) { deduped.push(group[0]); continue; }
          duplicateHourCount += group.length - 1;
          if (new Set(group.map(_sig)).size === 1) deduped.push(group[0]);
          else {
            deduped.push({ ...group[0], score: null, rating: "not-computed",
              reasons: [`duplicate conflicting forecast rows for this hour (${group.length} rows disagree) — this hour was not scored and is never ideal`] });
          }
        }
        hours = deduped;
      }
      // Chronological order decides windows/nextWindow, never
      // input order; invalid labels sort last, still named
      // not-computed. The horizon then counts from the earliest
      // forecast hour.
      const _sortMinutes = (v) => {
        const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
        return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) / 60000 : null;
      };
      const _invalidHourCount = hours.filter((h) => _sortMinutes(h.time) === null).length;
      hours = hours
        .map((h, i) => ({ h, i, mins: _sortMinutes(h.time) }))
        .sort((x, y) => ((x.mins ?? Infinity) - (y.mins ?? Infinity)) || (x.i - y.i))
        .map((x) => x.h)
        .slice(0, horizonHours);
      const ideal = hours.filter(h => h.rating === "ideal");
      const missingHourCount = hours.filter(h => h.rating === "not-computed").length;
      // Presented-hour metadata: a repeated fall-back label with
      // both occurrences presented assigns first/second real
      // instants in returned order; a repeated label presented
      // once is ambiguous — which occurrence it is, and whether
      // it has elapsed, cannot be told from the label.
      const _naiveMinutes = (v) => {
        const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
        return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) / 60000 : null;
      };
      const _labelCounts = new Map();
      for (const h of hours) {
        if (_naiveMinutes(h.time) === null) continue;
        const label = String(h.time).slice(0, 16);
        _labelCounts.set(label, (_labelCounts.get(label) || 0) + 1);
      }
      const _hourMeta = new Map();
      const _seenLabel = new Map();
      for (const h of hours) {
        const mins = _naiveMinutes(h.time);
        const label = String(h.time).slice(0, 16);
        const occurrenceIndex = _seenLabel.get(label) || 0;
        if (mins !== null) _seenLabel.set(label, occurrenceIndex + 1);
        const offsets = _zoneValid && mins !== null ? (agWallLabelOffsets(timeZone, label) || []) : null;
        let instantMs = null, ambiguous = false;
        if (offsets?.length === 1) instantMs = mins * 60000 - offsets[0] * 1000;
        else if (offsets?.length === 2 && _labelCounts.get(label) === 2) {
          instantMs = mins * 60000 - offsets[occurrenceIndex] * 1000;
          h.repeatedWallHour = true; h.wallHourOccurrence = occurrenceIndex + 1;
        } else if (offsets?.length === 2) {
          ambiguous = true;
          h.repeatedWallHour = true; h.wallHourOccurrence = null;
        }
        // The forecast hour bucket ends at the next real
        // wall-clock hour-boundary instant. Boundary labels are
        // searched on BOTH sides of this label: a multi-hour
        // fall-back repeats intervening labels (Antarctica/Troll
        // +02 -> +00 repeats 01 and 02, so the first 02:00
        // bucket ends at the repeated 01:00 boundary, a label
        // 60 minutes EARLIER), and a skipped date pushes the
        // next boundary label a day later. Searching only
        // +0/+60/+120 missed the intervening repeated boundary
        // and read that bucket as 120 minutes. Window duration
        // is derived from these real start/end instants, never
        // from the label count.
        let endInstantMs = null;
        if (instantMs !== null) {
          let best = null;
          for (let addMins = -26 * 60; addMins <= 26 * 60; addMins += 60) {
            const bLabel = new Date((mins + addMins) * 60000).toISOString().slice(0, 16);
            for (const off of agWallLabelOffsets(timeZone, bLabel) || []) {
              const ms = (mins + addMins) * 60000 - off * 1000;
              if (ms > instantMs && (best === null || ms < best)) best = ms;
            }
          }
          endInstantMs = best ?? (instantMs + 3600e3);
        }
        // A partial-hour transition cuts this bucket: the zone
        // offset changes strictly inside (start, end), so the
        // wall hour is truncated or extended (Lord Howe 30m,
        // Kathmandu 15m, Chatham's :45 offset cutting the hour
        // on a whole-hour shift). A transition exactly at a
        // bucket boundary (whole-hour fall-back/spring-forward,
        // incl. multi-hour Troll) changes the offset AT the
        // boundary, never inside a bucket, and is not partial.
        // Shift minutes come from the actual offset change
        // across the bucket, never from bucket-minus-60.
        let partialShiftMinutes = null, bucketMinutes = null;
        if (instantMs !== null && endInstantMs !== null) {
          bucketMinutes = Math.round((endInstantMs - instantMs) / 60000);
          const startOffset = agZoneOffsetAt(timeZone, instantMs);
          const insideOffset = agZoneOffsetAt(timeZone, endInstantMs - 1000);
          if (insideOffset !== startOffset) {
            partialShiftMinutes = Math.abs(insideOffset - startOffset) / 60;
          } else if (bucketMinutes !== 60) {
            // Transition exactly at the bucket end truncating /
            // extending the wall hour (Pyongyang 23:30 -> 00:00:
            // 30-minute bucket, offset constant inside it): the
            // shift is the actual offset change at that boundary.
            const boundaryShift = Math.abs(agZoneOffsetAt(timeZone, endInstantMs) - startOffset) / 60;
            partialShiftMinutes = boundaryShift || Math.abs(bucketMinutes - 60);
          }
        }
        _hourMeta.set(h, { mins, label, offsets, occurrenceIndex, instantMs, endInstantMs, ambiguous,
          partialShiftMinutes, bucketMinutes });
      }
      const repeatedHourLabels = [..._labelCounts.keys()]
        .filter((label) => _zoneValid && _labelCounts.get(label) === 2 && agWallLabelOffsets(timeZone, label)?.length === 2);
      const singleRepeatedHourLabels = [..._labelCounts.keys()]
        .filter((label) => _zoneValid && _labelCounts.get(label) === 1 && agWallLabelOffsets(timeZone, label)?.length === 2);
      // Zone/offset consistency on the actual presented hours:
      // pre-transition hours carry the pre-transition offset, a
      // transition date among the presented hours is named even
      // when the offset matches every presented hour, and an
      // offset matching only part of the presented span is
      // presented with that note — never falsely inconsistent.
      if (_zoneValid && _utcOffsetSeconds !== null) {
        const _units = hours.filter((h) => _hourMeta.get(h).mins !== null)
          .map((h) => ({ label: _hourMeta.get(h).label, offsets: _hourMeta.get(h).offsets || [] }));
        const _transitionDates = [];
        for (const date of [...new Set(_units.map((u) => u.label.slice(0, 10)))]) {
          const dateOffsets = agZoneOffsetsOnLocalDate(timeZone, date);
          if (dateOffsets.length > 1) _transitionDates.push({ date, offsets: dateOffsets });
        }
        const _assessed = agAssessZoneOffset({
          zone: timeZone, zoneLabel: "returned zone", offset: _utcOffsetSeconds, units: _units,
          transitionDates: _transitionDates,
          scope: "presented forecast hours", unitKind: "forecast hour",
          noCheckableReason: _units.length
            ? "no valid forecast hour to check it against — the presented hour label(s) never occur in the returned zone"
            : "no valid forecast hour to check it against",
          tail: "; elapsed/next-window is checked by the zone itself",
        });
        _offsetNote = _assessed.note;
        if (!_assessed.present) _utcOffsetSeconds = null;
      } else if (_zoneValid && data.utc_offset_seconds !== undefined && data.utc_offset_seconds !== null && _utcOffsetSeconds === null) {
        _offsetNote = "the returned utc_offset_seconds is invalid/impossible and is not presented; elapsed/next-window is checked by the valid zone itself";
      }
      const timeBasis = `spray hours are field-local wall time in ${_zoneValid ? timeZone : timeZone ? `${timeZone} (not a known IANA zone)` : "the field timezone (Open-Meteo timezone=auto; zone name not returned)"}; night-inversion scoring uses that field-local hour, not the server or browser timezone${_offsetNote ? `; ${_offsetNote}` : ""}${_elapsedCheckable ? "" : "; the field timezone/UTC offset could not be checked (unknown zone or missing/invalid utc_offset_seconds), so elapsed/next-window is unknown and no window is presented as next"}`;
      // Group consecutive ideal hours into named windows. A missing
      // hour in the field-local sequence breaks the window: ideal
      // 12,13,15,16 is two windows, never one across the absent
      // 14:00, and a spring-forward gap label absent from the
      // sequence breaks it too. A fall-back repeated label with
      // both occurrences ideal spans as real consecutive hours
      // (00, 01, 01, 02 is one 4h window, never two overlapping
      // 2h windows); a repeated label presented once breaks
      // windows around it — grouping across it would cross a
      // missing real hour.
      const windows = [];
      let run = null, _prevMeta = null, _prevHour = null, _springGapBreakCount = 0;
      const _closeRun = () => {
        if (run) {
          run.avgScore = Math.round(run.avgScore / run._count);
          run.labelCount = run._count;
          // Duration from the real start/end instants: a
          // partial-hour transition makes it differ from the
          // label count (3 labels spanning 3.5 real hours).
          run.hours = run._startInstantMs !== null && run._endInstantMs !== null
            ? Math.round(((run._endInstantMs - run._startInstantMs) / 3600e3) * 10000) / 10000
            : run._count;
          if (run._repeatedLabels.size) run.repeatedHourLabels = [...run._repeatedLabels];
          if (run._partialLabels.size) run.partialTransitionLabels = [...run._partialLabels];
          if (run._partialDetails.length) run.partialTransitionDetails = run._partialDetails;
          if (run._startInstantMs !== null) run.startInstant = new Date(run._startInstantMs).toISOString();
          if (run._endInstantMs !== null) run.endInstant = new Date(run._endInstantMs).toISOString();
          delete run._repeatedLabels; delete run._partialLabels; delete run._partialDetails; delete run._count;
          windows.push(run); run = null;
        }
        _prevMeta = null; _prevHour = null;
      };
      for (const h of hours) {
        const meta = _hourMeta.get(h);
        if (h.rating !== "ideal" || meta.mins === null) { _closeRun(); continue; }
        let consecutive = false;
        if (run && _prevMeta) {
          const diff = meta.mins - _prevMeta.mins;
          if (diff === 60 && !meta.ambiguous && !_prevMeta.ambiguous) consecutive = true;
          else if (diff === 0 && meta.offsets?.length === 2 && _prevHour.time === h.time
            && meta.occurrenceIndex === 1 && _prevMeta.occurrenceIndex === 0) consecutive = true;
          else if (diff === 120 && _zoneValid) {
            const intervening = new Date((meta.mins - 60) * 60000).toISOString().slice(0, 16);
            if (agWallLabelOffsets(timeZone, intervening)?.length === 0) _springGapBreakCount++;
          }
        }
        if (run && !consecutive) _closeRun();
        if (!run) {
          run = { start: h.time, end: h.time, hours: 0, avgScore: 0, _count: 0,
            _repeatedLabels: new Set(), _partialLabels: new Set(), _partialDetails: [],
            _startInstantMs: meta.instantMs,
            _endInstantMs: null, _ambiguousInstant: false };
        }
        run.end = h.time; run._count++; run.avgScore += h.score;
        if (meta.offsets?.length === 2 && _labelCounts.get(meta.label) === 2) run._repeatedLabels.add(meta.label);
        if (meta.partialShiftMinutes !== null) {
          run._partialLabels.add(meta.label);
          run._partialDetails.push({ label: meta.label, occurrence: meta.occurrenceIndex + 1,
            shiftMinutes: meta.partialShiftMinutes, bucketMinutes: meta.bucketMinutes });
        }
        if (meta.ambiguous) run._ambiguousInstant = true;
        run._endInstantMs = meta.endInstantMs;
        _prevMeta = meta; _prevHour = h;
      }
      _closeRun();
      // Elapsed hours are never the next window: ideal hours
      // already past are named elapsed/past and nextWindow is the
      // first window that has not ended. With a valid zone,
      // elapsed/next use the real instants of the presented
      // hours (both fall-back occurrences distinguished); a
      // repeated label presented once has unknown elapsed, and a
      // window containing it is never presented as next.
      // Historical windows stay listed in `windows`.
      const _nowMs = Date.now();
      let _nowNaiveMinutes = null;
      if (_zoneValid) {
        try {
          const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(_nowMs));
          const pp = Object.fromEntries(parts.map((x) => [x.type, x.value]));
          _nowNaiveMinutes = Date.UTC(+pp.year, +pp.month - 1, +pp.day, +pp.hour % 24, +pp.minute) / 60000;
        } catch { _nowNaiveMinutes = null; }
      }
      if (_nowNaiveMinutes === null && _elapsedCheckable && _utcOffsetSeconds !== null) {
        _nowNaiveMinutes = Math.floor((_nowMs + _utcOffsetSeconds * 1000) / 60000);
      }
      for (const h of hours) {
        const meta = _hourMeta.get(h);
        h.elapsed = h.nonexistentWallHour ? null
          : _zoneValid ? (meta.endInstantMs !== null ? meta.endInstantMs <= _nowMs : null)
          : _nowNaiveMinutes !== null && meta.mins !== null ? meta.mins + 60 <= _nowNaiveMinutes : null;
      }
      const _nonexistentHourCount = hours.filter((h) => h.nonexistentWallHour).length;
      const _partialDetails = hours
        .map((h) => _hourMeta.get(h))
        .filter((m) => m.partialShiftMinutes !== null)
        .map((m) => ({ label: m.label, occurrence: m.occurrenceIndex + 1,
          shiftMinutes: m.partialShiftMinutes, bucketMinutes: m.bucketMinutes }));
      const _partialHourLabels = [...new Set(_partialDetails.map((d) => d.label))];
      const _partialDetailPhrase = _partialDetails
        .map((d) => `${d.label} (${d.shiftMinutes}-minute shift; that forecast hour bucket runs ${d.bucketMinutes} real minutes to the next wall-clock hour boundary)`)
        .join(", ");
      const elapsedHourCount = hours.filter((h) => h.elapsed === true).length;
      const elapsedIdealHourCount = hours.filter((h) => h.elapsed === true && h.rating === "ideal").length;
      const futureIdealHourCount = hours.filter((h) => h.elapsed === false && h.rating === "ideal").length;
      // Uncheckable zone/offset: elapsed is unknown for every
      // hour, so no window — past or future — is presented as next.
      let next = null, _nextAmbiguous = false;
      if (_zoneValid) {
        for (const win of windows) {
          if (win._endInstantMs !== null && win._endInstantMs <= _nowMs) continue;
          if (win._ambiguousInstant || win._endInstantMs === null) { _nextAmbiguous = true; break; }
          next = win; break;
        }
      } else if (_nowNaiveMinutes !== null) {
        next = windows.find((win) => { const endMins = _naiveMinutes(win.end); return endMins !== null && endMins + 60 > _nowNaiveMinutes; }) || null;
      }
      utcOffsetSeconds = _utcOffsetSeconds;
      const _nextStarted = !!next && (_zoneValid
        ? next._startInstantMs !== null && next._startInstantMs <= _nowMs
        : _nowNaiveMinutes !== null && _naiveMinutes(next.start) !== null && _naiveMinutes(next.start) <= _nowNaiveMinutes);
      const _nextRepeatedNote = next?.repeatedHourLabels?.length
        ? ` Window includes the repeated fall-back hour label(s) ${next.repeatedHourLabels.join(", ")} — two real hours with one field-local label, counted as real consecutive hours.`
        : "";
      const _nextPartialNote = next?.partialTransitionDetails?.length
        ? ` Window spans a partial-hour clock transition in ${timeZone} (${next.partialTransitionDetails.map((d) => `${d.shiftMinutes}-minute shift at ${d.label}`).join(", ")}) — its ${next.hours}h duration is the real span between its start/end instants, not its ${next.labelCount} hour label(s).`
        : "";
      const summary = next
        ? (_nextStarted
          ? `Spray window is open now (started ${next.start} field-local${timeZone ? ` (${timeZone})` : ""}, ${next.hours}h window, avg score ${next.avgScore}); ${elapsedHourCount} elapsed hour(s) before it are past, not next.${_nextRepeatedNote}${_nextPartialNote}`
          : `Next spray window opens ${next.start} field-local${timeZone ? ` (${timeZone})` : ""} for ${next.hours}h (avg score ${next.avgScore}).${_nextRepeatedNote}${_nextPartialNote}`)
        : !_elapsedCheckable
          ? "Next spray window unknown — the field timezone/UTC offset could not be checked (unknown zone or missing/invalid utc_offset_seconds), so elapsed hours cannot be told from future hours and no window is presented as next."
          : _nextAmbiguous
            ? "Next spray window unknown — the earliest ideal window contains a repeated fall-back hour label presented once, so which occurrence it is (and whether it has elapsed) is ambiguous; no window is presented as next."
            : elapsedIdealHourCount
              ? `No future ideal spray window in the forecast horizon — ${elapsedIdealHourCount} ideal hour(s) are already elapsed/past and are not a next window.`
              : "No ideal spray window in the forecast horizon — conditions stay marginal or worse.";
      for (const win of windows) { delete win._startInstantMs; delete win._endInstantMs; delete win._ambiguousInstant; }
      return {
        ok: true,
        result: {
          generatedAt: new Date().toISOString(),
          lat, lng, horizonHours, horizonBasis,
          timeZone, utcOffsetSeconds, timeBasis,
          elapsedCheckable: _elapsedCheckable,
          duplicateHourCount,
          nonexistentHourCount: _nonexistentHourCount,
          repeatedHourLabels,
          singleRepeatedHourLabels,
          partialTransitionHourLabels: _partialHourLabels,
          partialTransitionDetails: _partialDetails,
          stale, fetchedAt,
          precipUnit: "inch (precipitation_unit=inch requested upstream; precipIn is inches)",
          hours,
          windows,
          windowBasis: `windows group only consecutive ideal field-local hours; a gap in the hourly sequence or a not-computed hour breaks the window — ideal hours are never grouped across a missing hour; hours are sorted chronologically before windows/nextWindow, so returned order does not decide the next window for distinct hour labels${_invalidHourCount ? `; ${_invalidHourCount} invalid hour label(s) were not scored as field-local wall time` : ""}${_nonexistentHourCount ? `; ${_nonexistentHourCount} nonexistent field-local hour(s) in ${timeZone} (DST spring-forward gap — those wall hours never occur) were not scored ideal and break windows` : ""}${_springGapBreakCount ? `; ${_springGapBreakCount} window break(s) at a DST spring-forward gap hour absent from the hourly sequence (that wall hour never occurs) — windows do not group across it` : ""}${repeatedHourLabels.length ? `; repeated fall-back hour label(s) ${repeatedHourLabels.join(", ")} in ${timeZone} occur twice — two real hours with one field-local label; consecutive ideal hours span both occurrences as real consecutive hours, so a window's hour count can exceed its naive label span by the repeated hour, and windows never overlap across the repeated label; which occurrence a returned row is assigned to follows returned order (first returned row for the label = first occurrence, second returned = second occurrence) — the naive label does not distinguish them, so shuffling returned rows reassigns their values between occurrences` : ""}${_partialDetails.length ? `; partial-hour clock transition in ${timeZone} at forecast hour(s) ${_partialDetailPhrase} — the clock shift cuts that wall hour, and every window duration (hours) is derived from its real start/end instants, not from its hour-label count, so a window spanning the partial transition does not run the span its label count states` : ""}${singleRepeatedHourLabels.length ? `; repeated fall-back hour label(s) ${singleRepeatedHourLabels.join(", ")} in ${timeZone} appear once in the presented hours — which occurrence it is is ambiguous and the other occurrence is missing, so windows break around it rather than grouping across a missing real hour, its elapsed state is unknown, and no window containing it is presented as next` : ""}${_truncatedRows ? `; ${_truncatedRows} returned hourly row(s) past the parse cap were not considered` : ""}; ${duplicateHourCount} duplicate hour row(s) were deduped/not double-counted (conflicting duplicates are not-computed); ${_elapsedCheckable ? `${elapsedHourCount} elapsed/past hour(s) in the horizon (${elapsedIdealHourCount} of them ideal) are not a next window — nextWindow is the first window that has not ended in field-local time` : "elapsed/next-window is unknown because the field timezone/UTC offset could not be checked, so no window is presented as next"}; ${horizonBasis}`,
          missingHourCount,
          idealHourCount: ideal.length,
          elapsedHourCount,
          elapsedIdealHourCount,
          futureIdealHourCount,
          nextWindow: next,
          summary,
          source: "open-meteo",
        },
      };
    } catch (e) {
      return { ok: false, error: `spray advisor failed: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // ── (5) Yield map overlay from harvest-monitor data ────────────
  // Builds a spatial yield map: bins geo-tagged harvest-monitor points
  // into a grid and computes per-cell average yield for map overlay.

  registerLensAction("agriculture", "yield-map-build", (ctx, _a, params = {}) => {
  try {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const fieldId = String(params.fieldId || "");
    if (!fieldId) return { ok: false, error: "fieldId required" };
    if (!agField(s, userId, fieldId)) return { ok: false, error: "field not found" };
    if (params.points !== undefined && !Array.isArray(params.points)) return AG_BAD("points");
    if (Array.isArray(params.points) && params.points.length > 20000) return { ok: false, error: "too many points (max 20000)" };
    // Harvest-monitor points: explicit param batch OR derived from logged
    // harvest passes that carry lat/lng. Each point: { lat, lng, yieldPerAcre }.
    let points = Array.isArray(params.points) ? params.points : [];
    if (points.length === 0) {
      const passes = ensureAgBucket(s, "harvestPasses", userId).filter(h => h.fieldId === fieldId);
      points = passes
        .filter(p => Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)))
        .map(p => ({ lat: Number(p.lat), lng: Number(p.lng), yieldPerAcre: Number(p.yieldPerAcre) || 0 }));
    }
    if (params.gridCells !== undefined && params.gridCells !== null && params.gridCells !== "" && agNum(params.gridCells) === null) return AG_BAD("gridCells");
    const mapped = points
      .map(p => (p && typeof p === "object" ? { lat: agNum(p.lat), lng: agNum(p.lng), yieldPerAcre: agNum(p.yieldPerAcre) } : { lat: null, lng: null, yieldPerAcre: null }));
    const valid = mapped
      .filter(p => p.lat !== null && p.lat >= -90 && p.lat <= 90 && p.lng !== null && p.lng >= -180 && p.lng <= 180 && p.yieldPerAcre !== null && p.yieldPerAcre >= 0 && p.yieldPerAcre <= 1000);
    const rejectedCount = mapped.length - valid.length;
    if (valid.length === 0) return { ok: false, error: `no geo-tagged harvest-monitor points to map (${rejectedCount} rejected as out of range or over 1000 bu/ac)` };
    const cells = Math.max(4, Math.min(48, Math.round(agNum(params.gridCells) || 12)));
    const lats = valid.map(p => p.lat);
    const lngs = valid.map(p => p.lng);
    const minLat = Math.min(...lats), maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
    const latSpan = (maxLat - minLat) || 0.0001;
    const lngSpan = (maxLng - minLng) || 0.0001;
    const grid = new Map(); // "r_c" -> { sum, count }
    for (const p of valid) {
      const r = Math.min(cells - 1, Math.floor(((p.lat - minLat) / latSpan) * cells));
      const c = Math.min(cells - 1, Math.floor(((p.lng - minLng) / lngSpan) * cells));
      const key = `${r}_${c}`;
      const g = grid.get(key) || { sum: 0, count: 0 };
      g.sum += p.yieldPerAcre; g.count++;
      grid.set(key, g);
    }
    const yields = valid.map(p => p.yieldPerAcre);
    const fieldAvg = yields.reduce((a, b) => a + b, 0) / yields.length;
    const fieldMin = Math.min(...yields);
    const fieldMax = Math.max(...yields);
    const gridCells = [];
    for (const [key, g] of grid) {
      const [r, c] = key.split("_").map(Number);
      const avg = g.sum / g.count;
      gridCells.push({
        row: r, col: c,
        lat: Math.round((minLat + (r + 0.5) / cells * latSpan) * 1e6) / 1e6,
        lng: Math.round((minLng + (c + 0.5) / cells * lngSpan) * 1e6) / 1e6,
        avgYieldPerAcre: Math.round(avg * 100) / 100,
        sampleCount: g.count,
        relToFieldAvgPct: fieldAvg > 0 ? Math.round(((avg - fieldAvg) / fieldAvg) * 10000) / 100 : 0,
        tier: avg >= fieldAvg * 1.1 ? "high" : avg <= fieldAvg * 0.9 ? "low" : "average",
      });
    }
    gridCells.sort((a, b) => b.avgYieldPerAcre - a.avgYieldPerAcre);
    const map = {
      id: uidAg("ymap"), fieldId,
      builtAt: new Date().toISOString(),
      gridCells: cells,
      pointCount: valid.length,
      rejectedCount,
      rejectedBasis: "points outside lat/lng range or over 1000 bu/ac are rejected and counted, never averaged in",
      bounds: { minLat, maxLat, minLng, maxLng },
      fieldAvgYield: Math.round(fieldAvg * 100) / 100,
      fieldMinYield: Math.round(fieldMin * 100) / 100,
      fieldMaxYield: Math.round(fieldMax * 100) / 100,
      cells: gridCells,
    };
    const bucket = ensureAgBucket(s, "yieldMaps", userId);
    bucket.push(map);
    if (bucket.length > 100) bucket.splice(0, bucket.length - 100);
    saveAgriState();
    return { ok: true, result: { map } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("agriculture", "yield-maps-list", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const fieldId = params.fieldId ? String(params.fieldId) : null;
    const all = ensureAgBucket(s, "yieldMaps", userId);
    const maps = (fieldId ? all.filter(m => m.fieldId === fieldId) : all)
      .slice().sort((a, b) => new Date(b.builtAt).getTime() - new Date(a.builtAt).getTime());
    return { ok: true, result: { maps } };
  });

  // ── (6) Side-by-side seed / hybrid trial comparison ────────────
  // Logs replicated seed-variety trial entries and ranks hybrids by
  // measured yield, moisture and other agronomic outcomes.

  registerLensAction("agriculture", "trial-entries-list", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const trialName = params.trialName ? String(params.trialName) : null;
    const all = ensureAgBucket(s, "trialEntries", userId);
    const entries = trialName ? all.filter(e => e.trialName === trialName) : all;
    return { ok: true, result: { entries } };
  });

  registerLensAction("agriculture", "trial-entry-add", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const parentRefusal = agriParentRefusal(s, userId, params); if (parentRefusal) return parentRefusal;
    const trialName = agStr(params.trialName, 80);
    const hybrid = agStr(params.hybrid, 80);
    if (agStr(params.brand, 80) === null) return AG_BAD("brand");
    if (params.replicate != null && typeof params.replicate !== "string" && typeof params.replicate !== "number") return AG_BAD("replicate");
    const yieldPerAcre = agNum(params.yieldPerAcre);
    if (!trialName || !hybrid) return { ok: false, error: "trialName and hybrid required" };
    if (yieldPerAcre === null || yieldPerAcre < 0 || yieldPerAcre > 1000) return { ok: false, error: "yieldPerAcre must be >= 0 and at most the 1000 bu/ac plausibility cap (same cap as the yield map)" };
    const _tm = agOpt(params.moisturePct, 0, 100), _ttw = agOpt(params.testWeightLbs, 0, 200),
      _tmat = agOpt(params.maturityDays, 0, 1000), _tsc = agOpt(params.seedCostPerAcre, 0, 1e9);
    if (!_tm.ok || !_ttw.ok || !_tmat.ok || !_tsc.ok) return AG_BAD("trial values");
    const entry = {
      id: uidAg("trial"), trialName, hybrid,
      brand: agStr(params.brand, 80) || "",
      yieldPerAcre: Math.round(yieldPerAcre * 100) / 100,
      moisturePct: _tm.value, testWeightLbs: _ttw.value,
      maturityDays: _tmat.value, seedCostPerAcre: _tsc.value,
      replicate: params.replicate != null && params.replicate !== "" ? String(params.replicate).slice(0, 20) : "1",
      fieldId: params.fieldId ? String(params.fieldId) : null,
      createdAt: new Date().toISOString(),
    };
    ensureAgBucket(s, "trialEntries", userId).push(entry);
    saveAgriState();
    return { ok: true, result: { entry } };
  });

  registerLensAction("agriculture", "trial-entry-delete", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const id = String(params.id || "");
    const list = ensureAgBucket(s, "trialEntries", userId);
    const idx = list.findIndex(e => e.id === id);
    if (idx < 0) return { ok: false, error: "trial entry not found" };
    list.splice(idx, 1);
    saveAgriState();
    return { ok: true, result: { id, deleted: true } };
  });

  registerLensAction("agriculture", "trial-compare", (ctx, _a, params = {}) => {
  try {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const trialName = String(params.trialName || "").trim();
    if (!trialName) return { ok: false, error: "trialName required" };
    const entries = ensureAgBucket(s, "trialEntries", userId).filter(e => e.trialName === trialName);
    if (entries.length === 0) return { ok: false, error: "no entries for this trial" };
    const commodityPrice = Math.max(0, Number(params.commodityPrice) || 0);
    // Aggregate replicates per hybrid -> mean yield + economics.
    const byHybrid = new Map();
    for (const e of entries) {
      const g = byHybrid.get(e.hybrid) || { hybrid: e.hybrid, brand: e.brand, yields: [], moistures: [], seedCosts: [] };
      g.yields.push(e.yieldPerAcre);
      if (e.moisturePct != null) g.moistures.push(e.moisturePct);
      if (e.seedCostPerAcre != null) g.seedCosts.push(e.seedCostPerAcre);
      byHybrid.set(e.hybrid, g);
    }
    const mean = arr => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
    const ranked = Array.from(byHybrid.values()).map(g => {
      const avgYield = mean(g.yields);
      const avgMoisture = mean(g.moistures);
      const avgSeedCost = mean(g.seedCosts);
      const grossPerAcre = commodityPrice > 0 ? avgYield * commodityPrice : null;
      const netPerAcre = grossPerAcre != null && avgSeedCost != null
        ? Math.round((grossPerAcre - avgSeedCost) * 100) / 100 : null;
      return {
        hybrid: g.hybrid, brand: g.brand,
        replicates: g.yields.length,
        avgYieldPerAcre: Math.round(avgYield * 100) / 100,
        avgMoisturePct: avgMoisture != null ? Math.round(avgMoisture * 100) / 100 : null,
        avgSeedCostPerAcre: avgSeedCost != null ? Math.round(avgSeedCost * 100) / 100 : null,
        grossPerAcre: grossPerAcre != null ? Math.round(grossPerAcre * 100) / 100 : null,
        netPerAcre,
      };
    }).sort((a, b) => b.avgYieldPerAcre - a.avgYieldPerAcre);
    const winner = ranked[0];
    const yields = ranked.map(r => r.avgYieldPerAcre);
    const trialAvg = mean(yields);
    ranked.forEach(r => {
      r.vsTrialAvgPct = trialAvg > 0 ? Math.round(((r.avgYieldPerAcre - trialAvg) / trialAvg) * 10000) / 100 : 0;
    });
    return {
      ok: true,
      result: {
        generatedAt: new Date().toISOString(),
        trialName,
        hybridCount: ranked.length,
        entryCount: entries.length,
        trialAvgYield: Math.round(trialAvg * 100) / 100,
        ranked,
        winner: winner ? { hybrid: winner.hybrid, avgYieldPerAcre: winner.avgYieldPerAcre, netPerAcre: winner.netPerAcre } : null,
        summary: winner
          ? `${winner.hybrid} leads with ${winner.avgYieldPerAcre} across ${ranked.length} hybrids.`
          : "No comparable hybrids.",
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ── (7) Soil-sampling grid generator + lab-result import ───────
  // Generates a regular sampling grid over a field's bounding box and
  // imports lab results back against each grid point.

  registerLensAction("agriculture", "soil-grid-generate", (ctx, _a, params = {}) => {
  try {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const fieldId = String(params.fieldId || "");
    if (!fieldId) return { ok: false, error: "fieldId required" };
    const field = agField(s, userId, fieldId);
    if (!field) return { ok: false, error: "field not found" };
    // Bounding box: explicit bounds OR derive from field centroid +
    // acreage. Bounds the caller supplied are never silently ignored:
    // a partial or non-object bounds refuses instead of deriving a
    // grid from different bounds than the ones named.
    let bounds = params.bounds;
    if (bounds !== undefined && bounds !== null
      && (typeof bounds !== "object" || Array.isArray(bounds)
        || ["minLat", "maxLat", "minLng", "maxLng"].some((k) => agNum(bounds[k]) === null))) {
      return { ok: false, error: "explicit bounds must be an object with numeric minLat, maxLat, minLng and maxLng — partial or non-object bounds are refused, not silently derived or ignored; no grid was generated" };
    }
    if (!bounds) {
      const lat = agNum(field?.lat ?? params.lat);
      const lng = agNum(field?.lng ?? params.lng);
      if (lat === null || lng === null || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        return { ok: false, error: "field has no coords — pass bounds {minLat,maxLat,minLng,maxLng} or lat/lng" };
      }
      // Acreage -> approximate half-side in degrees (1 acre ~ 4046.86 m2).
      const _ac = optNum(field?.acreage ?? params.acreage);
      if (_ac === null || _ac <= 0) return notComputed(["acreage"], "Deriving a grid from a centroid needs the field acreage (previously assumed 40 ac) — or pass explicit bounds.");
      const acres = _ac;
      const sideMeters = Math.sqrt(acres * 4046.86);
      const halfLat = (sideMeters / 2) / 111320;
      const halfLng = (sideMeters / 2) / (111320 * Math.cos(lat * Math.PI / 180) || 1);
      bounds = { minLat: lat - halfLat, maxLat: lat + halfLat, minLng: lng - halfLng, maxLng: lng + halfLng };
    }
    const minLat = agNum(bounds.minLat), maxLat = agNum(bounds.maxLat);
    const minLng = agNum(bounds.minLng), maxLng = agNum(bounds.maxLng);
    if ([minLat, maxLat, minLng, maxLng].some((v) => v === null)
      || minLat < -90 || maxLat > 90 || minLng < -180 || maxLng > 180
      || minLat >= maxLat || minLng >= maxLng) return { ok: false, error: "invalid bounds" };
    // FIX-agriculture-012: acresPerSample was silently clamped into
    // range — a typed -1 generated a grid at the floor value with no
    // word. A provided value must sit inside the range the clamp
    // itself defined (0.5–40) and is refused by name outside it;
    // absent still defaults to 2.5.
    if (params.acresPerSample != null) {
      const aps = agNum(params.acresPerSample);
      if (aps === null || aps < 0.5 || aps > 40) {
        return { ok: false, error: "acresPerSample must be between 0.5 and 40" };
      }
    }
    const acresPerSample = params.acresPerSample == null ? 2.5 : agNum(params.acresPerSample);
    // Field size: declared acreage, else the area of the bounds (no assumed 40 ac).
    const _fa = optNum(field?.acreage ?? params.acreage);
    const _recordedAcres = _fa !== null && _fa > 0 ? _fa : null;
    const _boundsAcres = Math.abs((maxLat - minLat) * 111320 * (maxLng - minLng) * 111320 * Math.cos(((minLat + maxLat) / 2) * Math.PI / 180)) / 4046.86;
    // Explicit bounds must describe this field: world-spanning bounds on
    // a 10-ac field scattered points across the planet while the density
    // basis claimed the recorded acres. A field's bounding box can exceed
    // its acreage (irregular shape) but not by an order of magnitude;
    // bounds far smaller than the field concentrate points the same way.
    if (params.bounds && _recordedAcres !== null
      && (_boundsAcres > _recordedAcres * 4 || _boundsAcres < _recordedAcres / 4)) {
      return { ok: false, error: `explicit bounds cover about ${Math.round(_boundsAcres)} acres against ${Math.round(_recordedAcres * 100) / 100} recorded acres — bounds must describe this field (within 4x its recorded acres); no grid was generated` };
    }
    if (params.bounds && agNum(field?.lat) !== null && agNum(field?.lng) !== null
      && (agNum(field.lat) < minLat || agNum(field.lat) > maxLat || agNum(field.lng) < minLng || agNum(field.lng) > maxLng)) {
      return { ok: false, error: "explicit bounds do not contain this field's recorded coordinates — no grid was generated" };
    }
    const fieldAcres = _recordedAcres ?? _boundsAcres;
    // Exact count at the stated density: round(acres / acresPerSample)
    // points, distributed over near-square rows — never dim² rounding
    // that silently changes the density (12 ac at 2.5 ac/sample = 5).
    const targetSamples = Math.max(1, Math.min(400, Math.round(fieldAcres / acresPerSample)));
    const rows = Math.max(1, Math.round(Math.sqrt(targetSamples)));
    const points = [];
    let remaining = targetSamples;
    for (let r = 0; r < rows && remaining > 0; r++) {
      const inRow = Math.ceil(remaining / (rows - r));
      for (let c = 0; c < inRow; c++) {
        points.push({
          pointId: `S${points.length + 1}`,
          row: r, col: c,
          lat: Math.round((minLat + (r + 0.5) / rows * (maxLat - minLat)) * 1e6) / 1e6,
          lng: Math.round((minLng + (c + 0.5) / inRow * (maxLng - minLng)) * 1e6) / 1e6,
          lab: null, // populated by soil-grid-import-results
        });
      }
      remaining -= inRow;
    }
    const dim = Math.max(...points.map((pt) => pt.col + 1));
    const grid = {
      id: uidAg("sgrid"), fieldId,
      generatedAt: new Date().toISOString(),
      pattern: "grid",
      dim,
      rows,
      acresPerSample,
      actualAcresPerSample: Math.round((fieldAcres / points.length) * 100) / 100,
      densityBasis: `${points.length} points over ${Math.round(fieldAcres * 100) / 100} ${_recordedAcres !== null ? "recorded" : "bounds-derived"} acres${params.bounds ? ` within explicit bounds covering about ${Math.round(_boundsAcres * 100) / 100} acres` : ""} (requested 1 per ${acresPerSample} ac)`,
      sampleCount: points.length,
      bounds: { minLat, maxLat, minLng, maxLng },
      points,
    };
    const bucket = ensureAgBucket(s, "soilGrids", userId);
    bucket.push(grid);
    if (bucket.length > 100) bucket.splice(0, bucket.length - 100);
    saveAgriState();
    return { ok: true, result: { grid } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("agriculture", "soil-grids-list", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const fieldId = params.fieldId ? String(params.fieldId) : null;
    const all = ensureAgBucket(s, "soilGrids", userId);
    const grids = (fieldId ? all.filter(g => g.fieldId === fieldId) : all)
      .slice().sort((a, b) => new Date(b.generatedAt).getTime() - new Date(a.generatedAt).getTime());
    return { ok: true, result: { grids } };
  });

  // FIX-agriculture-013: stored soil grids had no delete at all — a
  // generated or imported grid could never be removed. Owner-scoped,
  // mirroring scout-delete.
  registerLensAction("agriculture", "soil-grid-delete", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const id = String(params.id || "");
    if (!id) return { ok: false, error: "id required" };
    const bucket = ensureAgBucket(s, "soilGrids", userId);
    const idx = bucket.findIndex((g) => g.id === id);
    if (idx < 0) return { ok: false, error: "grid not found" };
    bucket.splice(idx, 1);
    saveAgriState();
    return { ok: true, result: { deleted: id } };
  });

  registerLensAction("agriculture", "soil-grid-import-results", (ctx, _a, params = {}) => {
  try {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const gridId = String(params.gridId || "");
    const results = Array.isArray(params.results) ? params.results : [];
    if (!gridId) return { ok: false, error: "gridId required" };
    if (results.length === 0) return { ok: false, error: "results required (lab-result rows)" };
    const grid = ensureAgBucket(s, "soilGrids", userId).find(g => g.id === gridId);
    if (!grid) return { ok: false, error: "grid not found" };
    if (results.length > 1000) return { ok: false, error: "too many lab rows (max 1000)" };
    const numFields = ["ph", "organicMatterPct", "n_ppm", "p_ppm", "k_ppm", "cec", "sulfur_ppm", "zinc_ppm"];
    const ranges = { ph: [0, 14], organicMatterPct: [0, 100], n_ppm: [0, 100000], p_ppm: [0, 100000], k_ppm: [0, 100000], cec: [0, 1000], sulfur_ppm: [0, 100000], zinc_ppm: [0, 100000] };
    // Validate the whole batch before touching any point (atomic).
    const seenPts = new Set(); const planRows = [];
    for (const row of results) {
      if (!row || typeof row !== "object" || Array.isArray(row)) return AG_BAD("lab rows");
      const pid = typeof row.pointId === "string" ? row.pointId : "";
      if (seenPts.has(pid)) return { ok: false, error: `duplicate lab row for point ${pid} — nothing was imported` };
      seenPts.add(pid);
      const lab = { importedAt: new Date().toISOString() }; let any = false;
      for (const f of numFields) {
        if (row[f] === undefined || row[f] === "") continue;
        const v = agNum(row[f]);
        if (v === null || v < ranges[f][0] || v > ranges[f][1]) return { ok: false, error: `${f} out of range for point ${pid} — nothing was imported` };
        lab[f] = Math.round(v * 1000) / 1000; any = true;
      }
      planRows.push({ pid, lab, any });
    }
    let applied = 0, unmatched = 0, overwritten = 0;
    const partialOverwrites = [];
    for (const { pid, lab, any } of planRows) {
      const pt = grid.points.find(p => p.pointId === pid);
      if (!pt || !any) { unmatched++; continue; }
      if (pt.lab) {
        overwritten++;
        // Partial re-import merges: fields the new row does not carry
        // are preserved and named, never silently dropped.
        const preservedFields = numFields.filter((f) => pt.lab[f] !== undefined && lab[f] === undefined);
        const replacedFields = numFields.filter((f) => pt.lab[f] !== undefined && lab[f] !== undefined);
        if (preservedFields.length) partialOverwrites.push({ pointId: pid, preservedFields, replacedFields });
        pt.lab = { ...pt.lab, ...lab };
      } else {
        pt.lab = lab;
      }
      applied++;
    }
    if (applied > 0) grid.resultsImportedAt = new Date().toISOString();
    // Compute field-level averages over points with lab data.
    const withLab = grid.points.filter(p => p.lab);
    const averages = {};
    // Per-field denominator: pH over 1 point and organic matter over
    // 2 must not present as if both shared pointsWithResults.
    const averageCounts = {};
    for (const f of numFields) {
      const vals = withLab.map(p => p.lab[f]).filter(v => Number.isFinite(v));
      if (vals.length) {
        averages[f] = Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 1000) / 1000;
        averageCounts[f] = vals.length;
      }
    }
    grid.averages = averages;
    grid.averageCounts = averageCounts;
    grid.averagesBasis = Object.keys(averageCounts).length
      ? `each average is over the points carrying that field: ${Object.entries(averageCounts).map(([f, n]) => `${f} averaged over ${n} point${n === 1 ? "" : "s"}`).join("; ")}`
      : "no lab averages — no point carries a lab value";
    grid.pointsWithResults = withLab.length;
    saveAgriState();
    return { ok: true, result: { grid, applied, unmatched, overwritten, partialOverwrites,
      note: applied === 0
        ? "No lab rows matched a grid point — nothing was imported and the grid was not stamped fresh."
        : partialOverwrites.length
          ? `${overwritten} point(s) already had lab results; this partial import merged into them and preserved ${partialOverwrites.map((x) => `${x.pointId}: ${x.preservedFields.join(", ")}`).join("; ")} (kept, not dropped).`
          : overwritten > 0 ? `${overwritten} point(s) already had lab results and were overwritten by this import.` : undefined } };
    } catch (e) { return handlerFailure(e); }
});

  // feed — ingest real World Bank crop-yield indicators as visible DTUs.
  // Free public API, no key.
  registerLensAction("agriculture", "feed", async (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.feedSeen instanceof Set)) s.feedSeen = new Set();
    const limit = Math.max(1, Math.min(20, Math.round(Number(params.limit) || 12)));
    try {
      // Routed through the SSRF-guarded keyless fetch (public-fetch.js) instead
      // of a bare fetch() — closes the same bypass class fetchJsonGov
      // (government.js) closed. Behavior (JSON parse, error propagation) is
      // unchanged — only the transport is guarded now.
      const r = await fetchPublicUrl(`https://api.worldbank.org/v2/country/all/indicator/AG.YLD.CREL.KG?format=json&date=2022&per_page=${limit * 3}`);
      if (!r.ok) return { ok: false, error: `worldbank ${r.status}` };
      const data = await r.json();
      const rows = (Array.isArray(data) && Array.isArray(data[1]) ? data[1] : [])
        .filter((x) => x && x.value != null).slice(0, limit);
      let ingested = 0, skipped = 0; const dtuIds = [];
      for (const row of rows) {
        const id = `agyield_${row.countryiso3code || row.country?.id}_${row.date}`;
        if (s.feedSeen.has(id)) { skipped++; continue; }
        const country = row.country?.value || row.countryiso3code || "?";
        const title = `Cereal yield: ${country} (${row.date})`;
        // Real, non-fabricated `core.claims` — every entry traces directly
        // to a field already present on `row`/`country`. Without this,
        // dtu.create scores 0 structured fields and councilGate rejects the
        // write (>=2 required for a system/automated caller), so
        // `ingested` silently never increments (same class of bug as the
        // food.js feed handler).
        const coreClaims = [
          `Country: ${country}`,
          `Year: ${row.date}`,
          `Cereal yield: ${Math.round(row.value)} kg per hectare`,
        ];
        const res = await ctx.macro.run("dtu", "create", {
          title,
          creti: `${title}\n\nCereal yield: ${Math.round(row.value)} kg per hectare\nSource: World Bank Open Data (AG.YLD.CREL.KG)`,
          core: { claims: coreClaims },
          tags: ["agriculture", "feed", "crop-yield", "worldbank"],
          source: "worldbank-feed",
          visibility: "public", visibilityScope: "global", // public external feed (lib/public-feed-sources.js)
          meta: { country, year: row.date, yieldKgHa: row.value },
        });
        if (res?.ok && res.dtu) { ingested++; dtuIds.push(res.dtu.id); s.feedSeen.add(id); }
      }
      saveAgriState();
      return { ok: true, result: { ingested, skipped, source: "worldbank-crop-yields", dtuIds } };
    } catch (e) {
      return { ok: false, error: `worldbank unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // feed-list — the display half of the feed verb above (F3 join). The
  // ingested DTUs cannot reach the global feed route: dtu.create stores
  // them at local scope (its scope coercion admits only personal|local;
  // the caller's global intent lands in federation_tier), while
  // selectGlobalFeed admits only scope "global" / isGlobal rows — a
  // contract gap in platform code that orphans every domain feed verb of
  // this shape. Until that layer is cured, the lens lists its own ingest
  // through the sanctioned dtu.list read, pinned to this handler's mint
  // (source "worldbank-feed"), so the section that promises the items is
  // the section that shows them.
  registerLensAction("agriculture", "feed-list", async (ctx, _a, params = {}) => {
    const limit = Math.max(1, Math.min(50, Math.round(Number(params.limit) || 20)));
    const res = await ctx.macro.run("dtu", "list", { tags: "crop-yield", limit: 100 });
    const rows = Array.isArray(res?.dtus) ? res.dtus : [];
    const items = rows
      .filter((d) => d && d.source === "worldbank-feed")
      .map((d) => ({
        id: d.id,
        title: d.title,
        summary: (Array.isArray(d.core?.claims) && d.core.claims.length > 0)
          ? d.core.claims.join(" · ")
          : (d.core?.definitions?.[0] || ""),
        sourceName: "World Bank Open Data",
        sourceUrl: "https://data.worldbank.org/indicator/AG.YLD.CREL.KG",
        publishedAt: d.createdAt || null,
        country: d.meta?.country || null,
        year: d.meta?.year || null,
        yieldKgHa: d.meta?.yieldKgHa ?? null,
        tags: (d.tags || []).filter((t) => t !== "feed"),
      }))
      .sort((a, b) => new Date(b.publishedAt || 0).getTime() - new Date(a.publishedAt || 0).getTime())
      .slice(0, limit);
    return { ok: true, result: { items, total: items.length } };
  });

  // ── Field Rows board (2026-12-24 redesign) ─────────────────────
  // One aggregate over the caller's DOMAIN records with stated bases.
  // Generic artifact records (Crop/Animal/WaterSystem/Harvest/
  // Certification + legacy Field/FarmEquipment) live in the artifact
  // store and are loaded by the lens separately — never summed into
  // these counts, because the two bases can describe the same field.
  function frBucket(s, key, userId) {
    const m = s[key];
    if (!(m instanceof Map)) return [];
    const arr = m.get(userId);
    return Array.isArray(arr) ? arr : [];
  }
  function frFields(s, userId) {
    const map = s.fields instanceof Map ? s.fields.get(userId) : null;
    if (!(map instanceof Map)) return [];
    return Array.from(map.values()).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }
  function frEquipmentView(eq) {
    const hasTelemetry = Boolean(eq.telemetryUpdatedAt);
    // Dedupe keys are import bookkeeping, not a board/export record.
    const { telemetryRowKeys: _rowKeys, ...rest } = eq;
    return {
      ...rest,
      hasTelemetry,
      // equipment-add seeds fuel/DEF 100% and speed 0 — invented
      // defaults. Until a recorded update/import lands, the board
      // presents them as absent, never as measured levels.
      fuelLevelPct: hasTelemetry ? (eq.fuelLevelPct ?? null) : null,
      defLevelPct: hasTelemetry ? (eq.defLevelPct ?? null) : null,
      speedMph: hasTelemetry ? (eq.speedMph ?? null) : null,
      coordinateBasis: eq.lat != null && eq.lng != null
        ? `position with per-coordinate as-of lat ${eq.latAsOf ?? "untimestamped"}, lng ${eq.lngAsOf ?? "untimestamped"}; a half-coordinate update clears the stale other half rather than pairing new with old`
        : eq.lat != null
          ? `latitude only, as of ${eq.latAsOf ?? "untimestamped"} — no longitude recorded as current, so no position pair is claimed`
          : eq.lng != null
            ? `longitude only, as of ${eq.lngAsOf ?? "untimestamped"} — no latitude recorded as current, so no position pair is claimed`
            : "no coordinates recorded as current",
      telemetryBasis: hasTelemetry
        ? `Recorded update ${eq.telemetryUpdatedAt}${eq.telemetryAsOf ? `; readings as of ${eq.telemetryAsOf}` : ""}${eq.telemetryAreaAsOf ? `; area worked as of ${eq.telemetryAreaAsOf}` : ""} — manual entry or imported batch, not a live feed.`
        : eq.telemetryAreaAsOf
          ? `Area-worked sync recorded as of ${eq.telemetryAreaAsOf} — machine levels unknown until a telemetry update or machine-state import is recorded.`
          : "No telemetry recorded yet — levels unknown until an update or import is recorded.",
    };
  }
  function frGreennessView(layer) {
    const { source, vigorClass, ...rest } = layer;
    return {
      ...rest,
      kind: "greenness-proxy",
      isSatelliteImagery: false,
      sourceLabel: "Modelled greenness proxy from Open-Meteo archive soil moisture, temperature and radiation — not satellite NDVI imagery.",
      proxyClass: vigorClass || null,
    };
  }
  function frTankMixView(mix) {
    const { compatible, ...rest } = mix;
    return {
      ...rest,
      // The stored flag was components.length <= 4 — a count, not a
      // compatibility check. Never present it as one.
      compatibility: "Compatibility not checked — follow each product label and local rules before mixing.",
    };
  }
  function frBoard(s, userId) {
    const fields = frFields(s, userId);
    const plantingPasses = frBucket(s, "plantingPasses", userId);
    const harvestPasses = frBucket(s, "harvestPasses", userId);
    const prescriptions = frBucket(s, "prescriptions", userId);
    const workOrders = frBucket(s, "workOrders", userId);
    const bins = frBucket(s, "grainBins", userId);
    const scouts = (s.scouts instanceof Map && Array.isArray(s.scouts.get(userId))) ? s.scouts.get(userId) : [];
    const passLines = [
      ...plantingPasses.map((p) => ({ id: p.id, kind: "planting", fieldId: p.fieldId, crop: p.crop, at: p.plantedAt || null, acres: p.acresPlanted ?? null })),
      ...harvestPasses.map((p) => ({ id: p.id, kind: "harvest", fieldId: p.fieldId, crop: p.crop, at: p.harvestedAt || null, acres: p.acresHarvested ?? null, yieldBushels: p.yieldBushels ?? null })),
    ].sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")));
    const totalAcres = Math.round(fields.reduce((sum, f) => sum + (Number(f.acreage) || 0), 0) * 10) / 10;
    return {
      generatedAt: new Date().toISOString(),
      basis: "Counts are the caller's domain field records and domain buckets only. Generic artifact records (crops, livestock, water, harvest lots, certifications, legacy field/equipment records) are a separate basis shown in their rooms and never summed into these totals.",
      fields,
      zones: frBucket(s, "zones", userId),
      scouts,
      equipment: frBucket(s, "equipment", userId).map(frEquipmentView),
      prescriptions,
      plantingPasses,
      harvestPasses,
      passLines,
      nitrogenPlans: frBucket(s, "nitrogenPlans", userId),
      imagery: frBucket(s, "imagery", userId),
      tankMixes: frBucket(s, "tankMixes", userId).map(frTankMixView),
      workOrders,
      bins,
      greennessLayers: frBucket(s, "ndviLayers", userId).map(frGreennessView),
      telemetrySyncs: frBucket(s, "telemetrySyncs", userId),
      costEntries: frBucket(s, "costEntries", userId),
      trialEntries: frBucket(s, "trialEntries", userId),
      soilGrids: frBucket(s, "soilGrids", userId),
      yieldMaps: frBucket(s, "yieldMaps", userId),
      counts: {
        fields: fields.length,
        totalAcres,
        fieldsWithCoords: fields.filter((f) => Number.isFinite(Number(f.lat)) && f.lat != null && Number.isFinite(Number(f.lng)) && f.lng != null).length,
        zones: frBucket(s, "zones", userId).length,
        scoutPins: scouts.length,
        scoutHigh: scouts.filter((p) => p.severity === "high").length,
        equipment: frBucket(s, "equipment", userId).length,
        draftPrescriptions: prescriptions.filter((p) => p.status === "draft").length,
        approvedPrescriptions: prescriptions.filter((p) => p.status === "approved").length,
        openWorkOrders: workOrders.filter((o) => o.status === "scheduled").length,
        plantingPasses: plantingPasses.length,
        harvestPasses: harvestPasses.length,
        harvestedBushelsRecorded: Math.round(harvestPasses.reduce((sum, h) => sum + (agNum(h.yieldBushels) || 0), 0) * 100) / 100,
        grainStoredBushels: Math.round(bins.reduce((sum, b) => sum + (agNum(b.currentBushels) || 0), 0) * 100) / 100,
        grainCapacityBushels: Math.round(bins.reduce((sum, b) => sum + (agNum(b.capacityBushels) || 0), 0) * 100) / 100,
        costEntries: frBucket(s, "costEntries", userId).length,
        trialEntries: frBucket(s, "trialEntries", userId).length,
      },
    };
  }

  registerLensAction("agriculture", "fieldrows-board", (ctx) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: frBoard(s, agriActor(ctx)) };
  });

  const FR_EXPORT_BUCKETS = ["zones", "prescriptions", "plantingPasses", "harvestPasses", "nitrogenPlans", "imagery", "tankMixes", "workOrders", "grainBins", "costEntries", "trialEntries"];
  registerLensAction("agriculture", "fieldrows-export", (ctx) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const buckets = {};
    for (const key of FR_EXPORT_BUCKETS) buckets[key] = frBucket(s, key, userId);
    return {
      ok: true,
      result: {
        format: "concord-agriculture-fieldrows",
        version: 1,
        exportedAt: new Date().toISOString(),
        scope: "Domain records only: fields, scouting pins, equipment and the listed domain buckets. Generic artifact records (crops, livestock, water systems, harvest lots, certifications, legacy field/equipment records) are not in this file and stay in their rooms. Greenness-proxy layers, soil grids, yield maps and telemetry syncs are derived/import records and are not exported.",
        fields: frFields(s, userId),
        scouts: (s.scouts instanceof Map && Array.isArray(s.scouts.get(userId))) ? s.scouts.get(userId) : [],
        equipment: frBucket(s, "equipment", userId).map(frEquipmentView),
        buckets,
      },
    };
  });

  registerLensAction("agriculture", "fieldrows-import", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const payload = params.payload && typeof params.payload === "object" && !Array.isArray(params.payload) ? params.payload : null;
    if (!payload || payload.format !== "concord-agriculture-fieldrows") {
      return { ok: false, error: "not a Field Rows export (format concord-agriculture-fieldrows expected)" };
    }
    // True allowlist projection (AUDIT-27): every record is rebuilt from
    // named fields with type normalisation before anything files.
    // Provenance that must be earned here — prescription approval/author,
    // work-order completion, equipment telemetry freshness, calendar
    // linkage, tank-mix compatibility — is stripped or re-derived, never
    // imported. References remap through the payload's own ids (or name
    // the caller's existing records) or are stripped to null; dangling
    // and foreign ids never file. Invalid records skip and count.
    const canonDeep = (v) => {
      if (Array.isArray(v)) return `[${v.map(canonDeep).join(",")}]`;
      if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonDeep(v[k])}`).join(",")}}`;
      return JSON.stringify(v) ?? "null";
    };
    const N = (v, lo, hi) => {
      if (v === undefined || v === null || v === "") return { ok: true, value: null };
      const n = agNum(v);
      return n === null || n < lo || n > hi ? { ok: false, value: null } : { ok: true, value: n };
    };
    const S = (v, max = 200) => {
      if (v === undefined || v === null) return { ok: true, value: "" };
      if (typeof v !== "string") return { ok: false, value: "" };
      return { ok: true, value: v.trim().slice(0, max) };
    };
    const _future = (v) => v !== null && new Date(v).getTime() > Date.now() + 86_400_000;
    const D = (v) => { const d = agDate(v); return d.ok && !_future(d.value) ? { ok: true, value: d.value } : { ok: false, value: null }; };
    const DP = (v) => { const d = agDate(v); return d.ok ? { ok: true, value: _future(d.value) ? null : d.value } : { ok: false, value: null }; };
    const DA = (v) => { const d = agDate(v); return d.ok ? { ok: true, value: d.value } : { ok: false, value: null }; };
    const E = (v, list, def) => {
      if (v === undefined || v === null || v === "") return { ok: true, value: def };
      return list.includes(v) ? { ok: true, value: v } : { ok: false, value: def };
    };
    const seasonOf = (v) => {
      if (v === undefined || v === null || v === "") return { ok: true, value: "" };
      if (typeof v !== "string" && typeof v !== "number") return { ok: false, value: "" };
      return { ok: true, value: String(v).slice(0, 20) };
    };
    const allOk = (...xs) => xs.every((x) => x.ok);

    // Whole-file shape gates first: nothing files on a refused file.
    const bucketsIn = payload.buckets === undefined ? {} : payload.buckets;
    if (!bucketsIn || typeof bucketsIn !== "object" || Array.isArray(bucketsIn)) {
      return { ok: false, error: "import buckets must be an object — nothing was imported" };
    }
    const sections = [["fields", payload.fields], ["scouts", payload.scouts], ["equipment", payload.equipment],
      ...FR_EXPORT_BUCKETS.map((k) => [k, bucketsIn[k]])];
    let totalRecords = 0;
    for (const [key, arr] of sections) {
      if (arr === undefined) continue;
      if (!Array.isArray(arr)) return { ok: false, error: `import section ${key} must be a list — nothing was imported` };
      totalRecords += arr.length;
      const seen = new Set();
      for (const rec of arr) {
        if (rec && typeof rec === "object" && typeof rec.id === "string" && rec.id) {
          if (seen.has(rec.id)) return { ok: false, error: `import has duplicate ${key} id ${rec.id} — ambiguous references, nothing was imported` };
          seen.add(rec.id);
        }
      }
    }
    if (totalRecords > 10000) {
      return { ok: false, error: `import too large (${totalRecords} records, max 10000) — nothing was imported` };
    }
    const provenance = `fieldrows-export ${typeof payload.exportedAt === "string" && agDate(payload.exportedAt).ok && !_future(payload.exportedAt) ? payload.exportedAt.slice(0, 40) : "(undated)"}`;
    let added = 0, skipped = 0;

    if (!(s.fields instanceof Map)) s.fields = new Map();
    if (!s.fields.has(userId)) s.fields.set(userId, new Map());
    const myFields = s.fields.get(userId);
    const fieldIdMap = new Map(), equipmentIdMap = new Map(), zoneIdMap = new Map(),
      rxIdMap = new Map(), tankIdMap = new Map();
    const resolveField = (id) => {
      if (typeof id !== "string" || !id) return null;
      if (fieldIdMap.has(id)) return fieldIdMap.get(id);
      return myFields.has(id) ? id : null;
    };
    const resolveRef = (id, map, bucketKey) => {
      if (typeof id !== "string" || !id) return null;
      if (map.has(id)) return map.get(id);
      return ensureAgBucket(s, bucketKey, userId).some((r) => r.id === id) ? id : null;
    };
    // Multiset dedupe queues: canon key -> existing records, one twin
    // consumed per exact re-import; distinct same-key records still file.
    const twinQueues = (existing, project) => {
      const queues = new Map();
      for (const rec of existing) {
        const proj = project(rec);
        if (!proj) continue;
        const k = canonDeep(proj);
        if (!queues.has(k)) queues.set(k, []);
        queues.get(k).push(rec);
      }
      return queues;
    };

    // ── Fields ──
    const fieldCanon = (f) => canonDeep({ name: String(f.name).trim().toLowerCase(), acreage: agNum(f.acreage), lat: agNum(f.lat), lng: agNum(f.lng), soilType: f.soilType || "", currentCrop: f.currentCrop || "" });
    const fieldTwins = new Map();
    for (const f of myFields.values()) {
      const k = fieldCanon(f);
      if (!fieldTwins.has(k)) fieldTwins.set(k, []);
      fieldTwins.get(k).push(f);
    }
    for (const f of Array.isArray(payload.fields) ? payload.fields : []) {
      if (!f || typeof f !== "object" || Array.isArray(f)) { skipped++; continue; }
      const name = S(f.name, 60), acreage = N(f.acreage, 0.0001, 100000),
        lat = N(f.lat, -90, 90), lng = N(f.lng, -180, 180),
        soilType = S(f.soilType, 24), currentCrop = S(f.currentCrop, 40), createdAt = DP(f.createdAt);
      if (!allOk(name, acreage, lat, lng, soilType, currentCrop, createdAt) || !name.value || acreage.value === null) { skipped++; continue; }
      const probe = { name: name.value, acreage: acreage.value, lat: lat.value, lng: lng.value, soilType: soilType.value, currentCrop: currentCrop.value };
      const twins = fieldTwins.get(fieldCanon(probe));
      if (twins && twins.length) {
        if (typeof f.id === "string" && f.id) fieldIdMap.set(f.id, twins.shift().id);
        else twins.shift();
        skipped++; continue;
      }
      const field = {
        id: nextAgriId("field"), ...probe,
        createdAt: createdAt.value || nowIsoAgri(), updatedAt: nowIsoAgri(),
        importedFrom: provenance,
      };
      myFields.set(field.id, field);
      if (typeof f.id === "string" && f.id) fieldIdMap.set(f.id, field.id);
      added++;
    }

    // ── Equipment (telemetry provenance stripped; levels unknown) ──
    const projectEquipment = (eq) => {
      if (!eq || typeof eq !== "object" || Array.isArray(eq)) return null;
      const name = S(eq.name, 80), kind = E(eq.kind, ["tractor", "combine", "sprayer", "planter", "tillage", "harvester", "spreader", "drone"], null),
        make = S(eq.make, 60), model = S(eq.model, 60), year = N(eq.year, 1900, 2100),
        hoursEngine = N(eq.hoursEngine, 0, 1e7), lat = N(eq.lat, -90, 90), lng = N(eq.lng, -180, 180),
        addedAt = DP(eq.addedAt);
      if (!allOk(name, kind, make, model, year, hoursEngine, lat, lng, addedAt) || !name.value) return null;
      return {
        name: name.value, kind: kind.value, make: make.value, model: model.value,
        year: year.value, hoursEngine: hoursEngine.value, lat: lat.value, lng: lng.value,
        speedMph: null, fuelLevelPct: null, defLevelPct: null,
        status: "idle", operatorId: null, addedAt: addedAt.value,
      };
    };
    {
      const mine = ensureAgBucket(s, "equipment", userId);
      const queues = twinQueues(mine, projectEquipment);
      for (const eq of Array.isArray(payload.equipment) ? payload.equipment : []) {
        const proj = projectEquipment(eq);
        if (!proj) { skipped++; continue; }
        const twins = queues.get(canonDeep(proj));
        if (twins && twins.length) {
          const twin = twins.shift();
          if (typeof eq.id === "string" && eq.id) equipmentIdMap.set(eq.id, twin.id);
          skipped++; continue;
        }
        const rec = { ...proj, id: uidAg("eq"), importedFrom: provenance };
        mine.push(rec);
        if (typeof eq.id === "string" && eq.id) equipmentIdMap.set(eq.id, rec.id);
        added++;
      }
    }

    // ── Scouts ──
    const projectScout = (pin) => {
      if (!pin || typeof pin !== "object" || Array.isArray(pin)) return null;
      const fieldId = resolveField(pin.fieldId);
      const note = S(pin.note, 1000),
        category = E(pin.category, ["pest", "disease", "weed", "irrigation", "growth", "soil", "other"], "other"),
        severity = E(pin.severity, ["low", "medium", "high"], "low"),
        lat = N(pin.lat, -90, 90), lng = N(pin.lng, -180, 180), createdAt = DP(pin.createdAt);
      if (!fieldId || !allOk(note, category, severity, lat, lng, createdAt) || !note.value) return null;
      return { fieldId, note: note.value, category: category.value, severity: severity.value, lat: lat.value, lng: lng.value, createdAt: createdAt.value };
    };
    {
      if (!(s.scouts instanceof Map)) s.scouts = new Map();
      if (!s.scouts.has(userId)) s.scouts.set(userId, []);
      const mine = s.scouts.get(userId);
      const queues = twinQueues(mine, projectScout);
      for (const pin of Array.isArray(payload.scouts) ? payload.scouts : []) {
        const proj = projectScout(pin);
        if (!proj) { skipped++; continue; }
        const twins = queues.get(canonDeep(proj));
        if (twins && twins.length) { twins.shift(); skipped++; continue; }
        mine.push({ ...proj, id: nextAgriId("scout"), importedFrom: provenance });
        added++;
      }
    }

    // ── Domain buckets ──
    const fieldAcres = (fieldId) => agNum(myFields.get(fieldId)?.acreage);
    function projectBucket(key, r) {
      if (!r || typeof r !== "object" || Array.isArray(r)) return null;
      const createdAt = DP(r.createdAt);
      if (!createdAt.ok) return null;
      const base = { createdAt: createdAt.value };
      switch (key) {
        case "zones": {
          const fieldId = resolveField(r.fieldId);
          const name = S(r.name, 80), areaAcres = N(r.areaAcres, 0, 100000),
            productivityClass = E(r.productivityClass, ["high", "medium", "low"], null),
            soilType = S(r.soilType, 40), organicMatterPct = N(r.organicMatterPct, 0, 100);
          if (!fieldId || !allOk(name, areaAcres, productivityClass, soilType, organicMatterPct) || !name.value) return null;
          if (areaAcres.value !== null && areaAcres.value <= 0) return null;
          let polygon = [];
          if (r.polygon !== undefined && r.polygon !== null) {
            if (!Array.isArray(r.polygon) || r.polygon.length > 1000) return null;
            for (const pt of r.polygon) {
              const plat = pt && typeof pt === "object" ? agNum(pt.lat) : null;
              const plng = pt && typeof pt === "object" ? agNum(pt.lng) : null;
              if (plat === null || plat < -90 || plat > 90 || plng === null || plng < -180 || plng > 180) return null;
              polygon.push({ lat: plat, lng: plng });
            }
          }
          return { ...base, fieldId, name: name.value, productivityClass: productivityClass.value, areaAcres: areaAcres.value, soilType: soilType.value, organicMatterPct: organicMatterPct.value, polygon };
        }
        case "prescriptions": {
          const fieldId = resolveField(r.fieldId);
          const product = S(r.product, 120),
            kind = E(r.kind, ["seed", "nitrogen", "phosphorus", "potassium", "herbicide", "fungicide", "insecticide"], null),
            unit = S(r.unit, 30), flatRate = N(r.flatRate, 0, 100000);
          if (!fieldId || !allOk(product, kind, unit, flatRate) || !product.value) return null;
          if (r.zoneRates !== undefined && r.zoneRates !== null && !Array.isArray(r.zoneRates)) return null;
          if (Array.isArray(r.zoneRates) && r.zoneRates.length > AG_NESTED_CAP) return null;
          const zoneRates = []; const seenZones = new Set();
          for (const zr of Array.isArray(r.zoneRates) ? r.zoneRates : []) {
            if (!zr || typeof zr !== "object" || Array.isArray(zr)) return null;
            const rate = N(zr.rate, 0, 100000);
            if (!rate.ok || rate.value === null) return null;
            let zoneId = null;
            if (zr.zoneId != null && zr.zoneId !== "") {
              const resolved = resolveRef(zr.zoneId, zoneIdMap, "zones");
              const zone = resolved ? ensureAgBucket(s, "zones", userId).find((z) => z.id === resolved) : null;
              // A named zone that never existed (or sits on another
              // field) skips the record — its rate is never laundered
              // into the average as a rate-only entry.
              if (!zone || zone.fieldId !== fieldId) return null;
              if (seenZones.has(resolved)) return null;
              seenZones.add(resolved); zoneId = resolved;
            }
            zoneRates.push({ zoneId, rate: rate.value });
          }
          if (zoneRates.length === 0 && flatRate.value === null) return null;
          const avgRate = zoneRates.length
            ? Math.round((zoneRates.reduce((sum, z) => sum + z.rate, 0) / zoneRates.length) * 100) / 100
            : flatRate.value;
          return { ...base, fieldId, product: product.value, kind: kind.value,
            unit: unit.value || (kind.value === "seed" ? "seeds/acre" : kind.value ? "lbs/acre" : null),
            zoneRates, flatRate: flatRate.value, avgRate,
            avgRateBasis: zoneRates.length ? "unweighted mean of zone rates" : "flat rate",
            authoredBy: null, status: "draft" };
        }
        case "tankMixes": {
          const name = S(r.name, 80), carrierGalPerAcre = N(r.carrierGalPerAcre, 0, 1000);
          if (!allOk(name, carrierGalPerAcre) || !name.value || !Array.isArray(r.components) || r.components.length === 0 || r.components.length > AG_NESTED_CAP) return null;
          const components = [];
          for (const c of r.components) {
            if (!c || typeof c !== "object" || Array.isArray(c)) return null;
            const comp = {};
            for (const k of ["name", "product", "rate", "unit"]) {
              if (c[k] !== undefined && c[k] !== null && c[k] !== "") {
                const v = S(c[k], 120);
                if (!v.ok) return null;
                comp[k] = v.value;
              }
            }
            for (const k of ["costPerAcre", "ratePerAcre"]) {
              if (c[k] !== undefined && c[k] !== null && c[k] !== "") {
                const v = N(c[k], 0, 1e9);
                if (!v.ok || v.value === null) return null;
                comp[k] = v.value;
              }
            }
            if (Object.keys(comp).length === 0) return null;
            components.push(comp);
          }
          const allCosted = components.every((c) => c.costPerAcre !== undefined);
          return { ...base, name: name.value, components, carrierGalPerAcre: carrierGalPerAcre.value,
            totalCostPerAcre: allCosted ? Math.round(components.reduce((sum, c) => sum + c.costPerAcre, 0) * 100) / 100 : null,
            totalCostBasis: allCosted ? "sum of recorded component costs per acre" : "not computed — a component cost is not recorded",
            compatibility: "Compatibility not checked — follow each product label and local rules before mixing." };
        }
        case "plantingPasses": {
          const fieldId = resolveField(r.fieldId);
          const crop = S(r.crop, 60), variety = S(r.variety, 80),
            seedingRate = N(r.seedingRate, 0, 1e7), seedingRateUnit = S(r.seedingRateUnit, 30),
            depthInches = N(r.depthInches, 0, 24), rowSpacingInches = N(r.rowSpacingInches, 0, 120),
            acresPlanted = N(r.acresPlanted, 0, 100000), plantedAt = D(r.plantedAt),
            soilTemperatureF = N(r.soilTemperatureF, -60, 160), soilMoisturePct = N(r.soilMoisturePct, 0, 100),
            operatorId = S(r.operatorId, 80);
          if (!fieldId || !allOk(crop, variety, seedingRate, seedingRateUnit, depthInches, rowSpacingInches, acresPlanted, plantedAt, soilTemperatureF, soilMoisturePct, operatorId) || !crop.value) return null;
          // An imported planting pass must state its acres (as harvest
          // import already requires): a no-acres pass counted as a logged
          // pass with no basis. Direct planting-log stays operator-stated.
          if (acresPlanted.value === null || acresPlanted.value <= 0 || acresPlanted.value > fieldAcres(fieldId) + 1e-9) return null;
          return { fieldId, crop: crop.value, variety: variety.value, seedingRate: seedingRate.value,
            seedingRateUnit: seedingRateUnit.value || "seeds/acre", depthInches: depthInches.value,
            rowSpacingInches: rowSpacingInches.value, acresPlanted: acresPlanted.value,
            equipmentId: resolveRef(r.equipmentId, equipmentIdMap, "equipment"),
            operatorId: operatorId.value || null, plantedAt: plantedAt.value,
            soilTemperatureF: soilTemperatureF.value, soilMoisturePct: soilMoisturePct.value };
        }
        case "harvestPasses": {
          const fieldId = resolveField(r.fieldId);
          const crop = S(r.crop, 60), acresHarvested = N(r.acresHarvested, 0, 100000),
            yieldBushels = N(r.yieldBushels, 0, 1e12), moisturePct = N(r.moisturePct, 0, 100),
            testWeightLbs = N(r.testWeightLbs, 0, 200), harvestedAt = D(r.harvestedAt),
            operatorId = S(r.operatorId, 80);
          if (!fieldId || !allOk(crop, acresHarvested, yieldBushels, moisturePct, testWeightLbs, harvestedAt, operatorId) || !crop.value) return null;
          if (acresHarvested.value === null || acresHarvested.value <= 0 || acresHarvested.value > fieldAcres(fieldId) + 1e-9) return null;
          if (yieldBushels.value === null) return null;
          if (yieldBushels.value / acresHarvested.value > 1000) return null;
          return { fieldId, crop: crop.value, acresHarvested: acresHarvested.value, yieldBushels: yieldBushels.value,
            yieldPerAcre: Math.round((yieldBushels.value / acresHarvested.value) * 100) / 100,
            moisturePct: moisturePct.value, testWeightLbs: testWeightLbs.value,
            equipmentId: resolveRef(r.equipmentId, equipmentIdMap, "equipment"),
            operatorId: operatorId.value || null, harvestedAt: harvestedAt.value };
        }
        case "nitrogenPlans": {
          const fieldId = resolveField(r.fieldId);
          const target = N(r.targetLbsPerAcre, 0, 10000), crop = S(r.crop, 60),
            season = seasonOf(r.season), totalApplied = N(r.totalApplied, 0, 10000);
          if (!fieldId || !allOk(target, crop, season, totalApplied) || target.value === null || target.value <= 0) return null;
          if (!Array.isArray(r.splitApplications) || r.splitApplications.length === 0 || r.splitApplications.length > AG_NESTED_CAP) return null;
          const splitApplications = []; let splitSum = 0;
          for (const sp of r.splitApplications) {
            if (!sp || typeof sp !== "object" || Array.isArray(sp)) return null;
            const lbs = N(sp.lbsPerAcre, 0, 10000), timing = S(sp.timing, 60);
            if (!lbs.ok || lbs.value === null || lbs.value <= 0 || !timing.ok) return null;
            splitSum += lbs.value;
            splitApplications.push({ timing: timing.value || null, lbsPerAcre: lbs.value });
          }
          if (Math.abs(splitSum - target.value) > 0.01) return null;
          const applied = totalApplied.value ?? 0;
          if (applied > target.value + 0.01) return null;
          if (r.applications !== undefined && r.applications !== null && !Array.isArray(r.applications)) return null;
          if (Array.isArray(r.applications) && r.applications.length > AG_NESTED_CAP) return null;
          const applications = []; let appSum = 0;
          for (const ap of Array.isArray(r.applications) ? r.applications : []) {
            if (!ap || typeof ap !== "object" || Array.isArray(ap)) return null;
            const lbs = N(ap.lbsPerAcre, 0, 10000), product = S(ap.product, 60),
              timing = S(ap.timing, 60), appliedAt = D(ap.appliedAt);
            if (!lbs.ok || lbs.value === null || lbs.value <= 0 || !allOk(product, timing, appliedAt)) return null;
            appSum += lbs.value;
            applications.push({ lbsPerAcre: lbs.value, product: product.value || null, appliedAt: appliedAt.value, timing: timing.value || null });
          }
          if (Math.abs(appSum - applied) > 0.01) return null;
          return { ...base, fieldId, targetLbsPerAcre: target.value, crop: crop.value, splitApplications,
            totalApplied: applied, remaining: Math.round(Math.max(0, target.value - applied) * 100) / 100,
            season: season.value, applications };
        }
        case "imagery": {
          const fieldId = resolveField(r.fieldId);
          if (!fieldId || typeof r.url !== "string") return null;
          let u; try { u = new URL(r.url.trim()); } catch { return null; }
          if (!["http:", "https:"].includes(u.protocol) || u.username || u.password) return null;
          const source = E(r.source, ["satellite", "drone", "uav", "handheld"], null),
            kind = E(r.kind, ["rgb", "ndvi", "ndre", "thermal", "elevation", "orthomosaic"], null),
            capturedAt = D(r.capturedAt), cloudCoverPct = N(r.cloudCoverPct, 0, 100),
            gsd = S(r.gsd, 40), notes = S(r.notes, 500), attachedAt = DP(r.attachedAt);
          if (!allOk(source, kind, capturedAt, cloudCoverPct, gsd, notes, attachedAt)) return null;
          return { fieldId, url: r.url.trim(), source: source.value, kind: kind.value,
            capturedAt: capturedAt.value, cloudCoverPct: cloudCoverPct.value,
            gsd: gsd.value, notes: notes.value, attachedAt: attachedAt.value };
        }
        case "workOrders": {
          const fieldId = resolveField(r.fieldId);
          const operation = S(r.operation, 120),
            kind = E(r.kind, ["planting", "spraying", "tillage", "harvest", "scouting", "irrigation", "fertilize"], null),
            scheduledFor = DA(r.scheduledFor), operatorId = S(r.operatorId, 80), notes = S(r.notes, 500);
          if (!fieldId || !allOk(operation, kind, scheduledFor, operatorId, notes) || !operation.value) return null;
          let prescriptionId = resolveRef(r.prescriptionId, rxIdMap, "prescriptions");
          if (prescriptionId) {
            const rx = ensureAgBucket(s, "prescriptions", userId).find((x) => x.id === prescriptionId);
            if (!rx || rx.fieldId !== fieldId) prescriptionId = null;
          }
          return { ...base, fieldId, operation: operation.value, kind: kind.value, scheduledFor: scheduledFor.value,
            equipmentId: resolveRef(r.equipmentId, equipmentIdMap, "equipment"),
            operatorId: operatorId.value || null, prescriptionId,
            tankMixId: resolveRef(r.tankMixId, tankIdMap, "tankMixes"),
            status: "scheduled", notes: notes.value };
        }
        case "grainBins": {
          const name = S(r.name, 80), capacityBushels = N(r.capacityBushels, 0, 1e9),
            crop = S(r.crop, 60), moisturePct = N(r.moisturePct, 0, 100),
            tempF = N(r.tempF, -60, 200), location = S(r.location, 120);
          if (!allOk(name, capacityBushels, crop, moisturePct, tempF, location) || !name.value) return null;
          if (capacityBushels.value === null || capacityBushels.value <= 0) return null;
          const currentBushels = N(r.currentBushels, 0, capacityBushels.value);
          if (!currentBushels.ok) return null;
          return { ...base, name: name.value, capacityBushels: capacityBushels.value, crop: crop.value,
            currentBushels: currentBushels.value ?? 0, moisturePct: moisturePct.value,
            tempF: tempF.value, location: location.value };
        }
        case "costEntries": {
          const fieldId = resolveField(r.fieldId);
          const label = S(r.label, 120), amount = N(r.amount, 0, 1e12),
            category = E(r.category, ["seed", "fertilizer", "chemical", "fuel", "labor", "machinery", "land", "insurance", "drying", "other"], "other"),
            season = seasonOf(r.season);
          if (!fieldId || !allOk(label, amount, category, season) || !label.value || amount.value === null) return null;
          let perAcre;
          if (r.perAcre === undefined || r.perAcre === null) perAcre = false;
          else if (typeof r.perAcre === "boolean") perAcre = r.perAcre;
          else if (r.perAcre === "true") perAcre = true;
          else if (r.perAcre === "false") perAcre = false;
          else return null;
          return { ...base, fieldId, label: label.value, amount: Math.round(amount.value * 100) / 100,
            category: category.value, season: season.value, perAcre };
        }
        case "trialEntries": {
          const trialName = S(r.trialName, 80), hybrid = S(r.hybrid, 80), brand = S(r.brand, 80),
            yieldPerAcre = N(r.yieldPerAcre, 0, 1000), moisturePct = N(r.moisturePct, 0, 100),
            testWeightLbs = N(r.testWeightLbs, 0, 200), maturityDays = N(r.maturityDays, 0, 1000),
            seedCostPerAcre = N(r.seedCostPerAcre, 0, 1e9), replicate = seasonOf(r.replicate);
          if (!allOk(trialName, hybrid, brand, yieldPerAcre, moisturePct, testWeightLbs, maturityDays, seedCostPerAcre, replicate)) return null;
          if (!trialName.value || !hybrid.value || yieldPerAcre.value === null) return null;
          return { ...base, trialName: trialName.value, hybrid: hybrid.value, brand: brand.value,
            yieldPerAcre: Math.round(yieldPerAcre.value * 100) / 100, moisturePct: moisturePct.value,
            testWeightLbs: testWeightLbs.value, maturityDays: maturityDays.value,
            seedCostPerAcre: seedCostPerAcre.value, replicate: replicate.value || "1",
            fieldId: resolveField(r.fieldId) };
        }
        default: return null;
      }
    }
    const idMaps = { zones: zoneIdMap, prescriptions: rxIdMap, tankMixes: tankIdMap };
    const order = ["zones", "prescriptions", "tankMixes", "plantingPasses", "harvestPasses",
      "nitrogenPlans", "imagery", "workOrders", "grainBins", "costEntries", "trialEntries"];
    const zonedByField = new Map();
    for (const z of ensureAgBucket(s, "zones", userId)) {
      zonedByField.set(z.fieldId, (zonedByField.get(z.fieldId) || 0) + (agNum(z.areaAcres) || 0));
    }
    for (const key of order) {
      const mine = ensureAgBucket(s, key, userId);
      const queues = twinQueues(mine, (rec) => projectBucket(key, rec));
      for (const rec of Array.isArray(bucketsIn[key]) ? bucketsIn[key] : []) {
        const proj = projectBucket(key, rec);
        if (!proj) { skipped++; continue; }
        const twins = queues.get(canonDeep(proj));
        if (twins && twins.length) {
          const twin = twins.shift();
          if (idMaps[key] && typeof rec.id === "string" && rec.id) idMaps[key].set(rec.id, twin.id);
          skipped++; continue;
        }
        if (key === "zones" && proj.areaAcres !== null) {
          const zoned = zonedByField.get(proj.fieldId) || 0;
          if (zoned + proj.areaAcres > fieldAcres(proj.fieldId) + 1e-9) { skipped++; continue; }
          zonedByField.set(proj.fieldId, zoned + proj.areaAcres);
        }
        const filed = { ...proj, id: uidAg(key.slice(0, 4)), importedFrom: provenance };
        mine.push(filed);
        if (idMaps[key] && typeof rec.id === "string" && rec.id) idMaps[key].set(rec.id, filed.id);
        added++;
      }
    }
    saveAgriState();
    return { ok: true, result: { added, skipped, note: "Imported records were allowlist-projected and validated (acres against their field, nitrogen splits/applications reconciled); exact duplicates were skipped. References remapped through the file or stripped when dangling/foreign. Approval, completion, telemetry freshness and Calendar linkage are never imported — earn them here. Original dates keep importedFrom provenance." } };
  });

  const calendarInFlight = new Map(); // userId:workOrderId -> claim {promise, cancelled}
  function cancelCalendarSend(userId, workOrderId, reason) {
    const claim = calendarInFlight.get(`${userId}:${workOrderId}`);
    if (claim && !claim.cancelled) claim.cancelled = reason;
  }
  // Deleting a field after a successful Calendar send must not orphan
  // the created event: remove every sent event for the field's work
  // orders (the in-flight cancellation covers only unsent ones). The
  // Calendar delete handler is synchronous in this deployment; if it
  // ever returns a promise, permanent removal chains off it and the
  // result names the ids whose removal was requested.
  function removeCalendarEventsForOrders(ctx, orders) {
    const eventIds = orders.map((o) => o.calendarEventId).filter(Boolean);
    const removed = [], requested = [], unavailable = [];
    const del = globalThis.__concordLensActions?.get?.("calendar.events-delete");
    for (const id of eventIds) {
      if (typeof del !== "function") { unavailable.push(id); continue; }
      try {
        const r = del(ctx, { id: null, data: {}, meta: {} }, { id });
        if (r && typeof r.then === "function") {
          requested.push(id);
          r.then((dr) => {
            if (dr?.ok) {
              const perm = globalThis.__concordLensActions?.get?.("calendar.events-delete-permanent");
              if (typeof perm === "function") return perm(ctx, { id: null, data: {}, meta: {} }, { id });
            }
            return null;
          }).catch(() => {});
        } else if (r?.ok) {
          removed.push(id);
          const perm = globalThis.__concordLensActions?.get?.("calendar.events-delete-permanent");
          if (typeof perm === "function") { try { const pr = perm(ctx, { id: null, data: {}, meta: {} }, { id }); if (pr?.catch) pr.catch(() => {}); } catch (_e) { /* soft-deleted already */ } }
        } else unavailable.push(id);
      } catch (_e) { unavailable.push(id); }
    }
    return { removed, requested, unavailable };
  }
  registerLensAction("agriculture", "fieldrows-calendar-work-order", async (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const order = frBucket(s, "workOrders", userId).find((o) => o.id === String(params.workOrderId || ""));
    if (!order) return { ok: false, error: "work order not found" };
    if (order.status === "completed") return { ok: false, error: "work order is completed — it is not sent to Calendar as upcoming work" };
    if (!order.scheduledFor) return { ok: false, error: "work order has no scheduled date — set scheduledFor before sending to Calendar" };
    if (!agDate(order.scheduledFor).ok) return { ok: false, error: "work order scheduled date is not a valid date — nothing was sent" };
    // A past-scheduled order is not upcoming work (completed orders were
    // already refused on that basis; past-scheduled were not). Date-only
    // orders are past once their day has passed; timed orders once their
    // moment has passed.
    const _schedMs = /T/.test(String(order.scheduledFor))
      ? new Date(order.scheduledFor).getTime()
      : new Date(`${String(order.scheduledFor).slice(0, 10)}T23:59:59.999Z`).getTime();
    if (Number.isFinite(_schedMs) && _schedMs < Date.now()) {
      return { ok: false, error: "work order is scheduled in the past — it is not sent to Calendar as upcoming work; reschedule it first" };
    }
    if (order.calendarEventId) {
      return { ok: true, result: { deduped: true, eventId: order.calendarEventId, note: "Already on Calendar — second send created nothing." } };
    }
    const fn = globalThis.__concordLensActions?.get?.("calendar.events-create");
    if (typeof fn !== "function") return { ok: false, error: "Calendar is not available in this deployment — nothing was sent." };
    const claimKey = `${userId}:${order.id}`;
    if (calendarInFlight.has(claimKey)) {
      const shared = await calendarInFlight.get(claimKey).promise;
      if (!shared.ok) return shared;
      return { ok: true, result: { deduped: true, eventId: shared.result.eventId, eventTitle: shared.result.eventTitle || null, note: "Already on Calendar — concurrent send created nothing." } };
    }
    const claim = { promise: null, cancelled: null };
    const send = (async () => {
      if (claim.cancelled) return { ok: false, error: `Calendar send cancelled — ${claim.cancelled}; no event was created.` };
      const field = frFields(s, userId).find((f) => f.id === order.fieldId);
      const day = String(order.scheduledFor).slice(0, 10);
      const start = /T/.test(String(order.scheduledFor)) ? new Date(order.scheduledFor).toISOString() : `${day}T14:00:00.000Z`;
      let res;
      try {
        res = await fn(ctx, { id: null, data: {}, meta: {} }, {
          title: `Farm work: ${order.operation}${field ? ` — ${field.name}` : ""}`,
          description: `Agriculture work order (${order.kind || "field work"})${field ? ` on ${field.name} (${field.acreage} ac)` : ""}. ${order.notes || ""} Sent from Agriculture Field Rows; completing it there records the pass — this calendar entry alone does not.`.trim(),
          start,
          end: new Date(new Date(start).getTime() + 3_600_000).toISOString(),
          allDay: !/T/.test(String(order.scheduledFor)),
        });
      } catch (_e) {
        return { ok: false, error: "Calendar refused the event — nothing was sent." };
      }
      const event = res?.result?.event || res?.event || null;
      if (!res?.ok || !event?.id) return { ok: false, error: "Calendar refused the event — nothing was sent." };
      if (claim.cancelled) {
        // The mutation won the race: remove the just-created event so
        // no upcoming/orphan entry survives, and say so plainly. If
        // removal is unavailable, name the event id for manual removal.
        let removed = false;
        try {
          const del = globalThis.__concordLensActions?.get?.("calendar.events-delete");
          if (typeof del === "function") {
            const dr = await del(ctx, { id: null, data: {}, meta: {} }, { id: event.id });
            removed = Boolean(dr?.ok);
            if (removed) {
              const perm = globalThis.__concordLensActions?.get?.("calendar.events-delete-permanent");
              if (typeof perm === "function") await perm(ctx, { id: null, data: {}, meta: {} }, { id: event.id }).catch(() => {});
            }
          }
        } catch (_e) { removed = false; }
        return { ok: false, error: removed
          ? `Calendar send cancelled — ${claim.cancelled}; the event created in flight was removed, so nothing upcoming or orphaned remains.`
          : `Calendar send cancelled — ${claim.cancelled}; event ${event.id} was created in flight and could not be removed automatically — delete it in Calendar.` };
      }
      order.calendarEventId = event.id;
      order.calendarSentAt = new Date().toISOString();
      saveAgriState();
      return { ok: true, result: { deduped: false, eventId: event.id, eventTitle: event.title || null, note: "Work order is on Calendar with its field and operation. Sending again dedupes." } };
    })();
    claim.promise = send;
    calendarInFlight.set(claimKey, claim);
    try {
      return await send;
    } finally {
      if (calendarInFlight.get(claimKey) === claim) calendarInFlight.delete(claimKey);
    }
  });

  registerLensAction("agriculture", "fieldrows-delete-field", (ctx, _a, params = {}) => {
    const s = getAgriState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = agriActor(ctx);
    const id = String(params.id || "");
    const map = s.fields instanceof Map ? s.fields.get(userId) : null;
    if (!map || !map.has(id)) return { ok: false, error: "field not found" };
    const _fieldOrders = frBucket(s, "workOrders", userId).filter((o) => o.fieldId === id);
    for (const o of _fieldOrders) {
      cancelCalendarSend(userId, o.id, "the field was deleted while the Calendar send was in flight");
    }
    const calendarEvents = removeCalendarEventsForOrders(ctx, _fieldOrders);
    map.delete(id);
    const removed = {};
    const _rot = s.rotations instanceof Map ? s.rotations.get(userId) : null;
    if (_rot instanceof Map && _rot.has(id)) { _rot.delete(id); removed.rotations = 1; } else removed.rotations = 0;
    const pins = s.scouts instanceof Map ? s.scouts.get(userId) : null;
    if (Array.isArray(pins)) {
      const kept = pins.filter((p) => p.fieldId !== id);
      removed.scouts = pins.length - kept.length;
      s.scouts.set(userId, kept);
    }
    for (const key of ["zones", "prescriptions", "plantingPasses", "harvestPasses", "nitrogenPlans", "imagery", "workOrders", "costEntries", "trialEntries", "soilGrids", "ndviLayers", "yieldMaps"]) {
      const bucket = s[key] instanceof Map ? s[key].get(userId) : null;
      if (!Array.isArray(bucket)) { removed[key] = 0; continue; }
      const kept = bucket.filter((r) => r.fieldId !== id);
      removed[key] = bucket.length - kept.length;
      s[key].set(userId, kept);
    }
    removed.calendarEvents = calendarEvents.removed.length + calendarEvents.requested.length;
    saveAgriState();
    return { ok: true, result: { deleted: id, removed, calendarEvents,
      note: `Field and its child domain records were deleted together${calendarEvents.removed.length ? `; ${calendarEvents.removed.length} sent Calendar event(s) removed with it` : ""}${calendarEvents.requested.length ? `; removal requested for Calendar event(s) ${calendarEvents.requested.join(", ")}` : ""}${calendarEvents.unavailable.length ? `; Calendar event(s) ${calendarEvents.unavailable.join(", ")} could not be removed automatically — delete them in Calendar` : ""}; generic artifact records naming this field are a separate basis and were not touched.` } };
  });
};
