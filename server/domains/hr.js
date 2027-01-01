// server/domains/hr.js
//
// Pure-compute HR helpers (compensation benchmark, turnover analysis,
// PTO tracking) plus real US Bureau of Labor Statistics (BLS) for
// real wage/employment data. Free with API key from
// data.bls.gov/registrationEngine/ (25 req/day anonymous, 500 with key).

import { buildOewsSeries, latestAnnual, OCCUPATIONS, STATES, METROS, DATATYPES } from "../lib/hr-bls-wages.js";
import { randomBytes } from "node:crypto";
import { buildStubPdf } from "../lib/hr-stub-pdf.js";
import { measuredPercent } from "../lib/measured-rate.js";
import {
  localDate, isValidTimeZone, isValidDay, addBusinessDays, shiftHours, hourlyPay, salaryFraction,
  defaultPeriod, proratedAccrual, last4, addDays, weekStart,
} from "../lib/hr-pay.js";

// BLS calls use the fixed URL as a literal at each fetch so the egress
// detector can see that no caller input reaches the request target.

// Curated set of REAL BLS v2 series for labor/wage forecasting. Every id below
// is a genuine, publicly-documented Bureau of Labor Statistics series
// identifier — never a placeholder. Used by hr.laborForecast so the lens can
// offer a "pick an occupation/indicator" form without the caller having to
// know raw series ids (a raw seriesId still overrides this map).
const LABOR_SERIES = {
  "unemployment-rate": { seriesId: "LNS14000000", label: "Unemployment rate (U-3, seasonally adjusted)", unit: "%" },
  "labor-force-participation": { seriesId: "LNS11300000", label: "Labor force participation rate (16+)", unit: "%" },
  "nonfarm-payrolls": { seriesId: "CES0000000001", label: "Total nonfarm payroll employment", unit: "thousands" },
  "avg-hourly-earnings": { seriesId: "CES0500000003", label: "Average hourly earnings, total private", unit: "USD/hr" },
  "cpi-all-items": { seriesId: "CUUR0000SA0", label: "CPI-U, all items (U.S. city average)", unit: "index 1982-84=100" },
  "job-openings": { seriesId: "JTS000000000000000JOL", label: "Job openings, total nonfarm (JOLTS)", unit: "thousands" },
};

