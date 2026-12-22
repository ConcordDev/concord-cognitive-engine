// server/domains/parenting.js
// Domain actions for parenting: milestone tracking, growth percentiles,
// sleep analysis, developmental screening, routine optimization.

import { guardAnonWrites } from "../lib/lens-authz.js";
import { lookupUserIdentity } from "../lib/user-identity.js";
import { handlerFailure } from "../lib/lens-action-dispatch.js";
import { requireList } from "../lib/lens-inputs.js";

// 3 is "3rd", not "3th". 11–13 stay "th".
export function pgPercentileLabel(n) {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return "N/A";
  const mod100 = Math.abs(v) % 100;
  const mod10 = mod100 % 10;
  const suffix = mod100 >= 11 && mod100 <= 13 ? "th"
    : mod10 === 1 ? "st"
    : mod10 === 2 ? "nd"
    : mod10 === 3 ? "rd"
    : "th";
  return `${v}${suffix}`;
}

export default function registerParentingActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  /**
   * milestoneCheck
   * Evaluate developmental milestones against age-appropriate expectations.
   * artifact.data: { childName, childAge, milestones: [{ category, name, date }] }
   */
  registerLensAction("parenting", "milestoneCheck", (ctx, artifact, params) => {
  try {
    const fromArtifact = artifact && artifact.data && typeof artifact.data === "object" && !Array.isArray(artifact.data) ? artifact.data : {};
    const fromParams = params && typeof params === "object" && !Array.isArray(params) ? params : {};
    const data = { ...fromArtifact, ...fromParams };
    const childId = typeof data.childId === "string" ? data.childId.trim() : "";
    // A child id reads the stored CDC record. An empty observation list
    // must not score that record as 0%.
    if (childId) {
      const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = pgBucket(s, ctx, childId);
      const child = pgChild(s, userId, childId);
      if (!child) return { ok: false, error: "child not found" };
      return {
        ok: true,
        result: {
          basis: "record",
          childId: child.id,
          childName: child.name,
          ...pgMilestoneRecord(s, userId, child),
          note: "From this child's milestone record. Not a developmental assessment.",
        },
      };
    }
    const childAge = data.childAge || "";
    const milestones = requireList(data.milestones, "milestones");
    if (!Array.isArray(milestones)) return milestones;

    // Parse age string like "2y 3m" into months
    const ageMatch = childAge.match(/(\d+)\s*y(?:ear)?s?\s*(?:(\d+)\s*m(?:onth)?s?)?/i);
    const ageMonths = ageMatch ? (parseInt(ageMatch[1]) || 0) * 12 + (parseInt(ageMatch[2]) || 0) : 0;

    // CDC milestone benchmarks by age range (months)
    const benchmarks = [
      { ageMin: 0, ageMax: 3, category: "Physical", expected: ["Lifts head", "Opens/closes hands", "Brings hands to mouth"] },
      { ageMin: 0, ageMax: 3, category: "Social", expected: ["Smiles at people", "Tries to look at parent", "Coos and makes sounds"] },
      { ageMin: 4, ageMax: 6, category: "Physical", expected: ["Rolls over", "Reaches for toys", "Brings things to mouth"] },
      { ageMin: 4, ageMax: 6, category: "Cognitive", expected: ["Responds to name", "Shows curiosity", "Passes things hand to hand"] },
      { ageMin: 7, ageMax: 12, category: "Physical", expected: ["Sits without support", "Crawls", "Pulls to stand", "May walk"] },
      { ageMin: 7, ageMax: 12, category: "Language", expected: ["Babbles", "Says mama/dada", "Understands no"] },
      { ageMin: 12, ageMax: 24, category: "Physical", expected: ["Walks independently", "Begins to run", "Climbs furniture"] },
      { ageMin: 12, ageMax: 24, category: "Language", expected: ["Says several words", "Points to things", "2-word phrases by 24m"] },
      { ageMin: 12, ageMax: 24, category: "Cognitive", expected: ["Follows simple directions", "Scribbles", "Sorts shapes"] },
      { ageMin: 24, ageMax: 48, category: "Physical", expected: ["Runs easily", "Jumps", "Pedals tricycle"] },
      { ageMin: 24, ageMax: 48, category: "Language", expected: ["3-4 word sentences", "Names familiar things", "Understood by strangers"] },
      { ageMin: 24, ageMax: 48, category: "Social", expected: ["Takes turns", "Shows concern for others", "Plays with other children"] },
      { ageMin: 48, ageMax: 72, category: "Physical", expected: ["Hops on one foot", "Catches bounced ball", "Uses scissors"] },
      { ageMin: 48, ageMax: 72, category: "Cognitive", expected: ["Counts to 10+", "Draws person with 6 parts", "Tells stories"] },
    ];

    const applicable = benchmarks.filter(b => ageMonths >= b.ageMin && ageMonths <= b.ageMax);
    const achievedNames = milestones.map(m => (m.name || m.milestone || "").toLowerCase());

    const results = applicable.map(benchmark => {
      const achieved = benchmark.expected.filter(exp =>
        achievedNames.some(a => a.includes(exp.toLowerCase().slice(0, 10)))
      );
      return {
        category: benchmark.category,
        ageRange: `${benchmark.ageMin}-${benchmark.ageMax} months`,
        expected: benchmark.expected,
        achieved: achieved.length,
        total: benchmark.expected.length,
        completionRate: Math.round((achieved.length / benchmark.expected.length) * 100),
      };
    });

    const overallRate = results.length > 0
      ? Math.round(results.reduce((s, r) => s + r.completionRate, 0) / results.length)
      : 0;

    return {
      ok: true,
      result: {
        basis: "age-table",
        childName: data.childName,
        ageMonths,
        ageDisplay: childAge,
        milestoneResults: results,
        overallCompletionRate: overallRate,
        totalMilestonesRecorded: milestones.length,
        assessment: overallRate >= 80 ? "On track — excellent development"
          : overallRate >= 50 ? "Mostly on track — a few areas to monitor"
          : overallRate >= 20 ? "Some delays noted — consider pediatrician consultation"
          : ageMonths > 0 ? "Limited milestone data — record more observations" : "Enter child age to assess milestones",
        note: "Age table only. This is not a child's milestone record.",
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * growthPercentile
   * Calculate height/weight percentile based on WHO/CDC growth charts.
   * artifact.data: { childAge, height, weight, headCirc, sex }
   */
  registerLensAction("parenting", "growthPercentile", (ctx, artifact, _params) => {
  try {
    const data = artifact.data || {};
    const height = parseFloat(data.height) || 0;
    const weight = parseFloat(data.weight) || 0;
    const headCirc = parseFloat(data.headCirc) || 0;
    const sex = (data.sex || "neutral").toLowerCase();

    // Simplified percentile estimation using z-score approximation
    // WHO median values for 2-year-old as reference point
    const medians = {
      male: { height: 34.2, weight: 27.5, head: 19.2 },
      female: { height: 33.7, weight: 26.5, head: 18.9 },
      neutral: { height: 34.0, weight: 27.0, head: 19.0 },
    };
    const ref = medians[sex] || medians.neutral;

    // Approximate percentile from deviation
    function estimatePercentile(value, median, sd) {
      if (!value || !median) return null;
      const z = (value - median) / sd;
      // Simplified normal CDF approximation
      const p = 1 / (1 + Math.exp(-1.7 * z));
      return Math.round(p * 100);
    }

    const heightPct = estimatePercentile(height, ref.height, 2.5);
    const weightPct = estimatePercentile(weight, ref.weight, 3.5);
    const headPct = estimatePercentile(headCirc, ref.head, 1.2);

    // BMI for age (simplified)
    const heightM = height > 0 ? height * 0.0254 : 1; // inches to meters
    const weightKg = weight > 0 ? weight * 0.4536 : 0;
    const bmi = heightM > 0 ? Math.round((weightKg / (heightM * heightM)) * 10) / 10 : 0;

    const flags = [];
    if (weightPct !== null && weightPct < 5) flags.push("Weight below 5th percentile — discuss with pediatrician");
    if (weightPct !== null && weightPct > 95) flags.push("Weight above 95th percentile — monitor growth trajectory");
    if (heightPct !== null && heightPct < 5) flags.push("Height below 5th percentile — may need evaluation");
    if (headPct !== null && headPct < 5) flags.push("Head circumference below 5th percentile — worth monitoring");

    return {
      ok: true,
      result: {
        measurements: {
          height: height ? `${height} in` : "Not recorded",
          weight: weight ? `${weight} lbs` : "Not recorded",
          headCircumference: headCirc ? `${headCirc} in` : "Not recorded",
          bmi,
        },
        percentiles: {
          height: heightPct !== null ? pgPercentileLabel(heightPct) : "N/A",
          weight: weightPct !== null ? pgPercentileLabel(weightPct) : "N/A",
          headCircumference: headPct !== null ? pgPercentileLabel(headPct) : "N/A",
        },
        flags,
        note: "Percentiles are approximations. Consult your pediatrician for precise growth chart plotting.",
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * sleepAnalysis
   * Analyze sleep patterns and recommend age-appropriate schedules.
   * artifact.data: { childAge, sleepLogs: [{ date, bedtime, wakeTime, naps }] }
   */
  registerLensAction("parenting", "sleepAnalysis", (ctx, artifact, _params) => {
  try {
    const data = artifact.data || {};
    const childAge = data.childAge || "";
    const sleepLogs = data.sleepLogs || [];

    const ageMatch = childAge.match(/(\d+)\s*y/i);
    const ageYears = ageMatch ? parseInt(ageMatch[1]) : 2;

    // Recommended sleep by age (hours per 24h)
    const recommendations = {
      0: { total: 16, nightMin: 8, nightMax: 9, naps: "3-5 naps", napHours: 7 },
      1: { total: 14, nightMin: 10, nightMax: 12, naps: "2 naps", napHours: 3 },
      2: { total: 13, nightMin: 10, nightMax: 12, naps: "1 nap", napHours: 2 },
      3: { total: 12, nightMin: 10, nightMax: 12, naps: "0-1 nap", napHours: 1 },
      5: { total: 11, nightMin: 10, nightMax: 11, naps: "No naps", napHours: 0 },
      8: { total: 10, nightMin: 9, nightMax: 11, naps: "No naps", napHours: 0 },
      13: { total: 9, nightMin: 8, nightMax: 10, naps: "No naps", napHours: 0 },
    };

    const ageKey = Object.keys(recommendations).map(Number).filter(k => k <= ageYears).pop() || 2;
    const rec = recommendations[ageKey];

    // Analyze logs
    let avgNightHours = 0;
    let avgNapHours = 0;
    if (sleepLogs.length > 0) {
      for (const log of sleepLogs) {
        if (log.bedtime && log.wakeTime) {
          const bed = new Date(`2000-01-01 ${log.bedtime}`);
          let wake = new Date(`2000-01-01 ${log.wakeTime}`);
          if (wake < bed) wake = new Date(`2000-01-02 ${log.wakeTime}`);
          avgNightHours += (wake.getTime() - bed.getTime()) / 3600000;
        }
        avgNapHours += parseFloat(log.naps) || 0;
      }
      avgNightHours = Math.round((avgNightHours / sleepLogs.length) * 10) / 10;
      avgNapHours = Math.round((avgNapHours / sleepLogs.length) * 10) / 10;
    }

    const totalAvg = avgNightHours + avgNapHours;
    const deficit = rec.total - totalAvg;

    return {
      ok: true,
      result: {
        ageYears,
        recommended: rec,
        actual: {
          avgNightHours,
          avgNapHours,
          totalAvg: Math.round(totalAvg * 10) / 10,
          logsAnalyzed: sleepLogs.length,
        },
        sleepDebt: deficit > 0 ? `${Math.round(deficit * 10) / 10} hours/day below recommended` : "Getting enough sleep",
        tips: [
          deficit > 1 ? `Try moving bedtime ${Math.round(deficit * 30)} minutes earlier` : null,
          ageYears < 3 && avgNapHours < 1 ? "Ensure at least one daytime nap" : null,
          "Consistent bedtime routine helps — bath, book, bed",
          "Limit screen time 1 hour before bed",
          ageYears >= 5 ? "School-age children need 9-11 hours total" : null,
        ].filter(Boolean),
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  /**
   * routineOptimizer
   * Suggest an optimized daily routine based on child's age and family schedule.
   * artifact.data: { childAge, schedules: [{ name, time, frequency }] }
   */
  registerLensAction("parenting", "routineOptimizer", (ctx, artifact, _params) => {
  try {
    const data = artifact.data || {};
    const childAge = data.childAge || "2y";
    const schedules = requireList(data.schedules, "schedules");
    if (!Array.isArray(schedules)) return schedules;

    const ageMatch = childAge.match(/(\d+)/);
    const ageYears = ageMatch ? parseInt(ageMatch[1]) : 2;

    // Age-appropriate routine templates
    const templates = {
      infant: [
        { time: "06:00", activity: "Wake & Feed", duration: 30, category: "care" },
        { time: "07:00", activity: "Tummy Time / Play", duration: 20, category: "development" },
        { time: "08:00", activity: "Nap 1", duration: 90, category: "sleep" },
        { time: "10:00", activity: "Feed", duration: 30, category: "care" },
        { time: "10:30", activity: "Sensory Play", duration: 30, category: "development" },
        { time: "11:30", activity: "Nap 2", duration: 90, category: "sleep" },
        { time: "13:30", activity: "Feed", duration: 30, category: "care" },
        { time: "14:00", activity: "Outdoor Time", duration: 30, category: "development" },
        { time: "15:00", activity: "Nap 3", duration: 60, category: "sleep" },
        { time: "17:00", activity: "Feed", duration: 30, category: "care" },
        { time: "18:00", activity: "Bath", duration: 20, category: "care" },
        { time: "18:30", activity: "Bedtime Routine", duration: 30, category: "sleep" },
      ],
      toddler: [
        { time: "07:00", activity: "Wake & Breakfast", duration: 30, category: "care" },
        { time: "08:00", activity: "Free Play / Arts", duration: 60, category: "development" },
        { time: "09:00", activity: "Outdoor Play", duration: 60, category: "physical" },
        { time: "10:00", activity: "Snack & Story Time", duration: 30, category: "learning" },
        { time: "10:30", activity: "Learning Activity", duration: 30, category: "learning" },
        { time: "11:30", activity: "Lunch", duration: 30, category: "care" },
        { time: "12:30", activity: "Nap", duration: 120, category: "sleep" },
        { time: "14:30", activity: "Snack", duration: 15, category: "care" },
        { time: "15:00", activity: "Playdate / Park", duration: 90, category: "social" },
        { time: "17:00", activity: "Dinner", duration: 30, category: "care" },
        { time: "18:00", activity: "Bath & Wind Down", duration: 30, category: "care" },
        { time: "19:00", activity: "Bedtime Stories & Sleep", duration: 30, category: "sleep" },
      ],
      preschool: [
        { time: "07:00", activity: "Wake & Breakfast", duration: 30, category: "care" },
        { time: "08:00", activity: "School / Learning", duration: 180, category: "learning" },
        { time: "12:00", activity: "Lunch", duration: 30, category: "care" },
        { time: "13:00", activity: "Quiet Time / Rest", duration: 60, category: "sleep" },
        { time: "14:00", activity: "Creative Play", duration: 60, category: "development" },
        { time: "15:00", activity: "Outdoor Activity", duration: 60, category: "physical" },
        { time: "16:00", activity: "Snack & Free Play", duration: 60, category: "care" },
        { time: "17:30", activity: "Dinner", duration: 30, category: "care" },
        { time: "18:30", activity: "Family Time", duration: 60, category: "social" },
        { time: "19:30", activity: "Bath & Bedtime", duration: 30, category: "sleep" },
      ],
    };

    const stage = ageYears < 1 ? "infant" : ageYears < 3 ? "toddler" : "preschool";
    const template = templates[stage] || templates.toddler;

    // Merge with existing schedules
    const existingTimes = new Set(schedules.map(s => s.time));
    const suggested = template.filter(t => !existingTimes.has(t.time));

    return {
      ok: true,
      result: {
        stage,
        ageYears,
        suggestedRoutine: template,
        existingSchedules: schedules.length,
        newSuggestions: suggested.length,
        categoryBreakdown: template.reduce((acc, t) => {
          acc[t.category] = (acc[t.category] || 0) + t.duration;
          return acc;
        }, {}),
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // Dose 1 on the CDC childhood schedule, not the age the series finishes.
  // A 72-month series end hid DTaP, IPV, MMR, and Varicella from a toddler.
  const PG_CDC = [
    { vaccine: "Hepatitis B", firstDueMonths: 0, critical: true },
    { vaccine: "DTaP", firstDueMonths: 2, critical: true },
    { vaccine: "IPV (Polio)", firstDueMonths: 2, critical: true },
    { vaccine: "Hib", firstDueMonths: 2, critical: true },
    { vaccine: "PCV13 (Pneumococcal)", firstDueMonths: 2, critical: true },
    { vaccine: "RV (Rotavirus)", firstDueMonths: 2, critical: true },
    { vaccine: "MMR", firstDueMonths: 12, critical: true },
    { vaccine: "Varicella", firstDueMonths: 12, critical: true },
    { vaccine: "Hepatitis A", firstDueMonths: 12, critical: true },
    { vaccine: "Influenza", firstDueMonths: 6, critical: false, note: "Annual" },
  ];
  const PG_CDC_NAMES = new Set(PG_CDC.map((v) => v.vaccine));

  function pgMacroData(artifact, params) {
    const fromArtifact = artifact && artifact.data && typeof artifact.data === "object" && !Array.isArray(artifact.data) ? artifact.data : {};
    const fromParams = params && typeof params === "object" && !Array.isArray(params) ? params : {};
    return { ...fromArtifact, ...fromParams };
  }
  function pgAgeFromLabel(childAge) {
    const text = String(childAge || "").trim();
    const ageMatch = text.match(/(\d+)\s*y(?:ear)?s?\s*(?:(\d+)\s*m(?:onth)?s?)?/i);
    if (ageMatch) return (parseInt(ageMatch[1], 10) || 0) * 12 + (parseInt(ageMatch[2], 10) || 0);
    const monthsOnly = text.match(/(\d+)\s*m(?:onth)?s?/i);
    if (monthsOnly) return parseInt(monthsOnly[1], 10) || 0;
    return 12;
  }
  function pgCanonVaccine(name) {
    const text = String(name || "").trim().toLowerCase();
    if (!text) return "";
    return PG_CDC.find((v) => v.vaccine.toLowerCase() === text)?.vaccine || "";
  }
  function pgVaccineRows(ageMonths, receivedNames) {
    const got = new Set(receivedNames);
    const immunizations = PG_CDC.map((v) => {
      const received = got.has(v.vaccine);
      let status = "upcoming";
      if (received) status = "completed";
      else if (ageMonths >= v.firstDueMonths) status = v.critical ? "overdue" : "annual";
      return {
        vaccine: v.vaccine,
        required: v.critical,
        received,
        status,
        note: v.note || null,
      };
    });
    const overdue = immunizations.filter((r) => r.status === "overdue").length;
    const completed = immunizations.filter((r) => r.received).length;
    return { immunizations, overdue, completed };
  }

  /**
   * immunizationTracker
   * The ten CDC categories, from each vaccine's first recommended dose.
   * A childId reads that child's stored received-state and birth date.
   * Without one, childAge and vaccinations are a generic check.
   */
  registerLensAction("parenting", "immunizationTracker", (ctx, artifact, params) => {
  try {
    const data = pgMacroData(artifact, params);
    let ageMonths;
    let receivedNames = [];
    let childAge = data.childAge || "";
    if (data.childId) {
      const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const access = pgAccess(s, ctx, data.childId);
      if (!access.child) return { ok: false, error: "child not found" };
      ageMonths = Math.round(pgAgeMonths(access.child.birthDate));
      childAge = pgAgeDisplay(access.child.birthDate);
      receivedNames = Array.isArray(access.child.vaccinesReceived) ? access.child.vaccinesReceived.filter((n) => PG_CDC_NAMES.has(n)) : [];
    } else {
      ageMonths = pgAgeFromLabel(childAge || "1y");
      const raw = data.vaccinations;
      const list = Array.isArray(raw) ? raw : String(raw || "").split(",");
      receivedNames = list.map(pgCanonVaccine).filter(Boolean);
    }
    const rows = pgVaccineRows(ageMonths, receivedNames);
    return {
      ok: true,
      result: {
        childAge: childAge || `${Math.floor(ageMonths / 12)}y ${ageMonths % 12}m`,
        ageMonths,
        immunizations: rows.immunizations,
        summary: {
          total: rows.immunizations.length,
          completed: rows.completed,
          overdue: rows.overdue,
          complianceRate: rows.immunizations.length > 0 ? Math.round((rows.completed / rows.immunizations.length) * 100) : 0,
        },
        action: rows.overdue > 0 ? `${rows.overdue} critical immunization(s) overdue — schedule pediatrician visit` : "Immunizations on track",
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("parenting", "immunization-record", (ctx, artifact, params) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const data = pgMacroData(artifact, params);
    const access = pgAccess(s, ctx, data.childId);
    if (!access.child) return { ok: false, error: "child not found" };
    const vaccine = pgCanonVaccine(data.vaccine);
    if (!vaccine) return { ok: false, error: "invalid_input", field: "vaccine" };
    const received = data.received;
    const on = received === true || received === "true" || received === 1;
    const off = received === false || received === "false" || received === 0;
    if (!on && !off) return { ok: false, error: "invalid_input", field: "received" };
    if (!Array.isArray(access.child.vaccinesReceived)) access.child.vaccinesReceived = [];
    const list = access.child.vaccinesReceived;
    const i = list.indexOf(vaccine);
    if (on && i < 0) list.push(vaccine);
    if (off && i >= 0) list.splice(i, 1);
    savePgState();
    return { ok: true, result: { childId: access.child.id, vaccinesReceived: list.slice() } };
  });

  // ─── Huckleberry 2026 parity — smart baby-care tracker ──────────────
  // Child profiles, one-touch logging (feeds, sleep, diapers, pumping,
  // growth, milestones, medicine, activities), SweetSpot nap prediction,
  // WHO growth percentiles, CDC milestone checklist. Not medical advice.

  function getPgState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.parentingLens) STATE.parentingLens = {};
    const s = STATE.parentingLens;
    for (const k of ["children", "feeds", "sleeps", "diapers", "pumps", "growth", "milestones", "meds", "activities"]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
    return s;
  }
  function savePgState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const pgId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const pgNow = () => new Date().toISOString();
  const pgAid = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  // A log row is stored only with a real timestamp. Garbage `at` used to be
  // saved and then dropped by history (`Date.parse` is NaN, NaN >= cutoff
  // is false), so the entry vanished from the owner's own log.
  function pgLoggedAt(value) {
    const raw = pgClean(value, 40);
    if (!raw) return { at: pgNow() };
    const t = Date.parse(raw);
    if (!Number.isFinite(t)) {
      return { error: { ok: false, error: "invalid_input", field: "at", reason: "invalid_time" } };
    }
    return { at: new Date(t).toISOString() };
  }
  // Rows already stored with an unparseable `at` stay visible. Hiding them
  // is what made a successful log look like it never persisted.
  function pgInWindow(at, cutoff) {
    const t = Date.parse(at);
    if (!Number.isFinite(t)) return true;
    return t >= cutoff;
  }
  const pgListB = (map, k) => { if (!map.has(k)) map.set(k, []); return map.get(k); };
  const pgNum = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  const pgClean = (v, max = 200) => String(v == null ? "" : v).trim().slice(0, max);
  const PG_DAY = 86400000;
  // A logged nap may end a couple of minutes ahead of this clock. Further
  // than that, the window has not happened and must not be stored or used
  // as a wake to predict from.
  const PG_SLEEP_SKEW_MS = 2 * 60000;

  function pgSleepWindow(input) {
    const rawStart = pgClean(input.startAt, 80);
    if (!rawStart) return { error: { ok: false, error: "invalid_input", field: "startAt" } };
    const startMs = Date.parse(rawStart);
    if (!Number.isFinite(startMs)) {
      return { error: { ok: false, error: "invalid_input", field: "startAt" } };
    }
    const dur = Number(input.durationMin);
    if (!Number.isFinite(dur) || dur <= 0) {
      return { error: { ok: false, error: "invalid_input", field: "durationMin" } };
    }
    const durationMin = Math.round(dur);
    if (durationMin < 1) {
      return { error: { ok: false, error: "invalid_input", field: "durationMin" } };
    }
    const endMs = startMs + durationMin * 60000;
    const rawEnd = pgClean(input.endAt, 80);
    if (rawEnd) {
      const sentEnd = Date.parse(rawEnd);
      if (!Number.isFinite(sentEnd) || Math.abs(sentEnd - endMs) > 60000) {
        return { error: { ok: false, error: "invalid_input", field: "endAt" } };
      }
    }
    const now = Date.now();
    if (startMs > now + PG_SLEEP_SKEW_MS) {
      return { error: { ok: false, error: "invalid_input", field: "startAt", reason: "start_in_future" } };
    }
    if (endMs > now + PG_SLEEP_SKEW_MS) {
      return { error: { ok: false, error: "invalid_input", field: "endAt", reason: "end_in_future" } };
    }
    return {
      durationMin,
      startAt: new Date(startMs).toISOString(),
      endAt: new Date(endMs).toISOString(),
    };
  }

  function pgCompletedWakeMs(sleeps, now = Date.now()) {
    const ends = sleeps
      .map((e) => Date.parse(e.endAt))
      .filter((t) => Number.isFinite(t) && t <= now + PG_SLEEP_SKEW_MS);
    return ends.length ? Math.max(...ends) : null;
  }

  function pgAgeMonths(birthDate) {
    const b = Date.parse(`${birthDate}T00:00:00Z`);
    if (!Number.isFinite(b)) return 0;
    return Math.max(0, (Date.now() - b) / (PG_DAY * 30.4375));
  }
  function pgAgeDisplay(birthDate) {
    const m = pgAgeMonths(birthDate);
    if (m < 1) return `${Math.round(m * 30.4375)} days`;
    // The growth chart plots this same tenth. Flooring the calendar
    // months keeps a partial month from reading as a finished one
    // (31.6 months was "2y 8m").
    const precise = Math.round(m * 10) / 10;
    const whole = Math.floor(m);
    if (whole < 24) return `${precise} months`;
    return `${Math.floor(whole / 12)}y ${whole % 12}m · ${precise} months`;
  }
  function pgChild(s, userId, childId) {
    return (s.children.get(userId) || []).find((c) => c.id === childId) || null;
  }

  // Share codes are single-use and die after a week. Membership is stored
  // on the owner; child-scoped logs then read and write that owner's bucket.
  const PG_SHARE_TTL_MS = 7 * PG_DAY;

  function pgEnsureShare(s) {
    if (!(s.shareCodes instanceof Map)) s.shareCodes = new Map();
    if (!(s.caregivers instanceof Map)) s.caregivers = new Map();
  }
  // Persisted rows used to keep the raw user id on `caregiverId`. Move it
  // to an internal field and mint an opaque id before anything is returned.
  function pgNormalizeMembers(arr) {
    if (!Array.isArray(arr)) return [];
    for (const m of arr) {
      if (!m || typeof m !== "object") continue;
      if (!m.caregiverUserId && typeof m.caregiverId === "string") m.caregiverUserId = m.caregiverId;
      if ("caregiverId" in m) delete m.caregiverId;
      if (!m.id || m.id === m.caregiverUserId) m.id = pgId("cg");
      if (m.displayName && m.displayName === m.caregiverUserId) m.displayName = null;
    }
    return arr;
  }
  function pgMembers(s, ownerId) {
    pgEnsureShare(s);
    if (!Array.isArray(s.caregivers.get(ownerId))) s.caregivers.set(ownerId, []);
    return pgNormalizeMembers(s.caregivers.get(ownerId));
  }
  function pgCaregiverEntries(s) {
    if (!(s.caregivers instanceof Map)) return [];
    return [...s.caregivers.keys()].map((ownerId) => [ownerId, pgNormalizeMembers(s.caregivers.get(ownerId))]);
  }
  // A label safe to show. Never the raw user id.
  function pgNameFor(ctx, userId) {
    if (!userId) return null;
    const actor = ctx?.actor;
    if (actor && (actor.userId === userId || actor.id === userId)) {
      const fromActor = pgClean(actor.displayName || actor.username, 80);
      if (fromActor && fromActor !== userId) return fromActor;
    }
    try {
      const idn = lookupUserIdentity(ctx?.db || globalThis._concordSTATE?.db, userId);
      const fromDb = pgClean(idn.displayName || idn.username, 80);
      if (fromDb && fromDb !== userId) return fromDb;
    } catch { /* no users table in this process */ }
    return null;
  }
  function pgPublicCaregiver(ctx, m) {
    return {
      id: m.id,
      displayName: (m.displayName && m.displayName !== m.caregiverUserId) ? m.displayName : pgNameFor(ctx, m.caregiverUserId),
      role: m.role,
      childId: m.childId,
      joinedAt: m.joinedAt,
    };
  }
  function pgInviteExpiryMs(invite) {
    if (!invite) return 0;
    if (invite.expiresAt) {
      const t = Date.parse(invite.expiresAt);
      if (Number.isFinite(t)) return t;
    }
    const created = Date.parse(invite.createdAt);
    return Number.isFinite(created) ? created + PG_SHARE_TTL_MS : 0;
  }
  // Owner of the child, or a caregiver who redeemed a code for this child.
  // Anyone else stays on their own bucket so a foreign childId reads empty
  // and writes 404 — never another account's log.
  function pgAccess(s, ctx, childId) {
    const callerId = pgAid(ctx);
    const id = childId == null || childId === "" ? "" : String(childId);
    if (!id) return { callerId, ownerId: callerId, child: null, shared: false };
    const own = pgChild(s, callerId, id);
    if (own) return { callerId, ownerId: callerId, child: own, shared: false };
    for (const [ownerId, members] of pgCaregiverEntries(s)) {
      if (ownerId === callerId) continue;
      if (!members.some((m) => m && m.caregiverUserId === callerId && m.childId === id)) continue;
      const child = pgChild(s, ownerId, id);
      if (child) return { callerId, ownerId, child, shared: true };
    }
    return { callerId, ownerId: callerId, child: null, shared: false };
  }
  function pgBucket(s, ctx, childId) {
    return pgAccess(s, ctx, childId).ownerId;
  }
  function pgVisibleChildren(s, callerId) {
    const own = (s.children.get(callerId) || []).map((c) => ({ ...c, shared: false }));
    const seen = new Set(own.map((c) => c.id));
    const shared = [];
    for (const [ownerId, members] of pgCaregiverEntries(s)) {
      if (ownerId === callerId) continue;
      for (const m of members) {
        if (!m || m.caregiverUserId !== callerId || !m.childId || seen.has(m.childId)) continue;
        const child = pgChild(s, ownerId, m.childId);
        if (!child || seen.has(child.id)) continue;
        seen.add(child.id);
        shared.push({ ...child, shared: true });
      }
    }
    return own.concat(shared);
  }
  // Caller's own rows, plus rows tagged to a child this caller was granted.
  // Untagged family-wide rows and siblings the caller was not invited to stay put.
  function pgMergedEntries(s, bucketMap, callerId) {
    if (!(bucketMap instanceof Map)) return [];
    const own = bucketMap.get(callerId) || [];
    const out = own.slice();
    const seen = new Set(out.map((e) => e && e.id).filter(Boolean));
    for (const [ownerId, members] of pgCaregiverEntries(s)) {
      if (ownerId === callerId) continue;
      const allowed = new Set();
      for (const m of members) {
        if (m && m.caregiverUserId === callerId && m.childId) allowed.add(m.childId);
      }
      if (!allowed.size) continue;
      for (const e of (bucketMap.get(ownerId) || [])) {
        if (!e || !allowed.has(e.childId) || (e.id && seen.has(e.id))) continue;
        out.push(e);
        if (e.id) seen.add(e.id);
      }
    }
    return out;
  }
  function pgChildScopedEntries(s, ctx, bucketMap, childId) {
    if (!(bucketMap instanceof Map)) return [];
    const callerId = pgAid(ctx);
    if (childId != null && childId !== "") {
      const access = pgAccess(s, ctx, childId);
      const ownerId = access.child ? access.ownerId : callerId;
      return (bucketMap.get(ownerId) || []).filter((e) => e && e.childId === String(childId));
    }
    return pgMergedEntries(s, bucketMap, callerId);
  }
  // Id lookup across the caller's bucket and granted children only.
  function pgLocateEntry(s, bucketMap, callerId, pred) {
    if (!(bucketMap instanceof Map)) return null;
    const own = bucketMap.get(callerId) || [];
    let i = own.findIndex(pred);
    if (i >= 0) return { ownerId: callerId, arr: own, i };
    for (const [ownerId, members] of pgCaregiverEntries(s)) {
      if (ownerId === callerId) continue;
      const allowed = new Set();
      for (const m of members) {
        if (m && m.caregiverUserId === callerId && m.childId) allowed.add(m.childId);
      }
      if (!allowed.size) continue;
      const arr = bucketMap.get(ownerId) || [];
      i = arr.findIndex((item) => item && allowed.has(item.childId) && pred(item));
      if (i >= 0) return { ownerId, arr, i };
    }
    return null;
  }

  // Age-based wake windows in minutes (pediatric sleep science).
  const PG_WAKE_WINDOWS = [
    { maxMonths: 1, min: 35, typical: 50, max: 60 },
    { maxMonths: 2, min: 60, typical: 75, max: 90 },
    { maxMonths: 3, min: 75, typical: 90, max: 105 },
    { maxMonths: 4, min: 75, typical: 100, max: 120 },
    { maxMonths: 5, min: 105, typical: 120, max: 135 },
    { maxMonths: 7, min: 120, typical: 150, max: 180 },
    { maxMonths: 10, min: 150, typical: 180, max: 210 },
    { maxMonths: 12, min: 180, typical: 210, max: 240 },
    { maxMonths: 15, min: 210, typical: 240, max: 270 },
    { maxMonths: 18, min: 240, typical: 270, max: 300 },
    { maxMonths: 24, min: 270, typical: 300, max: 330 },
    { maxMonths: 999, min: 300, typical: 330, max: 360 },
  ];
  function pgWakeWindow(ageMonths) {
    return PG_WAKE_WINDOWS.find((w) => ageMonths < w.maxMonths) || PG_WAKE_WINDOWS[PG_WAKE_WINDOWS.length - 1];
  }

  // WHO Child Growth Standards — 50th-percentile medians at anchor ages.
  const PG_WHO = {
    boy: {
      weight: { 0: 3.3, 1: 4.5, 2: 5.6, 3: 6.4, 4: 7.0, 6: 7.9, 9: 8.9, 12: 9.6, 18: 10.9, 24: 12.2, 36: 14.3, 48: 16.3, 60: 18.3 },
      height: { 0: 49.9, 1: 54.7, 2: 58.4, 3: 61.4, 4: 63.9, 6: 67.6, 9: 72.0, 12: 75.7, 18: 82.3, 24: 87.1, 36: 96.1, 48: 103.3, 60: 110.0 },
      head: { 0: 34.5, 1: 37.3, 2: 39.1, 3: 40.5, 6: 43.3, 12: 46.1, 24: 48.3, 36: 49.5, 48: 50.5, 60: 51.0 },
    },
    girl: {
      weight: { 0: 3.2, 1: 4.2, 2: 5.1, 3: 5.8, 4: 6.4, 6: 7.3, 9: 8.2, 12: 8.9, 18: 10.2, 24: 11.5, 36: 13.9, 48: 16.1, 60: 18.2 },
      height: { 0: 49.1, 1: 53.7, 2: 57.1, 3: 59.8, 4: 62.1, 6: 65.7, 9: 70.1, 12: 74.0, 18: 80.7, 24: 85.7, 36: 95.1, 48: 102.7, 60: 109.4 },
      head: { 0: 33.9, 1: 36.5, 2: 38.3, 3: 39.5, 6: 42.2, 12: 44.9, 24: 47.2, 36: 48.5, 48: 49.5, 60: 50.0 },
    },
  };
  // Approximate coefficient of variation per measure (WHO spread).
  const PG_CV = { weight: 0.13, height: 0.038, head: 0.035 };
  function pgWhoMedian(table, ageMonthsRaw) {
    // WHO growth references are tabulated at whole-month anchor ages, so a
    // child's age must snap to the nearest reference month before lookup.
    // Without this, a same-day log (age ≈ 0.02mo) interpolates the median UP
    // off the 0-month value, so a measurement exactly AT the published median
    // reads as slightly below it (e.g. 47th pct instead of 50th).
    const ageMonths = Math.round(ageMonthsRaw);
    const ages = Object.keys(table).map(Number).sort((a, b) => a - b);
    if (ageMonths <= ages[0]) return table[ages[0]];
    if (ageMonths >= ages[ages.length - 1]) return table[ages[ages.length - 1]];
    let lo = ages[0], hi = ages[ages.length - 1];
    for (let i = 0; i < ages.length - 1; i++) {
      if (ageMonths >= ages[i] && ageMonths <= ages[i + 1]) { lo = ages[i]; hi = ages[i + 1]; break; }
    }
    const t = (ageMonths - lo) / (hi - lo);
    return table[lo] + t * (table[hi] - table[lo]);
  }
  function pgPercentile(value, median, cv) {
    if (!(value > 0) || !(median > 0)) return null;
    const z = (value - median) / (median * cv);
    const p = 1 / (1 + Math.exp(-1.7 * z));   // logistic CDF approximation
    return Math.max(1, Math.min(99, Math.round(p * 100)));
  }

  // CDC "Learn the Signs. Act Early." milestone checklist (2022 update).
  const PG_MILESTONES = [
    [2, "social", "Calms down when spoken to or picked up"],
    [2, "language", "Makes sounds other than crying"],
    [2, "cognitive", "Watches you as you move"],
    [2, "movement", "Holds head up when on tummy"],
    [4, "social", "Smiles on their own to get your attention"],
    [4, "language", "Makes cooing sounds like 'oooo' and 'aahh'"],
    [4, "cognitive", "Opens mouth when sees a breast or bottle if hungry"],
    [4, "movement", "Holds head steady without support when held"],
    [6, "social", "Knows familiar people; laughs"],
    [6, "language", "Takes turns making sounds with you; blows raspberries"],
    [6, "cognitive", "Reaches to grab a toy they want"],
    [6, "movement", "Rolls from tummy to back"],
    [9, "social", "Looks when you call their name"],
    [9, "language", "Makes sounds like 'mamamama' and 'babababa'"],
    [9, "cognitive", "Looks for objects when dropped out of sight"],
    [9, "movement", "Sits without support"],
    [12, "social", "Plays games with you, like pat-a-cake"],
    [12, "language", "Waves bye-bye; understands 'no'"],
    [12, "cognitive", "Puts something in a container; looks for hidden things"],
    [12, "movement", "Pulls up to stand; walks holding furniture"],
    [15, "social", "Claps when excited; shows you affection"],
    [15, "language", "Tries to say one or two words besides 'mama'/'dada'"],
    [15, "cognitive", "Stacks at least two small objects"],
    [15, "movement", "Takes a few steps on their own"],
    [18, "social", "Points to show you something interesting"],
    [18, "language", "Tries to say three or more words besides 'mama'/'dada'"],
    [18, "cognitive", "Copies you doing chores"],
    [18, "movement", "Walks without holding on; scribbles"],
    [24, "social", "Notices when others are hurt or upset"],
    [24, "language", "Says at least two words together"],
    [24, "cognitive", "Plays with more than one toy at the same time"],
    [24, "movement", "Kicks a ball; runs"],
    [30, "social", "Plays next to other children and sometimes with them"],
    [30, "language", "Says about 50 words; uses two-step actions"],
    [30, "cognitive", "Uses things to pretend, like feeding a doll"],
    [30, "movement", "Twists hands to turn things like doorknobs"],
    [36, "social", "Calms down within 10 minutes after you leave"],
    [36, "language", "Talks well enough for others to understand most of the time"],
    [36, "cognitive", "Draws a circle when shown how"],
    [36, "movement", "Strings large beads; uses a fork"],
    [48, "social", "Pretends to be something else during play"],
    [48, "language", "Says sentences with four or more words"],
    [48, "cognitive", "Names a few colors of items"],
    [48, "movement", "Catches a large ball most of the time"],
    [60, "social", "Follows rules or takes turns when playing games"],
    [60, "language", "Tells a story with at least two events"],
    [60, "cognitive", "Counts to 10"],
    [60, "movement", "Hops on one foot"],
  ].map(([ageMonths, category, text], i) => ({ id: `cdc_${i}`, ageMonths, category, text }));

  const PG_FEED_KINDS = ["nursing", "bottle", "solid"];
  const PG_DIAPER_KINDS = ["wet", "dirty", "mixed"];
  const PG_ACTIVITY_KINDS = ["tummy_time", "bath", "play", "potty", "outdoors", "reading", "other"];

  // ── Children ────────────────────────────────────────────────────────
  registerLensAction("parenting", "child-add", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const name = pgClean(params.name, 60);
    if (!name) return { ok: false, error: "child name required" };
    const birthDate = pgClean(params.birthDate, 10).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) return { ok: false, error: "birthDate must be YYYY-MM-DD" };
    const child = {
      id: pgId("kid"), name, birthDate,
      // Not set unless the parent says so; percentile bands need it and say so when it is missing.
      sex: ["boy", "girl"].includes(String(params.sex).toLowerCase()) ? String(params.sex).toLowerCase() : "",
      createdAt: pgNow(),
    };
    pgListB(s.children, pgAid(ctx)).push(child);
    savePgState();
    return { ok: true, result: { child: { ...child, ageMonths: Math.round(pgAgeMonths(birthDate) * 10) / 10, ageDisplay: pgAgeDisplay(birthDate) } } };
  });

  registerLensAction("parenting", "child-list", (ctx, _a, _params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const children = pgVisibleChildren(s, pgAid(ctx)).map((c) => ({
      id: c.id,
      name: c.name,
      birthDate: c.birthDate,
      sex: c.sex,
      createdAt: c.createdAt,
      ageMonths: Math.round(pgAgeMonths(c.birthDate) * 10) / 10,
      ageDisplay: pgAgeDisplay(c.birthDate),
      vaccinesReceived: Array.isArray(c.vaccinesReceived) ? c.vaccinesReceived.filter((n) => PG_CDC_NAMES.has(n)) : [],
      shared: !!c.shared,
    }));
    return { ok: true, result: { children, count: children.length } };
  });

  registerLensAction("parenting", "child-update", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const callerId = pgAid(ctx);
    const arr = s.children.get(callerId) || [];
    const child = arr.find((c) => c.id === params.id);
    if (!child) {
      const access = pgAccess(s, ctx, params.id);
      if (access.shared) return { ok: false, error: "only the owner can edit this child" };
      return { ok: false, error: "child not found" };
    }
    if (params.name != null) {
      const nm = pgClean(params.name, 60);
      if (!nm) return { ok: false, error: "child name required" };
      child.name = nm;
    }
    if (params.birthDate != null) {
      const bd = pgClean(params.birthDate, 10).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(bd)) return { ok: false, error: "birthDate must be YYYY-MM-DD" };
      child.birthDate = bd;
    }
    if (params.sex != null) {
      child.sex = ["boy", "girl"].includes(String(params.sex).toLowerCase()) ? String(params.sex).toLowerCase() : "";
    }
    savePgState();
    return { ok: true, result: { child: { ...child, ageMonths: Math.round(pgAgeMonths(child.birthDate) * 10) / 10, ageDisplay: pgAgeDisplay(child.birthDate) } } };
  });

  registerLensAction("parenting", "child-delete", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const callerId = pgAid(ctx);
    const arr = s.children.get(callerId) || [];
    const i = arr.findIndex((c) => c.id === params.id);
    if (i < 0) {
      const access = pgAccess(s, ctx, params.id);
      if (access.shared) return { ok: false, error: "only the owner can delete this child" };
      return { ok: false, error: "child not found" };
    }
    arr.splice(i, 1);
    if (s.caregivers instanceof Map) {
      const members = pgMembers(s, callerId);
      for (let j = members.length - 1; j >= 0; j--) {
        if (members[j].childId === params.id) members.splice(j, 1);
      }
    }
    savePgState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Feeding ─────────────────────────────────────────────────────────
  registerLensAction("parenting", "feed-log", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pgBucket(s, ctx, params.childId);
    if (!pgChild(s, userId, params.childId)) return { ok: false, error: "child not found" };
    const stamped = pgLoggedAt(params.at);
    if (stamped.error) return stamped.error;
    const kind = PG_FEED_KINDS.includes(String(params.kind).toLowerCase()) ? String(params.kind).toLowerCase() : "nursing";
    const entry = {
      id: pgId("fed"), childId: String(params.childId), kind,
      amountMl: kind === "bottle" ? Math.max(0, pgNum(params.amountMl)) : null,
      durationMin: kind === "solid" ? null : Math.max(0, pgNum(params.durationMin)),
      side: kind === "nursing" && ["left", "right", "both"].includes(String(params.side))
        ? String(params.side) : null,
      food: kind === "solid" ? (pgClean(params.food, 80) || null) : null,
      at: stamped.at,
    };
    pgListB(s.feeds, userId).push(entry);
    savePgState();
    return { ok: true, result: { entry } };
  });

  registerLensAction("parenting", "feed-history", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const days = Math.max(1, Math.min(60, Math.round(pgNum(params.days, 7))));
    const cutoff = Date.now() - days * PG_DAY;
    const entries = (s.feeds.get(pgBucket(s, ctx, params.childId)) || [])
      .filter((e) => e.childId === String(params.childId) && pgInWindow(e.at, cutoff))
      .sort((a, b) => b.at.localeCompare(a.at));
    return { ok: true, result: { entries, count: entries.length } };
  });

  registerLensAction("parenting", "feed-stats", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const todayStr = pgNow().slice(0, 10);
    const all = (s.feeds.get(pgBucket(s, ctx, params.childId)) || []).filter((e) => e.childId === String(params.childId));
    const today = all.filter((e) => e.at.slice(0, 10) === todayStr);
    const byKind = {};
    for (const k of PG_FEED_KINDS) byKind[k] = today.filter((e) => e.kind === k).length;
    const lastBottle = all.filter((e) => e.kind === "bottle").sort((a, b) => b.at.localeCompare(a.at))[0];
    return {
      ok: true,
      result: {
        feedsToday: today.length,
        byKind,
        bottleMlToday: today.filter((e) => e.kind === "bottle").reduce((a, e) => a + (e.amountMl || 0), 0),
        nursingMinToday: today.filter((e) => e.kind === "nursing").reduce((a, e) => a + (e.durationMin || 0), 0),
        lastFeedAt: all.length ? all.sort((a, b) => b.at.localeCompare(a.at))[0].at : null,
        lastBottleMl: lastBottle ? lastBottle.amountMl : null,
      },
    };
  });

  // ── Sleep ───────────────────────────────────────────────────────────
  registerLensAction("parenting", "sleep-log", (ctx, artifact, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const input = { ...(artifact && artifact.data), ...params };
    const userId = pgBucket(s, ctx, input.childId);
    if (!pgChild(s, userId, input.childId)) return { ok: false, error: "child not found" };
    const window = pgSleepWindow(input);
    if (window.error) return window.error;
    const entry = {
      id: pgId("slp"), childId: String(input.childId),
      type: ["nap", "night"].includes(String(input.type)) ? String(input.type) : "nap",
      durationMin: window.durationMin,
      startAt: window.startAt,
      endAt: window.endAt,
    };
    pgListB(s.sleeps, userId).push(entry);
    savePgState();
    return { ok: true, result: { entry } };
  });

  registerLensAction("parenting", "sleep-history", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const days = Math.max(1, Math.min(60, Math.round(pgNum(params.days, 7))));
    const cutoff = Date.now() - days * PG_DAY;
    const entries = (s.sleeps.get(pgBucket(s, ctx, params.childId)) || [])
      .filter((e) => e.childId === String(params.childId) && Date.parse(e.startAt) >= cutoff)
      .sort((a, b) => b.startAt.localeCompare(a.startAt));
    return { ok: true, result: { entries, count: entries.length } };
  });

  registerLensAction("parenting", "sleep-stats", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const todayStr = pgNow().slice(0, 10);
    const all = (s.sleeps.get(pgBucket(s, ctx, params.childId)) || []).filter((e) => e.childId === String(params.childId));
    const today = all.filter((e) => e.startAt.slice(0, 10) === todayStr);
    const last7Days = [...new Set(all.map((e) => e.startAt.slice(0, 10)))].slice(-7);
    const last7Total = all
      .filter((e) => last7Days.includes(e.startAt.slice(0, 10)))
      .reduce((a, e) => a + e.durationMin, 0);
    return {
      ok: true,
      result: {
        sleepMinToday: today.reduce((a, e) => a + e.durationMin, 0),
        napsToday: today.filter((e) => e.type === "nap").length,
        longestStretchMin: all.reduce((m, e) => Math.max(m, e.durationMin), 0),
        avgDailyMin: last7Days.length ? Math.round(last7Total / last7Days.length) : 0,
      },
    };
  });

  registerLensAction("parenting", "sweet-spot", (ctx, _a, params = {}) => {
  try {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pgBucket(s, ctx, params.childId);
    const child = pgChild(s, userId, params.childId);
    if (!child) return { ok: false, error: "child not found" };
    const ageMonths = pgAgeMonths(child.birthDate);
    const ww = pgWakeWindow(ageMonths);
    const sleeps = (s.sleeps.get(userId) || []).filter((e) => e.childId === child.id);
    const lastWake = pgCompletedWakeMs(sleeps);
    if (ageMonths >= 36) {
      return {
        ok: true,
        result: { ageMonths: Math.round(ageMonths), napsLikelyDropped: true, wakeWindow: ww,
          note: "Most children over 3 have dropped daytime naps. Focus on a consistent bedtime." },
      };
    }
    if (!lastWake) {
      return {
        ok: true,
        result: { ageMonths: Math.round(ageMonths), wakeWindow: ww, predictedNap: null,
          note: sleeps.length
            ? "No completed wake to predict from. A nap that has not ended is not a SweetSpot anchor."
            : "Log a sleep to predict the next SweetSpot nap window." },
      };
    }
    return {
      ok: true,
      result: {
        ageMonths: Math.round(ageMonths),
        wakeWindow: ww,
        lastWakeAt: new Date(lastWake).toISOString(),
        predictedNap: {
          earliest: new Date(lastWake + ww.min * 60000).toISOString(),
          ideal: new Date(lastWake + ww.typical * 60000).toISOString(),
          latest: new Date(lastWake + ww.max * 60000).toISOString(),
        },
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ── Diapers ─────────────────────────────────────────────────────────
  registerLensAction("parenting", "diaper-log", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pgBucket(s, ctx, params.childId);
    if (!pgChild(s, userId, params.childId)) return { ok: false, error: "child not found" };
    const stamped = pgLoggedAt(params.at);
    if (stamped.error) return stamped.error;
    const entry = {
      id: pgId("dpr"), childId: String(params.childId),
      kind: PG_DIAPER_KINDS.includes(String(params.kind)) ? String(params.kind) : "wet",
      at: stamped.at,
    };
    pgListB(s.diapers, userId).push(entry);
    savePgState();
    return { ok: true, result: { entry } };
  });

  registerLensAction("parenting", "diaper-history", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const days = Math.max(1, Math.min(60, Math.round(pgNum(params.days, 7))));
    const cutoff = Date.now() - days * PG_DAY;
    const todayStr = pgNow().slice(0, 10);
    const all = (s.diapers.get(pgBucket(s, ctx, params.childId)) || []).filter((e) => e.childId === String(params.childId));
    const entries = all.filter((e) => pgInWindow(e.at, cutoff)).sort((a, b) => b.at.localeCompare(a.at));
    const today = all.filter((e) => e.at.slice(0, 10) === todayStr);
    const byKind = {};
    for (const k of PG_DIAPER_KINDS) byKind[k] = today.filter((e) => e.kind === k).length;
    return { ok: true, result: { entries, count: entries.length, todayCount: today.length, byKindToday: byKind } };
  });

  // ── Pumping ─────────────────────────────────────────────────────────
  registerLensAction("parenting", "pump-log", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const stamped = pgLoggedAt(params.at);
    if (stamped.error) return stamped.error;
    const entry = {
      id: pgId("pmp"),
      amountMl: Math.max(0, pgNum(params.amountMl)),
      side: ["left", "right", "both"].includes(String(params.side)) ? String(params.side) : "both",
      durationMin: Math.max(0, pgNum(params.durationMin)),
      at: stamped.at,
    };
    pgListB(s.pumps, pgAid(ctx)).push(entry);
    savePgState();
    return { ok: true, result: { entry } };
  });

  registerLensAction("parenting", "pump-history", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const days = Math.max(1, Math.min(60, Math.round(pgNum(params.days, 7))));
    const cutoff = Date.now() - days * PG_DAY;
    const todayStr = pgNow().slice(0, 10);
    const all = s.pumps.get(pgAid(ctx)) || [];
    const entries = all.filter((e) => pgInWindow(e.at, cutoff)).sort((a, b) => b.at.localeCompare(a.at));
    return {
      ok: true,
      result: {
        entries, count: entries.length,
        mlToday: all.filter((e) => e.at.slice(0, 10) === todayStr).reduce((a, e) => a + e.amountMl, 0),
      },
    };
  });

  // ── Growth ──────────────────────────────────────────────────────────
  registerLensAction("parenting", "growth-log", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pgBucket(s, ctx, params.childId);
    if (!pgChild(s, userId, params.childId)) return { ok: false, error: "child not found" };
    const weightKg = pgNum(params.weightKg);
    const heightCm = pgNum(params.heightCm);
    const headCm = pgNum(params.headCm);
    if (weightKg <= 0 && heightCm <= 0 && headCm <= 0) {
      return { ok: false, error: "provide at least one measurement" };
    }
    if (weightKg > 500) return { ok: false, error: "weightKg must be at most 500" };
    if (heightCm > 300) return { ok: false, error: "heightCm must be at most 300" };
    if (headCm > 80) return { ok: false, error: "headCm must be at most 80" };
    const entry = {
      id: pgId("grw"), childId: String(params.childId),
      weightKg: weightKg > 0 ? Math.round(weightKg * 100) / 100 : null,
      heightCm: heightCm > 0 ? Math.round(heightCm * 10) / 10 : null,
      headCm: headCm > 0 ? Math.round(headCm * 10) / 10 : null,
      date: (pgClean(params.date, 10).slice(0, 10)) || pgNow().slice(0, 10),
      at: pgNow(),
    };
    pgListB(s.growth, userId).push(entry);
    savePgState();
    return { ok: true, result: { entry } };
  });

  registerLensAction("parenting", "growth-history", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const entries = (s.growth.get(pgBucket(s, ctx, params.childId)) || [])
      .filter((e) => e.childId === String(params.childId))
      .sort((a, b) => a.date.localeCompare(b.date));
    return { ok: true, result: { entries, count: entries.length } };
  });

  registerLensAction("parenting", "growth-percentile", (ctx, _a, params = {}) => {
  try {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pgBucket(s, ctx, params.childId);
    const child = pgChild(s, userId, params.childId);
    if (!child) return { ok: false, error: "child not found" };
    const latest = (s.growth.get(userId) || [])
      .filter((e) => e.childId === child.id)
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    // FIX-parenting-006: a child with no measurements yet is an
    // expected empty state, not a request failure — returning
    // ok:false here made every Growth-tab visit fire an HTTP 400.
    // Answer ok with an explicit empty marker; the panel renders
    // its no-data state from it exactly as it did from the error.
    if (!latest) return { ok: true, result: { empty: true, ageMonths: Math.round(pgAgeMonths(child.birthDate) * 10) / 10, sex: child.sex, measuredOn: null, note: "No growth measurements logged yet." } };
    const ageMonths = pgAgeMonths(child.birthDate);
    if (!child.sex) return { ok: true, result: { ageMonths: Math.round(ageMonths * 10) / 10, sex: "", measuredOn: latest.date, needsSex: true, note: "Choose boy or girl for this child to see percentiles." } };
    const who = PG_WHO[child.sex] || PG_WHO.boy;
    const result = { ageMonths: Math.round(ageMonths * 10) / 10, sex: child.sex, measuredOn: latest.date };
    if (latest.weightKg) {
      const m = pgWhoMedian(who.weight, ageMonths);
      const percentile = pgPercentile(latest.weightKg, m, PG_CV.weight);
      result.weight = { value: latest.weightKg, whoMedian: Math.round(m * 100) / 100, percentile, percentileLabel: pgPercentileLabel(percentile) };
    }
    if (latest.heightCm) {
      const m = pgWhoMedian(who.height, ageMonths);
      const percentile = pgPercentile(latest.heightCm, m, PG_CV.height);
      result.height = { value: latest.heightCm, whoMedian: Math.round(m * 10) / 10, percentile, percentileLabel: pgPercentileLabel(percentile) };
    }
    if (latest.headCm) {
      const m = pgWhoMedian(who.head, ageMonths);
      const percentile = pgPercentile(latest.headCm, m, PG_CV.head);
      result.head = { value: latest.headCm, whoMedian: Math.round(m * 10) / 10, percentile, percentileLabel: pgPercentileLabel(percentile) };
    }
    result.note = "Percentiles are estimates from WHO median references. Confirm growth on your pediatrician's official chart.";
    return { ok: true, result };
    } catch (e) { return handlerFailure(e); }
});

  // ── Milestones ──────────────────────────────────────────────────────
  registerLensAction("parenting", "milestone-checklist", (ctx, _a, params = {}) => {
  try {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pgBucket(s, ctx, params.childId);
    const child = pgChild(s, userId, params.childId);
    if (!child) return { ok: false, error: "child not found" };
    const ageMonths = pgAgeMonths(child.birthDate);
    // Bracket = the highest CDC checkpoint at or below the child's age.
    const checkpoints = [...new Set(PG_MILESTONES.map((m) => m.ageMonths))];
    const bracket = checkpoints.filter((c) => c <= ageMonths + 0.5).pop() || checkpoints[0];
    const recorded = (s.milestones.get(userId) || []).filter((r) => r.childId === child.id);
    const items = PG_MILESTONES
      .filter((m) => m.ageMonths === bracket)
      .map((m) => {
        const rec = recorded.find((r) => r.milestoneId === m.id);
        return { ...m, achieved: !!rec?.achieved, achievedDate: rec?.date || null };
      });
    return {
      ok: true,
      result: {
        ageMonths: Math.round(ageMonths),
        checkpoint: bracket,
        items,
        achievedCount: items.filter((i) => i.achieved).length,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("parenting", "milestone-record", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pgBucket(s, ctx, params.childId);
    if (!pgChild(s, userId, params.childId)) return { ok: false, error: "child not found" };
    const milestone = PG_MILESTONES.find((m) => m.id === String(params.milestoneId));
    if (!milestone) return { ok: false, error: "unknown milestone" };
    const arr = pgListB(s.milestones, userId);
    let rec = arr.find((r) => r.childId === String(params.childId) && r.milestoneId === milestone.id);
    const achieved = params.achieved !== false;
    if (rec) {
      rec.achieved = achieved;
      rec.date = achieved ? (pgClean(params.date, 10).slice(0, 10) || pgNow().slice(0, 10)) : null;
    } else {
      rec = {
        childId: String(params.childId), milestoneId: milestone.id, achieved,
        date: achieved ? (pgClean(params.date, 10).slice(0, 10) || pgNow().slice(0, 10)) : null,
      };
      arr.push(rec);
    }
    savePgState();
    return { ok: true, result: { record: rec } };
  });

  function pgMilestoneRecord(s, userId, child) {
    const ageMonths = pgAgeMonths(child.birthDate);
    const eligible = PG_MILESTONES.filter((m) => m.ageMonths <= ageMonths + 0.5);
    const recorded = (s.milestones.get(userId) || []).filter((r) => r.childId === child.id && r.achieved);
    const byCategory = {};
    for (const cat of ["social", "language", "cognitive", "movement"]) {
      const total = eligible.filter((m) => m.category === cat).length;
      const done = eligible.filter((m) => m.category === cat &&
        recorded.some((r) => r.milestoneId === m.id)).length;
      byCategory[cat] = { total, achieved: done };
    }
    return {
      ageMonths: Math.round(ageMonths),
      eligibleCount: eligible.length,
      achievedCount: eligible.filter((m) => recorded.some((r) => r.milestoneId === m.id)).length,
      byCategory,
    };
  }

  registerLensAction("parenting", "milestone-progress", (ctx, _a, params = {}) => {
  try {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pgBucket(s, ctx, params.childId);
    const child = pgChild(s, userId, params.childId);
    if (!child) return { ok: false, error: "child not found" };
    return { ok: true, result: pgMilestoneRecord(s, userId, child) };
    } catch (e) { return handlerFailure(e); }
});

  // ── Medicine ────────────────────────────────────────────────────────
  registerLensAction("parenting", "medicine-log", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pgBucket(s, ctx, params.childId);
    if (!pgChild(s, userId, params.childId)) return { ok: false, error: "child not found" };
    const name = pgClean(params.name, 80);
    if (!name) return { ok: false, error: "medicine name required" };
    const stamped = pgLoggedAt(params.at);
    if (stamped.error) return stamped.error;
    const entry = {
      id: pgId("med"), childId: String(params.childId), name,
      dose: pgClean(params.dose, 40) || null,
      at: stamped.at,
    };
    pgListB(s.meds, userId).push(entry);
    savePgState();
    return { ok: true, result: { entry } };
  });

  registerLensAction("parenting", "medicine-history", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const days = Math.max(1, Math.min(60, Math.round(pgNum(params.days, 14))));
    const cutoff = Date.now() - days * PG_DAY;
    const entries = (s.meds.get(pgBucket(s, ctx, params.childId)) || [])
      .filter((e) => e.childId === String(params.childId) && pgInWindow(e.at, cutoff))
      .sort((a, b) => b.at.localeCompare(a.at));
    return { ok: true, result: { entries, count: entries.length } };
  });

  // ── Activities ──────────────────────────────────────────────────────
  registerLensAction("parenting", "activity-log", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pgBucket(s, ctx, params.childId);
    if (!pgChild(s, userId, params.childId)) return { ok: false, error: "child not found" };
    const stamped = pgLoggedAt(params.at);
    if (stamped.error) return stamped.error;
    const entry = {
      id: pgId("act"), childId: String(params.childId),
      kind: PG_ACTIVITY_KINDS.includes(String(params.kind)) ? String(params.kind) : "other",
      durationMin: Math.max(0, pgNum(params.durationMin)),
      note: pgClean(params.note, 200) || null,
      at: stamped.at,
    };
    pgListB(s.activities, userId).push(entry);
    savePgState();
    return { ok: true, result: { entry } };
  });

  registerLensAction("parenting", "activity-history", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const days = Math.max(1, Math.min(60, Math.round(pgNum(params.days, 7))));
    const cutoff = Date.now() - days * PG_DAY;
    const entries = (s.activities.get(pgBucket(s, ctx, params.childId)) || [])
      .filter((e) => e.childId === String(params.childId) && pgInWindow(e.at, cutoff))
      .sort((a, b) => b.at.localeCompare(a.at));
    return { ok: true, result: { entries, count: entries.length } };
  });

  // ── Day timeline ────────────────────────────────────────────────────
  registerLensAction("parenting", "day-timeline", (ctx, _a, params = {}) => {
  try {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pgBucket(s, ctx, params.childId);
    if (!pgChild(s, userId, params.childId)) return { ok: false, error: "child not found" };
    const childId = String(params.childId);
    const date = (pgClean(params.date, 10).slice(0, 10)) || pgNow().slice(0, 10);
    const events = [];
    for (const e of (s.feeds.get(userId) || []).filter((x) => x.childId === childId && x.at.slice(0, 10) === date)) {
      events.push({ type: "feed", at: e.at, label: e.kind, detail: e });
    }
    for (const e of (s.sleeps.get(userId) || []).filter((x) => x.childId === childId && x.startAt.slice(0, 10) === date)) {
      events.push({ type: "sleep", at: e.startAt, label: `${e.type} ${e.durationMin}m`, detail: e });
    }
    for (const e of (s.diapers.get(userId) || []).filter((x) => x.childId === childId && x.at.slice(0, 10) === date)) {
      events.push({ type: "diaper", at: e.at, label: e.kind, detail: e });
    }
    for (const e of (s.meds.get(userId) || []).filter((x) => x.childId === childId && x.at.slice(0, 10) === date)) {
      events.push({ type: "medicine", at: e.at, label: e.name, detail: e });
    }
    for (const e of (s.activities.get(userId) || []).filter((x) => x.childId === childId && x.at.slice(0, 10) === date)) {
      events.push({ type: "activity", at: e.at, label: e.kind, detail: e });
    }
    events.sort((a, b) => b.at.localeCompare(a.at));
    return { ok: true, result: { date, events, count: events.length } };
    } catch (e) { return handlerFailure(e); }
});

  // ── Dashboard ───────────────────────────────────────────────────────
  registerLensAction("parenting", "parenting-dashboard", (ctx, _a, params = {}) => {
  try {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const callerId = pgAid(ctx);
    const visible = pgVisibleChildren(s, callerId);
    const access = params.childId
      ? pgAccess(s, ctx, params.childId)
      : (visible[0]?.shared ? pgAccess(s, ctx, visible[0].id) : { ownerId: callerId, child: visible[0] || null });
    const userId = access.ownerId;
    const child = access.child;
    if (!child) return { ok: true, result: { hasChild: false, childCount: 0 } };
    const todayStr = pgNow().slice(0, 10);
    const feeds = (s.feeds.get(userId) || []).filter((e) => e.childId === child.id);
    const sleeps = (s.sleeps.get(userId) || []).filter((e) => e.childId === child.id);
    const diapers = (s.diapers.get(userId) || []).filter((e) => e.childId === child.id);
    const lastFeed = feeds.sort((a, b) => b.at.localeCompare(a.at))[0] || null;
    const lastSleep = sleeps.sort((a, b) => b.startAt.localeCompare(a.startAt))[0] || null;
    return {
      ok: true,
      result: {
        hasChild: true,
        childCount: visible.length,
        child: { id: child.id, name: child.name, ageDisplay: pgAgeDisplay(child.birthDate) },
        feedsToday: feeds.filter((e) => e.at.slice(0, 10) === todayStr).length,
        sleepMinToday: sleeps.filter((e) => e.startAt.slice(0, 10) === todayStr).reduce((a, e) => a + e.durationMin, 0),
        diapersToday: diapers.filter((e) => e.at.slice(0, 10) === todayStr).length,
        lastFeed: lastFeed ? { kind: lastFeed.kind, at: lastFeed.at } : null,
        lastSleepEndAt: lastSleep ? lastSleep.endAt : null,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ── Sleep schedule predictor (Huckleberry SweetSpot, full day) ───────
  // Builds the next nap/bedtime windows for the rest of the day by chaining
  // age-based wake windows from the child's last logged wake.
  registerLensAction("parenting", "sleep-schedule", (ctx, _a, params = {}) => {
  try {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pgBucket(s, ctx, params.childId);
    const child = pgChild(s, userId, params.childId);
    if (!child) return { ok: false, error: "child not found" };
    const ageMonths = pgAgeMonths(child.birthDate);
    const ww = pgWakeWindow(ageMonths);
    const sleeps = (s.sleeps.get(userId) || []).filter((e) => e.childId === child.id);

    // Typical nap length learned from this child's own naps (fallback by age).
    const napDurations = sleeps.filter((e) => e.type === "nap").map((e) => e.durationMin);
    const learnedNapMin = napDurations.length
      ? Math.round(napDurations.reduce((a, n) => a + n, 0) / napDurations.length)
      : (ageMonths < 6 ? 75 : ageMonths < 12 ? 90 : ageMonths < 18 ? 100 : 110);

    // Age-driven nap count for the remainder of the day.
    const napsPerDay = ageMonths < 4 ? 4 : ageMonths < 7 ? 3 : ageMonths < 15 ? 2 : ageMonths < 36 ? 1 : 0;

    // Anchor on the latest wake that has already happened. A stored end
    // still in the future is not a record to chain from.
    const now = Date.now();
    const lastEnd = pgCompletedWakeMs(sleeps, now);
    const anchor = lastEnd != null ? Math.max(lastEnd, now) : now;

    // Target night sleep duration → derive a bedtime by working back from
    // a 07:00 target wake.
    const nightHours = ageMonths < 12 ? 11 : 10.5;

    const schedule = [];
    let cursor = anchor;
    let napsDone = sleeps.filter((e) => e.type === "nap"
      && e.startAt.slice(0, 10) === pgNow().slice(0, 10)
      && Date.parse(e.endAt) <= now + PG_SLEEP_SKEW_MS).length;
    let napsLeft = Math.max(0, napsPerDay - napsDone);
    for (let i = 0; i < napsLeft; i++) {
      const napStart = cursor + ww.typical * 60000;
      const napEnd = napStart + learnedNapMin * 60000;
      // Stop scheduling naps that would run past ~17:00 local-ish (use UTC hour proxy).
      if (new Date(napStart).getHours() >= 17) { napsLeft = i; break; }
      schedule.push({
        kind: "nap",
        index: napsDone + i + 1,
        windowStart: new Date(napStart - 15 * 60000).toISOString(),
        ideal: new Date(napStart).toISOString(),
        windowEnd: new Date(napStart + 20 * 60000).toISOString(),
        expectedDurationMin: learnedNapMin,
        expectedWake: new Date(napEnd).toISOString(),
      });
      cursor = napEnd;
    }
    // Bedtime = last wake + final wake window (a touch shorter before night).
    const finalWindow = Math.round(ww.typical * 0.85);
    const bedtimeAt = cursor + finalWindow * 60000;
    schedule.push({
      kind: "bedtime",
      windowStart: new Date(bedtimeAt - 20 * 60000).toISOString(),
      ideal: new Date(bedtimeAt).toISOString(),
      windowEnd: new Date(bedtimeAt + 25 * 60000).toISOString(),
      expectedDurationMin: Math.round(nightHours * 60),
      expectedWake: new Date(bedtimeAt + nightHours * 3600000).toISOString(),
    });

    return {
      ok: true,
      result: {
        ageMonths: Math.round(ageMonths),
        wakeWindow: ww,
        learnedNapMin,
        napSampleCount: napDurations.length,
        napBasis: napDurations.length ? "logged" : "age",
        napsPerDay,
        napsLogged: napsDone,
        schedule,
        anchoredOn: lastEnd != null ? new Date(lastEnd).toISOString() : null,
        note: lastEnd != null
          ? "Predicted from this child's own logged sleep patterns and age-based wake windows."
          : sleeps.length
            ? "No completed wake to predict from. Schedule stays anchored to now."
            : "No sleep logged yet — schedule anchored to now using age-based wake windows.",
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ── WHO growth curves — full percentile bands for charting ───────────
  // Returns 3rd/15th/50th/85th/97th-percentile curves over the age range
  // plus the child's own measurements, ready to overlay on a chart.
  registerLensAction("parenting", "growth-chart", (ctx, _a, params = {}) => {
  try {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pgBucket(s, ctx, params.childId);
    const child = pgChild(s, userId, params.childId);
    if (!child) return { ok: false, error: "child not found" };
    const metric = ["weight", "height", "head"].includes(String(params.metric))
      ? String(params.metric) : "weight";
    if (!child.sex) {
      const unit = metric === "weight" ? "kg" : "cm";
      return { ok: true, result: { metric, sex: "", unit, curve: [], measurements: [], needsSex: true, note: "Choose boy or girl for this child to see percentile bands." } };
    }
    const who = PG_WHO[child.sex] || PG_WHO.boy;
    const table = who[metric];
    const cv = PG_CV[metric];
    const ageMonths = pgAgeMonths(child.birthDate);
    const maxAge = Math.min(60, Math.max(6, Math.ceil(ageMonths) + 6));

    // z-scores for percentile bands (standard normal).
    const bands = [
      { label: "p3", z: -1.881 }, { label: "p15", z: -1.036 },
      { label: "p50", z: 0 }, { label: "p85", z: 1.036 }, { label: "p97", z: 1.881 },
    ];
    const curve = [];
    for (let m = 0; m <= maxAge; m += (maxAge > 24 ? 3 : 1)) {
      const median = pgWhoMedian(table, m);
      const point = { ageMonths: m };
      for (const b of bands) {
        point[b.label] = Math.round((median + b.z * median * cv) * 100) / 100;
      }
      curve.push(point);
    }
    const measurements = (s.growth.get(userId) || [])
      .filter((e) => e.childId === child.id)
      .map((e) => {
        const v = metric === "weight" ? e.weightKg : metric === "height" ? e.heightCm : e.headCm;
        if (!(v > 0)) return null;
        const childAgeAt = Math.max(0, (Date.parse(`${e.date}T00:00:00Z`) - Date.parse(`${child.birthDate}T00:00:00Z`)) / (PG_DAY * 30.4375));
        const median = pgWhoMedian(table, childAgeAt);
        const percentile = pgPercentile(v, median, cv);
        return {
          ageMonths: Math.round(childAgeAt * 10) / 10,
          value: v,
          date: e.date,
          percentile,
          percentileLabel: pgPercentileLabel(percentile),
        };
      })
      .filter(Boolean)
      .sort((a, b) => a.ageMonths - b.ageMonths);

    return {
      ok: true,
      result: {
        metric,
        sex: child.sex,
        unit: metric === "weight" ? "kg" : "cm",
        curve,
        measurements,
        note: "WHO Child Growth Standards reference bands. Confirm plotting with your pediatrician.",
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ── Multi-caregiver sync ─────────────────────────────────────────────
  // The owner mints a single-use code that expires in 7 days. Redeeming it
  // records a membership on the owner. Child-scoped logs then resolve to
  // that owner's bucket (pgAccess). Raw user ids stay on the membership
  // record and are never returned.
  function pgShareCode() {
    const A = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    let c = "";
    for (let i = 0; i < 6; i++) c += A[Math.floor(Math.random() * A.length)];
    return c;
  }
  registerLensAction("parenting", "caregiver-invite", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    pgEnsureShare(s);
    const userId = pgAid(ctx);
    const child = pgChild(s, userId, params.childId);
    if (!child) {
      if (pgAccess(s, ctx, params.childId).shared) {
        return { ok: false, error: "only the owner can invite a caregiver" };
      }
      return { ok: false, error: "child not found" };
    }
    const role = ["parent", "nanny", "grandparent", "caregiver"].includes(String(params.role))
      ? String(params.role) : "caregiver";
    const code = pgShareCode();
    const expiresAt = new Date(Date.now() + PG_SHARE_TTL_MS).toISOString();
    s.shareCodes.set(code, {
      code, ownerId: userId, childId: child.id, role,
      createdAt: pgNow(), expiresAt, redeemedBy: null,
    });
    savePgState();
    return { ok: true, result: { code, childId: child.id, childName: child.name, role, expiresAt } };
  });
  registerLensAction("parenting", "caregiver-redeem", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    pgEnsureShare(s);
    const userId = pgAid(ctx);
    const code = pgClean(params.code, 6).toUpperCase();
    const invite = s.shareCodes.get(code);
    if (!invite) return { ok: false, error: "invalid share code" };
    if (invite.ownerId === userId) return { ok: false, error: "cannot redeem your own code" };
    if (pgInviteExpiryMs(invite) <= Date.now()) return { ok: false, error: "share code expired" };
    if (invite.redeemedBy) return { ok: false, error: "share code already used" };
    const child = pgChild(s, invite.ownerId, invite.childId);
    if (!child) return { ok: false, error: "invalid share code" };
    const list = pgMembers(s, invite.ownerId);
    if (!list.some((c) => c.caregiverUserId === userId && c.childId === child.id)) {
      list.push({
        id: pgId("cg"),
        caregiverUserId: userId,
        displayName: pgNameFor(ctx, userId),
        role: invite.role,
        childId: child.id,
        joinedAt: pgNow(),
      });
    }
    invite.redeemedBy = userId;
    savePgState();
    return { ok: true, result: { childId: child.id, childName: child.name, role: invite.role } };
  });
  registerLensAction("parenting", "caregiver-list", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const callerId = pgAid(ctx);
    let ownerId = callerId;
    let canManage = true;
    if (params.childId) {
      const access = pgAccess(s, ctx, params.childId);
      if (!access.child) return { ok: true, result: { caregivers: [], count: 0, canManage: false } };
      ownerId = access.ownerId;
      canManage = ownerId === callerId;
    }
    const members = (s.caregivers instanceof Map ? pgNormalizeMembers(s.caregivers.get(ownerId)) : [])
      .filter((c) => !params.childId || c.childId === String(params.childId));
    const caregivers = members.map((m) => pgPublicCaregiver(ctx, m));
    return { ok: true, result: { caregivers, count: caregivers.length, canManage } };
  });
  registerLensAction("parenting", "caregiver-remove", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const key = pgClean(params.id || params.caregiverId, 80);
    const arr = s.caregivers instanceof Map ? pgNormalizeMembers(s.caregivers.get(pgAid(ctx))) : [];
    const i = arr.findIndex((c) => c.id === key);
    if (i < 0) return { ok: false, error: "caregiver not found" };
    const removed = arr[i].id;
    arr.splice(i, 1);
    savePgState();
    return { ok: true, result: { removed } };
  });

  // ── Live timers (one-tap start/stop nursing & sleep) ─────────────────
  // A running timer is in-flight state; stopping it commits a real log
  // entry with the elapsed duration.
  registerLensAction("parenting", "timer-start", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.timers instanceof Map)) s.timers = new Map();
    const userId = pgBucket(s, ctx, params.childId);
    const child = pgChild(s, userId, params.childId);
    if (!child) return { ok: false, error: "child not found" };
    const kind = ["nursing", "sleep"].includes(String(params.kind)) ? String(params.kind) : "nursing";
    const running = pgListB(s.timers, userId);
    if (running.some((t) => t.childId === child.id && t.kind === kind)) {
      return { ok: false, error: `a ${kind} timer is already running for this child` };
    }
    const timer = {
      id: pgId("tmr"), childId: child.id, kind,
      side: kind === "nursing" && ["left", "right", "both"].includes(String(params.side))
        ? String(params.side) : (kind === "nursing" ? "both" : null),
      sleepType: kind === "sleep" && ["nap", "night"].includes(String(params.sleepType))
        ? String(params.sleepType) : (kind === "sleep" ? "nap" : null),
      startedAt: pgNow(),
    };
    running.push(timer);
    savePgState();
    return { ok: true, result: { timer } };
  });
  registerLensAction("parenting", "timer-list", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.timers instanceof Map)) s.timers = new Map();
    const running = pgChildScopedEntries(s, ctx, s.timers, params.childId)
      .map((t) => ({ ...t, elapsedSec: Math.round((Date.now() - Date.parse(t.startedAt)) / 1000) }));
    return { ok: true, result: { timers: running, count: running.length } };
  });
  registerLensAction("parenting", "timer-stop", (ctx, _a, params = {}) => {
  try {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.timers instanceof Map)) s.timers = new Map();
    const found = pgLocateEntry(s, s.timers, pgAid(ctx), (t) => t.id === String(params.id));
    if (!found) return { ok: false, error: "timer not found" };
    const userId = found.ownerId;
    const arr = found.arr;
    const i = found.i;
    const t = arr[i];
    arr.splice(i, 1);
    const durationMin = Math.max(1, Math.round((Date.now() - Date.parse(t.startedAt)) / 60000));
    let entry;
    if (t.kind === "nursing") {
      entry = {
        id: pgId("fed"), childId: t.childId, kind: "nursing",
        amountMl: null, durationMin, side: t.side || "both", food: null,
        at: t.startedAt,
      };
      pgListB(s.feeds, userId).push(entry);
    } else {
      entry = {
        id: pgId("slp"), childId: t.childId, type: t.sleepType || "nap",
        durationMin, startAt: t.startedAt,
        endAt: new Date(Date.parse(t.startedAt) + durationMin * 60000).toISOString(),
      };
      pgListB(s.sleeps, userId).push(entry);
    }
    savePgState();
    return { ok: true, result: { committed: t.kind, durationMin, entry } };
    } catch (e) { return handlerFailure(e); }
});
  registerLensAction("parenting", "timer-cancel", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.timers instanceof Map)) s.timers = new Map();
    const found = pgLocateEntry(s, s.timers, pgAid(ctx), (t) => t.id === String(params.id));
    if (!found) return { ok: false, error: "timer not found" };
    const removedId = found.arr[found.i].id;
    found.arr.splice(found.i, 1);
    savePgState();
    return { ok: true, result: { cancelled: String(removedId) } };
  });

  // ── Personalized expert content (age-targeted) ───────────────────────
  // Developmental tips keyed to the child's exact age in months. Real
  // pediatric guidance content — no fabricated personal data.
  const PG_TIPS = [
    { min: 0, max: 3, topic: "Newborn basics", tips: [
      "Expect 8–12 feeds in 24 hours; cluster feeding in evenings is normal.",
      "Practice short tummy-time sessions while awake and supervised.",
      "Newborns sleep 14–17 hours/day in short stretches — day/night confusion is common.",
      "Track wet diapers (6+ per day) as a sign of adequate intake." ] },
    { min: 4, max: 6, topic: "Rolling & reaching", tips: [
      "Babies start rolling — never leave them unattended on raised surfaces.",
      "Introduce solids around 6 months when baby can sit with support and shows interest.",
      "Wake windows lengthen to ~2 hours; watch for sleepy cues to time naps.",
      "Talk and read often — babbling and turn-taking build language." ] },
    { min: 7, max: 9, topic: "Sitting & exploring", tips: [
      "Most babies sit unsupported and may begin crawling — babyproof low areas.",
      "Offer soft finger foods to practice the pincer grasp.",
      "Separation anxiety often appears; consistent goodbye routines help.",
      "Two naps a day is typical at this stage." ] },
    { min: 10, max: 12, topic: "Cruising to first steps", tips: [
      "Pulling to stand and cruising furniture leads toward first steps.",
      "First words emerge — name objects and respond to babble as conversation.",
      "Transition toward whole milk and three meals plus snacks near 12 months.",
      "Schedule the 12-month well-child visit and check the vaccine schedule." ] },
    { min: 13, max: 18, topic: "Toddler on the move", tips: [
      "Independent walking and climbing — secure heavy furniture to the wall.",
      "Most toddlers drop to one afternoon nap between 15–18 months.",
      "Tantrums reflect big feelings with few words — name emotions calmly.",
      "Encourage self-feeding with a spoon; expect mess as practice." ] },
    { min: 19, max: 24, topic: "Language explosion", tips: [
      "Vocabulary grows fast; two-word phrases appear around 24 months.",
      "Offer simple choices to support a growing need for autonomy.",
      "Begin a predictable bedtime routine to ease the toddler-bed transition.",
      "Parallel play is normal — sharing is still a developing skill." ] },
    { min: 25, max: 36, topic: "Preschool foundations", tips: [
      "Potty-training readiness varies — follow the child's cues, not a calendar.",
      "Pretend play deepens; narrate and join their imaginative scenarios.",
      "Most children speak in 3-word sentences understood by familiar adults.",
      "Consistent limits with warm follow-through support emotional regulation." ] },
    { min: 37, max: 60, topic: "Big-kid skills", tips: [
      "Fine-motor skills grow — practice with crayons, scissors and buttons.",
      "Encourage friendships; cooperative play and turn-taking strengthen.",
      "Most children no longer nap; quiet time still supports rest.",
      "Read daily and ask open questions to build early literacy." ] },
  ];
  registerLensAction("parenting", "expert-content", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pgBucket(s, ctx, params.childId);
    const child = pgChild(s, userId, params.childId);
    if (!child) return { ok: false, error: "child not found" };
    const ageMonths = pgAgeMonths(child.birthDate);
    const band = PG_TIPS.find((t) => ageMonths >= t.min && ageMonths <= t.max) || PG_TIPS[PG_TIPS.length - 1];
    const next = PG_TIPS.find((t) => t.min > band.max) || null;
    return {
      ok: true,
      result: {
        childName: child.name,
        ageMonths: Math.round(ageMonths),
        topic: band.topic,
        ageRange: `${band.min}–${band.max} months`,
        articles: band.tips.map((text, i) => ({ id: `${band.min}_${i}`, text })),
        comingNext: next ? { topic: next.topic, atMonths: next.min } : null,
        note: "General developmental guidance — every child develops at their own pace.",
      },
    };
  });

  // ── Trends & insights (weekly summary + anomaly flags) ───────────────
  registerLensAction("parenting", "trends-insights", (ctx, _a, params = {}) => {
  try {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = pgBucket(s, ctx, params.childId);
    const child = pgChild(s, userId, params.childId);
    if (!child) return { ok: false, error: "child not found" };
    const cid = child.id;
    const days = Math.max(2, Math.min(28, Math.round(pgNum(params.days, 7))));
    const dayKeys = [];
    for (let i = days - 1; i >= 0; i--) {
      dayKeys.push(new Date(Date.now() - i * PG_DAY).toISOString().slice(0, 10));
    }
    const feeds = (s.feeds.get(userId) || []).filter((e) => e.childId === cid);
    const sleeps = (s.sleeps.get(userId) || []).filter((e) => e.childId === cid);
    const diapers = (s.diapers.get(userId) || []).filter((e) => e.childId === cid);

    const dailyAll = dayKeys.map((d) => ({
      date: d,
      feeds: feeds.filter((e) => e.at.slice(0, 10) === d).length,
      sleepMin: sleeps.filter((e) => e.startAt.slice(0, 10) === d).reduce((a, e) => a + e.durationMin, 0),
      diapers: diapers.filter((e) => e.at.slice(0, 10) === d).length,
    }));
    // Empty days before the profile are not "no logs" — the child was not
    // here yet. A day with a real backfilled log stays, even if it predates
    // createdAt. Empty days on or after the profile stay.
    const createdDay = String(child.createdAt || "").slice(0, 10);
    const hasLogs = (d) => d.feeds + d.sleepMin + d.diapers > 0;
    const daily = dailyAll.filter((d) => hasLogs(d) || (createdDay && d.date >= createdDay));
    const withData = daily.filter(hasLogs);
    const avg = (arr, k) => withData.length ? Math.round((withData.reduce((a, d) => a + d[k], 0) / withData.length) * 10) / 10 : 0;
    const avgFeeds = avg(withData, "feeds");
    const avgSleep = avg(withData, "sleepMin");
    const avgDiapers = avg(withData, "diapers");

    // Anomaly detection: today vs trailing average. Today is the last
    // requested day, not whichever plotted row happens to sort last.
    const todayKey = dayKeys[dayKeys.length - 1];
    const today = daily.find((d) => d.date === todayKey) || null;
    const anomalies = [];
    if (withData.length >= 3 && today) {
      if (avgFeeds > 0 && today.feeds > 0 && today.feeds < avgFeeds * 0.6) {
        anomalies.push({ severity: "watch", metric: "feeds", text: `Feeds today (${today.feeds}) are well below the ${days}-day average (${avgFeeds}).` });
      }
      if (avgSleep > 0 && today.sleepMin > 0 && today.sleepMin < avgSleep * 0.7) {
        anomalies.push({ severity: "watch", metric: "sleep", text: `Sleep today (${Math.round(today.sleepMin / 60)}h) is below the recent average (${Math.round(avgSleep / 60)}h).` });
      }
      if (avgDiapers > 0 && today.diapers > 0 && today.diapers < avgDiapers * 0.6) {
        anomalies.push({ severity: "watch", metric: "diapers", text: `Fewer diapers today (${today.diapers}) than usual (${avgDiapers}) — watch hydration.` });
      }
      const dryDays = daily.filter((d) => d.diapers === 0).length;
      if (dryDays > 0 && diapers.length > 0) {
        anomalies.push({ severity: "info", metric: "logging", text: `${dryDays} day(s) in the window have no diaper entries.` });
      }
    }
    // A direction needs four logged days. Fewer than that is not "steady".
    let sleepTrend = null;
    if (withData.length >= 4) {
      sleepTrend = "steady";
      const half = Math.floor(withData.length / 2);
      const early = withData.slice(0, half).reduce((a, d) => a + d.sleepMin, 0) / half;
      const late = withData.slice(half).reduce((a, d) => a + d.sleepMin, 0) / (withData.length - half);
      if (late > early * 1.12) sleepTrend = "improving";
      else if (late < early * 0.88) sleepTrend = "declining";
    }
    return {
      ok: true,
      result: {
        days,
        daily,
        averages: { feedsPerDay: avgFeeds, sleepMinPerDay: avgSleep, diapersPerDay: avgDiapers },
        sleepTrend,
        anomalies,
        daysWithData: withData.length,
        note: withData.length < 3 ? "Log a few days of data for richer trend insights." : null,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ── iCal (.ics) shared helpers — RFC 5545 escaping + DTSTAMP, reused by
  // appointment-ical and event-ical below. ────────────────────────────
  const pgIcsEscape = (v) => String(v == null ? "" : v).replace(/([,;\\])/g, "\\$1").replace(/\n/g, "\\n");
  function pgIcsStamp() { return pgNow().replace(/[-:]/g, "").replace(/\.\d{3}/, ""); }

  // ── Appointments + vaccine reminders (with iCal export) ──────────────
  registerLensAction("parenting", "appointment-add", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.appointments instanceof Map)) s.appointments = new Map();
    const userId = pgBucket(s, ctx, params.childId);
    if (!pgChild(s, userId, params.childId)) return { ok: false, error: "child not found" };
    const title = pgClean(params.title, 100);
    if (!title) return { ok: false, error: "appointment title required" };
    const date = pgClean(params.date, 10).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: "date must be YYYY-MM-DD" };
    const kind = ["checkup", "vaccine", "dental", "specialist", "other"].includes(String(params.kind))
      ? String(params.kind) : "checkup";
    const entry = {
      id: pgId("apt"), childId: String(params.childId), title, kind, date,
      time: /^\d{2}:\d{2}$/.test(String(params.time)) ? String(params.time) : null,
      provider: pgClean(params.provider, 80) || null,
      location: pgClean(params.location, 120) || null,
      notes: pgClean(params.notes, 300) || null,
      done: false,
      createdAt: pgNow(),
    };
    pgListB(s.appointments, userId).push(entry);
    savePgState();
    return { ok: true, result: { appointment: entry } };
  });
  registerLensAction("parenting", "appointment-list", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.appointments instanceof Map)) s.appointments = new Map();
    const todayStr = pgNow().slice(0, 10);
    let all = pgChildScopedEntries(s, ctx, s.appointments, params.childId);
    if (params.scope === "upcoming") all = all.filter((e) => !e.done && e.date >= todayStr);
    all.sort((a, b) => `${a.date}${a.time || ""}`.localeCompare(`${b.date}${b.time || ""}`));
    const upcoming = all.filter((e) => !e.done && e.date >= todayStr);
    return {
      ok: true,
      result: {
        appointments: all,
        count: all.length,
        nextUp: upcoming[0] || null,
        overdue: all.filter((e) => !e.done && e.date < todayStr).length,
      },
    };
  });
  registerLensAction("parenting", "appointment-update", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.appointments instanceof Map)) s.appointments = new Map();
    const found = pgLocateEntry(s, s.appointments, pgAid(ctx), (e) => e.id === String(params.id));
    if (!found) return { ok: false, error: "appointment not found" };
    const apt = found.arr[found.i];
    if (params.done !== undefined) apt.done = !!params.done;
    if (params.title !== undefined) apt.title = pgClean(params.title, 100) || apt.title;
    if (params.date !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(String(params.date))) apt.date = String(params.date);
    if (params.time !== undefined) apt.time = /^\d{2}:\d{2}$/.test(String(params.time)) ? String(params.time) : null;
    if (params.notes !== undefined) apt.notes = pgClean(params.notes, 300) || null;
    savePgState();
    return { ok: true, result: { appointment: apt } };
  });
  registerLensAction("parenting", "appointment-delete", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.appointments instanceof Map)) s.appointments = new Map();
    const found = pgLocateEntry(s, s.appointments, pgAid(ctx), (e) => e.id === String(params.id));
    if (!found) return { ok: false, error: "appointment not found" };
    found.arr.splice(found.i, 1);
    savePgState();
    return { ok: true, result: { deleted: String(params.id) } };
  });
  // Generates a real RFC-5545 iCalendar payload for upcoming appointments.
  registerLensAction("parenting", "appointment-ical", (ctx, _a, params = {}) => {
  try {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.appointments instanceof Map)) s.appointments = new Map();
    const children = pgVisibleChildren(s, pgAid(ctx));
    const todayStr = pgNow().slice(0, 10);
    const appts = pgChildScopedEntries(s, ctx, s.appointments, params.childId).filter(
      (e) => !e.done && e.date >= todayStr);
    if (!appts.length) return { ok: false, error: "no upcoming appointments to export" };
    const esc = pgIcsEscape;
    const stamp = pgIcsStamp();
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Concord//Parenting//EN", "CALSCALE:GREGORIAN"];
    for (const a of appts) {
      const childName = children.find((c) => c.id === a.childId)?.name || "Child";
      const dateCompact = a.date.replace(/-/g, "");
      lines.push("BEGIN:VEVENT");
      lines.push(`UID:${a.id}@concord-parenting`);
      lines.push(`DTSTAMP:${stamp}`);
      if (a.time) {
        const t = a.time.replace(":", "") + "00";
        lines.push(`DTSTART:${dateCompact}T${t}`);
        const endH = String((parseInt(a.time.slice(0, 2)) + 1) % 24).padStart(2, "0");
        lines.push(`DTEND:${dateCompact}T${endH}${a.time.slice(3)}00`);
      } else {
        lines.push(`DTSTART;VALUE=DATE:${dateCompact}`);
      }
      lines.push(`SUMMARY:${esc(`${childName}: ${a.title}`)}`);
      const desc = [a.provider && `Provider: ${a.provider}`, a.notes].filter(Boolean).join(". ");
      if (desc) lines.push(`DESCRIPTION:${esc(desc)}`);
      if (a.location) lines.push(`LOCATION:${esc(a.location)}`);
      // 24-hour-ahead reminder alarm.
      lines.push("BEGIN:VALARM", "TRIGGER:-P1D", "ACTION:DISPLAY",
        `DESCRIPTION:${esc(`Reminder: ${a.title}`)}`, "END:VALARM");
      lines.push("END:VEVENT");
    }
    lines.push("END:VCALENDAR");
    return {
      ok: true,
      result: {
        ical: lines.join("\r\n"),
        filename: "parenting-appointments.ics",
        eventCount: appts.length,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  // ── Family calendar (general shared events, not just appointments) ───
  // General family events — soccer practice, a school closure, a family
  // trip, a parent-teacher conference — a genuinely different shape from
  // appointment-* (which is pediatric-only: fixed checkup/vaccine/dental/
  // specialist/other `kind`, and always requires a childId). Events are
  // family-wide by default: childId is OPTIONAL here (unlike appointment-add's
  // required childId) because a family calendar entry may not belong to any
  // one child. Category is a broader, non-medical set.
  const PG_EVENT_CATEGORIES = ["activity", "school", "medical", "travel", "other"];

  // Accepts either an all-day "YYYY-MM-DD" date or a floating (no forced
  // timezone) local datetime "YYYY-MM-DDTHH:MM" (seconds/fractional
  // seconds/timezone offset all optional). Returns the cleaned string, or
  // null if invalid.
  function pgValidDateTime(v) {
    const raw = pgClean(v, 40);
    if (!raw) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/.test(raw)) {
      return Number.isFinite(Date.parse(raw)) ? raw : null;
    }
    return null;
  }
  // Milliseconds for ordering comparisons; an all-day date is treated as
  // midnight local time.
  function pgDateTimeMs(v) {
    if (!v) return null;
    const iso = v.length === 10 ? `${v}T00:00:00` : v;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : null;
  }
  // startAt and endAt must both be all-day dates or both be timed
  // datetimes — mixing the two shapes makes iCal export ambiguous.
  function pgSameDateTimeShape(a, b) { return (a.length === 10) === (b.length === 10); }
  const PG_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const PG_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  // A stored start stays ISO. This is only the line a person reads.
  function pgWhenLabel(value) {
    const raw = String(value || "").trim();
    const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    const timed = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(raw);
    const parts = dateOnly || timed;
    if (!parts) return raw;
    const year = Number(parts[1]);
    const month = Number(parts[2]);
    const day = Number(parts[3]);
    const stamp = new Date(Date.UTC(year, month - 1, day));
    if (stamp.getUTCFullYear() !== year || stamp.getUTCMonth() !== month - 1 || stamp.getUTCDate() !== day) return raw;
    const dateLabel = `${PG_WEEKDAYS[stamp.getUTCDay()]}, ${PG_MONTHS[month - 1]} ${day}, ${year}`;
    if (!timed) return dateLabel;
    let hour = Number(parts[4]);
    const minute = parts[5];
    if (hour > 23 || Number(minute) > 59) return raw;
    const ap = hour >= 12 ? "PM" : "AM";
    hour = hour % 12 || 12;
    return `${dateLabel}, ${hour}:${minute} ${ap}`;
  }
  function pgPresentEvent(e) {
    return {
      ...e,
      whenLabel: pgWhenLabel(e.startAt),
      endLabel: e.endAt ? pgWhenLabel(e.endAt) : null,
    };
  }
  // "Is this event still relevant/upcoming?" basis: explicit endAt if set,
  // otherwise end-of-day for all-day events, otherwise the start instant.
  function pgEventEndMs(e) {
    if (e.endAt) {
      const iso = e.endAt.length === 10 ? `${e.endAt}T23:59:59` : e.endAt;
      const ms = Date.parse(iso);
      if (Number.isFinite(ms)) return ms;
    }
    const iso = e.allDay ? `${e.startAt}T23:59:59` : e.startAt;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : Date.now();
  }

  registerLensAction("parenting", "event-add", (ctx, _a, params = {}) => {
  try {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.events instanceof Map)) s.events = new Map();
    let userId = pgAid(ctx);
    const title = pgClean(params.title, 100);
    if (!title) return { ok: false, error: "event title required" };
    const startAt = pgValidDateTime(params.startAt);
    if (!startAt) return { ok: false, error: "startAt must be YYYY-MM-DD or an ISO datetime" };
    let endAt = null;
    if (params.endAt !== undefined && params.endAt !== null && params.endAt !== "") {
      endAt = pgValidDateTime(params.endAt);
      if (!endAt) return { ok: false, error: "endAt must be YYYY-MM-DD or an ISO datetime" };
      if (!pgSameDateTimeShape(startAt, endAt)) {
        return { ok: false, error: "endAt must match startAt's format (both all-day dates or both timed datetimes)" };
      }
      const startMs = pgDateTimeMs(startAt);
      const endMs = pgDateTimeMs(endAt);
      if (startMs !== null && endMs !== null && endMs < startMs) {
        return { ok: false, error: "endAt must not be before startAt" };
      }
    }
    // childId is OPTIONAL here (unlike appointment-add's required childId):
    // a family event may be family-wide, or tagged to a specific child.
    let childId = null;
    if (params.childId !== undefined && params.childId !== null && params.childId !== "") {
      const access = pgAccess(s, ctx, params.childId);
      if (!access.child) return { ok: false, error: "child not found" };
      userId = access.ownerId;
      childId = access.child.id;
    }
    const category = PG_EVENT_CATEGORIES.includes(String(params.category)) ? String(params.category) : "other";
    const entry = {
      id: pgId("evt"), title, startAt, endAt,
      allDay: /^\d{4}-\d{2}-\d{2}$/.test(startAt),
      childId, category,
      location: pgClean(params.location, 120) || null,
      notes: pgClean(params.notes, 300) || null,
      createdAt: pgNow(),
    };
    pgListB(s.events, userId).push(entry);
    savePgState();
    return { ok: true, result: { event: entry } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("parenting", "event-list", (ctx, _a, params = {}) => {
  try {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.events instanceof Map)) s.events = new Map();
    let all = pgChildScopedEntries(s, ctx, s.events, params.childId);
    const fromDate = params.from ? pgClean(params.from, 10).slice(0, 10) : null;
    const toDate = params.to ? pgClean(params.to, 10).slice(0, 10) : null;
    if (fromDate && /^\d{4}-\d{2}-\d{2}$/.test(fromDate)) all = all.filter((e) => e.startAt.slice(0, 10) >= fromDate);
    if (toDate && /^\d{4}-\d{2}-\d{2}$/.test(toDate)) all = all.filter((e) => e.startAt.slice(0, 10) <= toDate);
    const nowMs = Date.now();
    if (params.scope === "upcoming") all = all.filter((e) => pgEventEndMs(e) >= nowMs);
    all.sort((a, b) => a.startAt.localeCompare(b.startAt));
    const upcoming = all.filter((e) => pgEventEndMs(e) >= nowMs);
    const events = all.map(pgPresentEvent);
    const next = upcoming[0] ? events.find((e) => e.id === upcoming[0].id) || null : null;
    return {
      ok: true,
      result: { events, count: events.length, nextUp: next },
    };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("parenting", "event-update", (ctx, _a, params = {}) => {
  try {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.events instanceof Map)) s.events = new Map();
    const found = pgLocateEntry(s, s.events, pgAid(ctx), (e) => e.id === String(params.id));
    if (!found) return { ok: false, error: "event not found" };
    const evt = found.arr[found.i];
    if (params.title !== undefined) {
      const t = pgClean(params.title, 100);
      if (!t) return { ok: false, error: "title cannot be empty" };
      evt.title = t;
    }
    let nextStartAt = evt.startAt;
    if (params.startAt !== undefined) {
      const st = pgValidDateTime(params.startAt);
      if (!st) return { ok: false, error: "startAt must be YYYY-MM-DD or an ISO datetime" };
      nextStartAt = st;
    }
    let nextEndAt = evt.endAt;
    if (params.endAt !== undefined) {
      if (params.endAt === null || params.endAt === "") {
        nextEndAt = null;
      } else {
        const en = pgValidDateTime(params.endAt);
        if (!en) return { ok: false, error: "endAt must be YYYY-MM-DD or an ISO datetime" };
        nextEndAt = en;
      }
    }
    if (nextEndAt) {
      if (!pgSameDateTimeShape(nextStartAt, nextEndAt)) {
        return { ok: false, error: "endAt must match startAt's format (both all-day dates or both timed datetimes)" };
      }
      const startMs = pgDateTimeMs(nextStartAt);
      const endMs = pgDateTimeMs(nextEndAt);
      if (startMs !== null && endMs !== null && endMs < startMs) {
        return { ok: false, error: "endAt must not be before startAt" };
      }
    }
    evt.startAt = nextStartAt;
    evt.allDay = /^\d{4}-\d{2}-\d{2}$/.test(nextStartAt);
    evt.endAt = nextEndAt;
    if (params.childId !== undefined) {
      if (params.childId === null || params.childId === "") {
        if (found.ownerId !== pgAid(ctx)) {
          return { ok: false, error: "only the owner can make this a family-wide event" };
        }
        evt.childId = null;
      } else {
        const access = pgAccess(s, ctx, params.childId);
        if (!access.child) return { ok: false, error: "child not found" };
        evt.childId = access.child.id;
        if (access.ownerId !== found.ownerId) {
          found.arr.splice(found.i, 1);
          pgListB(s.events, access.ownerId).push(evt);
        }
      }
    }
    if (params.category !== undefined) {
      evt.category = PG_EVENT_CATEGORIES.includes(String(params.category)) ? String(params.category) : evt.category;
    }
    if (params.location !== undefined) evt.location = pgClean(params.location, 120) || null;
    if (params.notes !== undefined) evt.notes = pgClean(params.notes, 300) || null;
    savePgState();
    return { ok: true, result: { event: evt } };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("parenting", "event-delete", (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.events instanceof Map)) s.events = new Map();
    const found = pgLocateEntry(s, s.events, pgAid(ctx), (e) => e.id === String(params.id));
    if (!found) return { ok: false, error: "event not found" };
    found.arr.splice(found.i, 1);
    savePgState();
    return { ok: true, result: { deleted: String(params.id) } };
  });

  // Floating (no forced timezone) local-datetime compact form for a timed
  // event: "2026-07-20T14:30" → "20260720T143000".
  function pgIcsFloatingDateTime(iso) {
    const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/);
    if (!m) return null;
    const [, y, mo, da, h, mi, se] = m;
    return `${y}${mo}${da}T${h}${mi}${se || "00"}`;
  }
  // Default 1-hour block for a timed event with no explicit endAt (same
  // convention appointment-ical uses for its implicit end time).
  function pgIcsPlusHour(startAt) {
    const iso = startAt.length === 10 ? `${startAt}T00:00:00` : startAt;
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return null;
    d.setHours(d.getHours() + 1);
    const y = d.getFullYear(); const mo = String(d.getMonth() + 1).padStart(2, "0"); const da = String(d.getDate()).padStart(2, "0");
    const h = String(d.getHours()).padStart(2, "0"); const mi = String(d.getMinutes()).padStart(2, "0"); const se = String(d.getSeconds()).padStart(2, "0");
    return `${y}${mo}${da}T${h}${mi}${se}`;
  }
  // date + N days, compact "YYYYMMDD" — RFC 5545 treats an all-day DTEND
  // date as exclusive, so a single-day all-day event's DTEND is start+1.
  function pgAddDaysCompact(dateStr, days) {
    const d = new Date(`${dateStr.slice(0, 10)}T00:00:00`);
    d.setDate(d.getDate() + days);
    const y = d.getFullYear(); const mo = String(d.getMonth() + 1).padStart(2, "0"); const da = String(d.getDate()).padStart(2, "0");
    return `${y}${mo}${da}`;
  }
  // Generates a real RFC-5545 iCalendar payload for upcoming family events —
  // mirrors appointment-ical's structure (shares its pgIcsEscape/pgIcsStamp
  // helpers), adapted for the broader event shape: optional childId, no
  // fixed medical `kind`, and support for multi-hour or multi-day spans via
  // endAt instead of appointment's implicit single-hour block.
  registerLensAction("parenting", "event-ical", (ctx, _a, params = {}) => {
  try {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.events instanceof Map)) s.events = new Map();
    const children = pgVisibleChildren(s, pgAid(ctx));
    const nowMs = Date.now();
    const events = pgChildScopedEntries(s, ctx, s.events, params.childId)
      .filter((e) => pgEventEndMs(e) >= nowMs)
      .sort((a, b) => a.startAt.localeCompare(b.startAt));
    if (!events.length) return { ok: false, error: "no upcoming events to export" };
    const stamp = pgIcsStamp();
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Concord//Parenting//EN", "CALSCALE:GREGORIAN"];
    for (const e of events) {
      const childName = e.childId ? (children.find((c) => c.id === e.childId)?.name || "Child") : null;
      lines.push("BEGIN:VEVENT");
      lines.push(`UID:${e.id}@concord-parenting`);
      lines.push(`DTSTAMP:${stamp}`);
      if (e.allDay) {
        const startCompact = e.startAt.replace(/-/g, "");
        const endCompact = pgAddDaysCompact(e.endAt || e.startAt, 1);
        lines.push(`DTSTART;VALUE=DATE:${startCompact}`);
        lines.push(`DTEND;VALUE=DATE:${endCompact}`);
      } else {
        lines.push(`DTSTART:${pgIcsFloatingDateTime(e.startAt)}`);
        lines.push(`DTEND:${e.endAt ? pgIcsFloatingDateTime(e.endAt) : pgIcsPlusHour(e.startAt)}`);
      }
      lines.push(`SUMMARY:${pgIcsEscape(childName ? `${childName}: ${e.title}` : e.title)}`);
      const desc = [`Category: ${e.category}`, e.notes].filter(Boolean).join(". ");
      if (desc) lines.push(`DESCRIPTION:${pgIcsEscape(desc)}`);
      if (e.location) lines.push(`LOCATION:${pgIcsEscape(e.location)}`);
      lines.push("BEGIN:VALARM", "TRIGGER:-P1D", "ACTION:DISPLAY",
        `DESCRIPTION:${pgIcsEscape(`Reminder: ${e.title}`)}`, "END:VALARM");
      lines.push("END:VEVENT");
    }
    lines.push("END:VCALENDAR");
    return {
      ok: true,
      result: { ical: lines.join("\r\n"), filename: "parenting-family-events.ics", eventCount: events.length },
    };
    } catch (e) { return handlerFailure(e); }
  });

  // feed — ingest real children's-product safety recalls from the U.S.
  // Consumer Product Safety Commission as visible DTUs. Free, no key.
  registerLensAction("parenting", "feed", async (ctx, _a, params = {}) => {
    const s = getPgState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.feedSeen instanceof Set)) s.feedSeen = new Set();
    const limit = Math.max(1, Math.min(20, Math.round(Number(params.limit) || 12)));
    const CHILD_RE = /child|infant|baby|toddler|nursery|crib|stroller|car seat|booster|playpen|pacifier|bassinet|high chair|toy/i;
    try {
      const r = await fetch("https://www.saferproducts.gov/RestWebServices/Recall?format=json");
      if (!r.ok) return { ok: false, error: `cpsc ${r.status}` };
      const data = await r.json();
      const all = Array.isArray(data) ? data : [];
      const recalls = all.filter((rec) => {
        const hay = `${rec.Title || ""} ${(rec.Products || []).map((p) => p.Name).join(" ")} ${rec.Description || ""}`;
        return CHILD_RE.test(hay);
      }).slice(0, limit);
      let ingested = 0, skipped = 0; const dtuIds = [];
      for (const rec of recalls) {
        const id = `cpsckid_${rec.RecallID || rec.RecallNumber}`;
        if (s.feedSeen.has(id)) { skipped++; continue; }
        const product = (rec.Products?.[0]?.Name || rec.Title || "Children's product recall").slice(0, 90);
        const hazard = rec.Hazards?.[0]?.Name || "?";
        const title = `Child-product recall: ${product}`;
        const res = await ctx.macro.run("dtu", "create", {
          title,
          creti: `${title}\n\nHazard: ${hazard}\nRemedy: ${(rec.Remedies?.[0]?.Name) || "?"}\nRecall date: ${rec.RecallDate || "?"}\nDescription: ${(rec.Description || "").replace(/<[^>]+>/g, "").slice(0, 600)}\nSource: U.S. Consumer Product Safety Commission`,
          tags: ["parenting", "feed", "child-safety", "recall", "cpsc"],
          source: "cpsc-parenting-feed",
          visibility: "public", visibilityScope: "global", // public external feed (lib/public-feed-sources.js)
          meta: { recallId: rec.RecallID, product, hazard, recallDate: rec.RecallDate },
        });
        if (res?.ok && res.dtu) { ingested++; dtuIds.push(res.dtu.id); s.feedSeen.add(id); }
      }
      savePgState();
      return { ok: true, result: { ingested, skipped, source: "cpsc-child-recalls", dtuIds } };
    } catch (e) {
      return { ok: false, error: `cpsc unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });
}
