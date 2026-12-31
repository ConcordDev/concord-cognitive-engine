// server/domains/analytics.js
// Domain actions for analytics: funnel analysis, cohort analysis,
// metric aggregation, anomaly detection, trend forecasting.

import { guardAnonWrites, actorId } from "../lib/lens-authz.js";
import { worldEcosystemPercent } from "../lib/ecosystem/score-engine.js";
import { registerLocalLensActions } from "../lib/concord-local/lens-actions.js";
export default function registerAnalyticsActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  // Lens 22 hardening: every actor-scoped read/write and the platform
  // aggregates refuse signed-out callers (anon/guest placeholders are
  // not accounts). Only the stateless bench calculators, the empty
  // greenbar-board, and Concord Local status stay reachable signed-out.
  const AN_AUTH_ACTIONS = new Set([
    "event-track", "event-list", "event-delete", "event-stats",
    "funnel-build", "funnel-save", "funnel-list", "funnel-delete",
    "segment", "retention-report", "analytics-dashboard",
    "dashboard-save", "dashboard-list", "dashboard-get", "dashboard-delete",
    "path-analysis", "breakdown", "event-stream",
    "alert-save", "alert-list", "alert-evaluate", "alert-delete",
    "cohort-build", "cohort-save", "cohort-list", "cohort-delete",
    "range-compare", "world-summary", "global-summary",
    "greenbar-run", "greenbar-rerun", "greenbar-delete-run",
    "greenbar-import", "greenbar-export", "greenbar-calendar",
  ]);
  const anSignedIn = (ctx) => Boolean(actorId(ctx));
  const _register = registerLensAction;
  registerLensAction = (domain, name, fn) => _register(domain, name,
    AN_AUTH_ACTIONS.has(name)
      ? (ctx, ...rest) => anSignedIn(ctx) ? fn(ctx, ...rest)
        : { ok: false, error: "auth_required", message: "Sign in to see your analytics. Nothing is shown to signed-out visitors." }
      : fn);
  const anStrictNum = (v) => typeof v === "number" && Number.isFinite(v);
  const anIsCount = (v) => anStrictNum(v) && Number.isSafeInteger(v) && v >= 0; // beyond safe-integer a count cannot print exact — refuse, never truncate
  const anBadInput = (message) => ({ ok: false, error: "invalid_input", message });
  // Concord Local: data analysis in place (aggregates only, raw rows stay local).
  registerLocalLensActions(registerLensAction, { domain: "analytics", lensId: "analytics", kind: "data" });
  // Fail-CLOSED numeric coercion. parseFloat("1e999")/parseFloat("Infinity")
  // both return Infinity (truthy → a bare `|| 0` does NOT catch them), which
  // then poisons mean/stdDev/slope/forecast to Infinity → JSON-serialised as
  // `null` and rendered blank in the component (a silent fail-OPEN over a
  // poisoned numeric). finNum collapses any non-finite (Infinity/-Infinity/NaN)
  // to 0 so every computed value stays a real finite number.
  const finNum = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
  // Round but never emit Infinity/NaN (defence-in-depth; finNum already gates inputs).
  // Significant figures at tiny/huge scale: 1e-9 never prints as 0.
  const safeRound = (v, p = 100) => {
    if (!Number.isFinite(v) || v === 0) return v;
    if (Math.abs(v) < 1 / p || Math.abs(v) >= 1e15) return Number(v.toPrecision(17)); // 17 sig. figs like gbRound: big-base forecasts/means print exact, never collapsed
    return Math.round(v * p) / p;
  };
  const anOverflow = () => ({ ok: false, error: "overflow", message: "These values overflow the calculation (non-finite result) — nothing was printed. Scale the values down and re-run." });
  // Strict decimal text: no hex, no leading-zero codes (00123 is a code, not 123).
  const AN_NUMERIC_TEXT = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$|^-?\.\d+([eE][+-]?\d+)?$/;
  const anStrictNumeric = (v) => {
    if (typeof v === "number") return Number.isFinite(v) ? v : null;
    if (typeof v !== "string" || !AN_NUMERIC_TEXT.test(v.trim())) return null;
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    // Underflow (1e-999) is not zero: a nonzero mantissa that rounds
    // to 0 stays text, never a fabricated numeric 0.
    if (n === 0 && /[1-9]/.test(v.split(/[eE]/)[0])) return null;
    return n;
  };
  // Bench series input (detectAnomalies / trendForecast): the documented
  // shape is data.dataPoints = [{ date|label, value }]. Two natural variants
  // are accepted as the same series instead of being silently misread:
  // bare-number points ([100, 102, ...] — finNum(d?.value) used to zero every
  // one, so the tool returned a computed-looking result over zeros) and the
  // container aliases users reach for (data.series / data.values).
  // Normalising here keeps ONE computation path for every accepted shape.
  // Strict ISO calendar dates: nonexistent dates (2026-02-30) refuse
  // instead of rolling over to a different scope. Date-only bounds are
  // whole UTC days; a datetime bound is that exact instant (its stated
  // offset honoured, no offset means UTC) — never truncated to a day.
  function anParseDate(v) {
    if (typeof v !== "string") return null;
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(v.trim());
    if (!m) return null;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    const dim = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
    if (!dim || d < 1 || d > dim) return null;
    const dateOnly = m[4] == null;
    const [hh, mm, ss] = dateOnly ? [0, 0, 0] : [Number(m[4]), Number(m[5]), Number(m[6] || 0)];
    if (hh > 23 || mm > 59 || ss > 59) return null;
    let offsetMs = 0;
    if (m[8] && m[8].toUpperCase() !== "Z") {
      const om = /^([+-])(\d{2}):?(\d{2})$/.exec(m[8]);
      const oh = Number(om[2]), omin = Number(om[3]);
      if (oh > 14 || omin > 59 || (oh === 14 && omin > 0)) return null;
      offsetMs = (om[1] === "-" ? -1 : 1) * (oh * 60 + omin) * 60000;
    }
    const dt = new Date(0);
    dt.setUTCFullYear(y, mo - 1, d);
    dt.setUTCHours(hh, mm, ss, m[7] ? Number(m[7].slice(1).padEnd(3, "0")) : 0);
    const ms = dt.getTime() - offsetMs;
    if (!Number.isFinite(ms)) return null;
    const pad = (x) => String(x).padStart(2, "0");
    return { ms, dateOnly, day: `${String(y).padStart(4, "0")}-${pad(mo)}-${pad(d)}`, iso: new Date(ms).toISOString() };
  }
  const anFromMs = (v) => anParseDate(v)?.ms ?? null;
  const anToMs = (v) => { const p = anParseDate(v); return p ? (p.dateOnly ? p.ms + 86399999 : p.ms) : null; };
  const benchPoints = (data) => {
    const raw = Array.isArray(data?.dataPoints) ? data.dataPoints
      : Array.isArray(data?.series) ? data.series
      : Array.isArray(data?.values) ? data.values
      : [];
    return raw.map((d) => (typeof d === "number" ? { value: d } : d));
  };
  // Bench exact arithmetic (detectAnomalies / trendForecast):
  // shifting/compensated float sums still cancelled — a small
  // point in or after a big-base cluster printed a slope/forecast
  // off by whole units, subnormal residuals rounded onto the
  // subnormal grid (r² 0.87 for a 0.987 fit), and a huge
  // opposite-cluster mean fell back to the order-dependent plain
  // sum. So bench statistics are computed exactly: every finite
  // double is an integer mantissa times a power of two, the series
  // is scaled to exact BigInt integers, mean/slope/forecast/r²
  // are exact rationals and stdDev/z an exact square root of one,
  // each rounded once to the nearest double (ties to even,
  // subnormal results included). No plain-sum gate: a clustered
  // huge-opposite series whose float sum overflows still has a
  // finite exact mean/stdDev/slope, so refusal is only for a
  // truly non-finite exact result (detect mean/stdDev of finite
  // values are always finite; a trend forecast can overflow).
  const benchView = new DataView(new ArrayBuffer(8));
  const benchBitsToDouble = (bits) => { benchView.setBigUint64(0, bits); return benchView.getFloat64(0); };
  const benchBitLen = (x) => x.toString(2).length; // x > 0n
  const benchRoundDiv = (num, den) => { // positive, ties to even
    let q = num / den;
    const twice = (num % den) * 2n;
    if (twice > den || (twice === den && (q & 1n) === 1n)) q += 1n;
    return q;
  };
  // Nearest double to p/q * 2^e (q > 0); ±Infinity on overflow.
  const benchRational = (p, q, e) => {
    if (p === 0n) return 0;
    const sign = p < 0n ? (1n << 63n) : 0n;
    const a = p < 0n ? -p : p;
    const cmpPow = (k) => { // compare a/q against 2^k
      if (k >= 0) { const rhs = q << BigInt(k); return a < rhs ? -1 : a > rhs ? 1 : 0; }
      const lhs = a << BigInt(-k); return lhs < q ? -1 : lhs > q ? 1 : 0;
    };
    let E = benchBitLen(a) - benchBitLen(q) + e; // floor(log2(value)), ±1
    while (cmpPow(E - e + 1) >= 0) E++;
    while (cmpPow(E - e) < 0) E--;
    if (E > 1023) return sign ? -Infinity : Infinity;
    if (E >= -1022) {
      const s = 52 - E + e;
      let m = s >= 0 ? benchRoundDiv(a << BigInt(s), q) : benchRoundDiv(a, q << BigInt(-s));
      if (m === (1n << 53n)) { m >>= 1n; E++; if (E > 1023) return sign ? -Infinity : Infinity; }
      return benchBitsToDouble(sign | (BigInt(E + 1023) << 52n) | (m - (1n << 52n)));
    }
    const s = 1074 + e; // subnormal unit is 2^-1074; m <= 2^52 (min normal)
    const m = s >= 0 ? benchRoundDiv(a << BigInt(s), q) : benchRoundDiv(a, q << BigInt(-s));
    return benchBitsToDouble(sign | m);
  };
  const benchIsqrt = (x) => {
    if (x < 2n) return x;
    let r = 1n << BigInt(Math.ceil(benchBitLen(x) / 2));
    let y = (r + x / r) / 2n;
    while (y < r) { r = y; y = (r + x / r) / 2n; }
    return r;
  };
  // Nearest double to sqrt(p/q) * 2^e (p >= 0, q > 0).
  const benchSqrtRational = (p, q, e) => {
    if (p === 0n) return 0;
    const cmpSqPow = (k) => { // compare sqrt(p/q) against 2^k
      const t = 2 * k;
      if (t >= 0) { const rhs = q << BigInt(t); return p < rhs ? -1 : p > rhs ? 1 : 0; }
      const lhs = p << BigInt(-t); return lhs < q ? -1 : lhs > q ? 1 : 0;
    };
    let E = Math.floor((benchBitLen(p) - benchBitLen(q)) / 2) + e;
    while (cmpSqPow(E - e + 1) >= 0) E++;
    while (cmpSqPow(E - e) < 0) E--;
    if (E > 1023) return Infinity;
    const k = E >= -1022 ? 52 - E + e : 1074 + e; // mantissa scale
    const num = k >= 0 ? p << BigInt(2 * k) : p;
    const den = k >= 0 ? q : q << BigInt(-2 * k);
    let m = benchIsqrt(num / den);
    const lhs = (2n * m + 1n) ** 2n * den, rhs = 4n * num; // (m+½)² vs exact
    if (lhs < rhs || (lhs === rhs && (m & 1n) === 1n)) m += 1n;
    if (E >= -1022) {
      if (m === (1n << 53n)) { m >>= 1n; E++; if (E > 1023) return Infinity; }
      return benchBitsToDouble((BigInt(E + 1023) << 52n) | (m - (1n << 52n)));
    }
    return benchBitsToDouble(m);
  };
  // Exact scaled integers for a bench series: value = ys[i] * 2^emin.
  const benchExact = (values) => {
    const parts = values.map((v) => {
      benchView.setFloat64(0, v);
      const bits = benchView.getBigUint64(0);
      const neg = (bits >> 63n) === 1n;
      const exp = Number((bits >> 52n) & 0x7ffn);
      const frac = bits & ((1n << 52n) - 1n);
      if (exp === 0) return { m: neg ? -frac : frac, e: -1074 };
      const m = frac | (1n << 52n);
      return { m: neg ? -m : m, e: exp - 1075 };
    });
    let emin = Infinity;
    for (const part of parts) if (part.m !== 0n && part.e < emin) emin = part.e;
    if (!Number.isFinite(emin)) emin = 0;
    const ys = parts.map((part) => part.m === 0n ? 0n : part.m << BigInt(part.e - emin));
    let sy = 0n, syy = 0n;
    for (const y of ys) { sy += y; syy += y * y; }
    const n = BigInt(values.length);
    return { ys, emin, sy, syy, n, ss: n * syy - sy * sy }; // ss >= 0, = n²·variance/2^(2·emin)
  };

  registerLensAction("analytics", "funnelAnalysis", (ctx, artifact, _params) => {
    try {
      const stages = Array.isArray(artifact.data?.stages) ? artifact.data.stages : [];
      if (stages.length < 2) return { ok: true, result: { message: "Add at least 2 funnel stages with counts." } };
      for (const st of stages) {
        if (!st || typeof st !== "object" || !anIsCount(st.count)
          || (st.name != null && typeof st.name !== "string")) {
          return anBadInput("Each funnel stage needs a whole-number count of 0 or more within the exact-integer range — counts are never coerced, zero-filled or truncated.");
        }
      }
      const topCount = stages[0].count;
      const analyzed = stages.map((s, i) => {
        const count = s.count;
        const prevCount = i > 0 ? stages[i - 1].count : count;
        const dropoff = i === 0 ? 0 : (prevCount > 0 ? Math.round((1 - count / prevCount) * 100) : null);
        const conversionFromTop = topCount > 0 ? Math.round((count / topCount) * 100) : null;
        return { stage: (s?.name != null ? String(s.name) : "") || `Stage ${i + 1}`, count, dropoff, conversionFromTop,
          increasesFromPrev: i > 0 && count > prevCount };
      });
      const worstDropoff = analyzed.slice(1).filter((x) => x.dropoff != null).sort((a, b) => b.dropoff - a.dropoff)[0];
      const inconsistent = analyzed.some((x) => x.increasesFromPrev);
      return { ok: true, result: { stages: analyzed, overallConversion: analyzed[analyzed.length - 1]?.conversionFromTop ?? null, worstDropoff: worstDropoff?.stage ?? null, worstDropoffRate: worstDropoff?.dropoff ?? null,
        ...(inconsistent ? { note: "Stage counts increase — inconsistent funnel stages; dropoff/conversion are arithmetic on the counts as entered, not a real conversion." } : {}) } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  registerLensAction("analytics", "cohortAnalysis", (ctx, artifact, _params) => {
    try {
      const cohorts = Array.isArray(artifact.data?.cohorts) ? artifact.data.cohorts : [];
      if (cohorts.length === 0) return { ok: true, result: { message: "Add cohort data with retention periods." } };
      for (const c of cohorts) {
        if (!c || typeof c !== "object" || !anIsCount(c.initialUsers)
          || (c.name != null && typeof c.name !== "string")
          || (c.period != null && typeof c.period !== "string")
          || !Array.isArray(c.retention)
          || c.retention.some((r) => !anIsCount(r) || r > c.initialUsers)) {
          return anBadInput("Cohort sizes and retained counts must be whole numbers within the exact-integer range, retained cannot exceed the cohort size, and cohort names must be text — never coerced.");
        }
      }
      const analyzed = cohorts.map(c => {
        const initial = c.initialUsers;
        const retention = c.retention;
        const periods = retention.map((r, i) => ({
          period: i + 1, retained: r, rate: initial > 0 ? Math.round((r / initial) * 100) : null,
          ...(i > 0 && r > retention[i - 1] ? { increasesFromPrev: true } : {}),
        }));
        return { cohort: (c?.name != null ? String(c.name) : (c?.period != null ? String(c.period) : "")) || "(unnamed)", initialUsers: initial, retentionCurve: periods, avgRetention: periods.length > 0 && periods.every((p) => p.rate != null) ? Math.round(periods.reduce((s, p) => s + p.rate, 0) / periods.length) : null };
      });
      const inconsistent = analyzed.some((c) => c.retentionCurve.some((p) => p.increasesFromPrev));
      return { ok: true, result: { cohorts: analyzed, bestCohort: analyzed.filter((c) => c.avgRetention != null).sort((a, b) => b.avgRetention - a.avgRetention)[0]?.cohort ?? null,
        ...(inconsistent ? { note: "Retained counts increase between periods — inconsistent cohort retention; rates are arithmetic on the counts as entered, not real retention." } : {}) } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  registerLensAction("analytics", "detectAnomalies", (ctx, artifact, _params) => {
    try {
      const dataPoints = benchPoints(artifact.data);
      if (dataPoints.length < 5) return { ok: true, result: { message: "Need at least 5 data points for anomaly detection." } };
      if (dataPoints.some((d) => !d || typeof d !== "object" || !anStrictNum(d.value))) {
        return anBadInput("Every data point needs a finite numeric value — missing values are never zero-filled.");
      }
      const values = dataPoints.map(d => d.value);
      // Exact bench arithmetic (benchExact): float means cancelled
      // against a big base, subnormal stdDev rounded up to a whole
      // subnormal unit, and huge opposite clusters fell back to
      // the order-dependent plain sum — clustered, that sum
      // overflowed and refused a finite exact mean/stdDev. No
      // plain-sum gate; only a non-finite exact result refuses.
      const ex = benchExact(values);
      const mean = benchRational(ex.sy, ex.n, ex.emin);
      const stdDev = benchSqrtRational(ex.ss, ex.n * ex.n, ex.emin);
      if (!Number.isFinite(mean) || !Number.isFinite(stdDev)) return anOverflow();
      const threshold = 2; // 2 standard deviations
      // z = (n·yᵢ − Σy) / sqrt(n·Σy² − (Σy)²), exact; the
      // anomaly cut is compared exactly, never on a rounded z
      // (integer-sqrt bounds first, square only near the cut,
      // and z itself only computed for anomalies).
      const ssRoot = benchIsqrt(ex.ss);
      const anomalies = dataPoints.map((d, i) => {
        const val = finNum(d?.value);
        const devNum = ex.n * ex.ys[i] - ex.sy;
        const devAbs = devNum < 0n ? -devNum : devNum;
        const isAnomaly = ex.ss > 0n && (devAbs > 2n * (ssRoot + 1n)
          || (devAbs > 2n * ssRoot && devNum * devNum > 4n * ex.ss));
        const zScore = isAnomaly
          ? (devNum < 0n ? -1 : 1) * benchSqrtRational(devNum * devNum, ex.ss, 0) : 0;
        return { date: (d?.date != null ? String(d.date) : (d?.label != null ? String(d.label) : `Point ${i}`)), value: val, zScore: safeRound(zScore), isAnomaly, direction: devNum > 0n ? "high" : "low" };
      }).filter(a => a.isAnomaly);
      return { ok: true, result: { mean: safeRound(mean), stdDev: safeRound(stdDev), totalPoints: dataPoints.length, anomaliesFound: anomalies.length, anomalies, threshold: `${threshold} std deviations` } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  registerLensAction("analytics", "trendForecast", (ctx, artifact, _params) => {
    try {
      const dataPoints = benchPoints(artifact.data);
      if (dataPoints.length < 3) return { ok: true, result: { message: "Need at least 3 data points for forecasting." } };
      const values = [], dates = [];
      for (let i = 0; i < dataPoints.length; i++) {
        const point = dataPoints[i] || {};
        const raw = point.value;
        const n = raw;
        if (!anStrictNum(raw)) {
          return anBadInput(`Point ${i + 1} needs a finite numeric value — values are never coerced.`);
        }
        if (point.date != null && point.date !== "") {
          const parsed = anParseDate(point.date);
          if (!parsed) return anBadInput(`Point ${i + 1} has a date that cannot be read as a real ISO calendar date.`);
          dates.push(parsed.ms);
        }
        values.push(n);
      }
      const n = values.length;
      // Simple linear regression in exact bench arithmetic
      // (benchExact): float slope numerators cancelled when a
      // small point sat in or after a big-base cluster (slope off
      // by 0.2 at 2^53, forecasts off by whole units), and
      // subnormal residuals rounded onto the subnormal grid
      // (r² 0.87 for a 0.987 fit). Slope, forecasts and r² are
      // exact rationals rounded once. No plain-sum gate (a
      // clustered huge-opposite sum overflows in float while the
      // exact slope/forecasts are finite); only a non-finite
      // exact slope/forecast refuses, below.
      const ex = benchExact(values);
      const bn = ex.n;
      const sx = bn * (bn - 1n) / 2n;
      const sxx = (bn - 1n) * bn * (2n * bn - 1n) / 6n;
      let sxy = 0n;
      ex.ys.forEach((y, i) => { sxy += BigInt(i) * y; });
      const den = bn * sxx - sx * sx; // > 0 for n >= 3
      const slopeNum = bn * sxy - sx * ex.sy;
      const slope = benchRational(slopeNum, den, ex.emin);
      // Forecast at x: (Σy·den − slopeNum·Σx + slopeNum·x·n)/(n·den).
      const forecast = [1, 2, 3, 5, 7].map(p => ({ periodsAhead: p,
        predicted: safeRound(benchRational(
          ex.sy * den - slopeNum * sx + slopeNum * BigInt(n - 1 + p) * bn,
          bn * den, ex.emin)) }));
      if (!Number.isFinite(slope) || forecast.some((f) => !Number.isFinite(f.predicted))) return anOverflow();
      // Loop, never spread: Math.max(...values) stack-crashes raw
      // (handler_error) on a large paste/agent series (~130k+).
      let maxAbs = Number.MIN_VALUE;
      for (const v of values) { const av = Math.abs(v); if (av > maxAbs) maxAbs = av; }
      const trendEps = 0.01 * Math.min(1, maxAbs);
      // |slope| vs trendEps compared exactly: a true subnormal
      // slope can print as 0 yet still clear the flat band.
      const epsEx = benchExact([trendEps]);
      const epsShift = ex.emin - epsEx.emin;
      const slopeAbs = slopeNum < 0n ? -slopeNum : slopeNum;
      const aboveEps = epsShift >= 0
        ? (slopeAbs << BigInt(epsShift)) > epsEx.ys[0] * den
        : slopeAbs > (epsEx.ys[0] * den) << BigInt(-epsShift);
      const trend = !aboveEps ? "flat" : slopeNum > 0n ? "upward" : "downward";
      // r² exact; null only for truly zero variance.
      const rSquared = ex.ss > 0n
        ? benchRational(slopeNum * slopeNum, den * ex.ss, 0) : null;
      let irregularDates = false;
      if (dates.length === n && n > 2) {
        let minGap = Infinity, maxGap = -Infinity;
        for (let i = 1; i < n; i++) {
          const g = dates[i] - dates[i - 1];
          if (g < minGap) minGap = g;
          if (g > maxGap) maxGap = g;
        }
        if (minGap <= 0 || maxGap > 2 * minGap) irregularDates = true;
      }
      const confidence = n >= 10 && ex.ss > 0n
        && 2n * slopeNum * slopeNum >= den * ex.ss && !irregularDates ? "moderate" : "low";
      return { ok: true, result: { trend, slope: safeRound(slope, 1000), dataPoints: n, lastValue: values[n - 1], forecast, confidence,
        rSquared: rSquared == null ? null : safeRound(rSquared, 1000),
        basis: (irregularDates ? "per step (point order); dates are irregularly spaced and were not used as spacing, so confidence is low" : "per step (point order)")
          + (rSquared == null ? "; r² undefined (no variance in the series), printed as null" : "")
          + (rSquared != null && slopeNum * slopeNum < den * ex.ss && safeRound(rSquared, 1000) === 1 ? "; r² prints as 1 after rounding; the exact fit is not perfect" : "")
          + (slopeNum !== 0n && forecast.some((f) => f.predicted === values[n - 1]) ? "; a forecast equals the last value at the printed precision / float scale" : "") } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  // ─── Mixpanel / Amplitude-shape event analytics (per-user, STATE) ────
  // Event-based model: track events, then compute funnels, retention,
  // segmentation and saved reports over the stored event log.

  function getAnalyticsState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.analyticsLens) STATE.analyticsLens = {};
    const s = STATE.analyticsLens;
    if (!(s.events instanceof Map)) s.events = new Map();       // userId -> Array<event>
    if (!(s.funnels instanceof Map)) s.funnels = new Map();     // userId -> Array<funnel def>
    if (!(s.dashboards instanceof Map)) s.dashboards = new Map(); // userId -> Array<dashboard def>
    if (!(s.alerts instanceof Map)) s.alerts = new Map();       // userId -> Array<alert def>
    if (!(s.cohorts instanceof Map)) s.cohorts = new Map();     // userId -> Array<behavioral cohort def>
    return s;
  }
  function saveAnalytics() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const anId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const anNow = () => new Date().toISOString();
  const anActor = (ctx) => actorId(ctx) || "anon"; // legacy anon bucket unreachable: auth gate above
  const anClean = (v, max = 120) => String(v == null ? "" : v).trim().slice(0, max);
  const anEvents = (s, userId) => { if (!s.events.has(userId)) s.events.set(userId, []); return s.events.get(userId); };
  const anFunnels = (s, userId) => { if (!s.funnels.has(userId)) s.funnels.set(userId, []); return s.funnels.get(userId); };
  const anDashboards = (s, userId) => { if (!s.dashboards.has(userId)) s.dashboards.set(userId, []); return s.dashboards.get(userId); };
  const anAlerts = (s, userId) => { if (!s.alerts.has(userId)) s.alerts.set(userId, []); return s.alerts.get(userId); };
  const anCohorts = (s, userId) => { if (!s.cohorts.has(userId)) s.cohorts.set(userId, []); return s.cohorts.get(userId); };
  const EVENT_CAP = 50000;

  // Display form of a bound: date-only stays a UTC day, a datetime
  // prints as its exact instant. Null if not a real calendar date.
  const anDateBound = (v) => { const p = anParseDate(v); return p ? (p.dateOnly ? p.day : p.iso) : null; };
  const AN_FILTER_OPS = new Set(["eq", "neq", "contains", "gt", "lt"]);
  // Invalid scope refuses: a bad date/op/value must never silently
  // widen to all-time/unfiltered metrics. Returns message or null.
  function anFilterError(params = {}) {
    for (const k of ["from", "to"]) {
      if (params[k] != null && !anParseDate(params[k])) {
        return `Filter ${k} must be a real ISO calendar date — nonexistent dates never roll over, and it is never silently ignored.`;
      }
    }
    if (params.from != null && params.to != null
      && anFromMs(params.from) > anToMs(params.to)) {
      return "Filter from must not be after to — a reversed window is refused, not shown as zero.";
    }
    if (params.filters != null) {
      if (!Array.isArray(params.filters) || params.filters.length > 10) return "Filters must be a list of at most 10 {key, op, value}.";
      for (const f of params.filters) {
        if (!f || typeof f !== "object" || Array.isArray(f)
          || typeof f.key !== "string" || !f.key.trim() || f.key.trim().length > 40) {
          return "Each filter needs a property key (1–40 characters).";
        }
        const op = f.op == null ? "eq" : f.op;
        if (!AN_FILTER_OPS.has(op)) return `Filter op "${String(f.op)}" is not eq, neq, contains, gt or lt — unknown ops are never treated as eq.`;
        if (f.key.trim() === "__event_name__" && op !== "eq") return "The event-name filter only supports eq.";
        if ((op === "gt" || op === "lt") && anStrictNumeric(f.value) === null) {
          return `Filter ${op} on ${f.key.trim()} needs a finite numeric value — it is never coerced to 0.`;
        }
        if ((op === "eq" || op === "neq" || op === "contains")
          && typeof f.value !== "string" && !anStrictNum(f.value)) {
          return `Filter on ${f.key.trim()} needs a text or finite numeric value.`;
        }
      }
    }
    return null;
  }
  const anStrictSteps = (v, max = 12) => Array.isArray(v) && v.length >= 2 && v.length <= max
    && v.every((x) => typeof x === "string" && x.trim() && x.trim().length <= 80)
    ? v.map((x) => x.trim()) : null;
  const anStrictNames = (v) => v == null ? []
    : (Array.isArray(v) && v.length <= 12 && v.every((x) => typeof x === "string" && x.trim() && x.trim().length <= 80)
      ? v.map((x) => x.trim()) : null);
  // Apply a from/to date window + property filters to an event log.
  // filters: Array<{ key, op ('eq'|'neq'|'contains'|'gt'|'lt'), value }>
  function applyEventFilters(log, params = {}) {
    const fromMs = params.from != null ? anFromMs(params.from) : null;
    const toMs = params.to != null ? anToMs(params.to) : null;
    let out = log;
    if (fromMs != null) out = out.filter((e) => Date.parse(e.at) >= fromMs);
    if (toMs != null) out = out.filter((e) => Date.parse(e.at) <= toMs);
    const filters = Array.isArray(params.filters) ? params.filters : [];
    for (const f of filters) {
      const key = anClean(f.key, 40);
      const op = anClean(f.op, 12) || "eq";
      if (!key) continue;
      if (key === "__event_name__") {
        const val = anClean(f.value, 80);
        out = out.filter((e) => e.name === val);
        continue;
      }
      out = out.filter((e) => {
        const pv = e.properties?.[key];
        if (op === "neq") return String(pv ?? "") !== String(f.value ?? "");
        if (op === "contains") return String(pv ?? "").toLowerCase().includes(String(f.value ?? "").toLowerCase());
        if (op === "gt") { const a = anStrictNumeric(pv); return a !== null && a > anStrictNumeric(f.value); }
        if (op === "lt") { const a = anStrictNumeric(pv); return a !== null && a < anStrictNumeric(f.value); }
        return String(pv ?? "") === String(f.value ?? "");
      });
    }
    return out;
  }

  registerLensAction("analytics", "event-track", (ctx, _a, params = {}) => {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (typeof params.name !== "string" || !params.name.trim()) return { ok: false, error: "event name required" };
    if (params.name.trim().length > 80) return anBadInput("Event name must be at most 80 characters.");
    const name = params.name.trim();
    if (params.distinctId != null && typeof params.distinctId !== "string") {
      return anBadInput("Distinct id must be text.");
    }
    if (params.at != null && !anParseDate(params.at)) {
      return anBadInput("Event time must be a real ISO calendar date — nonexistent dates never roll over and it is never silently replaced with now.");
    }
    const props = {};
    if (params.properties != null) {
      if (typeof params.properties !== "object" || Array.isArray(params.properties)) {
        return anBadInput("Properties must be an object of text or finite numeric values.");
      }
      const entries = Object.entries(params.properties);
      if (entries.length > 20) return anBadInput("At most 20 properties per event — extra properties are never silently dropped.");
      for (const [k, v] of entries) {
        if (!k.trim() || k.trim().length > 40) return anBadInput("Property keys must be 1–40 characters.");
        if (typeof v === "number" && Number.isFinite(v)) props[k.trim()] = v;
        else if (typeof v === "string" && v.length <= 200) props[k.trim()] = v;
        else return anBadInput(`Property "${k}" must be text (≤200 chars) or a finite number.`);
      }
    }
    const event = {
      id: anId("ev"),
      name,
      distinctId: (params.distinctId || "").trim().slice(0, 80) || "anon",
      properties: props,
      at: params.at ? anParseDate(params.at).iso : anNow(),
    };
    const log = anEvents(s, anActor(ctx));
    log.push(event);
    if (log.length > EVENT_CAP) log.splice(0, log.length - EVENT_CAP);
    saveAnalytics();
    return { ok: true, result: { event, total: log.length } };
  });

  registerLensAction("analytics", "event-list", (ctx, _a, params = {}) => {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    let log = [...anEvents(s, anActor(ctx))];
    if (params.name) log = log.filter((e) => e.name === params.name);
    if (params.distinctId) log = log.filter((e) => e.distinctId === params.distinctId);
    log.sort((a, b) => b.at.localeCompare(a.at));
    return { ok: true, result: { events: log.slice(0, 100), total: log.length } };
  });

  // event-delete — the event family's delete, in the same idiom as
  // funnel-delete / dashboard-delete / alert-delete: the actor's own log
  // is the only collection searched (actor-scoped by construction), the
  // row is spliced out and persisted, and a miss is a named error.
  registerLensAction("analytics", "event-delete", (ctx, _a, params = {}) => {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const log = anEvents(s, anActor(ctx));
    const i = log.findIndex((e) => e.id === params.id);
    if (i < 0) return { ok: false, error: "event not found" };
    log.splice(i, 1);
    saveAnalytics();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("analytics", "event-stats", (ctx, _a, _params = {}) => {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const log = anEvents(s, anActor(ctx));
    const byName = {};
    const users = new Set();
    for (const e of log) {
      byName[e.name] = (byName[e.name] || 0) + 1;
      users.add(e.distinctId);
    }
    const topEvents = Object.entries(byName).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
    return {
      ok: true,
      result: {
        totalEvents: log.length,
        uniqueUsers: users.size,
        distinctEventTypes: topEvents.length,
        topEvents: topEvents.slice(0, 15),
      },
    };
  });

  // funnel-compute — conversion through ordered event steps. A user
  // counts toward step i only if they fired step 0..i in time order.
  function computeFunnel(log, steps) {
    const byUser = {};
    for (const e of log) {
      (byUser[e.distinctId] = byUser[e.distinctId] || []).push(e);
    }
    const stepCounts = steps.map(() => 0);
    let totalStarters = 0;
    for (const events of Object.values(byUser)) {
      events.sort((a, b) => a.at.localeCompare(b.at));
      let stepIdx = 0;
      let lastAt = "";
      for (const e of events) {
        if (e.name === steps[stepIdx] && e.at >= lastAt) {
          lastAt = e.at;
          stepIdx++;
          if (stepIdx > steps.length) break;
        }
      }
      if (stepIdx >= 1) totalStarters++;
      for (let i = 0; i < stepIdx && i < steps.length; i++) stepCounts[i]++;
    }
    const first = stepCounts[0] || 0;
    return {
      steps: steps.map((name, i) => ({
        step: i + 1, event: name, count: stepCounts[i],
        conversionFromStart: first > 0 ? Math.round((stepCounts[i] / first) * 1000) / 10 : null,
        conversionFromPrev: i === 0 ? (first > 0 ? 100 : null) : (stepCounts[i - 1] > 0 ? Math.round((stepCounts[i] / stepCounts[i - 1]) * 1000) / 10 : null),
      })),
      totalStarters,
      overallConversion: first > 0 ? Math.round((stepCounts[stepCounts.length - 1] / first) * 1000) / 10 : null,
    };
  }

  registerLensAction("analytics", "funnel-build", (ctx, _a, params = {}) => {
  try {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const steps = anStrictSteps(params.steps);
    if (!steps) return anBadInput("Funnel needs at least 2 event steps named in text — steps are never coerced.");
    return { ok: true, result: computeFunnel(anEvents(s, anActor(ctx)), steps) };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("analytics", "funnel-save", (ctx, _a, params = {}) => {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = typeof params.name === "string" ? anClean(params.name, 100) : "";
    const steps = anStrictSteps(params.steps);
    if (!name || !steps) return anBadInput("Funnel needs a name and at least 2 event steps named in text.");
    const funnel = { id: anId("fn"), name, steps, createdAt: anNow() };
    anFunnels(s, anActor(ctx)).push(funnel);
    saveAnalytics();
    return { ok: true, result: { funnel } };
  });

  registerLensAction("analytics", "funnel-list", (ctx, _a, _params = {}) => {
  try {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const log = anEvents(s, anActor(ctx));
    const funnels = anFunnels(s, anActor(ctx)).map((f) => ({ ...f, result: computeFunnel(log, f.steps) }));
    return { ok: true, result: { funnels, count: funnels.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("analytics", "funnel-delete", (ctx, _a, params = {}) => {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = anFunnels(s, anActor(ctx));
    const i = arr.findIndex((f) => f.id === params.id);
    if (i < 0) return { ok: false, error: "funnel not found" };
    arr.splice(i, 1);
    saveAnalytics();
    return { ok: true, result: { deleted: params.id } };
  });

  // segment — break an event's volume down by a property value.
  registerLensAction("analytics", "segment", (ctx, _a, params = {}) => {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const eventName = anClean(params.eventName, 80);
    const propKey = anClean(params.propertyKey, 40);
    if (!eventName || !propKey) return { ok: false, error: "eventName + propertyKey required" };
    const log = anEvents(s, anActor(ctx)).filter((e) => e.name === eventName);
    const buckets = {};
    for (const e of log) {
      const v = String(e.properties?.[propKey] ?? "(not set)");
      buckets[v] = (buckets[v] || 0) + 1;
    }
    const segments = Object.entries(buckets)
      .map(([value, count]) => ({ value, count, pct: log.length > 0 ? Math.round((count / log.length) * 1000) / 10 : 0 }))
      .sort((a, b) => b.count - a.count);
    return { ok: true, result: { eventName, propertyKey: propKey, total: log.length, segments } };
  });

  // retention — of users who did cohortEvent on a day, how many did
  // returnEvent on each of the following days (up to 7).
  registerLensAction("analytics", "retention-report", (ctx, _a, params = {}) => {
  try {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const cohortEvent = anClean(params.cohortEvent, 80);
    const returnEvent = anClean(params.returnEvent, 80) || cohortEvent;
    if (!cohortEvent) return { ok: false, error: "cohortEvent required" };
    const log = anEvents(s, anActor(ctx));
    const cohortByUser = {};
    const returnDaysByUser = {};
    for (const e of log) {
      const day = e.at.slice(0, 10);
      if (e.name === cohortEvent && (!cohortByUser[e.distinctId] || day < cohortByUser[e.distinctId])) {
        cohortByUser[e.distinctId] = day;
      }
      if (e.name === returnEvent) {
        (returnDaysByUser[e.distinctId] = returnDaysByUser[e.distinctId] || new Set()).add(day);
      }
    }
    const cohortSize = Object.keys(cohortByUser).length;
    const dayMs = 86400000;
    const retention = [];
    for (let d = 0; d <= 7; d++) {
      let retained = 0;
      for (const [user, startDay] of Object.entries(cohortByUser)) {
        const target = new Date(new Date(startDay).getTime() + d * dayMs).toISOString().slice(0, 10);
        if (returnDaysByUser[user]?.has(target)) retained++;
      }
      retention.push({ day: d, retained, pct: cohortSize > 0 ? Math.round((retained / cohortSize) * 1000) / 10 : null });
    }
    return { ok: true, result: { cohortEvent, returnEvent, cohortSize, retention } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("analytics", "analytics-dashboard", (ctx, _a, _params = {}) => {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = anActor(ctx);
    const log = anEvents(s, userId);
    const users = new Set(log.map((e) => e.distinctId));
    const today = new Date().toISOString().slice(0, 10);
    return {
      ok: true,
      result: {
        totalEvents: log.length,
        uniqueUsers: users.size,
        eventsToday: log.filter((e) => e.at.slice(0, 10) === today).length,
        savedFunnels: anFunnels(s, userId).length,
        savedDashboards: anDashboards(s, userId).length,
        savedAlerts: anAlerts(s, userId).length,
        behavioralCohorts: anCohorts(s, userId).length,
        eventTypes: new Set(log.map((e) => e.name)).size,
      },
    };
  });

  // ─── [M] Custom report builder — saved dashboards + widget layout ────
  // A dashboard is { id, name, widgets: [{ id, kind, title, config, x,y,w,h }] }.
  // kind ∈ metric|trend|funnel|segment|topEvents|retention — each computed live.
  const WIDGET_KINDS = new Set(["metric", "trend", "funnel", "segment", "topEvents", "retention"]);

  function computeWidget(log, w) {
    const cfg = w.config || {};
    const filterErr = anFilterError(cfg);
    if (filterErr) return { message: `Widget config is invalid: ${filterErr}` };
    const scoped = applyEventFilters(log, cfg);
    if (w.kind === "metric") {
      const name = anClean(cfg.eventName, 80);
      const matched = name ? scoped.filter((e) => e.name === name) : scoped;
      const metric = anClean(cfg.metric, 16) || "count";
      if (metric === "unique") return { value: new Set(matched.map((e) => e.distinctId)).size };
      return { value: matched.length };
    }
    if (w.kind === "trend") {
      const name = anClean(cfg.eventName, 80);
      const matched = name ? scoped.filter((e) => e.name === name) : scoped;
      const byDay = {};
      for (const e of matched) { const d = e.at.slice(0, 10); byDay[d] = (byDay[d] || 0) + 1; }
      return { series: Object.entries(byDay).map(([date, count]) => ({ date, count })).sort((a, b) => a.date.localeCompare(b.date)) };
    }
    if (w.kind === "topEvents") {
      const byName = {};
      for (const e of scoped) byName[e.name] = (byName[e.name] || 0) + 1;
      return { rows: Object.entries(byName).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 10) };
    }
    if (w.kind === "funnel") {
      const steps = anStrictSteps(cfg.steps);
      if (!steps) return { message: "funnel widget needs 2+ steps named in text" };
      return computeFunnel(scoped, steps);
    }
    if (w.kind === "segment") {
      const eventName = anClean(cfg.eventName, 80);
      const propKey = anClean(cfg.propertyKey, 40);
      if (!eventName || !propKey) return { message: "segment widget needs eventName + propertyKey" };
      const matched = scoped.filter((e) => e.name === eventName);
      const buckets = {};
      for (const e of matched) { const v = String(e.properties?.[propKey] ?? "(not set)"); buckets[v] = (buckets[v] || 0) + 1; }
      return { segments: Object.entries(buckets).map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count) };
    }
    if (w.kind === "retention") {
      const cohortEvent = anClean(cfg.eventName, 80);
      const returnEvent = anClean(cfg.returnEvent, 80) || cohortEvent;
      if (!cohortEvent) return { message: "retention widget needs eventName (cohort event)" };
      const cohortByUser = {}; const returnDaysByUser = {};
      for (const e of scoped) {
        const day = e.at.slice(0, 10);
        if (e.name === cohortEvent && (!cohortByUser[e.distinctId] || day < cohortByUser[e.distinctId])) cohortByUser[e.distinctId] = day;
        if (e.name === returnEvent) (returnDaysByUser[e.distinctId] = returnDaysByUser[e.distinctId] || new Set()).add(day);
      }
      const cohortSize = Object.keys(cohortByUser).length;
      const retention = [];
      for (let d = 0; d <= 7; d++) {
        let retained = 0;
        for (const [user, startDay] of Object.entries(cohortByUser)) {
          const target = new Date(new Date(startDay).getTime() + d * 86400000).toISOString().slice(0, 10);
          if (returnDaysByUser[user]?.has(target)) retained++;
        }
        retention.push({ day: d, retained, pct: cohortSize > 0 ? Math.round((retained / cohortSize) * 1000) / 10 : null });
      }
      return { cohortEvent, returnEvent, cohortSize, retention };
    }
    return { message: "unknown widget kind" };
  }

  const WIDGET_CONFIG_KEYS = new Set(["eventName", "propertyKey", "returnEvent", "metric", "steps", "from", "to", "filters"]);
  function sanitizeWidgets(input) {
    // Strict, atomic: unknown kinds/config keys or coerced numbers refuse
    // the whole save (null) instead of fabricating a metric widget.
    if (input == null) return [];
    if (!Array.isArray(input) || input.length > 24) return null;
    const out = [];
    for (let i = 0; i < input.length; i++) {
      const w = input[i];
      if (!w || typeof w !== "object" || Array.isArray(w)) return null;
      if (!WIDGET_KINDS.has(w.kind)) return null;
      if (w.id != null && typeof w.id !== "string") return null;
      if (w.title != null && typeof w.title !== "string") return null;
      const cfg = w.config == null ? {} : w.config;
      if (typeof cfg !== "object" || Array.isArray(cfg)) return null;
      for (const [k, v] of Object.entries(cfg)) {
        if (!WIDGET_CONFIG_KEYS.has(k)) return null;
        if (["eventName", "propertyKey", "returnEvent", "from", "to"].includes(k) && typeof v !== "string") return null;
        if (k === "metric" && !["count", "unique"].includes(v)) return null;
        if (k === "steps" && !anStrictSteps(v)) return null;
      }
      if (anFilterError(cfg)) return null;
      for (const [k, lo, hi] of [["x", 0, 24], ["y", 0, 100], ["w", 1, 12], ["h", 1, 12]]) {
        if (w[k] != null && (!Number.isInteger(w[k]) || w[k] < lo || w[k] > hi)) return null;
      }
      out.push({
        id: (w.id || "").trim().slice(0, 40) || anId("wg"),
        kind: w.kind,
        title: (w.title || "").trim().slice(0, 80) || `Widget ${i + 1}`,
        config: cfg,
        x: w.x ?? 0, y: w.y ?? 0, w: w.w ?? 4, h: w.h ?? 3,
      });
    }
    return out;
  }

  registerLensAction("analytics", "dashboard-save", (ctx, _a, params = {}) => {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const rawName = String(params.name || "").trim();
    if (rawName.length > 100) return { ok: false, error: "dashboard name must be at most 100 characters" };
    const name = anClean(params.name, 100);
    if (!name) return { ok: false, error: "dashboard name required" };
    const arr = anDashboards(s, anActor(ctx));
    const widgets = sanitizeWidgets(params.widgets);
    if (!widgets) return anBadInput("Widgets must use a known kind with a valid config — nothing was saved.");
    if (params.id) {
      const d = arr.find((x) => x.id === params.id);
      if (!d) return { ok: false, error: "dashboard not found" };
      d.name = name; d.widgets = widgets; d.updatedAt = anNow();
      saveAnalytics();
      return { ok: true, result: { dashboard: d } };
    }
    const dashboard = { id: anId("db"), name, widgets, createdAt: anNow(), updatedAt: anNow() };
    arr.push(dashboard);
    saveAnalytics();
    return { ok: true, result: { dashboard } };
  });

  registerLensAction("analytics", "dashboard-list", (ctx, _a, _params = {}) => {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = anDashboards(s, anActor(ctx));
    return { ok: true, result: { dashboards: arr.map((d) => ({ id: d.id, name: d.name, widgetCount: d.widgets.length, createdAt: d.createdAt, updatedAt: d.updatedAt })), count: arr.length } };
  });

  registerLensAction("analytics", "dashboard-get", (ctx, _a, params = {}) => {
  try {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const d = anDashboards(s, anActor(ctx)).find((x) => x.id === params.id);
    if (!d) return { ok: false, error: "dashboard not found" };
    const log = anEvents(s, anActor(ctx));
    const widgets = d.widgets.map((w) => ({ ...w, data: computeWidget(log, w) }));
    return { ok: true, result: { dashboard: { ...d, widgets } } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("analytics", "dashboard-delete", (ctx, _a, params = {}) => {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = anDashboards(s, anActor(ctx));
    const i = arr.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "dashboard not found" };
    arr.splice(i, 1);
    saveAnalytics();
    return { ok: true, result: { deleted: params.id } };
  });

  // ─── [M] User-path / flow analysis — Sankey of common journeys ──────
  // Builds a directed graph of step-to-step transitions across each
  // user's time-ordered event sequence. Optional anchorEvent pins the
  // journey to begin at that event.
  registerLensAction("analytics", "path-analysis", (ctx, _a, params = {}) => {
  try {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const filterErr = anFilterError(params); if (filterErr) return anBadInput(filterErr);
    if (params.anchorEvent != null && typeof params.anchorEvent !== "string") return anBadInput("Anchor event must be text.");
    if (params.maxSteps != null && (!Number.isInteger(params.maxSteps) || params.maxSteps < 2 || params.maxSteps > 8)) {
      return anBadInput("Max steps must be a whole number, 2–8 — it is never coerced or clamped silently.");
    }
    const log = applyEventFilters(anEvents(s, anActor(ctx)), params);
    if (log.length === 0) return { ok: true, result: { nodes: [], links: [], journeys: 0, message: "no data yet" } };
    const anchor = anClean(params.anchorEvent, 80);
    const maxSteps = params.maxSteps ?? 5;
    const byUser = {};
    for (const e of log) (byUser[e.distinctId] = byUser[e.distinctId] || []).push(e);
    const linkMap = new Map(); // "src→dst" -> count
    const nodeSet = new Set();
    let journeys = 0;
    for (const events of Object.values(byUser)) {
      events.sort((a, b) => a.at.localeCompare(b.at));
      let seq = events.map((e) => e.name);
      if (anchor) {
        const idx = seq.indexOf(anchor);
        if (idx < 0) continue;
        seq = seq.slice(idx);
      }
      seq = seq.slice(0, maxSteps);
      if (seq.length < 2) continue;
      journeys++;
      for (let i = 0; i < seq.length - 1; i++) {
        const src = `${i}:${seq[i]}`;
        const dst = `${i + 1}:${seq[i + 1]}`;
        nodeSet.add(src); nodeSet.add(dst);
        const key = src + ">>" + dst;
        const existing = linkMap.get(key);
        if (existing) existing.value++;
        else linkMap.set(key, { source: src, target: dst, value: 1 });
      }
    }
    const nodes = [...nodeSet].map((id) => {
      const sep = id.indexOf(":");
      return { id, depth: parseInt(id.slice(0, sep), 10), event: id.slice(sep + 1) };
    }).sort((a, b) => a.depth - b.depth);
    const links = [...linkMap.values()].sort((a, b) => b.value - a.value);
    return { ok: true, result: { nodes, links, journeys, anchorEvent: anchor || null } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ─── [S] Multi-dimensional property breakdown ──────────────────────
  // Break an event's volume down across up to 2 property dimensions,
  // honouring the shared date-range + filter params.
  registerLensAction("analytics", "breakdown", (ctx, _a, params = {}) => {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const filterErr = anFilterError(params); if (filterErr) return anBadInput(filterErr);
    if (typeof params.eventName !== "string" || !params.eventName.trim()) return { ok: false, error: "eventName required" };
    const eventName = anClean(params.eventName, 80);
    if (!Array.isArray(params.dimensions) || params.dimensions.length < 1 || params.dimensions.length > 2
      || params.dimensions.some((d) => typeof d !== "string" || !d.trim() || d.trim().length > 40)
      || new Set(params.dimensions.map((d) => d.trim())).size !== params.dimensions.length) {
      return anBadInput("Breakdown needs 1–2 distinct dimensions named in text — dimensions are never coerced or dropped.");
    }
    const dims = params.dimensions.map((d) => d.trim());
    let log = applyEventFilters(anEvents(s, anActor(ctx)), params).filter((e) => e.name === eventName);
    const metric = params.metric == null ? "count" : params.metric;
    if (!["count", "unique"].includes(metric)) return anBadInput("Metric must be count or unique.");
    const buckets = new Map(); // dimKey -> { keys, count, users:Set }
    for (const e of log) {
      const keys = dims.map((d) => String(e.properties?.[d] ?? "(not set)"));
      const k = keys.join("");
      let b = buckets.get(k);
      if (!b) { b = { keys, count: 0, users: new Set() }; buckets.set(k, b); }
      b.count++; b.users.add(e.distinctId);
    }
    const rows = [...buckets.values()].map((b) => {
      const value = metric === "unique" ? b.users.size : b.count;
      return { dimensions: b.keys, count: b.count, uniqueUsers: b.users.size, value };
    }).sort((a, b) => b.value - a.value);
    const grand = metric === "unique" ? new Set(log.map((e) => e.distinctId)).size : log.length;
    return { ok: true, result: { eventName, dimensions: dims, metric, total: grand, rows } };
  });

  // ─── [M] Live event stream / debugger view ─────────────────────────
  // Returns the most recent events newest-first, optionally only those
  // newer than a `since` ISO timestamp (cursor for incremental polling).
  registerLensAction("analytics", "event-stream", (ctx, _a, params = {}) => {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (params.since != null && !anParseDate(params.since)) {
      return anBadInput("Since must be a real ISO calendar date — nonexistent dates never roll over and it is never silently ignored.");
    }
    if (params.limit != null && (!Number.isInteger(params.limit) || params.limit < 1 || params.limit > 200)) {
      return anBadInput("Limit must be a whole number, 1–200 — it is never coerced or clamped silently.");
    }
    if ((params.name != null && typeof params.name !== "string")
      || (params.distinctId != null && typeof params.distinctId !== "string")) {
      return anBadInput("Name and distinct id filters must be text.");
    }
    let log = [...anEvents(s, anActor(ctx))];
    const since = params.since ? anParseDate(params.since).iso : null;
    if (since) log = log.filter((e) => e.at > since);
    if (params.name) log = log.filter((e) => e.name === anClean(params.name, 80));
    if (params.distinctId) log = log.filter((e) => e.distinctId === anClean(params.distinctId, 80));
    log.sort((a, b) => b.at.localeCompare(a.at));
    const limit = params.limit ?? 50;
    const slice = log.slice(0, limit);
    return {
      ok: true,
      result: {
        events: slice,
        returned: slice.length,
        matched: log.length,
        cursor: slice.length > 0 ? slice[0].at : (since || anNow()),
      },
    };
  });

  // ─── [S] Alerts on metric thresholds or anomalies ──────────────────
  // An alert is { id, name, eventName, metric, kind ('threshold'|'anomaly'),
  // op ('gt'|'lt'), threshold, window (days) }. alert-evaluate computes
  // the live value and reports whether the alert is firing.
  function evaluateAlert(log, a) {
    const windowDays = Math.min(90, Math.max(1, parseInt(a.window) || 7));
    const cutoff = new Date(Date.now() - windowDays * 86400000).toISOString().slice(0, 10);
    const scoped = log.filter((e) => e.at.slice(0, 10) >= cutoff && (!a.eventName || e.name === a.eventName));
    let value;
    if (a.metric === "unique") value = new Set(scoped.map((e) => e.distinctId)).size;
    else value = scoped.length;
    let firing = false, detail = "";
    if (a.kind === "anomaly") {
      // per-day series z-score on the latest day
      const byDay = {};
      for (const e of scoped) { const d = e.at.slice(0, 10); byDay[d] = (byDay[d] || 0) + 1; }
      const days = Object.keys(byDay).sort();
      if (days.length >= 5) {
        const vals = days.map((d) => byDay[d]);
        const mean = vals.reduce((x, y) => x + y, 0) / vals.length;
        const sd = Math.sqrt(vals.reduce((x, y) => x + Math.pow(y - mean, 2), 0) / vals.length);
        const last = vals[vals.length - 1];
        const z = sd > 0 ? (last - mean) / sd : 0;
        firing = Math.abs(z) > 2;
        value = last;
        detail = `latest day z-score ${Math.round(z * 100) / 100}`;
      } else {
        detail = "needs 5+ days of data";
      }
    } else {
      const t = parseFloat(a.threshold) || 0;
      firing = a.op === "lt" ? value < t : value > t;
      detail = `${value} ${a.op === "lt" ? "<" : ">"} ${t} → ${firing ? "fired" : "ok"}`;
    }
    return { value, firing, detail };
  }

  registerLensAction("analytics", "alert-save", (ctx, _a, params = {}) => {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (typeof params.name !== "string" || !params.name.trim()) return { ok: false, error: "alert name required" };
    const name = params.name.trim().slice(0, 100);
    const kind = params.kind == null ? "threshold" : params.kind;
    const op = params.op == null ? "gt" : params.op;
    const metric = params.metric == null ? "count" : params.metric;
    if (!["threshold", "anomaly"].includes(kind)) return anBadInput("Alert kind must be threshold or anomaly.");
    if (!["gt", "lt"].includes(op)) return anBadInput("Alert operator must be gt or lt.");
    if (!["count", "unique"].includes(metric)) return anBadInput("Alert metric must be count or unique.");
    if (params.eventName != null && typeof params.eventName !== "string") return anBadInput("Alert event name must be text.");
    if (kind === "threshold" && params.threshold == null) return { ok: false, error: "threshold required for threshold alert" };
    if (params.threshold != null && !anStrictNum(params.threshold)) {
      return anBadInput("Alert threshold must be a finite number — it is never coerced to 0.");
    }
    if (params.window != null && (!Number.isInteger(params.window) || params.window < 1 || params.window > 90)) {
      return anBadInput("Alert window must be a whole number of days, 1–90.");
    }
    const arr = anAlerts(s, anActor(ctx));
    const def = {
      name, kind, op, metric,
      eventName: (params.eventName || "").trim().slice(0, 80),
      threshold: params.threshold ?? 0,
      window: params.window ?? 7,
    };
    if (params.id) {
      const a = arr.find((x) => x.id === params.id);
      if (!a) return { ok: false, error: "alert not found" };
      Object.assign(a, def, { updatedAt: anNow() });
      saveAnalytics();
      return { ok: true, result: { alert: a } };
    }
    const alert = { id: anId("al"), ...def, createdAt: anNow(), updatedAt: anNow() };
    arr.push(alert);
    saveAnalytics();
    return { ok: true, result: { alert } };
  });

  registerLensAction("analytics", "alert-list", (ctx, _a, _params = {}) => {
  try {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const log = anEvents(s, anActor(ctx));
    const alerts = anAlerts(s, anActor(ctx)).map((a) => ({ ...a, ...evaluateAlert(log, a) }));
    return { ok: true, result: { alerts, count: alerts.length, firing: alerts.filter((a) => a.firing).length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("analytics", "alert-evaluate", (ctx, _a, params = {}) => {
  try {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const a = anAlerts(s, anActor(ctx)).find((x) => x.id === params.id);
    if (!a) return { ok: false, error: "alert not found" };
    return { ok: true, result: { alert: { ...a, ...evaluateAlert(anEvents(s, anActor(ctx)), a) } } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("analytics", "alert-delete", (ctx, _a, params = {}) => {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = anAlerts(s, anActor(ctx));
    const i = arr.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "alert not found" };
    arr.splice(i, 1);
    saveAnalytics();
    return { ok: true, result: { deleted: params.id } };
  });

  // ─── [M] Behavioral cohort builder — users who did X but not Y ──────
  // A cohort def is { id, name, includes: [eventName], excludes: [eventName] }.
  // cohort-compute resolves the matching distinctIds against the event log.
  function computeCohort(log, def) {
    const byUser = {};
    for (const e of log) (byUser[e.distinctId] = byUser[e.distinctId] || new Set()).add(e.name);
    const includes = Array.isArray(def.includes) ? def.includes.map((x) => anClean(x, 80)).filter(Boolean) : [];
    const excludes = Array.isArray(def.excludes) ? def.excludes.map((x) => anClean(x, 80)).filter(Boolean) : [];
    const members = [];
    for (const [user, names] of Object.entries(byUser)) {
      const hasAllIncludes = includes.every((n) => names.has(n));
      const hasAnyExclude = excludes.some((n) => names.has(n));
      if (hasAllIncludes && !hasAnyExclude) members.push(user);
    }
    const totalUsers = Object.keys(byUser).length;
    return {
      includes, excludes,
      size: members.length,
      totalUsers,
      pct: totalUsers > 0 ? Math.round((members.length / totalUsers) * 1000) / 10 : null,
    };
  }

  registerLensAction("analytics", "cohort-build", (ctx, _a, params = {}) => {
  try {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const filterErr = anFilterError(params); if (filterErr) return anBadInput(filterErr);
    const includes = anStrictNames(params.includes), excludes = anStrictNames(params.excludes);
    if (!includes || !excludes) return anBadInput("Cohort include/exclude events must be named in text — never coerced.");
    if (includes.length === 0 && excludes.length === 0) return { ok: false, error: "cohort needs at least one include or exclude event" };
    const log = applyEventFilters(anEvents(s, anActor(ctx)), params);
    return { ok: true, result: computeCohort(log, { includes, excludes }) };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("analytics", "cohort-save", (ctx, _a, params = {}) => {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = typeof params.name === "string" ? anClean(params.name, 100) : "";
    const includes = anStrictNames(params.includes), excludes = anStrictNames(params.excludes);
    if (!includes || !excludes) return anBadInput("Cohort include/exclude events must be named in text — never coerced.");
    if (!name) return { ok: false, error: "cohort name required" };
    if (includes.length === 0 && excludes.length === 0) return { ok: false, error: "cohort needs at least one include or exclude event" };
    const arr = anCohorts(s, anActor(ctx));
    if (params.id) {
      const c = arr.find((x) => x.id === params.id);
      if (!c) return { ok: false, error: "cohort not found" };
      c.name = name; c.includes = includes; c.excludes = excludes; c.updatedAt = anNow();
      saveAnalytics();
      return { ok: true, result: { cohort: c } };
    }
    const cohort = { id: anId("co"), name, includes, excludes, createdAt: anNow(), updatedAt: anNow() };
    arr.push(cohort);
    saveAnalytics();
    return { ok: true, result: { cohort } };
  });

  registerLensAction("analytics", "cohort-list", (ctx, _a, _params = {}) => {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const log = anEvents(s, anActor(ctx));
    const cohorts = anCohorts(s, anActor(ctx)).map((c) => ({ ...c, result: computeCohort(log, c) }));
    return { ok: true, result: { cohorts, count: cohorts.length } };
  });

  registerLensAction("analytics", "cohort-delete", (ctx, _a, params = {}) => {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = anCohorts(s, anActor(ctx));
    const i = arr.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "cohort not found" };
    arr.splice(i, 1);
    saveAnalytics();
    return { ok: true, result: { deleted: params.id } };
  });

  // ─── [S] Date-range comparison across reports ──────────────────────
  // Compare an event metric between two date windows (current vs prior),
  // returning per-window value, absolute delta and pct change.
  registerLensAction("analytics", "range-compare", (ctx, _a, params = {}) => {
  try {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const a = params.current || {};
    const b = params.previous || {};
    const aFrom = anDateBound(a.from), aTo = anDateBound(a.to);
    const bFrom = anDateBound(b.from), bTo = anDateBound(b.to);
    if (!aFrom || !aTo || !bFrom || !bTo) return anBadInput("Current and previous each need {from,to} as real ISO calendar dates — nonexistent dates never roll over.");
    if (anFromMs(a.from) > anToMs(a.to) || anFromMs(b.from) > anToMs(b.to)) return anBadInput("Each range's from must not be after its to — a reversed window is refused, not shown as zero.");
    if (params.eventName != null && typeof params.eventName !== "string") return anBadInput("Event name must be text.");
    const eventName = anClean(params.eventName, 80);
    const metric = params.metric == null ? "count" : params.metric;
    if (!["count", "unique"].includes(metric)) return anBadInput("Metric must be count or unique.");
    const log = anEvents(s, anActor(ctx));
    const measure = (from, to) => {
      const fromMs = anFromMs(from), toMs = anToMs(to);
      const scoped = log.filter((e) => {
        const t = Date.parse(e.at);
        return t >= fromMs && t <= toMs && (!eventName || e.name === eventName);
      });
      return metric === "unique" ? new Set(scoped.map((e) => e.distinctId)).size : scoped.length;
    };
    const curVal = measure(a.from, a.to);
    const prevVal = measure(b.from, b.to);
    const delta = curVal - prevVal;
    const pctChange = prevVal > 0 ? Math.round((delta / prevVal) * 1000) / 10 : null; // undefined from a zero base, never a fabricated 100%
    return {
      ok: true,
      result: {
        eventName: eventName || "(all events)",
        metric,
        current: { from: aFrom, to: aTo, value: curVal },
        previous: { from: bFrom, to: bTo, value: prevVal },
        delta,
        pctChange,
        direction: delta > 0 ? "up" : delta < 0 ? "down" : "flat",
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ─── World + Global structural analytics (REAL, DB-backed) ──────────
  // Aggregate genuine per-world / cross-world facts from the live SQLite
  // tables (worlds, world_events, world_buildings, world_visits, dtus).
  // Every count is a real query; absent tables degrade to honest zeros and
  // a `hasData:false`/empty shape — NEVER fabricated rows.
  const anTableExists = (db, name) => {
    try {
      return !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name);
    } catch (_e) { return false; }
  };
  const anCount = (db, sql, ...args) => {
    try {
      const row = db.prepare(sql).get(...args);
      const v = row ? Object.values(row)[0] : 0;
      return Number.isFinite(Number(v)) ? Number(v) : 0;
    } catch (_e) { return 0; }
  };

  // world-summary — real analytics for a single world. Counts active
  // presence (open visits), buildings, world events, and world-tagged DTUs.
  registerLensAction("analytics", "world-summary", (ctx, _a, params = {}) => {
    try {
      const db = ctx?.db;
      if (!db) return { ok: false, error: "db unavailable" };
      const worldId = anClean(params.worldId || params.world_id, 120);
      if (!worldId) return { ok: false, error: "worldId required" };

      const hasWorlds = anTableExists(db, "worlds");
      const hasEvents = anTableExists(db, "world_events");
      const hasBuildings = anTableExists(db, "world_buildings");
      const hasVisits = anTableExists(db, "world_visits");
      const hasDtus = anTableExists(db, "dtus");

      let worldName = null;
      let population = 0;
      let totalVisits = 0;
      let npcCount = 0;
      let status = null;
      if (hasWorlds) {
        try {
          const w = db.prepare(
            "SELECT name, population, total_visits, npc_count, status FROM worlds WHERE id = ?"
          ).get(worldId);
          if (w) {
            worldName = w.name ?? null;
            population = Number(w.population) || 0;
            totalVisits = Number(w.total_visits) || 0;
            npcCount = Number(w.npc_count) || 0;
            status = w.status ?? null;
          }
        } catch (_e) { /* column drift — degrade to zeros */ }
      }
      const found = worldName !== null || status !== null;

      const buildingCount = hasBuildings
        ? anCount(db, "SELECT COUNT(*) AS c FROM world_buildings WHERE world_id = ?", worldId) : 0;
      const standingBuildings = hasBuildings
        ? anCount(db, "SELECT COUNT(*) AS c FROM world_buildings WHERE world_id = ? AND state = 'standing'", worldId) : 0;
      const eventCount = hasEvents
        ? anCount(db, "SELECT COUNT(*) AS c FROM world_events WHERE world_id = ?", worldId) : 0;
      // Players currently present = visits with no departed_at.
      const activePresence = hasVisits
        ? anCount(db, "SELECT COUNT(*) AS c FROM world_visits WHERE world_id = ? AND departed_at IS NULL", worldId) : 0;
      const uniqueVisitors = hasVisits
        ? anCount(db, "SELECT COUNT(DISTINCT user_id) AS c FROM world_visits WHERE world_id = ?", worldId) : 0;
      const taggedDtus = hasDtus
        ? anCount(db, "SELECT COUNT(*) AS c FROM dtus WHERE world_id = ?", worldId) : 0;
      // Environment gauge: same 0-100 mean as the /api/analytics route.
      const eco = worldEcosystemPercent(db, worldId);

      const infraCoverage = buildingCount > 0
        ? Math.round((standingBuildings / buildingCount) * 100) : 0;

      return {
        ok: true,
        result: {
          worldId,
          worldName,
          found,
          status,
          population,
          npcCount,
          buildingCount,
          standingBuildings,
          infraCoverage,
          eventCount,
          activePresence,
          uniqueVisitors,
          totalVisits,
          taggedDtus,
          envScore: eco.envScore,
          envReason: eco.envReason,
        },
      };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  // global-summary — real cross-world / platform aggregate. Total worlds,
  // total buildings, total events, total/public DTUs, and the most-active
  // worlds by building count.
  registerLensAction("analytics", "global-summary", (ctx, _a, _params = {}) => {
    try {
      const db = ctx?.db;
      if (!db) return { ok: false, error: "db unavailable" };

      const hasWorlds = anTableExists(db, "worlds");
      const hasEvents = anTableExists(db, "world_events");
      const hasBuildings = anTableExists(db, "world_buildings");
      const hasVisits = anTableExists(db, "world_visits");
      const hasDtus = anTableExists(db, "dtus");
      const hasCitations = anTableExists(db, "dtu_citations");

      const totalWorlds = hasWorlds
        ? anCount(db, "SELECT COUNT(*) AS c FROM worlds") : 0;
      const activeWorlds = hasWorlds
        ? anCount(db, "SELECT COUNT(*) AS c FROM worlds WHERE status = 'active'") : 0;
      const totalBuildings = hasBuildings
        ? anCount(db, "SELECT COUNT(*) AS c FROM world_buildings") : 0;
      const totalEvents = hasEvents
        ? anCount(db, "SELECT COUNT(*) AS c FROM world_events") : 0;
      const totalDtus = hasDtus
        ? anCount(db, "SELECT COUNT(*) AS c FROM dtus") : 0;
      const publicDtus = hasDtus
        ? anCount(db, "SELECT COUNT(*) AS c FROM dtus WHERE visibility IN ('public','marketplace')") : 0;
      const activeUsers = hasVisits
        ? anCount(db, "SELECT COUNT(DISTINCT user_id) AS c FROM world_visits") : 0;
      const totalCitations = hasCitations
        ? anCount(db, "SELECT COALESCE(SUM(citation_count),0) AS c FROM dtu_citations") : 0;

      let topWorlds = [];
      if (hasWorlds) {
        try {
          topWorlds = db.prepare(
            "SELECT id, name, population, npc_count FROM worlds ORDER BY population DESC, npc_count DESC LIMIT 5"
          ).all().map((w) => ({
            worldId: w.id,
            name: w.name ?? null,
            population: Number(w.population) || 0,
            npcCount: Number(w.npc_count) || 0,
          }));
        } catch (_e) { topWorlds = []; }
      }

      return {
        ok: true,
        result: {
          totalWorlds,
          activeWorlds,
          totalBuildings,
          totalEvents,
          totalDtus,
          publicDtus,
          activeUsers,
          totalCitations,
          topWorlds,
        },
      };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });
  // ─── The Green-Bar (approved look 2026-12-22 09:07 ET) ───
  // Statistical procedures over the actor's own tracked-event tables.
  // Aggregates print on the sheet; raw rows stay in the actor's event
  // log and never enter a report export. Concord Local bound-folder
  // analysis is separate (local-status/local-analyze): there raw rows
  // never leave the device. Seed + input hash recorded per run;
  // REPRODUCED only when a re-run returns identical numbers.
  function gbRuns(s, userId) {
    if (!(s.greenbarRuns instanceof Map)) s.greenbarRuns = new Map();
    if (!s.greenbarRuns.has(userId)) s.greenbarRuns.set(userId, []);
    return s.greenbarRuns.get(userId);
  }
  function gbImports(s, userId) {
    if (!(s.greenbarImports instanceof Map)) s.greenbarImports = new Map();
    if (!s.greenbarImports.has(userId)) s.greenbarImports.set(userId, new Set());
    return s.greenbarImports.get(userId);
  }
  const gbSignedIn = anSignedIn;
  const gbRound = (v, p = 6) => {
    if (!Number.isFinite(v)) return null;
    if (v === 0) return 0;
    // Tiny/huge magnitudes keep significant figures — 1e-9 never prints
    // as 0 and 1e303 never overflows the rounding multiply.
    if (Math.abs(v) < 10 ** -p || Math.abs(v) >= 1e15) return Number(v.toPrecision(17));
    const f = 10 ** p;
    return Math.round(v * f) / f;
  };
  const gbNum = (v) => anStrictNumeric(v); // strict decimal text only: 00123/0x10 stay codes
  const gbMean = (xs) => xs.reduce((a, b) => a + b / xs.length, 0); // sum of huge values cannot overflow the mean
  const gbSd = (xs) => {
    if (xs.length < 2) return null;
    const mean = gbMean(xs);
    const devs = xs.map((x) => x - mean);
    const scale = Math.max(...devs.map((d) => Math.abs(d)));
    if (scale === 0) return 0;
    if (!Number.isFinite(scale)) return Infinity;
    return scale * Math.sqrt(devs.reduce((a, d) => a + (d / scale) ** 2, 0) / (xs.length - 1));
  };
  const gbQuantile = (sorted, q) => {
    if (!sorted.length) return null;
    const pos = (sorted.length - 1) * q;
    const lo = Math.floor(pos), hi = Math.ceil(pos);
    return sorted[lo] * (1 - (pos - lo)) + sorted[hi] * (pos - lo);
  };
  const gbExact = (v) => v == null || !Number.isFinite(v) ? gbRound(v) : Number(v.toPrecision(17));
  function gbDescribe(xs) {
    const sorted = [...xs].sort((a, b) => a - b);
    const mean = gbMean(xs), sd = gbSd(xs);
    const d = {
      n: xs.length, mean: gbRound(mean), sd: sd == null ? null : gbRound(sd),
      se: sd == null ? null : gbRound(sd / Math.sqrt(xs.length)),
      median: gbRound(gbQuantile(sorted, 0.5)),
      q1: gbRound(gbQuantile(sorted, 0.25)), q3: gbRound(gbQuantile(sorted, 0.75)),
      min: gbRound(sorted[0]), max: gbRound(sorted[sorted.length - 1]),
    };
    // Printed figures must describe the data: if rounding collapses
    // min<max (big base, tiny range) or puts a quartile/mean outside
    // the printed range, print those figures exact (17 sig. figs).
    const rawMin = sorted[0], rawMax = sorted[sorted.length - 1];
    if (rawMin < rawMax && !(d.min < d.max)) {
      d.min = gbExact(rawMin); d.max = gbExact(rawMax);
      d.median = gbExact(gbQuantile(sorted, 0.5));
      d.q1 = gbExact(gbQuantile(sorted, 0.25)); d.q3 = gbExact(gbQuantile(sorted, 0.75));
      if (!(d.min <= d.mean && d.mean <= d.max)) d.mean = gbExact(mean);
    }
    return d;
  }
  // Infinite statistics print as the JSON-safe string "Infinity" /
  // "-Infinity" — distinct from null (truly undefined, 0/0).
  const gbStat = (v) => v == null ? null
    : v === Infinity ? "Infinity" : v === -Infinity ? "-Infinity" : gbRound(v);
  const gbStatText = (v, infiniteReason) => v == null ? "undefined"
    : v === "Infinity" || v === "-Infinity"
      ? `${v === "-Infinity" ? "-" : ""}∞ (infinite: ${infiniteReason})`
      : String(gbRound(v, 4));
  // Regularized incomplete beta (continued fraction) for t/F p-values.
  function gbBetaCf(a, b, x) {
    const MAX = 200, EPS = 3e-12, FPMIN = 1e-300;
    const qab = a + b, qap = a + 1, qam = a - 1;
    let c = 1, d = 1 - qab * x / qap;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    d = 1 / d;
    let h = d;
    for (let m = 1; m <= MAX; m++) {
      const m2 = 2 * m;
      let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d; h *= d * c;
      aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d;
      const del = d * c; h *= del;
      if (Math.abs(del - 1) < EPS) break;
    }
    return h;
  }
  function gbLogGamma(x) {
    const cof = [76.18009172947146, -86.50532032941677, 24.01409824083091,
      -1.231739572450155, 0.001208650973866179, -0.000005395239384953];
    let y = x, tmp = x + 5.5;
    tmp -= (x + 0.5) * Math.log(tmp);
    let ser = 1.000000000190015;
    for (const c of cof) ser += c / ++y;
    return -tmp + Math.log(2.5066282746310005 * ser / x);
  }
  function gbIncompleteBeta(x, a, b) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    const bt = Math.exp(gbLogGamma(a + b) - gbLogGamma(a) - gbLogGamma(b)
      + a * Math.log(x) + b * Math.log(1 - x));
    return x < (a + 1) / (a + b + 2)
      ? bt * gbBetaCf(a, b, x) / a
      : 1 - bt * gbBetaCf(b, a, 1 - x) / b;
  }
  const gbTPValue = (t, df) => {
    if (!Number.isFinite(t)) return 0;
    return gbRound(gbIncompleteBeta(df / (df + t * t), df / 2, 0.5));
  };
  const gbFPValue = (f, d1, d2) => {
    if (!Number.isFinite(f)) return 0;
    return gbRound(1 - gbIncompleteBeta((d1 * f) / (d1 * f + d2), d1 / 2, d2 / 2));
  };
  function gbTCritical(df, alpha = 0.05) {
    let lo = 0, hi = 100;
    for (let i = 0; i < 80; i++) {
      const mid = (lo + hi) / 2;
      if (gbTPValue(mid, df) > alpha) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  }
  function gbRng(seed) {
    let a = (Number(seed) >>> 0) || 42;
    return () => {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  async function gbHash(text) {
    const { createHash } = await import("node:crypto");
    return createHash("sha256").update(text).digest("hex");
  }
  function gbTables(log) {
    const byName = new Map();
    for (const e of log) {
      if (!byName.has(e.name)) byName.set(e.name, []);
      byName.get(e.name).push(e);
    }
    return [...byName.entries()].map(([name, rows]) => {
      const propKeys = new Map();
      for (const e of rows) {
        for (const [k, v] of Object.entries(e.properties || {})) {
          if (!propKeys.has(k)) propKeys.set(k, { key: k, numericCount: 0, textCount: 0, values: new Map() });
          const p = propKeys.get(k);
          if (gbNum(v) !== null) p.numericCount++; else p.textCount++;
          const label = String(v).slice(0, 60);
          p.values.set(label, (p.values.get(label) || 0) + 1);
        }
      }
      const sorted = [...rows].sort((a, b) => a.at.localeCompare(b.at));
      return {
        name, rows: rows.length,
        distinctUsers: new Set(rows.map((e) => e.distinctId)).size,
        firstAt: sorted[0]?.at || null, lastAt: sorted[sorted.length - 1]?.at || null,
        properties: [...propKeys.values()].map((p) => ({
          key: p.key, numericCount: p.numericCount, textCount: p.textCount,
          missing: rows.length - p.numericCount - p.textCount,
          distinctValues: p.values.size,
          topValues: [...p.values.entries()].map(([value, count]) => ({ value, count }))
            .sort((a, b) => b.count - a.count).slice(0, 8),
        })).sort((a, b) => a.key.localeCompare(b.key)),
      };
    }).sort((a, b) => b.rows - a.rows || a.name.localeCompare(b.name));
  }
  function gbBoard(s, ctx) {
    if (!gbSignedIn(ctx)) {
      return { viewer: { signedIn: false }, tables: [], runs: [], dashboards: [],
        funnels: [], cohorts: [], alerts: [],
        counts: { totalEvents: 0, tables: 0, runs: 0, dashboards: 0, funnels: 0, cohorts: 0, alerts: 0, firingAlerts: 0 },
        note: "Sign in to see your tracked-event tables. Nothing is shown to signed-out visitors." };
    }
    const userId = anActor(ctx);
    const log = anEvents(s, userId);
    const tables = gbTables(log);
    const runs = [...gbRuns(s, userId)].sort((a, b) => b.at.localeCompare(a.at));
    const alerts = anAlerts(s, userId).map((a) => ({ ...a, ...evaluateAlert(log, a) }));
    return {
      viewer: { signedIn: true },
      tables, runs,
      dashboards: anDashboards(s, userId).map((d) => ({
        id: d.id, name: d.name, widgetCount: d.widgets.length,
        widgets: d.widgets, createdAt: d.createdAt, updatedAt: d.updatedAt,
      })),
      funnels: anFunnels(s, userId).map((f) => ({ ...f, result: computeFunnel(log, f.steps) })),
      cohorts: anCohorts(s, userId).map((c) => ({ ...c, result: computeCohort(log, c) })), // counts only everywhere
      alerts,
      counts: {
        totalEvents: log.length, tables: tables.length, runs: runs.length,
        dashboards: anDashboards(s, userId).length, funnels: anFunnels(s, userId).length,
        cohorts: anCohorts(s, userId).length, alerts: alerts.length,
        firingAlerts: alerts.filter((a) => a.firing).length,
        distinctUsers: new Set(log.map((e) => e.distinctId)).size,
      },
      note: "Tables are your tracked events in your Concord account; procedures compute aggregates from them. A bound Concord Local folder is separate: there raw rows never leave your device and only aggregates return.",
    };
  }
  async function gbCompute(s, ctx, params) {
    const userId = anActor(ctx);
    if (typeof params.table !== "string" || typeof params.procedure !== "string") {
      return { error: "invalid_input", message: "Table and procedure must be named in text." };
    }
    if (params.seed != null && (!Number.isInteger(params.seed) || params.seed < 1 || params.seed > 4294967295)) {
      return { error: "invalid_seed", message: "Seed must be a whole number from 1 to 4294967295 — the seed on the sheet is the seed that runs, never coerced or wrapped." };
    }
    for (const k of ["valueKey", "groupKey", "groupA", "groupB", "xKey", "yKey"]) {
      if (params[k] != null && typeof params[k] !== "string") {
        return { error: "invalid_input", message: `${k} must be text.` };
      }
    }
    const table = params.table.trim().slice(0, 80);
    const procedure = params.procedure.trim().slice(0, 24);
    const seed = params.seed ?? 42;
    const rows = anEvents(s, userId).filter((e) => e.name === table);
    if (!table || rows.length === 0) return { error: "table_not_found", message: `No tracked-event table named "${table || "(blank)"}" in your account.` };
    const cleanParams = { table, procedure, seed };
    let used = [], result = null, summary = "";
    if (procedure === "describe" || procedure === "ttest" || procedure === "anova") {
      const valueKey = anClean(params.valueKey, 40);
      if (!valueKey) return { error: "value_key_required", message: "Choose the numeric property to analyse." };
      cleanParams.valueKey = valueKey;
      const numeric = rows.map((e) => ({ e, v: gbNum(e.properties?.[valueKey]) })).filter((x) => x.v !== null);
      if (procedure === "describe") {
        if (numeric.length < 1) return { error: "no_numeric_rows", message: `No numeric "${valueKey}" values in ${table}; missing/non-numeric rows are excluded, never zero-filled.` };
        used = numeric;
        const xs = numeric.map((x) => x.v);
        const d = gbDescribe(xs);
        let bins = [];
        const rawMin = Math.min(...xs), rawMax = Math.max(...xs);
        let collapsed = false;
        if (rawMin === rawMax) bins.push({ from: d.min, to: d.max, count: xs.length });
        else {
          // Index bins on the raw range (halved against overflow) so
          // floating bin edges can never drop the max: counts sum to n.
          const lo2 = rawMin / 2, span2 = rawMax / 2 - lo2;
          const counts = Array(10).fill(0);
          for (const x of xs) counts[Math.min(9, Math.floor(((x / 2 - lo2) / span2) * 10))]++;
          for (let i = 0; i < 10; i++) {
            // span2 * (i / 10), never (span2 * i) / 10: at huge spread
            // span2 * 8 overflows before the division, gbRound nulls
            // the edge, and the collapse mislabels overflow as a
            // too-narrow range. Fraction-first edges stay finite.
            bins.push({ from: gbRound(2 * (lo2 + span2 * (i / 10))),
              to: i === 9 ? d.max : gbRound(2 * (lo2 + span2 * ((i + 1) / 10))), count: counts[i] });
          }
          // Degenerate printed edges (subnormal/tiny range: from >= to)
          // do not describe the data — collapse to one true bin.
          if (bins.some((b) => !(b.from < b.to))) {
            bins = [{ from: d.min, to: d.max, count: xs.length }];
            collapsed = true;
          }
        }
        result = { ...d, histogram: bins, method: `Descriptive statistics over numeric ${valueKey}; sample SD (n−1)${d.n < 2 ? " — undefined at n=1, printed as null" : ""}. Printed figures are rounded (6 decimal places, 17 significant figures at tiny/huge scale; min/max exact when rounding would collapse them)${collapsed ? "; histogram collapsed to one bin — the range is too narrow for 10 distinct printed edges at this scale" : ""}.` };
        summary = `${table} ${valueKey}: n=${d.n}, mean ${d.mean}, SD ${d.sd ?? "undefined (n=1)"}, median ${d.median}.`;
      } else {
        const groupKey = anClean(params.groupKey, 40);
        if (!groupKey) return { error: "group_key_required", message: "Choose the grouping property." };
        if (groupKey === valueKey) return { error: "same_key", message: "Value and group properties must differ — a property cannot group itself." };
        cleanParams.groupKey = groupKey;
        const grouped = new Map();
        for (const x of numeric) {
          const g = x.e.properties?.[groupKey];
          if (g == null || String(g).trim() === "") continue;
          const label = String(g).slice(0, 60);
          if (!grouped.has(label)) grouped.set(label, []);
          grouped.get(label).push(x);
        }
        if (procedure === "ttest") {
          let groupA = anClean(params.groupA, 60), groupB = anClean(params.groupB, 60);
          const labels = [...grouped.keys()].sort();
          if (!groupA || !groupB) {
            if (labels.length !== 2) {
              return { error: "choose_groups", message: `Choose two groups to compare — usable groups in ${groupKey} are: ${labels.join(", ") || "none"}.` };
            }
            [groupA, groupB] = labels;
          }
          if (groupA === groupB) return { error: "same_group", message: "Choose two different groups to compare." };
          cleanParams.groupA = groupA; cleanParams.groupB = groupB;
          const aRows = grouped.get(groupA) || [], bRows = grouped.get(groupB) || [];
          if (aRows.length < 2 || bRows.length < 2) {
            return { error: "tiny_group", message: `Each group needs at least 2 numeric rows (got ${groupA}: ${aRows.length}, ${groupB}: ${bRows.length}). No test was run.` };
          }
          used = [...aRows, ...bRows];
          const a = aRows.map((x) => x.v), b = bRows.map((x) => x.v);
          const da = gbDescribe(a), db = gbDescribe(b);
          const qa = (gbSd(a) / Math.sqrt(a.length)) ** 2, qb = (gbSd(b) / Math.sqrt(b.length)) ** 2;
          const seDiff = Math.hypot(gbSd(a) / Math.sqrt(a.length), gbSd(b) / Math.sqrt(b.length));
          const diff = gbMean(b) - gbMean(a);
          const t = seDiff > 0 ? diff / seDiff : (diff === 0 ? null : (diff > 0 ? Infinity : -Infinity)); // 0/0 undefined; x/0 infinite WITH the sign of diff
          const qScale = Math.max(qa, qb);
          const df = seDiff > 0 && Number.isFinite(qScale)
            ? (qa / qScale + qb / qScale) ** 2
              / ((qa / qScale) ** 2 / (a.length - 1) + (qb / qScale) ** 2 / (b.length - 1))
            : a.length + b.length - 2;
          const crit = gbTCritical(df);
          const rng = gbRng(seed);
          const boots = [];
          for (let i = 0; i < 2000; i++) {
            const ma = gbMean(Array.from({ length: a.length }, () => a[Math.floor(rng() * a.length)]));
            const mb = gbMean(Array.from({ length: b.length }, () => b[Math.floor(rng() * b.length)]));
            boots.push(mb - ma);
          }
          boots.sort((x, y) => x - y);
          result = {
            groups: [{ label: groupA, ...da }, { label: groupB, ...db }],
            diff: gbRound(diff),
            pctDiffVsA: da.mean !== 0 ? gbRound((diff / Math.abs(da.mean)) * 100, 2) : null,
            seDiff: gbRound(seDiff), t: gbStat(t), df: gbRound(df),
            p: t == null ? null : gbTPValue(t, df),
            ci95: [gbRound(diff - crit * seDiff), gbRound(diff + crit * seDiff)],
            bootstrapCi95: [gbRound(gbQuantile(boots, 0.025)), gbRound(gbQuantile(boots, 0.975))],
            bootstrapResamples: 2000,
            method: `Welch two-sample t-test (unequal variances), alpha 0.05; bootstrap percentile CI from seed ${seed}.`,
            assumptions: "Independence and approximate normality are not checked by this run — inspect the distribution and how rows were collected before acting on p.",
          };
          summary = `${groupB} − ${groupA} = ${gbRound(result.diff, 4)} (${result.pctDiffVsA == null ? "percent undefined vs a zero mean" : `${result.pctDiffVsA}%`} vs ${groupA}); Welch t(${gbRound(result.df, 2)}) = ${result.t == null ? "undefined (both groups constant and equal)" : gbStatText(result.t, "both groups constant but different, zero standard error")}, p = ${result.p == null ? "undefined" : gbRound(result.p, 4)}.`;
        } else {
          const labels = [...grouped.keys()].sort();
          if (labels.length < 2) return { error: "need_groups", message: `ANOVA needs at least 2 usable groups in ${groupKey} (found ${labels.length}).` };
          const tiny = labels.filter((l) => grouped.get(l).length < 2);
          if (tiny.length) return { error: "tiny_group", message: `Each group needs at least 2 numeric rows; too small: ${tiny.join(", ")}. No test was run.` };
          used = labels.flatMap((l) => grouped.get(l));
          const all = used.map((x) => x.v);
          const grand = gbMean(all);
          const groupXs = labels.map((label) => grouped.get(label).map((x) => x.v));
          const groupMeans = groupXs.map((xs) => gbMean(xs));
          const scale = Math.max(0, ...all.map((x) => Math.abs(x - grand)));
          let ssbS = 0, sswS = 0;
          if (scale > 0 && Number.isFinite(scale)) {
            groupXs.forEach((xs, gi) => {
              ssbS += xs.length * ((groupMeans[gi] - grand) / scale) ** 2;
              sswS += xs.reduce((acc, x) => acc + ((x - groupMeans[gi]) / scale) ** 2, 0);
            });
          }
          const groups = labels.map((label, gi) => ({ label, ...gbDescribe(groupXs[gi]) }));
          const dfBetween = labels.length - 1, dfWithin = all.length - labels.length;
          const ssb = ssbS * scale ** 2, ssw = sswS * scale ** 2;
          const msbS = ssbS / dfBetween, mswS = dfWithin > 0 ? sswS / dfWithin : 0;
          const f = scale === 0 ? null : (mswS > 0 ? msbS / mswS : (msbS > 0 ? Infinity : null));
          result = {
            groups, grandMean: gbRound(grand),
            ssBetween: gbRound(ssb), ssWithin: gbRound(ssw),
            dfBetween, dfWithin, f: gbStat(f),
            p: f == null ? null : gbFPValue(f, dfBetween, dfWithin),
            etaSquared: ssbS + sswS > 0 ? gbRound(ssbS / (ssbS + sswS)) : null,
            method: `One-way ANOVA over numeric values by group; eta-squared is share of total variance between groups${scale === 0 ? " — undefined here (every value identical, 0/0), printed as null" : ""}.`,
            assumptions: "Independence, approximate normality within groups, and similar variances are not checked by this run.",
          };
          summary = `ANOVA F(${dfBetween}, ${dfWithin}) = ${result.f == null ? "undefined (no variance)" : gbStatText(result.f, "no within-group variance but groups differ")}, p = ${result.p == null ? "undefined" : gbRound(result.p, 4)}, eta² = ${result.etaSquared == null ? "undefined" : gbRound(result.etaSquared, 4)}.`;
        }
      }
    } else if (procedure === "regression") {
      const xKey = anClean(params.xKey, 40), yKey = anClean(params.yKey, 40);
      if (!xKey || !yKey) return { error: "xy_required", message: "Choose numeric x and y properties." };
      if (xKey === yKey) return { error: "same_key", message: "X and y must be different properties — regressing a property on itself proves nothing." };
      cleanParams.xKey = xKey; cleanParams.yKey = yKey;
      const pairs = rows.map((e) => ({ e, x: gbNum(e.properties?.[xKey]), y: gbNum(e.properties?.[yKey]) }))
        .filter((p) => p.x !== null && p.y !== null);
      if (pairs.length < 3) return { error: "tiny_sample", message: `Regression needs at least 3 rows with numeric ${xKey} and ${yKey} (got ${pairs.length}).` };
      used = pairs;
      const xs = pairs.map((p) => p.x), ys = pairs.map((p) => p.y);
      const mx = gbMean(xs), my = gbMean(ys);
      const dxs = xs.map((x) => x - mx), dys = ys.map((y) => y - my);
      const sx = Math.max(...dxs.map((d) => Math.abs(d))), sy = Math.max(...dys.map((d) => Math.abs(d)));
      if (sx === 0) return { error: "no_x_variance", message: `Every ${xKey} value is identical — a slope cannot be estimated.` };
      let sxyS = 0, sxxS = 0, syyS = 0;
      pairs.forEach((p, i) => {
        const ux = dxs[i] / sx, uy = sy > 0 ? dys[i] / sy : 0;
        sxyS += ux * uy; sxxS += ux ** 2; syyS += uy ** 2;
      });
      const slope = sy > 0 ? (sy / sx) * (sxyS / sxxS) : 0;
      const intercept = my - slope * mx;
      const r = sy > 0 && syyS > 0 ? sxyS / Math.sqrt(sxxS * syyS) : null; // zero y-variance: undefined, not 0
      const sseS = pairs.reduce((a, p, i) => a + ((sy > 0 ? dys[i] / sy : 0) - (sxyS / sxxS) * (dxs[i] / sx)) ** 2, 0);
      const df = pairs.length - 2;
      const residualSd = sy * Math.sqrt(df > 0 ? sseS / df : 0);
      const seSlope = residualSd / (sx * Math.sqrt(sxxS));
      const t = seSlope > 0 ? slope / seSlope : (slope === 0 ? null : (slope > 0 ? Infinity : -Infinity)); // signed: negative perfect fit is -∞
      result = {
        xKey, yKey, slope: gbRound(slope), intercept: gbRound(intercept),
        r: r == null ? null : gbRound(r), rSquared: r == null ? null : gbRound(r * r),
        residualSd: gbRound(residualSd), seSlope: gbRound(seSlope),
        t: gbStat(t), df, p: t == null ? null : gbTPValue(t, df),
        method: `Ordinary least squares y on x over rows with both values numeric; association, not causation${r == null ? ". r/r² undefined (zero y-variance), printed as null" : ""}.`,
        assumptions: "Linearity, independence, and constant residual spread are not checked by this run.",
      };
      summary = `${yKey} = ${result.intercept} + ${result.slope}·${xKey}; r² = ${result.rSquared == null ? "undefined (zero y-variance)" : result.rSquared}, p = ${result.p == null ? "undefined" : result.p}${result.t === "Infinity" || result.t === "-Infinity" ? `; slope t = ${gbStatText(result.t, "perfect fit, zero residual variance")}` : ""}.`;
    } else {
      return { error: "unknown_procedure", message: `Procedure "${procedure}" is not on the Green-Bar. Choose describe, ttest, anova, or regression.` };
    }
    // Overflow guard: a sheet never prints null/Infinity statistics.
    const hasBadStat = (v, key = "") => {
      if (v === null) return !["t", "pctDiffVsA", "sd", "se", "r", "rSquared", "etaSquared", "f", "p"].includes(key); // honestly-undefined stats print null
      if (v && typeof v === "object" && !Array.isArray(v) && v.n >= 2 && v.sd === null) return true; // sd overflow is not n=1
      if (typeof v === "number") return !Number.isFinite(v);
      if (Array.isArray(v)) return v.some((x) => hasBadStat(x, key));
      if (v && typeof v === "object") return Object.entries(v).some(([k, x]) => hasBadStat(x, k));
      return false;
    };
    if (hasBadStat(result)) {
      return { error: "overflow", message: "These values overflow the statistics (non-finite result) — no sheet was printed. Scale the values down and re-run." };
    }
    const inputRows = used.map((u) => [u.e.id,
      cleanParams.valueKey ? u.e.properties?.[cleanParams.valueKey] : null,
      cleanParams.groupKey ? u.e.properties?.[cleanParams.groupKey] : null,
      cleanParams.xKey ? u.e.properties?.[cleanParams.xKey] : null,
      cleanParams.yKey ? u.e.properties?.[cleanParams.yKey] : null,
    ]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    const inputHash = await gbHash(JSON.stringify({ cleanParams, inputRows }));
    return {
      params: cleanParams, seed, table, procedure,
      n: used.length, tableRows: rows.length, excluded: rows.length - used.length,
      inputHash, result, summary,
    };
  }
  function gbDiff(before, after, path = "", out = []) {
    if (JSON.stringify(before) === JSON.stringify(after)) return out;
    if (before && after && typeof before === "object" && typeof after === "object") {
      if (Array.isArray(before) && Array.isArray(after)) {
        for (let i = 0; i < Math.max(before.length, after.length); i++) {
          gbDiff(before[i], after[i], `${path}[${i}]`, out);
        }
        return out;
      }
      if (!Array.isArray(before) && !Array.isArray(after)) {
        for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
          gbDiff(before[k], after[k], path ? `${path}.${k}` : k, out);
        }
        return out;
      }
    }
    out.push({ field: path || "result", before: before ?? null, after: after ?? null });
    return out.slice(0, 40);
  }

  registerLensAction("analytics", "greenbar-board", (ctx) => {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: gbBoard(s, ctx) };
  });

  registerLensAction("analytics", "greenbar-run", async (ctx, _a, params = {}) => {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!gbSignedIn(ctx)) return { ok: false, error: "auth_required", message: "Sign in to run a procedure on your tables." };
    const computed = await gbCompute(s, ctx, params);
    if (computed.error) return { ok: false, error: computed.error, message: computed.message };
    const run = {
      id: anId("run"), at: anNow(), ...computed,
      reproducedCount: 0, lastReproducedAt: null, history: [],
    };
    const runs = gbRuns(s, anActor(ctx));
    runs.push(run);
    if (runs.length > 100) runs.splice(0, runs.length - 100);
    saveAnalytics();
    return { ok: true, result: { run, board: gbBoard(s, ctx),
      note: `Procedure printed: ${run.summary} Excluded ${run.excluded} of ${run.tableRows} rows (missing/non-numeric/other group), never zero-filled.` } };
  });

  registerLensAction("analytics", "greenbar-rerun", async (ctx, _a, params = {}) => {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!gbSignedIn(ctx)) return { ok: false, error: "auth_required", message: "Sign in to re-run a procedure." };
    const run = gbRuns(s, anActor(ctx)).find((r) => r.id === params.runId);
    if (!run) return { ok: false, error: "run_not_found", message: "That run is not in your run log." };
    const computed = await gbCompute(s, ctx, run.params);
    if (computed.error) return { ok: false, error: computed.error, message: `Re-run could not compute: ${computed.message}` };
    const diff = gbDiff(
      { n: run.n, excluded: run.excluded, inputHash: run.inputHash, result: run.result },
      { n: computed.n, excluded: computed.excluded, inputHash: computed.inputHash, result: computed.result });
    const reproduced = diff.length === 0;
    const entry = { at: anNow(), reproduced, n: computed.n, excluded: computed.excluded,
      inputHash: computed.inputHash, summary: computed.summary, diff };
    run.history = [...(run.history || []), entry].slice(-20);
    if (reproduced) { run.reproducedCount = (run.reproducedCount || 0) + 1; run.lastReproducedAt = entry.at; }
    saveAnalytics();
    return { ok: true, result: { run, reproduced, diff, board: gbBoard(s, ctx),
      note: reproduced
        ? `REPRODUCED — same table, procedure and seed ${run.seed} returned identical numbers (hash ${run.inputHash.slice(0, 8)}…).`
        : `Not reproduced — ${diff.length} field(s) changed since the original run. Original sheet preserved; diff printed in Reproduce.` } };
  });

  registerLensAction("analytics", "greenbar-delete-run", (ctx, _a, params = {}) => {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const runs = gbRuns(s, anActor(ctx));
    const i = runs.findIndex((r) => r.id === params.runId);
    if (i < 0) return { ok: false, error: "run_not_found", message: "That run is not in your run log." };
    runs.splice(i, 1);
    saveAnalytics();
    return { ok: true, result: { deleted: params.runId, board: gbBoard(s, ctx), note: "Run removed from your log. Source event rows were not touched." } };
  });

  function gbParseCsv(text) {
    const rows = [];
    let row = [], field = "", quoted = false, afterQuote = false, fieldStarted = false;
    const src = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (quoted) {
        if (ch === '"' && src[i + 1] === '"') { field += '"'; i++; }
        else if (ch === '"') { quoted = false; afterQuote = true; }
        else field += ch;
      } else if (afterQuote) {
        if (ch === ",") { row.push(field); field = ""; afterQuote = false; fieldStarted = false; }
        else if (ch === "\n") { row.push(field); rows.push(row); row = []; field = ""; afterQuote = false; fieldStarted = false; }
        else if (ch !== " " && ch !== "\t") return { error: "characters after a closing quote" };
      } else if (ch === '"' && !fieldStarted && field.trim() === "") { quoted = true; field = ""; fieldStarted = true; }
      else if (ch === ",") { row.push(field); field = ""; fieldStarted = false; }
      else if (ch === "\n") { row.push(field); rows.push(row); row = []; field = ""; fieldStarted = false; }
      else { field += ch; if (ch.trim() !== "") fieldStarted = true; }
    }
    if (quoted) return { error: "unterminated quoted field" };
    if (field !== "" || row.length) { row.push(field); rows.push(row); }
    return { rows: rows.filter((r) => r.some((c) => String(c).trim() !== "")) };
  }
  registerLensAction("analytics", "greenbar-import", async (ctx, _a, params = {}) => {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!gbSignedIn(ctx)) return { ok: false, error: "auth_required", message: "Sign in to import a table into your account." };
    if (typeof params.table !== "string" || typeof params.csv !== "string") {
      return anBadInput("Import needs a table name and CSV text.");
    }
    const table = params.table.trim().slice(0, 80);
    const csv = params.csv;
    if (!table) return { ok: false, error: "table_required", message: "Name the table these rows belong to." };
    if (csv.length > 200000) return { ok: false, error: "csv_too_large", message: "Paste at most 200,000 characters per import." };
    const parsedCsv = gbParseCsv(csv);
    if (parsedCsv.error) return { ok: false, error: "csv_malformed", message: `CSV is malformed (${parsedCsv.error}) — fix the quoting; nothing was imported.` };
    const parsed = parsedCsv.rows;
    if (parsed.length < 2) return { ok: false, error: "csv_empty", message: "CSV needs a header row plus at least one data row." };
    const header = parsed[0].map((h) => String(h).trim());
    if (!header.length || header.some((h) => !h || h.length > 40)) {
      return { ok: false, error: "csv_no_header", message: "Every CSV header cell must be 1–40 characters — blank columns are never silently dropped." };
    }
    if (new Set(header).size !== header.length) {
      return { ok: false, error: "csv_duplicate_header", message: "CSV header names must be unique — duplicate columns would overwrite each other." };
    }
    if (parsed.length - 1 > 1000) {
      return { ok: false, error: "csv_too_many_rows", message: "At most 1,000 data rows per import — rows are never silently truncated. Split the file." };
    }
    const ragged = parsed.slice(1).findIndex((r) => r.length !== header.length);
    if (ragged >= 0) {
      return { ok: false, error: "csv_ragged", message: `Data row ${ragged + 1} has ${parsed[ragged + 1].length} cells for ${header.length} headers — fix the row; nothing was imported.` };
    }
    const dataRows = parsed.slice(1);
    const lowerHeader = header.map((h) => h.toLowerCase());
    const idCols = lowerHeader.filter((h) => ["distinctid", "distinct_id", "id", "user"].includes(h)).length;
    const tsCols = lowerHeader.filter((h) => ["at", "timestamp", "time", "date", "when", "created_at", "createdat"].includes(h)).length;
    if (idCols > 1 || tsCols > 1) {
      return { ok: false, error: "csv_duplicate_special_header", message: "CSV has more than one id or timestamp column (names are case-insensitive) — keep one of each; nothing was imported." };
    }
    const idIdx = lowerHeader.findIndex((h) => ["distinctid", "distinct_id", "id", "user"].includes(h));
    const tsIdx = lowerHeader.findIndex((h) => ["at", "timestamp", "time", "date", "when", "created_at", "createdat"].includes(h));
    const propCols = header.length - (idIdx >= 0 ? 1 : 0) - (tsIdx >= 0 ? 1 : 0);
    if (propCols > 20) {
      return { ok: false, error: "csv_too_many_columns", message: `At most 20 property columns per import (got ${propCols}) — the same cap as event-track; extra columns are never silently dropped.` };
    }
    const rowTimes = [];
    if (tsIdx >= 0) {
      for (let ri = 0; ri < dataRows.length; ri++) {
        const raw = String(dataRows[ri][tsIdx] ?? "").trim();
        const t = raw ? anParseDate(raw) : null;
        if (!t) {
          return { ok: false, error: "csv_bad_timestamp", message: `Data row ${ri + 1} has an unreadable ${header[tsIdx]} value — timestamps must be real ISO calendar dates (nonexistent dates never roll over) and are honoured, never replaced with import time. Nothing was imported.` };
        }
        rowTimes.push(t.iso);
      }
    }
    // Normalized-content dedupe: trailing newlines / CRLF / blank lines /
    // quoting style do not re-import the same table. Legacy exact-text
    // hash also honoured so pre-cure imports still dedupe.
    const normalized = JSON.stringify([table, header, dataRows.map((r) => r.map((c) => String(c).trim()))]);
    const contentHash = await gbHash(normalized);
    const legacyHash = await gbHash(`${table}\n${csv}`);
    const imports = gbImports(s, anActor(ctx));
    if (imports.has(contentHash) || imports.has(legacyHash)) {
      imports.add(contentHash); imports.add(legacyHash);
      return { ok: true, result: { added: 0, deduped: true, board: gbBoard(s, ctx),
        note: `Same CSV already imported into ${table} — no duplicate rows added.` } };
    }
    const log = anEvents(s, anActor(ctx));
    const importAt = anNow();
    const blankIds = idIdx >= 0
      ? dataRows.filter((cells) => !String(cells[idIdx] || "").trim()).length : 0;
    let added = 0;
    dataRows.forEach((cells, ri) => {
      const properties = {};
      header.forEach((h, ci) => {
        if (ci === idIdx || ci === tsIdx) return;
        const raw = String(cells[ci] ?? "").trim();
        if (raw === "") return;
        const n = gbNum(raw);
        properties[h] = n !== null ? n : raw.slice(0, 200);
      });
      log.push({
        id: anId("ev"), name: table,
        distinctId: idIdx >= 0 && String(cells[idIdx] || "").trim()
          ? anClean(cells[idIdx], 80) : "csv-import",
        properties, at: tsIdx >= 0 ? rowTimes[ri] : importAt,
      });
      added++;
    });
    if (log.length > EVENT_CAP) log.splice(0, log.length - EVENT_CAP);
    imports.add(contentHash); imports.add(legacyHash);
    saveAnalytics();
    return { ok: true, result: { added, deduped: false, board: gbBoard(s, ctx),
      note: `Imported ${added} row(s) into ${table} as your tracked events${idIdx < 0 ? " (no id column — rows share distinctId csv-import)" : blankIds ? ` (${blankIds} row(s) had a blank id — those rows share distinctId csv-import)` : ""}. ${tsIdx >= 0 ? `Row times taken from the ${header[tsIdx]} column.` : "No timestamp column (at/timestamp/when/date, case-insensitive) — rows are stamped at import time."} Re-importing the same file adds nothing.` } };
  });

  // Export copy of a run: raw group labels (property VALUES the user
  // grouped by, e.g. emails) are replaced with Group 1/Group 2
  // everywhere in the exported run — params, groups, summary,
  // history and nested diffs, including labels that only appeared
  // after the original run (a new group in a re-run diff). The
  // owner's own sheet keeps the real labels; only the travelling
  // file is stripped. User-chosen names (table, property keys)
  // travel verbatim and are scoped as such in the provenance.
  function gbExportRun(run) {
    if (!run) return null;
    const out = JSON.parse(JSON.stringify(run));
    const labels = [];
    const addLabel = (v) => {
      if (typeof v === "string" && v !== "" && !labels.includes(v)) labels.push(v);
    };
    for (const g of out.result?.groups || []) addLabel(g.label);
    for (const k of ["groupA", "groupB"]) addLabel(out.params?.[k]);
    // Collect every label anywhere else: nested diff objects
    // ({label: ...}) and label-leaf diffs (field "...label").
    const collect = (v) => {
      if (Array.isArray(v)) { v.forEach(collect); return; }
      if (!v || typeof v !== "object") return;
      if (typeof v.field === "string" && /(^|\.)label$/.test(v.field)) {
        addLabel(v.before); addLabel(v.after);
      }
      for (const [k, x] of Object.entries(v)) {
        if (k === "label") addLabel(x);
        collect(x);
      }
    };
    collect(out);
    if (!labels.length) return out;
    const map = new Map(labels.map((l, i) => [l, `Group ${i + 1}`]));
    const labelIn = (text) => labels.some((l) => /^[\w-]+$/.test(l)
      ? new RegExp(`(^|[^\\w-])${l.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^\\w-]|$)`).test(text)
      : text.includes(l));
    // Summaries that named raw labels are withheld (ttest rebuilt
    // from anonymized groups below) rather than rewritten in place.
    const summaryWithheld = "Summary withheld in export — it named the raw group labels.";
    if (typeof out.summary === "string" && labelIn(out.summary)) out.summary = summaryWithheld;
    for (const h of out.history || []) {
      if (typeof h.summary === "string" && labelIn(h.summary)) h.summary = summaryWithheld;
    }
    // Deep replace: exact strings via the map; longer strings have
    // label occurrences swapped through placeholders so a raw label
    // like "Group 2" can never be replaced twice. Name fields the
    // user chose (table/keys/method) are left verbatim by design.
    const VERBATIM_KEYS = new Set(["table", "valueKey", "groupKey", "xKey", "yKey",
      "procedure", "method", "assumptions", "id", "inputHash", "field", "at",
      "lastReproducedAt"]);
    const byLength = [...labels].sort((a, b) => b.length - a.length);
    const scrub = (text) => {
      if (map.has(text)) return map.get(text);
      if (!labelIn(text)) return text;
      let t = text;
      byLength.forEach((l, i) => {
        const ph = `\u0000${i}\u0000`;
        t = /^[\w-]+$/.test(l)
          ? t.replace(new RegExp(`(^|[^\\w-])${l.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=[^\\w-]|$)`, "g"), `$1${ph}`)
          : t.split(l).join(ph);
      });
      byLength.forEach((l, i) => { t = t.split(`\u0000${i}\u0000`).join(map.get(l)); });
      return t;
    };
    const walk = (v, key = "") => {
      if (typeof v === "string") return VERBATIM_KEYS.has(key) ? v : scrub(v);
      if (Array.isArray(v)) return v.map((x) => walk(x, key));
      if (v && typeof v === "object") {
        for (const k of Object.keys(v)) v[k] = walk(v[k], k);
      }
      return v;
    };
    walk(out);
    if (out.procedure === "ttest" && out.result?.groups?.length === 2) {
      const [ga, gb] = out.result.groups.map((g) => g.label);
      out.summary = `${gb} − ${ga} = ${gbRound(out.result.diff, 4)} (${out.result.pctDiffVsA == null ? "percent undefined vs a zero mean" : `${out.result.pctDiffVsA}%`} vs ${ga}); Welch t(${gbRound(out.result.df, 2)}) = ${out.result.t == null ? "undefined (both groups constant and equal)" : gbStatText(out.result.t, "both groups constant but different, zero standard error")}, p = ${out.result.p == null ? "undefined" : gbRound(out.result.p, 4)}.`;
    }
    return out;
  }
  registerLensAction("analytics", "greenbar-export", (ctx, _a, params = {}) => {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!gbSignedIn(ctx)) return { ok: false, error: "auth_required", message: "Sign in to export your report." };
    const board = gbBoard(s, ctx);
    const run = params.runId ? board.runs.find((r) => r.id === params.runId) : null;
    if (params.runId && !run) return { ok: false, error: "run_not_found", message: "That run is not in your run log." };
    const payload = {
      kind: "concord-greenbar-report", version: 1, exportedAt: anNow(),
      provenance: "Exported from Analytics The Green-Bar. Aggregate results, procedure parameters, seed and input hash only — raw event rows, raw property values and distinct ids as data are never included (property entries carry counts and distinct-value counts only; run group labels are replaced with Group 1/Group 2 everywhere in the exported run, including history diffs, and summaries that named them are withheld). Table names and property keys you chose travel verbatim — rename any that contain an id before sharing. Re-running the same procedure/seed on the same table reproduces these numbers.",
      tables: board.tables.map(({ name, rows, distinctUsers, firstAt, lastAt, properties }) =>
        ({ name, rows, distinctUsers, firstAt, lastAt,
          properties: properties.map(({ key, numericCount, textCount, missing, distinctValues }) =>
            ({ key, numericCount, textCount, missing, distinctValues })) })), // topValues (raw values) never travel
      run: run ? gbExportRun(run) : null,
      runs: run ? undefined : board.runs.map(gbExportRun),
      counts: board.counts,
    };
    return { ok: true, result: { filename: "greenbar-report.json",
      content: JSON.stringify(payload, null, 2),
      note: "Green-Bar report exported — aggregates, seed and hash only; raw rows never travel." } };
  });

  registerLensAction("analytics", "greenbar-calendar", async (ctx, _a, params = {}) => {
    const s = getAnalyticsState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!gbSignedIn(ctx)) return { ok: false, error: "auth_required", message: "Sign in to schedule a re-run reminder." };
    const run = gbRuns(s, anActor(ctx)).find((r) => r.id === params.runId);
    if (!run) return { ok: false, error: "run_not_found", message: "That run is not in your run log." };
    if (!(s.greenbarReceipts instanceof Map)) s.greenbarReceipts = new Map();
    const key = `calendar:${anActor(ctx)}:${run.id}`;
    if (s.greenbarReceipts.has(key)) {
      return { ok: true, result: { confirmed: true, deduped: true, note: "Already in Calendar for this run — no duplicate made." } };
    }
    const dispatch = globalThis.__concordLensActions?.get?.("calendar.events-create");
    if (!dispatch) return { ok: true, result: { confirmed: false, recordOnly: true, note: "Calendar dispatch unavailable — record-only here. No event was created anywhere else." } };
    const start = new Date(Date.now() + 86400000);
    start.setHours(9, 0, 0, 0);
    try {
      const res = await dispatch({ actor: { userId: anActor(ctx) }, userId: anActor(ctx) },
        { id: null, data: {}, meta: {} }, {
          title: `Re-run ${run.procedure} on ${run.table} (seed ${run.seed})`,
          start: start.toISOString(), end: new Date(start.getTime() + 1800000).toISOString(),
          allDay: false,
          description: `Analytics Green-Bar reproduce check. Original: ${run.summary} Hash ${run.inputHash.slice(0, 12)}…`,
        });
      if (res?.ok === false) throw new Error(res.error || "calendar refused");
    } catch {
      return { ok: true, result: { confirmed: false, recordOnly: true, note: "Calendar did not confirm — record-only here. No event was created." } };
    }
    s.greenbarReceipts.set(key, { at: anNow() });
    saveAnalytics();
    return { ok: true, result: { confirmed: true, deduped: false, note: `Re-run reminder in Calendar for ${start.toISOString()}.` } };
  });

}