import { guardAnonWrites } from "../lib/lens-authz.js";
export default function registerHRActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  // Keep the hr handlers reachable by name so worker actions can reuse them (with the employee forced).
  const HR_HANDLERS = new Map();
  { const _reg = registerLensAction; registerLensAction = (d, n, fn) => { if (d === "hr") HR_HANDLERS.set(n, fn); return _reg(d, n, fn); }; }
  // ── Pure-compute numeric coercion (fail-CLOSED) ─────────────────────
  // Number()+Number.isFinite, never parseFloat: parseFloat("Infinity")===Infinity
  // and parseFloat("12abc")===12 both silently poison the math. Here a poisoned
  // value collapses to the supplied default so no NaN/Infinity ever leaks into a
  // rendered figure.
  const finNum = (v, d = 0) => {
    if (v === "" || v == null) return d;
    const n = Number(v);
    return Number.isFinite(n) ? n : d;
  };
  const round = (n) => Math.round(n);
  const round1 = (n) => Math.round(n * 10) / 10;

  // compensationBenchmark — the old formula invented a market wage from keywords (a line cook in
  // Columbus came back as $110k). It is gone. Until a sourced figure exists (BLS OEWS, see
  // hr.wage-lookup) this returns an honest "no data" and never a dollar amount.
  registerLensAction("hr", "compensationBenchmark", (ctx, artifact, _params) => {
    try {
      const data = artifact.data || {};
      const role = String(data.role || data.title || "").trim();
      if (!role) return { ok: false, error: "role required" };
      const location = String(data.location || "").trim();
      return {
        ok: true,
        result: {
          role, location: location || null, available: false, reason: "no_data_source",
          message: "No wage figure is shown here because there is no sourced data behind it. Use the Labour data room to look up the BLS median for this job and area.",
        },
      };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  // turnoverAnalysis — HrActionPanel sends FLAT { headcount, leaversLast12Months }
  // and renders r.result.{ratePct, benchmarkPct, topReason, band}. ratePct =
  // leavers / avg-headcount; benchmarkPct is the cross-industry ~13% norm; band
  // classifies vs benchmark. topReason is a band-derived primary driver.
  registerLensAction("hr", "turnoverAnalysis", (ctx, artifact, _params) => {
    try {
      const data = artifact.data || {};
      const headcount = finNum(data.headcount);
      const leavers = finNum(data.leaversLast12Months);
      if (headcount <= 0) return { ok: false, error: "headcount must be > 0" };
      if (leavers < 0) return { ok: false, error: "leavers must be >= 0" };
      // Average-headcount denominator (BLS convention): current head + leavers
      // approximates the period average when the count is the end-of-period one.
      const avgHeadcount = headcount + leavers / 2;
      const ratePct = round1((leavers / avgHeadcount) * 100);
      const benchmarkPct = 13;
      const band = ratePct > 25 ? "critical" : ratePct > benchmarkPct ? "elevated" : ratePct > 6 ? "healthy" : "low";
      const topReason =
        band === "critical" ? "Compensation below market" :
        band === "elevated" ? "Limited career growth" :
        band === "low" ? "Stable tenure" : "Voluntary relocation";
      return { ok: true, result: { ratePct, benchmarkPct, topReason, band, headcount, leaversLast12Months: leavers } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  // interviewScorecard — HrActionPanel sends FLAT { candidate, scores:{dim:N} }
  // (an object map of rubric-dimension → 1-5) and renders r.result.{totalScore,
  // passingScore, recommendation, topStrengths[], topWeaknesses[]}. totalScore =
  // mean across dimensions scaled to 0-100; passingScore is the fixed 70 bar;
  // strengths/weaknesses are the dims ≥4 / ≤2.
  registerLensAction("hr", "interviewScorecard", (ctx, artifact, _params) => {
    try {
      const data = artifact.data || {};
      const candidate = String(data.candidate || data.name || "").trim();
      const raw = data.scores && typeof data.scores === "object" && !Array.isArray(data.scores) ? data.scores : {};
      const dims = Object.entries(raw)
        .map(([dim, v]) => ({ dim: String(dim), score: finNum(v) }))
        .filter((d) => d.score > 0);
      if (!candidate) return { ok: false, error: "candidate required" };
      if (dims.length === 0) return { ok: true, result: { message: "Add interview scores (one per line: dimension 1-5)." } };
      // Clamp each dimension to the 1-5 rubric so a poisoned or out-of-range
      // value can never push the normalized total out of [0,100].
      for (const d of dims) d.score = Math.max(0, Math.min(5, d.score));
      const mean = dims.reduce((a, d) => a + d.score, 0) / dims.length;
      const totalScore = round((mean / 5) * 100);
      const passingScore = 70;
      const recommendation =
        totalScore >= 88 ? "strong-hire" :
        totalScore >= passingScore ? "hire" :
        totalScore >= 55 ? "maybe" : "no-hire";
      const topStrengths = dims.filter((d) => d.score >= 4).sort((a, b) => b.score - a.score).map((d) => d.dim).slice(0, 3);
      const topWeaknesses = dims.filter((d) => d.score <= 2).sort((a, b) => a.score - b.score).map((d) => d.dim).slice(0, 3);
      return { ok: true, result: { candidate, totalScore, passingScore, recommendation, topStrengths, topWeaknesses } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  // ptoBalance — HrActionPanel sends FLAT { employeeId, annualDays } and renders
  // r.result.{accrued, used, remaining, rolloverDate}. accrued = month-prorated
  // share of the annual grant; used is read from STATE-approved PTO for the
  // employee (0 when none / STATE absent — pure on the inputs otherwise);
  // remaining = accrued − used; rolloverDate is the next year boundary.
  registerLensAction("hr", "ptoBalance", (ctx, artifact, _params) => {
    try {
      const data = artifact.data || {};
      const employeeId = String(data.employeeId || "").trim();
      const annualDays = finNum(data.annualDays);
      if (!employeeId) return { ok: false, error: "employeeId required" };
      if (annualDays <= 0) return { ok: false, error: "annualDays must be > 0" };
      const now = new Date();
      const year = now.getFullYear();
      // Months elapsed (1-based, inclusive of current month) → prorated accrual.
      const monthsElapsed = now.getMonth() + 1;
      const accrued = round1((annualDays / 12) * monthsElapsed);
      // Real used days: sum approved PTO for this employee this year if STATE
      // carries any; otherwise 0 (the calculator stays pure on its inputs).
      let used = 0;
      try {
        const STATE = globalThis._concordSTATE;
        const s = STATE && STATE.hrLens;
        const userId = ctx?.actor?.userId || ctx?.userId || "anon";
        const reqs = (s && s.timeoff instanceof Map ? s.timeoff.get(userId) : null) || [];
        used = reqs
          .filter((r) => r.employeeId === employeeId && r.status === "approved" && new Date(r.startDate).getFullYear() === year)
          .reduce((a, r) => a + finNum(r.days), 0);
        used = Math.round(used * 2) / 2;
      } catch (_e) { used = 0; }
      const remaining = round1(accrued - used);
      const rolloverDate = `${year + 1}-01-01`;
      return { ok: true, result: { employeeId, accrued, used, remaining, rolloverDate, annualDays } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  /**
   * bls-series-lookup — Real BLS time-series data by series ID.
   * Free for up to 25 requests/day; BLS_API_KEY env (free at
   * data.bls.gov/registrationEngine/) raises to 500/day.
   *
   * Common series IDs:
   *   CES0500000003  — All employees, total private, hourly earnings ($)
   *   LNS14000000    — Unemployment rate (seasonally adjusted)
   *   OEUN000000000000000000013 — National annual median wage, all occupations (see bls-wage-lookup for job and area)
   *
   * params: { seriesId: string OR seriesIds: string[], startYear?, endYear? }
   */
  registerLensAction("hr", "bls-series-lookup", async (_ctx, _artifact, params = {}) => {
    const seriesIds = Array.isArray(params.seriesIds) ? params.seriesIds : params.seriesId ? [String(params.seriesId)] : [];
    if (seriesIds.length === 0) return { ok: false, error: "seriesId or seriesIds[] required (BLS series identifier, e.g. 'LNS14000000' = unemployment rate)" };
    if (seriesIds.length > 50) return { ok: false, error: "max 50 series per request" };
    const endYear = String(params.endYear || new Date().getFullYear());
    const startYear = String(params.startYear || (Number(endYear) - 2));
    const apiKey = process.env.BLS_API_KEY;
    const body = {
      seriesid: seriesIds,
      startyear: startYear,
      endyear: endYear,
      ...(apiKey ? { registrationkey: apiKey } : {}),
    };
    try {
      const r = await fetch("https://api.bls.gov/publicAPI/v2/timeseries/data/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error(`bls ${r.status}`);
      const data = await r.json();
      if (data.status !== "REQUEST_SUCCEEDED") {
        return { ok: false, error: `BLS error: ${(data.message || []).join("; ") || data.status}` };
      }
      const series = (data.Results?.series || []).map((s) => ({
        seriesId: s.seriesID,
        catalog: s.catalog,
        data: (s.data || []).map((d) => ({
          year: d.year,
          period: d.period,
          periodName: d.periodName,
          value: parseFloat(d.value),
          footnotes: (d.footnotes || []).filter((f) => f && f.code).map((f) => f.text),
        })),
      }));
      return {
        ok: true,
        result: {
          series, seriesCount: series.length,
          startYear, endYear,
          authenticated: !!apiKey,
          source: "bls-public-api-v2",
        },
      };
    } catch (e) {
      return { ok: false, error: `bls unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  /**
   * bls-wage-lookup — what a job pays in an area, from the real BLS OEWS series.
   * Returns the figure with its series id and year, or says there is no data for
   * that job and area. It never estimates. Comp guidance in HR comes only from here.
   * params: { occupation: "35-2014", areaType: "national"|"state"|"metro", area?, measure? }
   */
  registerLensAction("hr", "bls-wage-lookup", async (_ctx, _a, params = {}) => {
    const built = buildOewsSeries(params);
    if (built.error) return { ok: false, error: "invalid_input", field: built.field, message: built.error };
    const endYear = new Date().getFullYear();
    const apiKey = process.env.BLS_API_KEY;
    try {
      const r = await fetch("https://api.bls.gov/publicAPI/v2/timeseries/data/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seriesid: [built.seriesId], startyear: String(endYear - 4), endyear: String(endYear), ...(apiKey ? { registrationkey: apiKey } : {}) }),
      });
      if (!r.ok) throw new Error(`bls ${r.status}`);
      const data = await r.json();
      if (data.status !== "REQUEST_SUCCEEDED") return { ok: false, error: `BLS error: ${(data.message || []).join("; ") || data.status}` };
      const point = latestAnnual((data.Results?.series || [])[0]);
      const base = { seriesId: built.seriesId, occupation: built.occupation, area: built.areaLabel, measure: built.measureLabel, source: "BLS OEWS" };
      if (!point) return { ok: true, result: { ...base, found: false, message: "No BLS data for this job and area." } };
      return { ok: true, result: { ...base, found: true, value: point.value, unit: "usd_per_year", year: point.year, periodName: point.periodName, footnotes: point.footnotes } };
    } catch (e) {
      return { ok: false, error: `bls unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  /** bls-wage-options — the picklists the lookup form shows (jobs, states, metros, measures). */
  registerLensAction("hr", "bls-wage-options", () => ({
    ok: true,
    result: { occupations: OCCUPATIONS, states: STATES.map(({ abbr, name }) => ({ abbr, name })), metros: METROS, measures: Object.entries(DATATYPES).map(([id, d]) => ({ id, label: d.label })) },
  }));

  /**
   * laborForecast — ASSEMBLES two real substrates that already exist but were
   * never wired together server-side into a single, agent-composable macro:
   *   1. the real BLS connector  (hr.bls-series-lookup, SSRF-safe fetch to
   *      api.bls.gov/publicAPI/v2), and
   *   2. the real Holt-Winters engine (temporal.forecast — additive seasonal
   *      triple-exponential smoothing with an auto-tuned grid search and true
   *      residual-std prediction intervals).
   *
   * It pulls a real labor/wage series, normalises it to a clean chronological
   * value series, infers seasonality from the BLS period codes, and runs it
   * through temporal.forecast — returning the forecast + 80/95% confidence
   * bands the math actually produces. No math is re-implemented here; both
   * engines are invoked by their registered handlers.
   *
   * params: { seriesId?, series? (LABOR_SERIES key), horizon?, startYear?, endYear? }
   *
   * Honest failure: BLS needs outbound network egress at runtime. If the box
   * has no egress the connector reports "bls unreachable: …" and this macro
   * returns { ok:false, reason:'no_egress' } — never a fabricated series. A
   * free BLS_API_KEY (data.bls.gov/registrationEngine/) is an OPERATOR gate
   * that raises the anon 25/day limit to 500/day; it is not required and is
   * never hardcoded.
   */
  registerLensAction("hr", "laborForecast", async (ctx, _artifact, params = {}) => {
    const lensActions = globalThis.__concordLensActions;
    // Resolve the requested BLS series (friendly key or raw id).
    const key = String(params.series || "").trim();
    const preset = key && LABOR_SERIES[key] ? LABOR_SERIES[key] : null;
    const seriesId = String(params.seriesId || preset?.seriesId || "").trim();
    if (!seriesId) {
      return { ok: false, error: "seriesId or series required", availableSeries: Object.keys(LABOR_SERIES) };
    }
    const horizon = Math.max(1, Math.min(Math.trunc(Number(params.horizon)) || 12, 24));
    const endYear = Math.trunc(Number(params.endYear)) || new Date().getFullYear();
    // Wide default window so seasonal Holt-Winters has ≥2 seasonal cycles.
    const startYear = Math.trunc(Number(params.startYear)) || (endYear - 10);

    // 1) Pull the real series via the existing SSRF-safe BLS connector.
    const blsHandler = lensActions?.get("hr.bls-series-lookup");
    if (typeof blsHandler !== "function") return { ok: false, reason: "connector_unavailable" };
    let bls;
    try {
      bls = await blsHandler(ctx, { domain: "hr", data: {} }, { seriesId, startYear, endYear });
    } catch (e) {
      return { ok: false, reason: "no_egress", detail: String(e?.message || e) };
    }
    if (!bls || !bls.ok) {
      const msg = String(bls?.error || "bls unavailable");
      // The connector reports a network failure as "bls unreachable: …" — that
      // is the honest no-egress state, NOT a fabricated series.
      if (/unreachable|fetch failed|enotfound|econn|network|timeout|getaddrinfo/i.test(msg)) {
        return { ok: false, reason: "no_egress", detail: msg };
      }
      return { ok: false, reason: "bls_error", detail: msg };
    }
    const series = bls.result?.series?.[0];
    const points = Array.isArray(series?.data) ? series.data : [];
    if (points.length === 0) return { ok: false, reason: "no_data", seriesId };

    // 2) Normalise to a clean chronological value series + infer seasonality
    //    from the BLS period codes (drop annual roll-up pseudo-periods like
    //    M13 / Q05 that would corrupt a monthly/quarterly series).
    const monthly = points.filter((p) => /^M(0[1-9]|1[0-2])$/.test(String(p.period)));
    const quarterly = points.filter((p) => /^Q0[1-4]$/.test(String(p.period)));
    let chosen, inferredPeriod, granularity;
    if (monthly.length >= 4) { chosen = monthly; inferredPeriod = 12; granularity = "monthly"; }
    else if (quarterly.length >= 4) { chosen = quarterly; inferredPeriod = 4; granularity = "quarterly"; }
    else { chosen = points; inferredPeriod = 0; granularity = "annual"; }
    const ordered = [...chosen].sort((a, b) =>
      (Number(a.year) - Number(b.year)) ||
      (Number(String(a.period).slice(1)) - Number(String(b.period).slice(1)))
    );
    const values = ordered.map((p) => Number(p.value)).filter((v) => Number.isFinite(v));
    if (values.length < 4) return { ok: false, reason: "insufficient_history", have: values.length, need: 4, seriesId };

    // 3) Run the REAL Holt-Winters engine (temporal.forecast). Seasonal
    //    additive when there are ≥2 full cycles; else Holt double-exponential.
    const forecastHandler = lensActions?.get("temporal.forecast");
    if (typeof forecastHandler !== "function") return { ok: false, reason: "forecast_unavailable" };
    const seasonal = inferredPeriod >= 2 && values.length >= inferredPeriod * 2;
    const fcParams = { values, horizon, ...(seasonal ? { period: inferredPeriod } : {}) };
    let fc;
    try {
      fc = await forecastHandler(ctx, { domain: "temporal", data: {} }, fcParams);
    } catch (e) {
      return { ok: false, reason: "forecast_error", detail: String(e?.message || e) };
    }
    if (!fc || !fc.ok || !fc.result) {
      return { ok: false, reason: "forecast_error", detail: String(fc?.error || "forecast failed") };
    }
    const f = fc.result;
    // Feasible-range bound (HR F6): when every observed value is >= 0 the
    // series measures a non-negative quantity (every LABOR_SERIES preset —
    // rates, thousands of jobs, USD/hr, an index), so a prediction interval
    // may not cross below zero; the raw Holt-Winters bands reached -10.291
    // for the unemployment rate. Only the lower bounds clamp; the point
    // forecast and uppers stay exactly as the engine computed them.
    const boundAtZero = values.every((v) => v >= 0);
    const predictions = boundAtZero
      ? (f.predictions || []).map((p) => ({
        ...p,
        lower95: typeof p.lower95 === "number" ? Math.max(0, p.lower95) : p.lower95,
        lower80: typeof p.lower80 === "number" ? Math.max(0, p.lower80) : p.lower80,
      }))
      : f.predictions;
    const last = ordered[ordered.length - 1];
    const catalogTitle = series?.catalog && typeof series.catalog === "object" ? series.catalog.series_title : null;
    return {
      ok: true,
      result: {
        seriesId,
        seriesLabel: preset?.label || catalogTitle || seriesId,
        unit: preset?.unit || null,
        granularity,
        seasonal,
        observations: values.length,
        window: { startYear: bls.result.startYear, endYear: bls.result.endYear },
        latest: last ? { value: Number(last.value), period: last.periodName, year: last.year } : null,
        method: f.method,
        parameters: f.parameters,
        horizon: f.horizon,
        // [{ step, forecast, lower95, upper95, lower80, upper80 }] — the
        // intervals temporal.forecast computes from residual std × √h × z,
        // with lower bounds clamped at the feasible zero floor when the
        // series is non-negative (see boundAtZero above).
        forecast: predictions,
        intervalsBoundedAtZero: boundAtZero,
        trend: f.trend,
        accuracy: f.accuracy,
        accuracyLabel: f.accuracyLabel,
        authenticated: !!bls.result.authenticated,
        source: "bls-public-api-v2 → temporal.holt-winters",
      },
    };
  });

  // ─── Workday + BambooHR 2026 parity — HRIS ──────────────────────────
  // Employee directory + org chart, time-off, onboarding, performance
  // reviews + goals, recruiting, documents. Per-user (HR workspace).

  function getHrState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.hrLens) STATE.hrLens = {};
    const s = STATE.hrLens;
    for (const k of [
      "employees", "timeoff", "onboarding", "reviews", "goals",
      "jobs", "applicants", "hrDocuments",
      "payRuns", "benefitPlans", "benefitEnrollments", "timeclock",
      "courses", "courseAssignments", "complianceDocs", "complianceAcks",
      "i9Records", "hrSettings", "timeCorrections", "workerInvites", "workerLinks",
    ]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
    return s;
  }
  function saveHrState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const hrId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const hrNow = () => new Date().toISOString();
  const hrAid = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const hrListB = (map, k) => { if (!map.has(k)) map.set(k, []); return map.get(k); };
  const hrNum = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  const hrSalary = (v) => {
    if (v == null || String(v).trim() === "") return { salary: 0 };
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 1e12) return { error: "Salary must be a number from 0 to 1,000,000,000,000." };
    return { salary: n };
  };
  const hrEmail = (v) => {
    if (v == null || String(v).trim() === "") return { email: null };
    const s = hrClean(v, 160);
    if (!/^[^\s@]+@[^\s@]+$/.test(s)) return { error: "Email needs a name and a domain, like ada@example.com." };
    return { email: s };
  };
  const hrRate = (v) => {
    if (v == null || String(v).trim() === "") return { rate: null };
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 10000) return { error: "Hourly rate must be a number from 0 to 10,000." };
    return { rate: Math.round(n * 100) / 100 };
  };
  const hrPhone = (v) => {
    if (v == null || String(v).trim() === "") return { phone: null };
    const s = hrClean(v, 40);
    if (s.replace(/\D/g, "").length < 7) return { error: "Phone needs at least 7 digits." };
    return { phone: s };
  };
  const hrClean = (v, max = 200) => String(v == null ? "" : v).trim().slice(0, max);
  const hrDay = (v) => hrClean(v, 10).slice(0, 10);
  const findEmployee = (s, userId, id) => (s.employees.get(userId) || []).find((e) => e.id === id) || null;

  // ── Retain + label (Group B B10; founder ruling, decision walk #1
  // item 4: A — RETAIN + LABEL, excluded from active counts). ONE
  // treatment of former-employee records on every surface: the record
  // is retained entire and labelled with the employee's status
  // wherever it surfaces, and every current/active figure runs over
  // CURRENT active employees only — the F4 statistics rule
  // (compliance-doc-list) generalised to the surfaces it never
  // reached. Nothing here deletes or archives anything.
  const hrActiveIds = (s, userId) => new Set(
    (s.employees.get(userId) || []).filter((e) => e.status === "active").map((e) => e.id));
  const hrStatusOf = (s, userId, employeeId) =>
    (s.employees.get(userId) || []).find((e) => e.id === employeeId)?.status || null;
  const hrLabelled = (s, userId, rows) =>
    rows.map((r) => ({ ...r, employeeStatus: hrStatusOf(s, userId, r.employeeId) }));
  // The counting scope for the figures above: a read scoped to ONE
  // employee is that person's own record — its figures describe them,
  // whatever their status; an unscoped (workspace) read's current
  // figures run over active employees only.
  const hrCountsFor = (s, userId, employeeIdParam) => {
    if (employeeIdParam) return () => true;
    const activeIds = hrActiveIds(s, userId);
    return (r) => activeIds.has(r.employeeId);
  };

  const PTO_ACCRUAL = { vacation: 15, sick: 10, personal: 5 };

  // ── Employees ───────────────────────────────────────────────────────
  function validateNewEmployee(params) {
    if (!hrClean(params.name, 120)) return { error: "name required" };
    const pay = hrSalary(params.salary); if (pay.error) return { error: pay.error };
    const mail = hrEmail(params.email); if (mail.error) return { error: mail.error };
    const payType = String(params.payType || "").toLowerCase() === "hourly" ? "hourly" : "salary";
    const rate = hrRate(params.hourlyRate); if (rate.error) return { error: rate.error };
    if (payType === "hourly" && !(rate.rate > 0)) return { error: "An hourly employee needs an hourly rate above 0." };
    const hireDay = hrDay(params.hireDate) || hrDay(hrNow());
    if (!isValidDay(hireDay)) return { error: "Start date must be a real date, like 2026-12-17." };
    const phone = hrPhone(params.phone); if (phone.error) return { error: phone.error };
    return {};
  }
  let ACTIONS_LOCAL_EMPLOYEE_ADD = null;
  registerLensAction("hr", "employee-add", ACTIONS_LOCAL_EMPLOYEE_ADD = (ctx, _a, params = {}) => {
  try {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = hrClean(params.name, 120);
    if (!name) return { ok: false, error: "employee name required" };
    const pay = hrSalary(params.salary);
    if (pay.error) return { ok: false, error: "invalid_input", field: "salary", message: pay.error };
    const mail = hrEmail(params.email);
    if (mail.error) return { ok: false, error: "invalid_input", field: "email", message: mail.error };
    const payType = String(params.payType || "").toLowerCase() === "hourly" ? "hourly" : "salary";
    const rate = hrRate(params.hourlyRate);
    if (rate.error) return { ok: false, error: "invalid_input", field: "hourlyRate", message: rate.error };
    if (payType === "hourly" && !(rate.rate > 0)) return { ok: false, error: "invalid_input", field: "hourlyRate", message: "An hourly employee needs an hourly rate above 0." };
    const hireDay = hrDay(params.hireDate) || hrDay(hrNow());
    if (!isValidDay(hireDay)) return { ok: false, error: "invalid_input", field: "hireDate", message: "Start date must be a real date, like 2026-12-17." };
    const phone = hrPhone(params.phone);
    if (phone.error) return { ok: false, error: "invalid_input", field: "phone", message: phone.error };
    const emp = {
      id: hrId("emp"), name,
      payType, hourlyRate: payType === "hourly" ? rate.rate : null, phone: phone.phone,
      title: hrClean(params.title, 120) || null,
      department: hrClean(params.department, 80) || "General",
      managerId: params.managerId ? String(params.managerId) : null,
      email: mail.email,
      hireDate: hireDay,
      salary: payType === "hourly" ? 0 : pay.salary,
      employmentType: ["full_time", "part_time", "contract", "intern"].includes(String(params.employmentType).toLowerCase())
        ? String(params.employmentType).toLowerCase() : "full_time",
      status: "active",
      createdAt: hrNow(),
    };
    hrListB(s.employees, hrAid(ctx)).push(emp);
    saveHrState();
    return { ok: true, result: { employee: emp } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("hr", "employee-list", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    let emps = [...(s.employees.get(hrAid(ctx)) || [])];
    if (params.department) emps = emps.filter((e) => e.department === params.department);
    if (!params.includeInactive) emps = emps.filter((e) => e.status === "active");
    emps.sort((a, b) => a.name.localeCompare(b.name));
    return { ok: true, result: { employees: emps, count: emps.length } };
  });

  registerLensAction("hr", "employee-update", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const emp = findEmployee(s, hrAid(ctx), params.id);
    if (!emp) return { ok: false, error: "employee not found" };
    if (params.title != null) emp.title = hrClean(params.title, 120) || null;
    if (params.department != null) emp.department = hrClean(params.department, 80) || emp.department;
    if (params.managerId != null) emp.managerId = params.managerId ? String(params.managerId) : null;
    if (params.email != null) {
      const mail = hrEmail(params.email);
      if (mail.error) return { ok: false, error: "invalid_input", field: "email", message: mail.error };
      emp.email = mail.email;
    }
    if (params.salary != null) {
      const pay = hrSalary(params.salary);
      if (pay.error) return { ok: false, error: "invalid_input", field: "salary", message: pay.error };
      emp.salary = pay.salary;
    }
    if (params.payType != null) emp.payType = String(params.payType).toLowerCase() === "hourly" ? "hourly" : "salary";
    if (params.hourlyRate != null) {
      const rate = hrRate(params.hourlyRate);
      if (rate.error) return { ok: false, error: "invalid_input", field: "hourlyRate", message: rate.error };
      emp.hourlyRate = rate.rate;
    }
    if (emp.payType === "hourly" && !(emp.hourlyRate > 0)) return { ok: false, error: "invalid_input", field: "hourlyRate", message: "An hourly employee needs an hourly rate above 0." };
    if (params.phone != null) {
      const phone = hrPhone(params.phone);
      if (phone.error) return { ok: false, error: "invalid_input", field: "phone", message: phone.error };
      emp.phone = phone.phone;
    }
    if (params.hireDate != null) {
      const d = hrDay(params.hireDate);
      if (!isValidDay(d)) return { ok: false, error: "invalid_input", field: "hireDate", message: "Start date must be a real date, like 2026-12-17." };
      emp.hireDate = d;
    }
    saveHrState();
    return { ok: true, result: { employee: emp } };
  });

  // ── CSV in and out (dossier step 15) ────────────────────────────────
  const csvQuote = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
  // Small RFC-4180 reader: quoted fields, doubled quotes, commas and newlines inside quotes.
  function parseCsv(text) {
    const rows = [];
    let row = [], cur = "", q = false;
    const src = String(text || "").replace(/^\uFEFF/, "");
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      if (q) {
        if (c === '"' && src[i + 1] === '"') { cur += '"'; i++; }
        else if (c === '"') q = false;
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === ",") { row.push(cur); cur = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && src[i + 1] === "\n") i++;
        row.push(cur); cur = "";
        if (row.some((x) => x.trim() !== "")) rows.push(row);
        row = [];
      } else cur += c;
    }
    row.push(cur);
    if (row.some((x) => x.trim() !== "")) rows.push(row);
    return rows;
  }
  const PEOPLE_COLUMNS = ["Name", "Title", "Department", "Pay type", "Hourly rate", "Salary", "Start date", "Employment type", "Email", "Phone"];

  registerLensAction("hr", "employee-export", (ctx) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const rows = (s.employees.get(hrAid(ctx)) || []).filter((e) => e.status === "active")
      .map((e) => [e.name, e.title || "", e.department || "", e.payType === "hourly" ? "hourly" : "salary", e.hourlyRate ?? "", e.salary || "", e.hireDate || "", e.employmentType || "", e.email || "", e.phone || ""]);
    return { ok: true, result: { fileName: "people.csv", mime: "text/csv", csv: [PEOPLE_COLUMNS, ...rows].map((r) => r.map(csvQuote).join(",")).join("\n"), count: rows.length } };
  });

  // Preview first (commit:false), then commit. A row that matches someone already on the team by name and
  // start date is skipped, so importing the same file twice adds nobody.
  registerLensAction("hr", "employee-import", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const table = parseCsv(params.csv);
    if (table.length < 2) return { ok: false, error: "empty_csv", message: "The CSV needs a header row and at least one person." };
    const head = table[0].map((h) => h.trim().toLowerCase());
    const col = (name) => head.indexOf(name.toLowerCase());
    if (col("Name") < 0) return { ok: false, error: "missing_column", message: "The CSV needs a Name column." };
    if (table.length - 1 > 500) return { ok: false, error: "too_many_rows", message: "Import up to 500 people at a time." };
    const existing = new Set((s.employees.get(userId) || []).map((e) => `${e.name.toLowerCase()}|${e.hireDate}`));
    const seen = new Set();
    const rows = [];
    let added = 0, skipped = 0;
    table.slice(1).forEach((cells, i) => {
      const get = (n) => { const j = col(n); return j < 0 ? "" : String(cells[j] ?? "").trim(); };
      const input = {
        name: get("Name"), title: get("Title"), department: get("Department"),
        payType: get("Pay type").toLowerCase() === "hourly" ? "hourly" : "salary",
        hourlyRate: get("Hourly rate") || undefined, salary: get("Salary") || undefined,
        hireDate: get("Start date") || undefined, employmentType: get("Employment type") || undefined,
        email: get("Email") || undefined, phone: get("Phone") || undefined,
      };
      const key = `${input.name.toLowerCase()}|${input.hireDate || hrDay(hrNow())}`;
      if (existing.has(key) || seen.has(key)) { rows.push({ row: i + 2, name: input.name, ok: false, error: "already on the team" }); skipped += 1; return; }
      if (params.commit === true) {
        const r = ACTIONS_LOCAL_EMPLOYEE_ADD(ctx, null, input);
        if (!r.ok) { rows.push({ row: i + 2, name: input.name, ok: false, error: r.message || r.error }); skipped += 1; return; }
        seen.add(key); added += 1; rows.push({ row: i + 2, name: input.name, ok: true });
        return;
      }
      // Preview: validate by dry-running the same rules without saving.
      const probe = validateNewEmployee(input);
      if (probe.error) { rows.push({ row: i + 2, name: input.name, ok: false, error: probe.error }); skipped += 1; return; }
      seen.add(key); rows.push({ row: i + 2, name: input.name, ok: true });
    });
    return { ok: true, result: { rows, added, skipped, committed: params.commit === true } };
  });

  registerLensAction("hr", "employee-detail", (ctx, _a, params = {}) => {
  try {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const emp = findEmployee(s, userId, params.id);
    if (!emp) return { ok: false, error: "employee not found" };
    const reports = (s.employees.get(userId) || []).filter((e) => e.managerId === emp.id);
    const manager = emp.managerId ? findEmployee(s, userId, emp.managerId) : null;
    return {
      ok: true,
      result: {
        employee: emp,
        manager: manager ? { id: manager.id, name: manager.name, title: manager.title } : null,
        directReports: reports.map((r) => ({ id: r.id, name: r.name, title: r.title })),
        openOnboarding: (s.onboarding.get(userId) || []).filter((t) => t.employeeId === emp.id && !t.done).length,
        reviews: (s.reviews.get(userId) || []).filter((r) => r.employeeId === emp.id).length,
        openGoals: (s.goals.get(userId) || []).filter((g) => g.employeeId === emp.id && g.progress < 100).length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("hr", "employee-offboard", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const emp = findEmployee(s, userId, params.id);
    if (!emp) return { ok: false, error: "employee not found" };
    emp.status = params.rehire === true ? "active" : "terminated";
    emp.terminationDate = emp.status === "terminated" ? hrDay(hrNow()) : null;
    // Offboarding closes the employee's open onboarding tasks in the same
    // write (FIX-hr-004): a departed employee's checklist otherwise stays
    // open forever, counted in every open-tasks total. The close is
    // administrative and says so on the task; a rehire does not silently
    // resurrect the list — a manager reopens what applies via
    // onboarding-complete's reopen.
    let onboardingClosed = 0;
    if (emp.status === "terminated") {
      for (const t of s.onboarding.get(userId) || []) {
        if (t.employeeId === emp.id && !t.done) {
          t.done = true;
          t.closedReason = "offboarded";
          onboardingClosed += 1;
        }
      }
    }
    saveHrState();
    return { ok: true, result: { employee: emp, onboardingClosed } };
  });

  // Permanent delete — terminated records only. An active employee must
  // be offboarded first, so a delete can never silently erase someone
  // still on the roster. The employee's own onboarding tasks, reviews
  // and goals go with the record; nothing is left pointing at a person
  // who no longer exists in the store.
  registerLensAction("hr", "employee-delete", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const emp = findEmployee(s, userId, params.id);
    if (!emp) return { ok: false, error: "employee not found" };
    // An active record with no punches and no time-off history was made
    // by mistake and can go; anyone with history is offboarded first.
    const hasHistory = ((s.timeclock instanceof Map ? s.timeclock.get(userId) : null) || []).some((c) => c.employeeId === emp.id)
      || ((s.timeoff instanceof Map ? s.timeoff.get(userId) : null) || []).some((r) => r.employeeId === emp.id);
    if (emp.status !== "terminated" && hasHistory) {
      return { ok: false, error: `${emp.name} has time cards or time off on record, so offboard them instead. A former employee's record can be deleted.` };
    }
    const emps = s.employees.get(userId) || [];
    const i = emps.findIndex((e) => e.id === emp.id);
    if (i >= 0) emps.splice(i, 1);
    const cascade = (map) => {
      const arr = map.get(userId) || [];
      const kept = arr.filter((r) => r.employeeId !== emp.id);
      map.set(userId, kept);
      return arr.length - kept.length;
    };
    const removed = {
      onboardingTasks: cascade(s.onboarding),
      reviews: cascade(s.reviews),
      goals: cascade(s.goals),
    };
    saveHrState();
    return { ok: true, result: { deleted: emp.id, removed } };
  });

  // ── Org / departments ───────────────────────────────────────────────
  registerLensAction("hr", "department-list", (ctx, _a, _params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const counts = new Map();
    for (const e of (s.employees.get(hrAid(ctx)) || [])) {
      if (e.status === "active") counts.set(e.department, (counts.get(e.department) || 0) + 1);
    }
    const departments = [...counts.entries()]
      .map(([department, headcount]) => ({ department, headcount }))
      .sort((a, b) => b.headcount - a.headcount);
    return { ok: true, result: { departments, count: departments.length } };
  });

  registerLensAction("hr", "org-chart", (ctx, _a, _params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const emps = (s.employees.get(hrAid(ctx)) || []).filter((e) => e.status === "active");
    const node = (e) => ({
      id: e.id, name: e.name, title: e.title, department: e.department,
      reports: emps.filter((x) => x.managerId === e.id).map(node),
    });
    const roots = emps.filter((e) => !e.managerId || !emps.some((x) => x.id === e.managerId));
    return { ok: true, result: { chart: roots.map(node), totalEmployees: emps.length } };
  });

  registerLensAction("hr", "headcount-report", (ctx, _a, _params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const emps = s.employees.get(hrAid(ctx)) || [];
    const active = emps.filter((e) => e.status === "active");
    const byType = {};
    const byDept = {};
    let payroll = 0;
    for (const e of active) {
      byType[e.employmentType] = (byType[e.employmentType] || 0) + 1;
      byDept[e.department] = (byDept[e.department] || 0) + 1;
      payroll += hrNum(e.salary);
    }
    return {
      ok: true,
      result: {
        active: active.length,
        terminated: emps.filter((e) => e.status === "terminated").length,
        byType, byDepartment: byDept,
        annualPayroll: Math.round(payroll),
        avgSalary: active.length ? Math.round(payroll / active.length) : 0,
      },
    };
  });

  // ── Time off ────────────────────────────────────────────────────────
  registerLensAction("hr", "timeoff-request", (ctx, _a, params = {}) => {
  try {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    if (!findEmployee(s, userId, params.employeeId)) return { ok: false, error: "employee not found" };
    const kind = ["vacation", "sick", "personal"].includes(String(params.kind).toLowerCase())
      ? String(params.kind).toLowerCase() : "vacation";
    const days = hrNum(params.days);
    if (days <= 0) return { ok: false, error: "days must be > 0" };
    const req = {
      id: hrId("pto"), employeeId: String(params.employeeId), kind,
      startDate: hrDay(params.startDate) || hrDay(hrNow()),
      endDate: hrDay(params.endDate) || hrDay(params.startDate) || hrDay(hrNow()),
      days: Math.round(days * 2) / 2,
      note: hrClean(params.note, 200) || null,
      status: "pending", createdAt: hrNow(),
    };
    hrListB(s.timeoff, userId).push(req);
    saveHrState();
    return { ok: true, result: { request: req } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("hr", "timeoff-list", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const empName = new Map((s.employees.get(userId) || []).map((e) => [e.id, e.name]));
    let reqs = [...(s.timeoff.get(userId) || [])];
    if (params.employeeId) reqs = reqs.filter((r) => r.employeeId === params.employeeId);
    if (params.status) reqs = reqs.filter((r) => r.status === String(params.status).toLowerCase());
    reqs = reqs.map((r) => ({ ...r, employeeName: empName.get(r.employeeId) || "(unknown)", employeeStatus: hrStatusOf(s, userId, r.employeeId) }))
      .sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)));
    const countsFor = hrCountsFor(s, userId, params.employeeId);
    return {
      ok: true,
      result: { requests: reqs, pending: reqs.filter((r) => r.status === "pending" && countsFor(r)).length },
    };
  });

  registerLensAction("hr", "timeoff-approve", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const req = (s.timeoff.get(hrAid(ctx)) || []).find((r) => r.id === params.id);
    if (!req) return { ok: false, error: "request not found" };
    req.status = params.deny === true ? "denied" : "approved";
    req.decidedAt = hrNow();
    saveHrState();
    return { ok: true, result: { request: req } };
  });

  registerLensAction("hr", "timeoff-export", (ctx) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const names = new Map((s.employees.get(userId) || []).map((e) => [e.id, e.name]));
    const rows = (s.timeoff.get(userId) || []).map((r) => [names.get(r.employeeId) || "", r.kind, r.startDate, r.endDate, r.days, r.status, r.note || ""]);
    return { ok: true, result: { fileName: "time-off.csv", mime: "text/csv", csv: [["Employee", "Kind", "Start", "End", "Days", "Status", "Note"], ...rows].map((r) => r.map(csvQuote).join(",")).join("\n") } };
  });

  registerLensAction("hr", "timeoff-balance", (ctx, _a, params = {}) => {
  try {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    if (!findEmployee(s, userId, params.employeeId)) return { ok: false, error: "employee not found" };
    const year = new Date().getFullYear();
    const approved = (s.timeoff.get(userId) || [])
      .filter((r) => r.employeeId === params.employeeId && r.status === "approved"
        && new Date(r.startDate).getFullYear() === year);
    const ptoHire = findEmployee(s, userId, params.employeeId)?.hireDate;
    const balances = Object.entries(PTO_ACCRUAL).map(([kind, annual]) => {
      const accrued = proratedAccrual(annual, ptoHire, year);
      const used = approved.filter((r) => r.kind === kind).reduce((a, r) => a + r.days, 0);
      return { kind, accrued, used: Math.round(used * 2) / 2, remaining: Math.round((accrued - used) * 2) / 2 };
    });
    return { ok: true, result: { year, balances } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Onboarding ──────────────────────────────────────────────────────
  registerLensAction("hr", "onboarding-task-add", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    if (!findEmployee(s, userId, params.employeeId)) return { ok: false, error: "employee not found" };
    const task = hrClean(params.task, 160);
    if (!task) return { ok: false, error: "task required" };
    const entry = {
      id: hrId("onb"), employeeId: String(params.employeeId), task,
      category: hrClean(params.category, 40).toLowerCase() || "general",
      done: false, createdAt: hrNow(),
    };
    hrListB(s.onboarding, userId).push(entry);
    saveHrState();
    return { ok: true, result: { task: entry } };
  });

  // The standard first-week list for a small shop. Due dates count from the start date; business days.
  const ONBOARDING_TEMPLATE = [
    { task: "Send the offer letter and get it signed", category: "paperwork", days: 0 },
    { task: "Employee fills in Form I-9 Section 1", category: "compliance", days: 0 },
    { task: "Verify identity and work documents (I-9 Section 2)", category: "compliance", days: 3 },
    { task: "Collect W-4 and state withholding form", category: "paperwork", days: 1 },
    { task: "Set up direct deposit or pay method", category: "pay", days: 1 },
    { task: "Share the handbook and get policy acknowledgements", category: "policy", days: 3 },
    { task: "Safety and food-handling or job training", category: "training", days: 5 },
    { task: "Give keys, uniform, login or locker", category: "equipment", days: 0 },
    { task: "Introduce to the team and their first shift lead", category: "people", days: 0 },
    { task: "Check in after the first week", category: "people", days: 7 },
  ];
  registerLensAction("hr", "onboarding-template-apply", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const emp = findEmployee(s, userId, params.employeeId);
    if (!emp) return { ok: false, error: "employee not found" };
    if (emp.status !== "active") return { ok: false, error: "not_active", message: `${emp.name} is no longer active, so there is nothing to onboard.` };
    const list = hrListB(s.onboarding, userId);
    const have = new Set(list.filter((t) => t.employeeId === emp.id).map((t) => t.task));
    const start = emp.hireDate && isValidDay(emp.hireDate) ? emp.hireDate : hrDay(hrNow());
    const added = [];
    for (const t of ONBOARDING_TEMPLATE) {
      if (have.has(t.task)) continue;
      const entry = { id: hrId("onb"), employeeId: emp.id, task: t.task, category: t.category, dueDate: addBusinessDays(start, t.days), done: false, createdAt: hrNow(), fromTemplate: true };
      list.push(entry);
      added.push(entry);
    }
    saveHrState();
    return { ok: true, result: { added: added.length, skipped: ONBOARDING_TEMPLATE.length - added.length, tasks: added } };
  });

  registerLensAction("hr", "onboarding-list", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    let tasks = [...(s.onboarding.get(userId) || [])];
    if (params.employeeId) tasks = tasks.filter((t) => t.employeeId === params.employeeId);
    const countsFor = hrCountsFor(s, userId, params.employeeId);
    return {
      ok: true,
      result: {
        tasks: hrLabelled(s, userId, tasks), total: tasks.length,
        done: tasks.filter((t) => t.done && countsFor(t)).length,
      },
    };
  });

  registerLensAction("hr", "onboarding-complete", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const task = (s.onboarding.get(hrAid(ctx)) || []).find((t) => t.id === params.id);
    if (!task) return { ok: false, error: "task not found" };
    task.done = !(params.reopen === true);
    saveHrState();
    return { ok: true, result: { task } };
  });

  // ── Performance reviews + goals ─────────────────────────────────────
  registerLensAction("hr", "review-create", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    if (!findEmployee(s, userId, params.employeeId)) return { ok: false, error: "employee not found" };
    const rating = Math.round(hrNum(params.rating));
    if (rating < 1 || rating > 5) return { ok: false, error: "rating must be 1–5" };
    const review = {
      id: hrId("rev"), employeeId: String(params.employeeId),
      period: hrClean(params.period, 40) || `${new Date().getFullYear()}`,
      rating, summary: hrClean(params.summary, 1000) || null,
      createdAt: hrNow(),
    };
    hrListB(s.reviews, userId).push(review);
    saveHrState();
    return { ok: true, result: { review } };
  });

  registerLensAction("hr", "review-list", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    let reviews = [...(s.reviews.get(userId) || [])];
    if (params.employeeId) reviews = reviews.filter((r) => r.employeeId === params.employeeId);
    reviews.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    // Retain + label: reviews are retained entire; the workspace
    // average is a current-team figure, so it runs over active
    // employees' reviews only.
    const countsFor = hrCountsFor(s, userId, params.employeeId);
    const current = reviews.filter(countsFor);
    const avg = current.length ? Math.round((current.reduce((a, r) => a + r.rating, 0) / current.length) * 10) / 10 : 0;
    return { ok: true, result: { reviews: hrLabelled(s, userId, reviews), averageRating: avg } };
  });

  registerLensAction("hr", "goal-set", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    if (!findEmployee(s, userId, params.employeeId)) return { ok: false, error: "employee not found" };
    const title = hrClean(params.title, 160);
    if (!title) return { ok: false, error: "goal title required" };
    const goal = {
      id: hrId("goal"), employeeId: String(params.employeeId), title,
      dueDate: hrDay(params.dueDate) || null,
      progress: 0, createdAt: hrNow(),
    };
    hrListB(s.goals, userId).push(goal);
    saveHrState();
    return { ok: true, result: { goal } };
  });

  registerLensAction("hr", "goal-list", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    let goals = [...(s.goals.get(userId) || [])];
    if (params.employeeId) goals = goals.filter((g) => g.employeeId === params.employeeId);
    const countsFor = hrCountsFor(s, userId, params.employeeId);
    return {
      ok: true,
      result: {
        goals: hrLabelled(s, userId, goals),
        completed: goals.filter((g) => g.progress >= 100 && countsFor(g)).length,
      },
    };
  });

  registerLensAction("hr", "goal-update-progress", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const goal = (s.goals.get(hrAid(ctx)) || []).find((g) => g.id === params.id);
    if (!goal) return { ok: false, error: "goal not found" };
    goal.progress = Math.max(0, Math.min(100, Math.round(hrNum(params.progress))));
    saveHrState();
    return { ok: true, result: { goal } };
  });

  // ── Recruiting ──────────────────────────────────────────────────────
  const APPLICANT_STAGES = ["applied", "screening", "interview", "offer", "hired", "rejected"];
  registerLensAction("hr", "job-post", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const title = hrClean(params.title, 120);
    if (!title) return { ok: false, error: "job title required" };
    const job = {
      id: hrId("job"), title,
      department: hrClean(params.department, 80) || "General",
      location: hrClean(params.location, 80) || null,
      employmentType: ["full_time", "part_time", "contract", "intern"].includes(String(params.employmentType).toLowerCase())
        ? String(params.employmentType).toLowerCase() : "full_time",
      openings: Math.max(1, Math.min(500, Math.floor(Number(params.openings)) || 1)),
      status: "open", createdAt: hrNow(),
    };
    hrListB(s.jobs, hrAid(ctx)).push(job);
    saveHrState();
    return { ok: true, result: { job } };
  });

  registerLensAction("hr", "job-list", (ctx, _a, _params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const applicants = s.applicants.get(userId) || [];
    const jobs = (s.jobs.get(userId) || []).map((j) => ({
      ...j, applicantCount: applicants.filter((a) => a.jobId === j.id).length,
      filled: applicants.filter((a) => a.jobId === j.id && a.employeeId).length,
      openings: j.openings || 1,
    }));
    return { ok: true, result: { jobs, count: jobs.length } };
  });

  registerLensAction("hr", "applicant-add", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const job = (s.jobs.get(userId) || []).find((j) => j.id === params.jobId);
    if (!job) return { ok: false, error: "job not found" };
    const name = hrClean(params.name, 120);
    if (!name) return { ok: false, error: "applicant name required" };
    const applicant = {
      id: hrId("app"), jobId: job.id, jobTitle: job.title, name,
      email: hrClean(params.email, 160) || null,
      stage: "applied", createdAt: hrNow(),
    };
    hrListB(s.applicants, userId).push(applicant);
    saveHrState();
    return { ok: true, result: { applicant } };
  });

  registerLensAction("hr", "applicant-advance", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const applicant = (s.applicants.get(hrAid(ctx)) || []).find((a) => a.id === params.id);
    if (!applicant) return { ok: false, error: "applicant not found" };
    const stage = String(params.stage || "").toLowerCase();
    if (!APPLICANT_STAGES.includes(stage)) return { ok: false, error: `stage must be one of ${APPLICANT_STAGES.join("/")}` };
    applicant.stage = stage;
    saveHrState();
    const job = (s.jobs.get(hrAid(ctx)) || []).find((j) => j.id === applicant.jobId);
    // Hired is a stage, not a hire: it hands back a pre-filled form. The employee exists only after applicant-hire.
    const prefill = stage === "hired" && !applicant.employeeId
      ? { name: applicant.name, email: applicant.email, title: job?.title || null, department: job?.department || "General", employmentType: job?.employmentType || "full_time" }
      : null;
    return { ok: true, result: { applicant, prefill } };
  });

  registerLensAction("hr", "applicant-update", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const applicant = (s.applicants.get(hrAid(ctx)) || []).find((a) => a.id === params.id);
    if (!applicant) return { ok: false, error: "applicant not found" };
    if (params.notes != null) applicant.notes = hrClean(params.notes, 1000) || null;
    if (params.interviewDate != null) {
      const d = hrDay(params.interviewDate);
      if (d && !isValidDay(d)) return { ok: false, error: "invalid_input", field: "interviewDate", message: "Interview date must be a real date." };
      applicant.interviewDate = d || null;
    }
    saveHrState();
    return { ok: true, result: { applicant } };
  });

  // Turns a hired applicant into an employee, once. The job closes when every opening is filled.
  registerLensAction("hr", "applicant-hire", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const applicant = (s.applicants.get(userId) || []).find((a) => a.id === params.id);
    if (!applicant) return { ok: false, error: "applicant not found" };
    if (applicant.stage !== "hired") return { ok: false, error: "not_hired", message: "Move the applicant to Hired first." };
    if (applicant.employeeId) return { ok: false, error: "already_hired", message: `${applicant.name} was already added to the team.`, employeeId: applicant.employeeId };
    const job = (s.jobs.get(userId) || []).find((j) => j.id === applicant.jobId);
    const added = ACTIONS_LOCAL_EMPLOYEE_ADD(ctx, null, {
      name: applicant.name, email: applicant.email || params.email, title: job?.title, department: job?.department,
      employmentType: job?.employmentType, ...params, id: undefined,
    });
    if (!added.ok) return added;
    applicant.employeeId = added.result.employee.id;
    const filled = (s.applicants.get(userId) || []).filter((a) => a.jobId === applicant.jobId && a.employeeId).length;
    if (job && filled >= (job.openings || 1)) job.status = "filled";
    saveHrState();
    return { ok: true, result: { employee: added.result.employee, job: job ? { id: job.id, status: job.status, filled, openings: job.openings || 1 } : null } };
  });

  registerLensAction("hr", "applicant-list", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    let applicants = [...(s.applicants.get(hrAid(ctx)) || [])];
    if (params.jobId) applicants = applicants.filter((a) => a.jobId === params.jobId);
    if (params.stage) applicants = applicants.filter((a) => a.stage === String(params.stage).toLowerCase());
    const byStage = {};
    for (const st of APPLICANT_STAGES) byStage[st] = applicants.filter((a) => a.stage === st).length;
    return { ok: true, result: { applicants, byStage, count: applicants.length } };
  });

  // ── Documents ───────────────────────────────────────────────────────
  registerLensAction("hr", "hr-document-add", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    if (!findEmployee(s, userId, params.employeeId)) return { ok: false, error: "employee not found" };
    const title = hrClean(params.title, 120);
    if (!title) return { ok: false, error: "title required" };
    const doc = {
      id: hrId("doc"), employeeId: String(params.employeeId), title,
      kind: hrClean(params.kind, 40).toLowerCase() || "other",
      createdAt: hrNow(),
    };
    if (params.contentBase64) {
      const mime = hrClean(params.mime, 60).toLowerCase();
      if (!["application/pdf", "image/png", "image/jpeg"].includes(mime)) return { ok: false, error: "invalid_input", field: "mime", message: "Attach a PDF, PNG or JPEG." };
      const b64 = String(params.contentBase64).replace(/^data:[^,]*,/, "");
      if (!/^[A-Za-z0-9+/=\s]+$/.test(b64)) return { ok: false, error: "invalid_input", field: "contentBase64", message: "The file did not come through intact." };
      if (b64.length > 1_400_000) return { ok: false, error: "too_large", message: "That file is over 1 MB. Attach a smaller one." };
      doc.file = { name: hrClean(params.fileName, 120) || `${title}`, mime, sizeBytes: Math.floor((b64.length * 3) / 4), contentBase64: b64 };
    }
    hrListB(s.hrDocuments, userId).push(doc);
    saveHrState();
    const { file, ...slim } = doc;
    return { ok: true, result: { document: file ? { ...slim, file: { name: file.name, mime: file.mime, sizeBytes: file.sizeBytes } } : slim } };
  });

  registerLensAction("hr", "hr-document-get", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const doc = (s.hrDocuments.get(hrAid(ctx)) || []).find((d) => d.id === params.id);
    if (!doc) return { ok: false, error: "document not found" };
    if (!doc.file) return { ok: false, error: "no_file", message: "This document has no file attached." };
    return { ok: true, result: { fileName: doc.file.name, mime: doc.file.mime, contentBase64: doc.file.contentBase64 } };
  });

  registerLensAction("hr", "hr-document-list", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    let docs = [...(s.hrDocuments.get(hrAid(ctx)) || [])];
    if (params.employeeId) docs = docs.filter((d) => d.employeeId === params.employeeId);
    return { ok: true, result: { documents: docs.reverse(), count: docs.length } };
  });

  // ── Payroll ─────────────────────────────────────────────────────────
  // Federal withholding approximations (dated IRS table below, single filer,
  // annualized). Real arithmetic — every figure derives from the
  // employee's actual salary on record.
  const FICA_SS_RATE = 0.062;       // Social Security
  const FICA_MEDICARE_RATE = 0.0145; // Medicare
  // OASDI contribution and benefit base (taxable maximum), by wage year.
  // Source: SSA Office of the Chief Actuary, "Contribution and Benefit Base",
  // https://www.ssa.gov/oact/cola/cbb.html (retrieved 2026-10-15). Declared
  // assumption on every stub; override with params.ssWageBase.
  const SS_WAGE_BASES = { 2024: 168600, 2025: 176100, 2026: 184500, 2027: 192300 };
  function ssWageBaseFor(year, override) {
    const o = Number(override);
    if (o > 0) return { value: o, year, source: "caller override (params.ssWageBase)" };
    const known = Object.keys(SS_WAGE_BASES).map(Number);
    const y = SS_WAGE_BASES[year] ? year : Math.max(...known.filter((k) => k <= year).concat([Math.min(...known)]));
    return { value: SS_WAGE_BASES[y], year: y, source: `SSA contribution and benefit base, ${y} (https://www.ssa.gov/oact/cola/cbb.html)`, ...(y !== year ? { note: `no SSA figure on file for ${year}; using ${y}` } : {}) };
  }

  // Federal income tax, single filer: brackets (lower bounds of each rate) and
  // standard deduction by tax year. Every figure verified on irs.gov on
  // 2026-10-15. Years not listed were not verified and are not used.
  const FED_TAX_TABLE = {
    2024: { stdDeduction: 14600, upper: [11600, 47150, 100525, 191950, 243725, 609350],
      source: "IRS IR-2023-208 / Rev. Proc. 2023-34, https://www.irs.gov/newsroom/irs-provides-tax-inflation-adjustments-for-tax-year-2024", retrieved: "2026-10-15" },
    2025: { stdDeduction: 15750, upper: [11925, 48475, 103350, 197300, 250525, 626350],
      source: "Brackets: IRS IR-2024-273 / Rev. Proc. 2024-40, https://www.irs.gov/newsroom/irs-releases-tax-inflation-adjustments-for-tax-year-2025; standard deduction as raised by OBBB: IRS IR-2025-103, https://www.irs.gov/newsroom/irs-releases-tax-inflation-adjustments-for-tax-year-2026-including-amendments-from-the-one-big-beautiful-bill", retrieved: "2026-10-15" },
    2026: { stdDeduction: 16100, upper: [12400, 50400, 105700, 201775, 256225, 640600],
      source: "IRS IR-2025-103 / Rev. Proc. 2025-32, https://www.irs.gov/newsroom/irs-releases-tax-inflation-adjustments-for-tax-year-2026-including-amendments-from-the-one-big-beautiful-bill", retrieved: "2026-10-15" },
  };
  const FED_RATES = [0.10, 0.12, 0.22, 0.24, 0.32, 0.35, 0.37];
  function fedTableFor(year) {
    const known = Object.keys(FED_TAX_TABLE).map(Number);
    const y = FED_TAX_TABLE[year] ? year : Math.max(...known.filter((k) => k <= year).concat([Math.min(...known)]));
    const t = FED_TAX_TABLE[y];
    return { year: y, ...t, ...(y !== year ? { note: `no verified IRS figures on file for ${year}; using ${y}` } : {}) };
  }

  function fedIncomeTaxAnnual(taxable, table) {
    const bounds = [0, ...table.upper, Infinity];
    let tax = 0;
    for (let i = 0; i < FED_RATES.length; i++) {
      const lo = bounds[i], hi = bounds[i + 1];
      if (taxable <= lo) break;
      tax += (Math.min(taxable, hi) - lo) * FED_RATES[i];
    }
    return tax;
  }

  const PAY_PERIODS = { weekly: 52, biweekly: 26, semimonthly: 24, monthly: 12 };

  const r2 = (n) => Math.round(n * 100) / 100;

  function computeStub(emp, gross, frequency, ssBase, stateTaxRate, fedTable, extra = {}) {
    const periods = PAY_PERIODS[frequency] || 26;
    const annualized = Math.max(0, gross * periods);
    const taxableAnnual = Math.max(0, annualized - fedTable.stdDeduction);
    const fedTaxPerPeriod = gross > 0 ? fedIncomeTaxAnnual(taxableAnnual, fedTable) / periods : 0;
    const socialSecurity = Math.min(gross, ssBase.value / periods) * FICA_SS_RATE;
    const medicare = gross * FICA_MEDICARE_RATE;
    const stateTax = stateTaxRate === null ? null : gross > 0 ? (taxableAnnual / periods) * stateTaxRate : 0;
    const totalTax = fedTaxPerPeriod + socialSecurity + medicare + (stateTax || 0);
    return {
      employeeId: emp.id, employeeName: emp.name,
      payType: emp.payType === "hourly" ? "hourly" : "salary",
      grossPay: r2(gross),
      federalTax: r2(fedTaxPerPeriod),
      stateTax: stateTax === null ? null : r2(stateTax),
      socialSecurity: r2(socialSecurity),
      medicare: r2(medicare),
      totalDeductions: r2(totalTax),
      netPay: r2(gross - totalTax),
      ...extra,
    };
  }

  const hrTimeZone = (s, userId) => (s.hrSettings.get(userId) || {}).timeZone || "UTC";
  // Whether the business chose a time zone; until it does, the app adopts
  // the owner's own (from their device) instead of showing UTC.
  const hrTimeZoneSet = (s, userId) => !!(s.hrSettings.get(userId) || {}).timeZone;

  // Builds a pay run from the clock and the people. Pure of side effects: callers decide whether to save.
  function buildPayRun(s, userId, params) {
    const frequency = Object.keys(PAY_PERIODS).includes(String(params.frequency)) ? String(params.frequency) : "biweekly";
    const payDate = hrDay(params.payDate) || hrDay(hrNow());
    if (!isValidDay(payDate)) return { error: "Pay date must be a real date." };
    const def = defaultPeriod(payDate, frequency);
    const start = hrDay(params.periodStart) || def.start;
    const end = hrDay(params.periodEnd) || def.end;
    if (!isValidDay(start) || !isValidDay(end) || start > end) return { error: "The pay period needs a start date on or before its end date." };
    const tz = hrTimeZone(s, userId);
    const people = (s.employees.get(userId) || []).filter((e) => {
      if (e.status === "active") return !(e.hireDate && e.hireDate > end);
      return false;
    });
    if (people.length === 0) return { error: "no active employees to pay" };
    const ssBase = ssWageBaseFor(Number(payDate.slice(0, 4)), params.ssWageBase);
    const _str = Number(params.stateTaxRate);
    const stateTaxRate = params.stateTaxRate != null && params.stateTaxRate !== "" && _str >= 0 && _str < 1 ? _str : null;
    const fedTable = fedTableFor(Number(payDate.slice(0, 4)));
    const periods = PAY_PERIODS[frequency];
    const clock = s.timeclock.get(userId) || [];
    const stubs = people.map((e) => {
      if (e.payType === "hourly") {
        const h = hourlyPay({ entries: clock.filter((c) => c.employeeId === e.id), rate: Number(e.hourlyRate) || 0, start, end, timeZone: tz });
        return computeStub(e, h.gross, frequency, ssBase, stateTaxRate, fedTable, {
          rate: Number(e.hourlyRate) || 0, regularHours: h.regularHours, overtimeHours: h.overtimeHours,
          pendingShifts: h.pendingShifts, pendingHours: h.pendingHours, noHours: h.noHours,
        });
      }
      const fraction = salaryFraction({ hireDate: e.hireDate, start, end });
      const gross = (Math.max(0, hrNum(e.salary)) / periods) * fraction;
      return computeStub(e, gross, frequency, ssBase, stateTaxRate, fedTable, { proratedFraction: r2(fraction) });
    });
    const totals = stubs.reduce((acc, st) => {
      acc.gross += st.grossPay; acc.tax += st.totalDeductions; acc.net += st.netPay;
      return acc;
    }, { gross: 0, tax: 0, net: 0 });
    return {
      run: {
        id: hrId("pay"),
        periodLabel: hrClean(params.periodLabel, 60) || `${start} to ${end}`,
        periodStart: start, periodEnd: end, timeZone: tz,
        payDate, frequency, headcount: stubs.length, stubs,
        totalGross: r2(totals.gross), totalDeductions: r2(totals.tax), totalNet: r2(totals.net),
        assumptions: { federalTax: { taxYear: fedTable.year, filingStatus: "single", standardDeduction: fedTable.stdDeduction, source: fedTable.source, retrieved: fedTable.retrieved, ...(fedTable.note ? { note: fedTable.note } : {}) }, ssWageBase: ssBase, stateTaxRate: stateTaxRate === null ? { value: null, note: "State tax is not included." } : { value: stateTaxRate, source: "entered by you" } },
        ...(stateTaxRate === null ? { missingInputs: ["stateTaxRate"] } : {}),
        disclaimer: "Estimates from IRS tables for 2026. Check with your payroll provider before paying. Nothing here moves money.",
        status: "calculated",
        createdAt: hrNow(),
      },
    };
  }

  registerLensAction("hr", "payroll-preview", (ctx, _a, params = {}) => {
    try {
      const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const built = buildPayRun(s, hrAid(ctx), params);
      if (built.error) return { ok: false, error: built.error };
      return { ok: true, result: { run: built.run, saved: false } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  registerLensAction("hr", "payroll-run", (ctx, _a, params = {}) => {
  try {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const built = buildPayRun(s, userId, params);
    if (built.error) return { ok: false, error: built.error };
    if (params.confirm !== true) {
      return { ok: false, error: "confirm_required", message: "Review the preview, then confirm to save this pay run.", preview: built.run };
    }
    hrListB(s.payRuns, userId).unshift(built.run);
    saveHrState();
    return { ok: true, result: { run: built.run } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("hr", "payroll-void", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const run = (s.payRuns.get(hrAid(ctx)) || []).find((r) => r.id === params.runId);
    if (!run) return { ok: false, error: "pay run not found" };
    if (run.status === "voided") return { ok: false, error: "already_voided", message: "This pay run is already voided." };
    run.status = "voided";
    run.voidedAt = hrNow();
    run.voidReason = hrClean(params.reason, 200) || null;
    saveHrState();
    return { ok: true, result: { run } };
  });

  registerLensAction("hr", "payroll-list", (ctx, _a, _params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const runs = [...(s.payRuns.get(hrAid(ctx)) || [])];
    return {
      ok: true,
      result: {
        runs,
        count: runs.length,
        ytdNet: Math.round(runs.filter((r) => r.status !== "voided").reduce((a, r) => a + r.totalNet, 0) * 100) / 100,
        ytdPaid: Math.round(runs.filter((r) => r.status !== "voided").reduce((a, r) => a + r.totalNet, 0) * 100) / 100,
      },
    };
  });

  registerLensAction("hr", "payroll-stub", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const run = (s.payRuns.get(hrAid(ctx)) || []).find((r) => r.id === params.runId);
    if (!run) return { ok: false, error: "pay run not found" };
    const stub = run.stubs.find((st) => st.employeeId === params.employeeId);
    if (!stub) return { ok: false, error: "no stub for that employee in this run" };
    return {
      ok: true,
      result: {
        stub: { ...stub, periodLabel: run.periodLabel, periodStart: run.periodStart, periodEnd: run.periodEnd, payDate: run.payDate, frequency: run.frequency, runStatus: run.status, disclaimer: run.disclaimer },
      },
    };
  });

  registerLensAction("hr", "payroll-stub-pdf", async (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const run = (s.payRuns.get(hrAid(ctx)) || []).find((r) => r.id === params.runId);
    if (!run) return { ok: false, error: "pay run not found" };
    const stub = run.stubs.find((st) => st.employeeId === params.employeeId);
    if (!stub) return { ok: false, error: "no stub for that employee in this run" };
    const buf = await buildStubPdf({ stub, run });
    return { ok: true, result: { fileName: `pay-stub-${stub.employeeName.replace(/[^A-Za-z0-9]+/g, "-")}-${run.payDate}.pdf`, mime: "application/pdf", base64: buf.toString("base64") } };
  });

  // Pay-run CSV: one row per person, so a payroll provider or an accountant can take it from here.
  registerLensAction("hr", "payroll-export", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const run = (s.payRuns.get(hrAid(ctx)) || []).find((r) => r.id === params.runId);
    if (!run) return { ok: false, error: "pay run not found" };
    const q = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
    const head = ["Employee", "Pay type", "Regular hours", "Overtime hours", "Gross", "Federal tax", "State tax", "Social Security", "Medicare", "Net (calculated)", "Period start", "Period end", "Pay date"];
    const rows = run.stubs.map((t) => [t.employeeName, t.payType, t.regularHours ?? "", t.overtimeHours ?? "", t.grossPay, t.federalTax, t.stateTax ?? "not included", t.socialSecurity, t.medicare, t.netPay, run.periodStart, run.periodEnd, run.payDate]);
    return { ok: true, result: { fileName: `pay-run-${run.payDate}.csv`, mime: "text/csv", csv: [head, ...rows].map((r) => r.map(q).join(",")).join("\n") } };
  });

  // ── Benefits enrollment ─────────────────────────────────────────────
  registerLensAction("hr", "benefit-plan-add", (ctx, _a, params = {}) => {
  try {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = hrClean(params.name, 120);
    if (!name) return { ok: false, error: "plan name required" };
    const plan = {
      id: hrId("ben"), name,
      category: ["medical", "dental", "vision", "retirement", "life", "disability"].includes(String(params.category).toLowerCase())
        ? String(params.category).toLowerCase() : "medical",
      provider: hrClean(params.provider, 120) || null,
      monthlyCost: Math.max(0, hrNum(params.monthlyCost)),
      employerContribution: Math.max(0, Math.min(100, hrNum(params.employerContribution, 0))),
      createdAt: hrNow(),
    };
    hrListB(s.benefitPlans, hrAid(ctx)).push(plan);
    saveHrState();
    return { ok: true, result: { plan } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("hr", "benefit-plan-list", (ctx, _a, _params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const plans = [...(s.benefitPlans.get(hrAid(ctx)) || [])];
    return { ok: true, result: { plans, count: plans.length } };
  });

  registerLensAction("hr", "benefit-enroll", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    if (!findEmployee(s, userId, params.employeeId)) return { ok: false, error: "employee not found" };
    const plan = (s.benefitPlans.get(userId) || []).find((p) => p.id === params.planId);
    if (!plan) return { ok: false, error: "benefit plan not found" };
    const enrolls = hrListB(s.benefitEnrollments, userId);
    const existing = enrolls.find((e) => e.employeeId === String(params.employeeId)
      && e.planId === plan.id && e.status === "enrolled");
    if (existing) return { ok: false, error: "employee already enrolled in this plan" };
    const tier = ["employee", "employee_spouse", "employee_children", "family"].includes(String(params.coverageTier))
      ? String(params.coverageTier) : "employee";
    const tierMult = { employee: 1, employee_spouse: 1.8, employee_children: 1.6, family: 2.4 }[tier];
    const grossMonthly = plan.monthlyCost * tierMult;
    const employeeMonthly = Math.round(grossMonthly * (1 - plan.employerContribution / 100) * 100) / 100;
    const enrollment = {
      id: hrId("enr"), employeeId: String(params.employeeId), planId: plan.id,
      planName: plan.name, category: plan.category, coverageTier: tier,
      employeeMonthlyCost: employeeMonthly,
      employerMonthlyCost: Math.round((grossMonthly - employeeMonthly) * 100) / 100,
      status: "enrolled", enrolledAt: hrNow(),
    };
    enrolls.push(enrollment);
    saveHrState();
    return { ok: true, result: { enrollment } };
  });

  registerLensAction("hr", "benefit-enrollment-list", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const empName = new Map((s.employees.get(userId) || []).map((e) => [e.id, e.name]));
    let enrolls = [...(s.benefitEnrollments.get(userId) || [])];
    if (params.employeeId) enrolls = enrolls.filter((e) => e.employeeId === params.employeeId);
    enrolls = enrolls.map((e) => ({ ...e, employeeName: empName.get(e.employeeId) || "(unknown)", employeeStatus: hrStatusOf(s, userId, e.employeeId) }));
    // Retain + label: the enrollment record is retained entire; the
    // enrolled count and the cost totals are CURRENT figures, so they
    // run over active employees' enrollments only.
    const countsFor = hrCountsFor(s, userId, params.employeeId);
    const active = enrolls.filter((e) => e.status === "enrolled" && countsFor(e));
    return {
      ok: true,
      result: {
        enrollments: enrolls,
        enrolledCount: active.length,
        totalEmployeeCost: Math.round(active.reduce((a, e) => a + e.employeeMonthlyCost, 0) * 100) / 100,
        totalEmployerCost: Math.round(active.reduce((a, e) => a + e.employerMonthlyCost, 0) * 100) / 100,
      },
    };
  });

  registerLensAction("hr", "benefit-waive", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const enr = (s.benefitEnrollments.get(hrAid(ctx)) || []).find((e) => e.id === params.id);
    if (!enr) return { ok: false, error: "enrollment not found" };
    enr.status = "waived";
    enr.waivedAt = hrNow();
    saveHrState();
    return { ok: true, result: { enrollment: enr } };
  });

  // ── Time / attendance clock ─────────────────────────────────────────
  const fmtClock = (iso, tz) => {
    try { return new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(iso)); } catch { return iso; }
  };

  registerLensAction("hr", "clock-in", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const emp = findEmployee(s, userId, params.employeeId);
    if (!emp) return { ok: false, error: "employee not found" };
    if (emp.status !== "active") return { ok: false, error: "not_active", message: `${emp.name} is no longer active, so they cannot clock in.` };
    const entries = hrListB(s.timeclock, userId);
    const open = entries.find((e) => e.employeeId === String(params.employeeId) && !e.clockOut);
    if (open) {
      const at = fmtClock(open.clockIn, hrTimeZone(s, userId));
      return { ok: false, error: "employee is already clocked in", code: "already_clocked_in", since: open.clockIn, entryId: open.id, message: `${emp.name} has been clocked in since ${at}. Clock out first.` };
    }
    const entry = {
      id: hrId("clk"), employeeId: String(params.employeeId),
      clockIn: hrNow(), clockOut: null, hours: 0, breakMinutes: 0, breaks: [], approved: false,
      note: hrClean(params.note, 120) || null,
    };
    entries.push(entry);
    saveHrState();
    return { ok: true, result: { entry } };
  });

  const openEntryFor = (s, userId, params) => {
    const entries = s.timeclock.get(userId) || [];
    return params.id
      ? entries.find((e) => e.id === params.id && !e.clockOut)
      : entries.find((e) => e.employeeId === String(params.employeeId) && !e.clockOut);
  };
  const closeBreak = (entry, at) => {
    const b = (entry.breaks || []).find((x) => !x.end);
    if (!b) return false;
    b.end = at;
    entry.breakMinutes = Math.round(((entry.breaks || []).reduce((a, x) => a + (x.end ? (new Date(x.end) - new Date(x.start)) / 60000 : 0), 0)) * 100) / 100;
    return true;
  };

  registerLensAction("hr", "clock-out", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const entry = openEntryFor(s, userId, params);
    if (!entry) return { ok: false, error: "no open shift to clock out" };
    const now = hrNow();
    closeBreak(entry, now); // a break left open ends with the shift
    entry.clockOut = now;
    entry.hours = shiftHours(entry);
    saveHrState();
    return { ok: true, result: { entry } };
  });

  registerLensAction("hr", "break-start", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const entry = openEntryFor(s, hrAid(ctx), params);
    if (!entry) return { ok: false, error: "no open shift", message: "Clock in before starting a break." };
    entry.breaks = entry.breaks || [];
    if (entry.breaks.some((b) => !b.end)) return { ok: false, error: "already_on_break", message: "A break is already running. End it first." };
    entry.breaks.push({ start: hrNow(), end: null });
    saveHrState();
    return { ok: true, result: { entry } };
  });

  registerLensAction("hr", "break-end", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const entry = openEntryFor(s, hrAid(ctx), params);
    if (!entry) return { ok: false, error: "no open shift", message: "There is no open shift." };
    if (!closeBreak(entry, hrNow())) return { ok: false, error: "not_on_break", message: "No break is running." };
    saveHrState();
    return { ok: true, result: { entry } };
  });

  // Missed punch: add a whole shift after the fact. Needs a reason, and stays unapproved (unpaid) until approved.
  registerLensAction("hr", "timeclock-correct", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    if (!findEmployee(s, userId, params.employeeId)) return { ok: false, error: "employee not found" };
    const inAt = new Date(params.clockIn);
    const outAt = new Date(params.clockOut);
    if (Number.isNaN(inAt.getTime()) || Number.isNaN(outAt.getTime())) return { ok: false, error: "invalid_input", message: "Give a start and end time for the shift." };
    if (outAt <= inAt) return { ok: false, error: "invalid_input", message: "The shift has to end after it starts." };
    if ((outAt - inAt) > 24 * 3600000) return { ok: false, error: "invalid_input", message: "A single shift can't be longer than 24 hours." };
    const reason = hrClean(params.reason, 200);
    if (!reason) return { ok: false, error: "reason_required", message: "Say why the punch is being added, so the record explains itself." };
    const brk = Math.max(0, Number(params.breakMinutes) || 0);
    const entry = {
      id: hrId("clk"), employeeId: String(params.employeeId),
      clockIn: inAt.toISOString(), clockOut: outAt.toISOString(), breakMinutes: brk, breaks: [], approved: false,
      source: "correction", correctionReason: reason, correctedAt: hrNow(), note: null,
    };
    entry.hours = shiftHours(entry);
    hrListB(s.timeclock, userId).push(entry);
    saveHrState();
    return { ok: true, result: { entry } };
  });

  registerLensAction("hr", "timeclock-approve", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const tz = hrTimeZone(s, userId);
    const all = s.timeclock.get(userId) || [];
    const ids = Array.isArray(params.ids) ? new Set(params.ids.map(String)) : null;
    const hit = all.filter((e) => {
      if (!e.clockOut) return false;
      if (ids) return ids.has(e.id);
      if (params.id) return e.id === params.id;
      if (params.employeeId && e.employeeId !== params.employeeId) return false;
      const d = localDate(e.clockIn, tz);
      if (params.from && d < params.from) return false;
      if (params.to && d > params.to) return false;
      return !!(params.employeeId || params.from || params.to);
    });
    const approve = params.revoke === true ? false : true;
    for (const e of hit) { e.approved = approve; e.approvedAt = approve ? hrNow() : null; }
    saveHrState();
    return { ok: true, result: { changed: hit.length, approved: approve } };
  });

  registerLensAction("hr", "hr-settings-get", (ctx) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    return { ok: true, result: { settings: { timeZone: hrTimeZone(s, userId), timeZoneSet: hrTimeZoneSet(s, userId) } } };
  });
  registerLensAction("hr", "hr-settings-set", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const cur = s.hrSettings.get(userId) || {};
    if (params.timeZone != null) {
      const tz = hrClean(params.timeZone, 60);
      if (!isValidTimeZone(tz)) return { ok: false, error: "invalid_input", field: "timeZone", message: "That is not a time zone name. Use one like America/New_York." };
      cur.timeZone = tz;
    }
    s.hrSettings.set(userId, cur);
    saveHrState();
    return { ok: true, result: { settings: { timeZone: cur.timeZone || "UTC" } } };
  });

  registerLensAction("hr", "timeclock-list", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const empName = new Map((s.employees.get(userId) || []).map((e) => [e.id, e.name]));
    let entries = [...(s.timeclock.get(userId) || [])];
    if (params.employeeId) entries = entries.filter((e) => e.employeeId === params.employeeId);
    const tz = hrTimeZone(s, userId);
    entries = entries
      .map((e) => ({ ...e, hours: e.clockOut ? shiftHours(e) : 0, employeeName: empName.get(e.employeeId) || "(unknown)", employeeStatus: hrStatusOf(s, userId, e.employeeId), onBreak: !!(e.breaks || []).find((b) => !b.end) }))
      .sort((a, b) => String(b.clockIn).localeCompare(String(a.clockIn)));
    const totalHours = Math.round(entries.reduce((a, e) => a + (e.hours || 0), 0) * 100) / 100;
    const countsFor = hrCountsFor(s, userId, params.employeeId);
    return {
      ok: true,
      result: {
        entries, timeZone: tz, timeZoneSet: hrTimeZoneSet(s, userId),
        totalHours,
        pendingApproval: entries.filter((e) => e.clockOut && !e.approved && countsFor(e)).length,
        openShifts: entries.filter((e) => !e.clockOut && countsFor(e)).length,
      },
    };
  });

  // Weekly timesheet: hours per person per day for the Monday-Sunday week holding `date`, with weekly overtime.
  registerLensAction("hr", "timesheet-week", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const tz = hrTimeZone(s, userId);
    const day = hrDay(params.date) || localDate(hrNow(), tz);
    if (!isValidDay(day)) return { ok: false, error: "invalid_input", message: "Give a real date." };
    const start = weekStart(day);
    const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
    const people = (s.employees.get(userId) || []).filter((e) => e.status === "active" || true);
    const clock = s.timeclock.get(userId) || [];
    const rows = people.map((e) => {
      const mine = clock.filter((c) => c.employeeId === e.id && c.clockOut);
      const perDay = days.map((d) => Math.round(mine.filter((c) => localDate(c.clockIn, tz) === d).reduce((a, c) => a + shiftHours(c), 0) * 100) / 100);
      const total = Math.round(perDay.reduce((a, b) => a + b, 0) * 100) / 100;
      return { employeeId: e.id, employeeName: e.name, perDay, total, overtime: Math.round(Math.max(0, total - 40) * 100) / 100 };
    }).filter((r) => r.total > 0);
    return { ok: true, result: { weekStart: start, days, timeZone: tz, rows } };
  });

  registerLensAction("hr", "timeclock-export", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const tz = hrTimeZone(s, userId);
    const empName = new Map((s.employees.get(userId) || []).map((e) => [e.id, e.name]));
    const q = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
    const rows = (s.timeclock.get(userId) || []).filter((e) => e.clockOut).sort((a, b) => String(a.clockIn).localeCompare(String(b.clockIn)))
      .filter((e) => !params.employeeId || e.employeeId === params.employeeId)
      .map((e) => [empName.get(e.employeeId) || "", localDate(e.clockIn, tz), e.clockIn, e.clockOut, e.breakMinutes || 0, shiftHours(e), e.approved ? "yes" : "no", e.source === "correction" ? e.correctionReason : ""]);
    const head = ["Employee", "Date", "Clock in (UTC)", "Clock out (UTC)", "Break minutes", "Hours", "Approved", "Added by correction"];
    return { ok: true, result: { fileName: "timesheets.csv", mime: "text/csv", timeZone: tz, csv: [head, ...rows].map((r) => r.map(q).join(",")).join("\n") } };
  });

  // ── Worker accounts ─────────────────────────────────────────────────
  // A worker signs in as THEMSELVES with an invite link the owner made for one employee. From then on
  // every worker action finds the worker through their own account and forces that one employee: there is
  // no employeeId parameter to point at anyone else, and the owner cannot act as the worker.
  const INVITE_DAYS = 7;

  registerLensAction("hr", "worker-invite-create", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const emp = findEmployee(s, userId, params.employeeId);
    if (!emp) return { ok: false, error: "employee not found" };
    if (emp.status !== "active") return { ok: false, error: "not_active", message: `${emp.name} is no longer active.` };
    for (const [tok, inv] of s.workerInvites) if (inv.ownerId === userId && inv.employeeId === emp.id && !inv.usedBy) s.workerInvites.delete(tok);
    const token = randomBytes(24).toString("hex");
    const expiresAt = new Date(Date.now() + INVITE_DAYS * 86400000).toISOString();
    s.workerInvites.set(token, { ownerId: userId, employeeId: emp.id, createdAt: hrNow(), expiresAt, usedBy: null });
    saveHrState();
    return { ok: true, result: { token, expiresAt, path: `/lenses/hr?invite=${token}`, employeeName: emp.name } };
  });

  registerLensAction("hr", "worker-access-list", (ctx) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const emps = s.employees.get(userId) || [];
    const linked = new Map();
    for (const [, l] of s.workerLinks) if (l.ownerId === userId) linked.set(l.employeeId, l.linkedAt);
    const pending = new Set();
    for (const inv of s.workerInvites.values()) if (inv.ownerId === userId && !inv.usedBy && inv.expiresAt > hrNow()) pending.add(inv.employeeId);
    return { ok: true, result: { people: emps.filter((e) => e.status === "active").map((e) => ({ employeeId: e.id, name: e.name, hasAccess: linked.has(e.id), linkedAt: linked.get(e.id) || null, invitePending: pending.has(e.id) })) } };
  });

  registerLensAction("hr", "worker-access-revoke", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    let removed = 0;
    for (const [uid, l] of [...s.workerLinks]) if (l.ownerId === userId && l.employeeId === params.employeeId) { s.workerLinks.delete(uid); removed += 1; }
    for (const [tok, inv] of [...s.workerInvites]) if (inv.ownerId === userId && inv.employeeId === params.employeeId) { s.workerInvites.delete(tok); removed += 1; }
    saveHrState();
    return { ok: true, result: { removed } };
  });

  registerLensAction("hr", "worker-claim-invite", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const me = hrAid(ctx);
    if (me === "anon") return { ok: false, error: "sign_in_required", message: "Sign in first, then open the invite link again." };
    const inv = s.workerInvites.get(String(params.token || ""));
    if (!inv) return { ok: false, error: "invite_invalid", message: "This invite link is not valid. Ask your manager for a new one." };
    if (inv.usedBy) return { ok: false, error: "invite_used", message: "This invite link was already used. Ask your manager for a new one." };
    if (inv.expiresAt < hrNow()) return { ok: false, error: "invite_expired", message: "This invite link has expired. Ask your manager for a new one." };
    if (inv.ownerId === me) return { ok: false, error: "owner_cannot_claim", message: "This invite is for your worker. Send it to them to open on their own account." };
    if (s.workerLinks.has(me)) return { ok: false, error: "already_linked", message: "This account is already linked to a job." };
    const emp = findEmployee(s, inv.ownerId, inv.employeeId);
    if (!emp || emp.status !== "active") return { ok: false, error: "invite_invalid", message: "This invite link is not valid. Ask your manager for a new one." };
    s.workerLinks.set(me, { ownerId: inv.ownerId, employeeId: inv.employeeId, linkedAt: hrNow() });
    inv.usedBy = me;
    saveHrState();
    return { ok: true, result: { employeeName: emp.name } };
  });

  // Resolves the calling worker to their one employee. Everything below goes through this.
  const workerOf = (ctx) => {
    const s = getHrState(); if (!s) return { error: { ok: false, error: "STATE unavailable" } };
    const me = hrAid(ctx);
    const link = s.workerLinks.get(me);
    if (!link) return { error: { ok: false, error: "not_linked", message: "This account is not linked to a job yet. Open the invite link from your manager." } };
    const emp = findEmployee(s, link.ownerId, link.employeeId);
    if (!emp || emp.status !== "active") return { error: { ok: false, error: "not_active", message: "Your access has ended." } };
    return { s, ownerId: link.ownerId, emp, ownerCtx: { actor: { userId: link.ownerId }, userId: link.ownerId } };
  };

  registerLensAction("hr", "me-summary", (ctx) => {
    const w = workerOf(ctx); if (w.error) return w.error;
    const { s, ownerId, emp } = w;
    const tz = hrTimeZone(s, ownerId);
    const mine = (s.timeclock.get(ownerId) || []).filter((e) => e.employeeId === emp.id);
    const open = mine.find((e) => !e.clockOut) || null;
    const week = weekStart(localDate(hrNow(), tz));
    const weekHours = Math.round(mine.filter((e) => e.clockOut && localDate(e.clockIn, tz) >= week).reduce((a, e) => a + shiftHours(e), 0) * 100) / 100;
    const recent = mine.filter((e) => e.clockOut).sort((a, b) => String(b.clockIn).localeCompare(String(a.clockIn))).slice(0, 14)
      .map((e) => ({ id: e.id, clockIn: e.clockIn, clockOut: e.clockOut, hours: shiftHours(e), approved: !!e.approved }));
    const year = new Date().getFullYear();
    const approved = (s.timeoff.get(ownerId) || []).filter((r) => r.employeeId === emp.id && r.status === "approved" && new Date(r.startDate).getFullYear() === year);
    const balances = Object.entries(PTO_ACCRUAL).map(([kind, annual]) => {
      const accrued = proratedAccrual(annual, emp.hireDate, year);
      const used = approved.filter((r) => r.kind === kind).reduce((a, r) => a + r.days, 0);
      return { kind, accrued, used, remaining: Math.round((accrued - used) * 2) / 2 };
    });
    const requests = (s.timeoff.get(ownerId) || []).filter((r) => r.employeeId === emp.id).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 20);
    const stubs = [];
    for (const run of s.payRuns.get(ownerId) || []) {
      if (run.status === "voided") continue;
      const st = run.stubs.find((x) => x.employeeId === emp.id);
      if (st) stubs.push({ runId: run.id, payDate: run.payDate, periodStart: run.periodStart, periodEnd: run.periodEnd, net: st.netPay });
    }
    return {
      ok: true,
      result: {
        profile: { id: emp.id, name: emp.name, title: emp.title, department: emp.department, email: emp.email, phone: emp.phone || null },
        timeZone: tz,
        clock: { open: open ? { since: open.clockIn, onBreak: !!(open.breaks || []).find((b) => !b.end) } : null, weekHours },
        recentShifts: recent, balances, requests, stubs,
      },
    };
  });

  const asWorker = (name, build) => registerLensAction("hr", name, (ctx, _a, params = {}) => {
    const w = workerOf(ctx); if (w.error) return w.error;
    return HR_HANDLERS.get(build.use)(w.ownerCtx, null, { ...build.pick(params), employeeId: w.emp.id });
  });
  asWorker("me-clock-in", { use: "clock-in", pick: () => ({}) });
  asWorker("me-clock-out", { use: "clock-out", pick: () => ({}) });
  asWorker("me-break-start", { use: "break-start", pick: () => ({}) });
  asWorker("me-break-end", { use: "break-end", pick: () => ({}) });
  asWorker("me-timeoff-request", { use: "timeoff-request", pick: (p) => ({ kind: p.kind, days: p.days, startDate: p.startDate, endDate: p.endDate, note: p.note }) });
  asWorker("me-update-contact", { use: "self-service-update", pick: (p) => ({ email: p.email, phone: p.phone, address: p.address, emergencyContact: p.emergencyContact }) });

  registerLensAction("hr", "me-stub-pdf", (ctx, _a, params = {}) => {
    const w = workerOf(ctx); if (w.error) return w.error;
    return HR_HANDLERS.get("payroll-stub-pdf")(w.ownerCtx, null, { runId: params.runId, employeeId: w.emp.id });
  });

  registerLensAction("hr", "me-stub", (ctx, _a, params = {}) => {
    const w = workerOf(ctx); if (w.error) return w.error;
    return HR_HANDLERS.get("payroll-stub")(w.ownerCtx, null, { runId: params.runId, employeeId: w.emp.id });
  });

  // ── Learning management ─────────────────────────────────────────────
  registerLensAction("hr", "course-add", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const title = hrClean(params.title, 140);
    if (!title) return { ok: false, error: "course title required" };
    const course = {
      id: hrId("crs"), title,
      category: hrClean(params.category, 50).toLowerCase() || "general",
      description: hrClean(params.description, 600) || null,
      durationHours: Math.max(0, hrNum(params.durationHours)),
      mandatory: params.mandatory === true,
      createdAt: hrNow(),
    };
    hrListB(s.courses, hrAid(ctx)).push(course);
    saveHrState();
    return { ok: true, result: { course } };
  });

  registerLensAction("hr", "course-list", (ctx, _a, _params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const assignments = s.courseAssignments.get(userId) || [];
    const activeIds = hrActiveIds(s, userId);
    const courses = (s.courses.get(userId) || []).map((c) => {
      const a = assignments.filter((x) => x.courseId === c.id && activeIds.has(x.employeeId));
      return {
        ...c,
        assignedCount: a.length,
        completedCount: a.filter((x) => x.status === "completed").length,
      };
    });
    return { ok: true, result: { courses, count: courses.length } };
  });

  registerLensAction("hr", "course-assign", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    if (!findEmployee(s, userId, params.employeeId)) return { ok: false, error: "employee not found" };
    const course = (s.courses.get(userId) || []).find((c) => c.id === params.courseId);
    if (!course) return { ok: false, error: "course not found" };
    const assigns = hrListB(s.courseAssignments, userId);
    if (assigns.some((a) => a.employeeId === String(params.employeeId) && a.courseId === course.id)) {
      return { ok: false, error: "employee already assigned this course" };
    }
    const assignment = {
      id: hrId("asg"), employeeId: String(params.employeeId), courseId: course.id,
      courseTitle: course.title,
      dueDate: hrDay(params.dueDate) || null,
      progress: 0, status: "assigned",
      assignedAt: hrNow(), completedAt: null,
    };
    assigns.push(assignment);
    saveHrState();
    return { ok: true, result: { assignment } };
  });

  registerLensAction("hr", "course-progress", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const assignment = (s.courseAssignments.get(hrAid(ctx)) || []).find((a) => a.id === params.id);
    if (!assignment) return { ok: false, error: "assignment not found" };
    assignment.progress = Math.max(0, Math.min(100, Math.round(hrNum(params.progress))));
    if (assignment.progress >= 100) {
      assignment.status = "completed";
      assignment.completedAt = assignment.completedAt || hrNow();
    } else if (assignment.progress > 0) {
      assignment.status = "in_progress";
      assignment.completedAt = null;
    } else {
      assignment.status = "assigned";
      assignment.completedAt = null;
    }
    saveHrState();
    return { ok: true, result: { assignment } };
  });

  registerLensAction("hr", "course-assignment-list", (ctx, _a, params = {}) => {
  try {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const empName = new Map((s.employees.get(userId) || []).map((e) => [e.id, e.name]));
    let assigns = [...(s.courseAssignments.get(userId) || [])];
    if (params.employeeId) assigns = assigns.filter((a) => a.employeeId === params.employeeId);
    if (params.courseId) assigns = assigns.filter((a) => a.courseId === params.courseId);
    assigns = assigns.map((a) => ({ ...a, employeeName: empName.get(a.employeeId) || "(unknown)", employeeStatus: hrStatusOf(s, userId, a.employeeId) }));
    const countsFor = hrCountsFor(s, userId, params.employeeId);
    return {
      ok: true,
      result: {
        assignments: assigns,
        completed: assigns.filter((a) => a.status === "completed" && countsFor(a)).length,
        overdue: assigns.filter((a) => a.status !== "completed" && countsFor(a) && a.dueDate
          && a.dueDate < hrDay(hrNow())).length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Compliance acknowledgement ──────────────────────────────────────
  registerLensAction("hr", "compliance-doc-add", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const title = hrClean(params.title, 140);
    if (!title) return { ok: false, error: "document title required" };
    const doc = {
      id: hrId("cmp"), title,
      category: hrClean(params.category, 50).toLowerCase() || "policy",
      body: hrClean(params.body, 4000) || null,
      version: hrClean(params.version, 20) || "1.0",
      dueDate: hrDay(params.dueDate) || null,
      createdAt: hrNow(),
    };
    hrListB(s.complianceDocs, hrAid(ctx)).push(doc);
    saveHrState();
    return { ok: true, result: { document: doc } };
  });

  registerLensAction("hr", "compliance-doc-list", (ctx, _a, _params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const acks = s.complianceAcks.get(userId) || [];
    const activeEmps = (s.employees.get(userId) || []).filter((e) => e.status === "active");
    const activeIds = new Set(activeEmps.map((e) => e.id));
    const docs = (s.complianceDocs.get(userId) || []).map((d) => {
      // Statistics rule (HR F4): a document's counts run over CURRENT active
      // employees only — the same rule compliance-status applies org-wide.
      // Counting a departed employee's acknowledgement in the numerator while
      // dividing by the active roster printed "1 acked / 0 pending · 0%".
      const a = acks.filter((x) => x.docId === d.id && x.version === d.version
        && activeIds.has(x.employeeId));
      return {
        ...d,
        acknowledgedCount: a.length,
        pendingCount: Math.max(0, activeEmps.length - a.length),
        acknowledgedRate: activeEmps.length
          ? Math.round((a.length / activeEmps.length) * 100) : 0,
      };
    });
    return { ok: true, result: { documents: docs, count: docs.length } };
  });

  registerLensAction("hr", "compliance-acknowledge", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    if (!findEmployee(s, userId, params.employeeId)) return { ok: false, error: "employee not found" };
    const doc = (s.complianceDocs.get(userId) || []).find((d) => d.id === params.docId);
    if (!doc) return { ok: false, error: "compliance document not found" };
    const acks = hrListB(s.complianceAcks, userId);
    if (acks.some((a) => a.employeeId === String(params.employeeId)
      && a.docId === doc.id && a.version === doc.version)) {
      return { ok: false, error: "already acknowledged this version" };
    }
    const ack = {
      id: hrId("ack"), employeeId: String(params.employeeId),
      docId: doc.id, docTitle: doc.title, version: doc.version,
      acknowledgedAt: hrNow(),
    };
    acks.push(ack);
    saveHrState();
    return { ok: true, result: { acknowledgement: ack } };
  });

  registerLensAction("hr", "compliance-status", (ctx, _a, params = {}) => {
  try {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const docs = s.complianceDocs.get(userId) || [];
    const acks = s.complianceAcks.get(userId) || [];
    if (params.employeeId) {
      if (!findEmployee(s, userId, params.employeeId)) return { ok: false, error: "employee not found" };
      const rows = docs.map((d) => {
        const got = acks.find((a) => a.employeeId === params.employeeId
          && a.docId === d.id && a.version === d.version);
        return {
          docId: d.id, title: d.title, version: d.version, category: d.category,
          dueDate: d.dueDate,
          acknowledged: !!got,
          acknowledgedAt: got ? got.acknowledgedAt : null,
        };
      });
      return {
        ok: true,
        result: {
          documents: rows,
          outstanding: rows.filter((r) => !r.acknowledged).length,
        },
      };
    }
    const activeEmps = (s.employees.get(userId) || []).filter((e) => e.status === "active");
    const totalRequired = activeEmps.length * docs.length;
    const totalAcked = acks.filter((a) =>
      docs.some((d) => d.id === a.docId && d.version === a.version)
      && activeEmps.some((e) => e.id === a.employeeId)).length;
    const complianceMeasured = measuredPercent(
      totalRequired,
      totalRequired ? Math.round((totalAcked / totalRequired) * 100) : null,
    );
    return {
      ok: true,
      result: {
        totalRequired,
        totalAcknowledged: totalAcked,
        compliancePct: complianceMeasured.value,
        reason: complianceMeasured.reason,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── I-9 / E-Verify employment eligibility ───────────────────────────
  // Real USCIS Form I-9 categories (not invented): List A documents
  // establish BOTH identity and employment authorization on their own
  // (US passport, permanent resident/"green" card, employment
  // authorization document); the remaining entries are the common
  // List B (identity) + List C (employment authorization) combinations
  // an employer records together. Follows the compliance-doc-* shape:
  // one record per submission, workspace-scoped Map, explicit-enum
  // validation instead of the silent-default style used for cosmetic
  // fields elsewhere in this file — a compliance record with a bad
  // document type or status must fail loudly, not coerce.
  const I9_DOCUMENT_TYPES = [
    "us_passport", "permanent_resident_card", "employment_authorization_document",
    "drivers_license_ssn_card", "state_id_ssn_card", "foreign_passport_i94", "other",
  ];
  const I9_STATUSES = ["pending", "verified", "rejected", "expired"];
  const I9_EVERIFY_STATUSES = [
    "not_submitted", "pending", "employment_authorized",
    "tentative_nonconfirmation", "final_nonconfirmation", "closed",
  ];
  // Documents that are inherently time-limited must carry an expiration
  // date at intake — an EAD with no expiration is an incomplete record,
  // not a valid "no expiration" I-9.
  const I9_ALWAYS_EXPIRES = new Set(["employment_authorization_document", "foreign_passport_i94"]);

  // Lazily flips verified/pending records whose expirationDate has
  // passed into "expired" and persists the change. Mirrors the
  // acknowledgedRate-style derived-field pattern in compliance-doc-list,
  // but here the derived fact (expired) is also the source of truth for
  // future i9-verify calls, so it's persisted rather than computed
  // fresh on every read.
  function sweepI9Expirations(s, userId) {
    const recs = s.i9Records.get(userId) || [];
    const today = hrDay(hrNow());
    let changed = false;
    for (const r of recs) {
      // Migration: older records kept the whole document number. Keep the last 4 only (idempotent).
      if (r.documentIdentifier != null) {
        if (!r.documentLast4) r.documentLast4 = last4(r.documentIdentifier) || null;
        delete r.documentIdentifier;
        changed = true;
      }
      if (!r.section2DueDate) {
        const emp = (s.employees.get(userId) || []).find((e) => e.id === r.employeeId);
        if (emp?.hireDate && isValidDay(emp.hireDate)) { r.section2DueDate = addBusinessDays(emp.hireDate, 3); changed = true; }
      }
      if ((r.status === "verified" || r.status === "pending") && r.expirationDate && r.expirationDate < today) {
        r.status = "expired";
        changed = true;
      }
    }
    if (changed) saveHrState();
    return recs;
  }

  registerLensAction("hr", "i9-add", (ctx, _a, params = {}) => {
  try {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    if (!findEmployee(s, userId, params.employeeId)) return { ok: false, error: "employee not found" };
    const documentType = hrClean(params.documentType, 60).toLowerCase();
    if (!I9_DOCUMENT_TYPES.includes(documentType)) {
      return { ok: false, error: `invalid document type; must be one of ${I9_DOCUMENT_TYPES.join(", ")}` };
    }
    const expirationDate = hrDay(params.expirationDate) || null;
    if (I9_ALWAYS_EXPIRES.has(documentType) && !expirationDate) {
      return { ok: false, error: "this document type requires an expirationDate" };
    }
    // Only the last 4 of a document number is ever stored. A longer value is refused, not trimmed.
    const rawId = String(params.documentLast4 ?? params.documentIdentifier ?? "").replace(/\s+/g, "");
    if (rawId.length > 4) {
      return { ok: false, error: "invalid_input", field: "documentLast4", message: "Enter only the last 4 characters of the document number. The full number is never stored." };
    }
    const emp = findEmployee(s, userId, params.employeeId);
    const record = {
      id: hrId("i9"),
      employeeId: String(params.employeeId),
      documentType,
      documentLast4: rawId || null,
      section2DueDate: emp?.hireDate && isValidDay(emp.hireDate) ? addBusinessDays(emp.hireDate, 3) : null,
      issuingAuthority: hrClean(params.issuingAuthority, 80) || null,
      section2CompletedBy: hrClean(params.section2CompletedBy, 120) || null,
      status: "pending",
      verifiedAt: null,
      rejectedAt: null,
      rejectionReason: null,
      expirationDate,
      everifyCaseNumber: null,
      everifyStatus: "not_submitted",
      everifySubmittedAt: null,
      attachedDocumentIds: [],
      notes: hrClean(params.notes, 500) || null,
      createdAt: hrNow(),
    };
    hrListB(s.i9Records, userId).push(record);
    saveHrState();
    return { ok: true, result: { record } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("hr", "i9-list", (ctx, _a, params = {}) => {
  try {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const recs = sweepI9Expirations(s, userId);
    const empName = new Map((s.employees.get(userId) || []).map((e) => [e.id, e.name]));
    const today = hrDay(hrNow());
    let rows = [...recs];
    if (params.employeeId) rows = rows.filter((r) => r.employeeId === params.employeeId);
    if (params.status) {
      const st = String(params.status).toLowerCase();
      rows = rows.filter((r) => r.status === st);
    }
    rows = rows.map((r) => ({
      ...r,
      employeeName: empName.get(r.employeeId) || "(unknown)",
      daysUntilExpiration: r.expirationDate
        ? Math.round((new Date(r.expirationDate) - new Date(today)) / 86400000) : null,
    })).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return { ok: true, result: { records: rows, count: rows.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("hr", "i9-verify", (ctx, _a, params = {}) => {
  try {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const rec = (s.i9Records.get(userId) || []).find((r) => r.id === params.id);
    if (!rec) return { ok: false, error: "I-9 record not found" };
    if (rec.status === "rejected") return { ok: false, error: "cannot verify a rejected I-9 record" };
    if (rec.status === "expired") return { ok: false, error: "cannot verify an expired I-9 record; create a new record" };
    if (params.expirationDate != null) {
      const exp = hrDay(params.expirationDate);
      if (exp) rec.expirationDate = exp;
    }
    if (I9_ALWAYS_EXPIRES.has(rec.documentType) && !rec.expirationDate) {
      return { ok: false, error: "this document type requires an expirationDate before it can be verified" };
    }
    rec.status = "verified";
    rec.verifiedAt = hrNow();
    saveHrState();
    return { ok: true, result: { record: rec } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("hr", "i9-reject", (ctx, _a, params = {}) => {
  try {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const rec = (s.i9Records.get(userId) || []).find((r) => r.id === params.id);
    if (!rec) return { ok: false, error: "I-9 record not found" };
    if (rec.status === "rejected") return { ok: false, error: "already rejected" };
    rec.status = "rejected";
    rec.rejectedAt = hrNow();
    rec.rejectionReason = hrClean(params.reason, 300) || "document did not establish identity or employment authorization";
    saveHrState();
    return { ok: true, result: { record: rec } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // E-Verify case submission — a Final Nonconfirmation is a real
  // employment-eligibility failure, so it cascades into rejecting the
  // underlying I-9 record rather than leaving the record "verified"
  // while its E-Verify case says the person isn't authorized.
  registerLensAction("hr", "i9-everify-submit", (ctx, _a, params = {}) => {
  try {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const rec = (s.i9Records.get(userId) || []).find((r) => r.id === params.id);
    if (!rec) return { ok: false, error: "I-9 record not found" };
    const caseNumber = hrClean(params.caseNumber, 40);
    if (!caseNumber) return { ok: false, error: "E-Verify caseNumber required" };
    const status = hrClean(params.status, 40).toLowerCase();
    if (!I9_EVERIFY_STATUSES.includes(status)) {
      return { ok: false, error: `invalid E-Verify status; must be one of ${I9_EVERIFY_STATUSES.join(", ")}` };
    }
    rec.everifyCaseNumber = caseNumber;
    rec.everifyStatus = status;
    rec.everifySubmittedAt = hrNow();
    if (status === "final_nonconfirmation" && rec.status !== "rejected") {
      rec.status = "rejected";
      rec.rejectedAt = hrNow();
      rec.rejectionReason = "E-Verify Final Nonconfirmation";
    }
    saveHrState();
    return { ok: true, result: { record: rec } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // Reuses the existing hr-document-add store (kind: "i9_support") instead
  // of a parallel upload pipeline, per the domain's document-tracking
  // convention (metadata record — title/kind/employeeId — with no binary
  // storage layer, same as compliance-doc-* and hr-document-*), and links
  // the resulting doc id back onto the I-9 record.
  registerLensAction("hr", "i9-document-attach", (ctx, _a, params = {}) => {
  try {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const rec = (s.i9Records.get(userId) || []).find((r) => r.id === params.id);
    if (!rec) return { ok: false, error: "I-9 record not found" };
    const title = hrClean(params.title, 120);
    if (!title) return { ok: false, error: "document title required" };
    const doc = {
      id: hrId("doc"), employeeId: rec.employeeId, title,
      kind: "i9_support", createdAt: hrNow(),
    };
    hrListB(s.hrDocuments, userId).push(doc);
    rec.attachedDocumentIds = [...(rec.attachedDocumentIds || []), doc.id];
    saveHrState();
    return { ok: true, result: { document: doc, record: rec } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // Org-wide (no employeeId) or per-employee I-9/E-Verify compliance
  // view. Mirrors compliance-status's per-employee vs. org-wide branch.
  // "Overdue" follows the real Form I-9 rule: Section 2 must be
  // completed within 3 business days of the employee's first day of
  // work — approximated here as 3 calendar days (the codebase has no
  // business-day calendar primitive), documented rather than silently
  // wrong.
  registerLensAction("hr", "i9-status", (ctx, _a, params = {}) => {
  try {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const recs = sweepI9Expirations(s, userId);
    if (params.employeeId) {
      if (!findEmployee(s, userId, params.employeeId)) return { ok: false, error: "employee not found" };
      const rows = recs.filter((r) => r.employeeId === params.employeeId);
      return {
        ok: true,
        result: {
          records: rows,
          hasVerified: rows.some((r) => r.status === "verified"),
        },
      };
    }
    const activeEmps = (s.employees.get(userId) || []).filter((e) => e.status === "active");
    const today = hrDay(hrNow());
    const verifiedEmployeeIds = new Set(recs.filter((r) => r.status === "verified").map((r) => r.employeeId));
    const anyRecordEmployeeIds = new Set(recs.map((r) => r.employeeId));
    // 3-day I-9 deadline: milliseconds since hire vs. 3 days, floored at 0.
    const THREE_DAYS_MS = 3 * 86400000;
    const overdue = activeEmps.filter((e) =>
      !anyRecordEmployeeIds.has(e.id)
      && (new Date(today) - new Date(e.hireDate || today)) > THREE_DAYS_MS).length;
    const verifiedCount = activeEmps.filter((e) => verifiedEmployeeIds.has(e.id)).length;
    // Statistics rule (HR F5): "missing" means NO record on file. An employee
    // with a record that is not yet verified is PENDING — a distinct count —
    // not missing; the old active-minus-verified figure called a filed,
    // pending I-9 missing.
    const missingCount = activeEmps.filter((e) => !anyRecordEmployeeIds.has(e.id)).length;
    const pendingCount = activeEmps.filter((e) =>
      anyRecordEmployeeIds.has(e.id) && !verifiedEmployeeIds.has(e.id)).length;
    const i9Measured = measuredPercent(
      activeEmps.length,
      activeEmps.length ? Math.round((verifiedCount / activeEmps.length) * 100) : null,
    );
    return {
      ok: true,
      result: {
        activeEmployees: activeEmps.length,
        verified: verifiedCount,
        pending: pendingCount,
        missing: missingCount,
        overdue,
        compliancePct: i9Measured.value,
        reason: i9Measured.reason,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Employee self-service portal ────────────────────────────────────
  // Read-only consolidated view for one employee: profile, time-off
  // balance + history, benefits, paystubs, courses, compliance, goals.
  registerLensAction("hr", "self-service-summary", (ctx, _a, params = {}) => {
  try {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const emp = findEmployee(s, userId, params.employeeId);
    if (!emp) return { ok: false, error: "employee not found" };
    const year = new Date().getFullYear();
    const myTimeoff = (s.timeoff.get(userId) || []).filter((r) => r.employeeId === emp.id);
    const approved = myTimeoff.filter((r) => r.status === "approved"
      && new Date(r.startDate).getFullYear() === year);
    const balances = Object.entries(PTO_ACCRUAL).map(([kind, annual]) => {
      const accrued = proratedAccrual(annual, emp.hireDate, year);
      const used = approved.filter((r) => r.kind === kind).reduce((a, r) => a + r.days, 0);
      return { kind, accrued, used: Math.round(used * 2) / 2, remaining: Math.round((accrued - used) * 2) / 2 };
    });
    const myEnroll = (s.benefitEnrollments.get(userId) || [])
      .filter((e) => e.employeeId === emp.id && e.status === "enrolled");
    const myStubs = [];
    for (const run of (s.payRuns.get(userId) || [])) {
      if (run.status === "voided") continue;
      const st = run.stubs.find((x) => x.employeeId === emp.id);
      if (st) myStubs.push({ ...st, periodLabel: run.periodLabel, payDate: run.payDate, runId: run.id });
    }
    const myCourses = (s.courseAssignments.get(userId) || []).filter((a) => a.employeeId === emp.id);
    const cmpDocs = s.complianceDocs.get(userId) || [];
    const myAcks = s.complianceAcks.get(userId) || [];
    const complianceOutstanding = cmpDocs.filter((d) =>
      !myAcks.some((a) => a.employeeId === emp.id && a.docId === d.id && a.version === d.version)).length;
    const myGoals = (s.goals.get(userId) || []).filter((g) => g.employeeId === emp.id);
    return {
      ok: true,
      result: {
        profile: {
          id: emp.id, name: emp.name, title: emp.title,
          department: emp.department, email: emp.email,
          hireDate: emp.hireDate, employmentType: emp.employmentType,
          status: emp.status,
        },
        timeoffBalances: balances,
        timeoffRequests: myTimeoff.sort((a, b) => String(b.startDate).localeCompare(String(a.startDate))),
        benefits: myEnroll,
        paystubs: myStubs.sort((a, b) => String(b.payDate).localeCompare(String(a.payDate))),
        courses: myCourses,
        goals: myGoals,
        complianceOutstanding,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("hr", "self-service-update", (ctx, _a, params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const emp = findEmployee(s, hrAid(ctx), params.employeeId);
    if (!emp) return { ok: false, error: "employee not found" };
    // Self-service: an employee may only edit contact fields, never
    // salary / title / department / manager / status.
    if (params.email != null) emp.email = hrClean(params.email, 160) || null;
    if (params.phone != null) emp.phone = hrClean(params.phone, 40) || null;
    if (params.address != null) emp.address = hrClean(params.address, 240) || null;
    if (params.emergencyContact != null) {
      emp.emergencyContact = hrClean(params.emergencyContact, 200) || null;
    }
    saveHrState();
    return {
      ok: true,
      result: {
        profile: {
          id: emp.id, name: emp.name, email: emp.email,
          phone: emp.phone || null, address: emp.address || null,
          emergencyContact: emp.emergencyContact || null,
        },
      },
    };
  });

  // ── Org-wide analytics ──────────────────────────────────────────────
  registerLensAction("hr", "workforce-analytics", (ctx, _a, _params = {}) => {
  try {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const emps = s.employees.get(userId) || [];
    const active = emps.filter((e) => e.status === "active");
    const now = Date.now();

    // Tenure distribution (years on record from hireDate).
    const tenureBuckets = { "<1y": 0, "1-2y": 0, "2-5y": 0, "5-10y": 0, "10y+": 0 };
    let tenureSum = 0;
    for (const e of active) {
      const years = e.hireDate
        ? (now - new Date(e.hireDate).getTime()) / (365.25 * 86400000) : 0;
      tenureSum += years;
      if (years < 1) tenureBuckets["<1y"]++;
      else if (years < 2) tenureBuckets["1-2y"]++;
      else if (years < 5) tenureBuckets["2-5y"]++;
      else if (years < 10) tenureBuckets["5-10y"]++;
      else tenureBuckets["10y+"]++;
    }

    // Compensation distribution (quintile bands across active salaries).
    const salaries = active.map((e) => hrNum(e.salary)).filter((v) => v > 0).sort((a, b) => a - b);
    const compStats = salaries.length ? {
      min: salaries[0],
      max: salaries[salaries.length - 1],
      median: salaries[Math.floor(salaries.length / 2)],
      mean: Math.round(salaries.reduce((a, v) => a + v, 0) / salaries.length),
      p25: salaries[Math.floor(salaries.length * 0.25)],
      p75: salaries[Math.floor(salaries.length * 0.75)],
    } : { min: 0, max: 0, median: 0, mean: 0, p25: 0, p75: 0 };
    const range = compStats.max - compStats.min || 1;
    const compBands = ["band1", "band2", "band3", "band4", "band5"]
      .map((label, i) => ({
        label,
        lower: Math.round(compStats.min + (range / 5) * i),
        upper: Math.round(compStats.min + (range / 5) * (i + 1)),
        count: salaries.filter((v) => {
          const lo = compStats.min + (range / 5) * i;
          const hi = compStats.min + (range / 5) * (i + 1);
          return i === 4 ? v >= lo && v <= hi : v >= lo && v < hi;
        }).length,
      }));

    // Department headcount + payroll.
    const byDept = {};
    for (const e of active) {
      if (!byDept[e.department]) byDept[e.department] = { headcount: 0, payroll: 0 };
      byDept[e.department].headcount++;
      byDept[e.department].payroll += hrNum(e.salary);
    }
    const departments = Object.entries(byDept)
      .map(([department, v]) => ({
        department, headcount: v.headcount,
        payroll: Math.round(v.payroll),
        avgSalary: v.headcount ? Math.round(v.payroll / v.headcount) : 0,
      }))
      .sort((a, b) => b.headcount - a.headcount);

    // Employment-type mix (a stand-in diversity dimension — derived
    // wholly from real employmentType data, never fabricated).
    const byType = {};
    for (const e of active) byType[e.employmentType] = (byType[e.employmentType] || 0) + 1;

    return {
      ok: true,
      result: {
        headcount: active.length,
        terminated: emps.filter((e) => e.status === "terminated").length,
        avgTenureYears: active.length ? Math.round((tenureSum / active.length) * 10) / 10 : 0,
        tenureDistribution: tenureBuckets,
        compensation: compStats,
        compensationBands: compBands,
        departments,
        employmentTypeMix: byType,
        annualPayroll: Math.round(active.reduce((a, e) => a + hrNum(e.salary), 0)),
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Dashboard ───────────────────────────────────────────────────────
  registerLensAction("hr", "hr-dashboard", (ctx, _a, _params = {}) => {
    const s = getHrState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = hrAid(ctx);
    const emps = s.employees.get(userId) || [];
    const active = emps.filter((e) => e.status === "active");
    const activeIds = new Set(active.map((e) => e.id));
    const jobs = s.jobs.get(userId) || [];
    return {
      ok: true,
      result: {
        headcount: active.length,
        departments: new Set(active.map((e) => e.department)).size,
        pendingTimeoff: (s.timeoff.get(userId) || []).filter((r) => r.status === "pending" && activeIds.has(r.employeeId)).length,
        openOnboarding: (s.onboarding.get(userId) || []).filter((t) => !t.done && activeIds.has(t.employeeId)).length,
        openJobs: jobs.filter((j) => j.status === "open").length,
        applicants: (s.applicants.get(userId) || []).filter((a) => !["hired", "rejected"].includes(a.stage)).length,
        // Retain + label: a former employee's open goals are their
        // retained record (goal-list, labelled) — they are not the
        // current team's open work, and never count here.
        openGoals: (s.goals.get(userId) || []).filter((g) => g.progress < 100 && activeIds.has(g.employeeId)).length,
      },
    };
  });
}
