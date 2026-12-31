// server/domains/mentalhealth.js
//
// Pure-compute mental-health helpers (mood tracking, coping strategies,
// wellness score, journal prompts) plus authoritative crisis hotline
// reference + real CDC BRFSS mental-health prevalence data.

import { guardAnonWrites } from "../lib/lens-authz.js";
import { riskCheck } from "../lib/risk-check.js";
import { needNums, optNum, notComputed, advisory } from "../lib/lens-inputs.js";
import { registerLensExportProvider } from "../lib/lens-export.js";

export default function registerMentalhealthActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  registerLensAction("mental-health", "moodTracker", (ctx, artifact, _params) => { const entries = artifact.data?.entries || []; if (entries.length === 0) return { ok: true, result: { message: "Log mood entries to track patterns." } }; const scores = entries.map(e => parseInt(e.mood || e.score) || 5); const avg = Math.round(scores.reduce((s, v) => s + v, 0) / scores.length * 10) / 10; const trend = scores.length >= 3 ? (scores[scores.length-1] > scores[0] ? "improving" : scores[scores.length-1] < scores[0] ? "declining" : "stable") : "insufficient-data"; return { ok: true, result: { entries: scores.length, avgMood: avg, trend, lowest: Math.min(...scores), highest: Math.max(...scores), variance: Math.round(Math.sqrt(scores.reduce((s,v) => s + Math.pow(v-avg,2),0)/scores.length)*10)/10 } }; });
  registerLensAction("mental-health", "copingStrategies", advisory("general self-help suggestions; not clinical advice", (ctx, artifact, _params) => { const triggers = artifact.data?.triggers || []; const strategies = { anxiety: ["Deep breathing (4-7-8)", "Progressive muscle relaxation", "Grounding (5-4-3-2-1 senses)", "Journaling"], depression: ["Physical activity", "Social connection", "Routine building", "Gratitude practice"], stress: ["Time management", "Boundary setting", "Mindfulness meditation", "Nature walk"], anger: ["Timeout technique", "Counting to 10", "Physical exercise", "Writing it out"], grief: ["Allow the feelings", "Memory sharing", "Support group", "Self-compassion"] }; const matched = triggers.flatMap(t => strategies[(t.type || t).toLowerCase()] || strategies.stress); return { ok: true, result: { triggers: triggers.length, strategies: [...new Set(matched)], categories: Object.keys(strategies), note: "These are general wellness suggestions, not medical advice" } }; }));
  registerLensAction("mental-health", "wellnessScore", (ctx, artifact, _params) => { const data = artifact.data || {}; const _req = needNums(data, ["sleepHours>=0", "exerciseMinutes>=0", "socialInteractions>=0", "moodScore>=0"]); if (_req.missing.length) return notComputed(_req.missing, "Wellness score needs sleep hours, exercise minutes, social interactions and a 0–10 mood score — missing values are not assumed."); // FIX-mental-health-006: the >=0 gate let the form's declared maxima through — mood 11 paid (11/10)*25 = 27.5 of a 25-point pillar into the score. Enforce the ranges the manual calculator declares (sleep 0–24, exercise 0–600, social 0–50, mood 0–10) by name.
    for (const [k, lo, hi] of [["sleepHours", 0, 24], ["exerciseMinutes", 0, 600], ["socialInteractions", 0, 50], ["moodScore", 0, 10]]) { const v = _req.values[k]; if (Number.isFinite(v) && (v < lo || v > hi)) return { ok: false, error: `${k} must be between ${lo} and ${hi}` }; }
    const sleep = _req.values.sleepHours; const exercise = _req.values.exerciseMinutes; const social = Math.trunc(_req.values.socialInteractions); const mood = Math.trunc(_req.values.moodScore); const score = Math.min(100, Math.round(Math.min(sleep/8,1)*25 + Math.min(exercise/30,1)*25 + Math.min(social/3,1)*25 + (mood/10)*25)); return { ok: true, result: { wellnessScore: score, breakdown: { sleep: `${sleep}h (target: 7-9h)`, exercise: `${exercise}min (target: 30min)`, social: `${social} interactions`, mood: `${mood}/10` }, areas: score < 60 ? [sleep < 7 ? "Improve sleep" : null, exercise < 20 ? "Increase activity" : null, social < 2 ? "Reach out to someone" : null].filter(Boolean) : ["Keep up the good work"] } }; });
  registerLensAction("mental-health", "journalPrompt", (ctx, artifact, _params) => { const mood = (artifact.data?.currentMood || "neutral").toLowerCase(); const prompts = { happy: ["What made today great?", "Who contributed to your happiness?", "How can you create more moments like this?"], sad: ["What are you feeling right now?", "What would you tell a friend feeling this way?", "Name three things you are grateful for"], anxious: ["What is within your control right now?", "What would your future self say about this?", "Describe your safe place in detail"], neutral: ["What are you looking forward to?", "What did you learn today?", "Describe your ideal tomorrow"], angry: ["What boundary was crossed?", "What need is not being met?", "How would you handle this differently next time?"] }; const selected = prompts[mood] || prompts.neutral; return { ok: true, result: { mood, prompts: selected, instruction: "Write freely for 10 minutes without judgment", reminder: "Journaling is for you — there are no wrong answers" } }; });

  /**
   * support-check: does this text call for the support card? For private
   * writing saved outside this app. Nothing is stored or logged.
   */
  registerLensAction("mental-health", "support-check", (_ctx, _artifact, params = {}) => {
    const text = (Array.isArray(params.text) ? params.text : [params.text])
      .map((t) => String(t ?? "").slice(0, 20000)).slice(0, 10);
    return { ok: true, result: { riskFlag: riskCheck(text).flag } };
  });

  /**
   * crisis-hotlines — Authoritative US + international crisis hotline
   * reference. Stable static data from 988lifeline.org and verified
   * national hotline registries — these are real published contacts,
   * not synthesized. Verified 2026-05-16.
   *
   * params: { country?: ISO-2 (default "US") }
   */
  registerLensAction("mental-health", "crisis-hotlines", (_ctx, _artifact, params = {}) => {
  try {
    const country = String(params.country || "US").toUpperCase();
    const HOTLINES = {
      US: {
        primary: { name: "988 Suicide and Crisis Lifeline", phone: "988", text: "988", chat: "https://988lifeline.org/chat/", availability: "24/7", languages: ["en", "es"] },
        veterans: { name: "Veterans Crisis Line", phone: "988", then: "then press 1", text: "838255", chat: "https://www.veteranscrisisline.net/get-help-now/chat/" },
        spanish: { name: "Línea de Vida 988", phone: "988", then: "then press 2", url: "https://988lineadevida.org" },
        lgbtq: { name: "Trevor Project (LGBTQ+ youth)", phone: "1-866-488-7386", text: "678-678", chat: "https://www.thetrevorproject.org/get-help/" },
        trans: { name: "Trans Lifeline", phone: "877-565-8860" },
        domestic: { name: "National Domestic Violence Hotline", phone: "1-800-799-7233", text: "Text START to 88788", chat: "https://www.thehotline.org/" },
        sa: { name: "RAINN National Sexual Assault Hotline", phone: "1-800-656-4673", chat: "https://hotline.rainn.org/online" },
        teen: { name: "Crisis Text Line (teens)", text: "Text HOME to 741741" },
      },
      UK: {
        primary: { name: "Samaritans", phone: "116 123", availability: "24/7" },
        nhs: { name: "NHS 111 (mental health option)", phone: "111" },
      },
      CA: {
        primary: { name: "9-8-8 Suicide Crisis Helpline", phone: "988", text: "988", availability: "24/7" },
        kids: { name: "Kids Help Phone", phone: "1-800-668-6868", text: "Text CONNECT to 686868" },
      },
      AU: {
        primary: { name: "Lifeline Australia", phone: "13 11 14", chat: "https://www.lifeline.org.au/crisis-chat/" },
        kids: { name: "Kids Helpline", phone: "1800 55 1800" },
      },
    };
    const hotlines = HOTLINES[country];
    if (!hotlines) {
      return {
        ok: true,
        result: {
          country, available: false,
          fallback: "Visit https://findahelpline.com to find verified crisis hotlines for your country.",
          source: "concord-mental-health-reference",
        },
      };
    }
    return {
      ok: true,
      result: {
        country, available: true, hotlines,
        lastChecked: "2026-05-16",
        fallback: "Not in this list? findahelpline.com lists verified lines for most countries: https://findahelpline.com",
        disclaimer: "If you or someone you know is in immediate danger, call your local emergency number (911 US, 999 UK, 112 EU). This is not medical advice.",
        source: "988lifeline.org + verified national hotline registries",
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  /**
   * cdc-mental-health-stats — Real CDC PLACES mental-health prevalence
   * data (BRFSS Frequent Mental Distress + Depression). Free via
   * data.cdc.gov SODA API, no key required.
   *
   * params: { year?: 2014+, locationAbbr?: 2-letter US state (default "US") }
   */
  registerLensAction("mental-health", "cdc-mental-health-stats", async (_ctx, _artifact, params = {}) => {
    const year = Number(params.year) || new Date().getFullYear() - 2;
    const stateAbbr = String(params.locationAbbr || "US").toUpperCase();
    if (!/^[A-Z]{2}$/.test(stateAbbr)) return { ok: false, error: "locationAbbr must be 2-letter code (e.g. 'CA', 'US' for national)" };
    try {
      const url = `https://data.cdc.gov/resource/dttw-5yxu.json?$where=year='${year}' AND stateabbr='${stateAbbr}'&$select=year,stateabbr,statedesc,measureid,data_value,low_confidence_limit,high_confidence_limit&$limit=200`;
      const r = await fetch(url);
      if (!r.ok) throw new Error(`cdc ${r.status}`);
      const data = await r.json();
      const measures = (Array.isArray(data) ? data : [])
        .filter((row) => row.measureid === "MHLTH" || row.measureid === "DEPRESSION")
        .map((row) => ({
          measure: row.measureid === "MHLTH" ? "frequent-mental-distress" : "depression-prevalence",
          value: parseFloat(row.data_value),
          confidenceLow: parseFloat(row.low_confidence_limit),
          confidenceHigh: parseFloat(row.high_confidence_limit),
          stateName: row.statedesc,
        }));
      return {
        ok: true,
        result: {
          year, stateAbbr, measures, count: measures.length,
          disclaimer: "BRFSS is a self-reported survey; figures are estimates with confidence intervals. Not a clinical diagnosis dataset.",
          source: "cdc-brfss-places",
        },
      };
    } catch (e) {
      return { ok: false, error: `cdc unreachable: ${e instanceof Error ? e.message : String(e)}` };
    }
  });

  // ─── Calm + Headspace 2026 parity — mindfulness companion ───────────
  // Meditation sessions, courses, mood + sleep tracking, breathing
  // exercises, gratitude journaling, streaks. Not medical advice.

  function getMhState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.mentalHealthLens) STATE.mentalHealthLens = {};
    const s = STATE.mentalHealthLens;
    for (const k of [
      "sessions", "courses", "moods", "breathing", "sleep", "gratitude", "goal",
      "companion", "factors", "reminders", "worksheets", "safetyPlan", "journal", "screeners",
    ]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
    return s;
  }
  function saveMhState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const mhId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const mhNow = () => new Date().toISOString();
  const mhAid = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const mhListB = (map, k) => { if (!map.has(k)) map.set(k, []); return map.get(k); };
  const mhNum = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  const mhClean = (v, max = 500) => String(v == null ? "" : v).trim().slice(0, max);
  const gratitudeLine = (v) => {
    if (typeof v === "string") return mhClean(v, 200);
    if (v && typeof v === "object") {
      for (const k of ["text", "entry", "body", "content", "item", "note", "value"]) {
        if (typeof v[k] === "string" && v[k].trim()) return mhClean(v[k], 200);
      }
    }
    return "";
  };
  const mhDay = (v) => mhClean(v, 10).slice(0, 10);
  // Figma-refine standing guard: non-string / over-long refuse by name.
  const mhStrict = (v, max, field) => {
    if (v === undefined || v === null) return { value: undefined };
    if (typeof v !== "string") return { error: `${field} must be text — nothing was changed.` };
    const t = v.trim();
    if (t.length > max) return { error: `${field} is too long (max ${max} characters) — nothing was changed.` };
    return { value: t };
  };
  const mhFirstErr = (...rs) => rs.find((r) => r.error)?.error || null;
  // Audit 11-14 pass2: real numbers/booleans only, enums refuse
  // bogus, record dates civil and not future.
  const mhStrictNum = (v, field, { min = 0, max = Infinity, integer = false } = {}) => {
    if (v === undefined || v === null) return { value: undefined };
    if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max || (integer && !Number.isInteger(v)))
      {return { error: `${field} must be a${integer ? " whole" : ""} number${Number.isFinite(max) ? ` between ${min} and ${max}` : ` of at least ${min}`} — nothing was changed.` };}
    return { value: v };
  };
  const mhStrictBool = (v, field) => {
    if (v === undefined || v === null) return { value: undefined };
    if (typeof v !== "boolean") return { error: `${field} must be true or false — nothing was changed.` };
    return { value: v };
  };
  const mhEnum = (v, allowed, field) => {
    if (v === undefined || v === null) return { value: undefined };
    const t = mhStrict(v, 40, field);
    if (t.error) return t;
    if (!allowed.includes(t.value)) return { error: `${field} must be one of ${allowed.join(", ")} — nothing was changed.` };
    return { value: t.value };
  };
  const mhValidTime = (v, { optional = false } = {}) => {
    if (v === undefined || v === null || v === "") return { value: optional ? null : "09:00" };
    if (typeof v !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.trim()))
      {return { error: "Give a real time (HH:MM, 00:00-23:59) — nothing was changed." };}
    return { value: v.trim() };
  };
  const mhCivilDay = (v) => {
    if (typeof v !== "string") return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim());
    if (!m) return null;
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return null;
    return `${m[1]}-${m[2]}-${m[3]}`;
  };
  const mhRecordDay = (v, field = "Date") => {
    if (v === undefined || v === null || v === "") return { value: mhDay(mhNow()) };
    const d = mhCivilDay(v);
    if (!d) return { error: `Give a real ${field.toLowerCase()} (YYYY-MM-DD) — nothing was changed.` };
    if (d > mhDay(mhNow())) return { error: `${field} cannot be in the future — nothing was changed.` };
    return { value: d };
  };
  const mhTodayOrErr = (v) => {
    if (v === undefined || v === null || v === "") return { value: mhDay(mhNow()) };
    const d = mhCivilDay(v);
    if (!d) return { error: "Give a real today (YYYY-MM-DD) — nothing was changed." };
    return { value: d };
  };
  const MH_DAY = 86400000;
  const SESSION_TYPES = ["meditation", "sleep", "breathing", "focus", "body_scan", "movement"];

  // Real evidence-based breathing patterns (seconds per phase).
  const BREATHING_PATTERNS = [
    { id: "box", name: "Box breathing", inhale: 4, hold1: 4, exhale: 4, hold2: 4, use: "Calm under acute stress" },
    { id: "478", name: "4-7-8 breathing", inhale: 4, hold1: 7, exhale: 8, hold2: 0, use: "Falling asleep" },
    { id: "coherent", name: "Coherent breathing", inhale: 5.5, hold1: 0, exhale: 5.5, hold2: 0, use: "Heart-rate variability" },
    { id: "equal", name: "Equal breathing", inhale: 4, hold1: 0, exhale: 4, hold2: 0, use: "Everyday balance" },
    { id: "physiological_sigh", name: "Physiological sigh", inhale: 2, hold1: 1, exhale: 6, hold2: 0, use: "Fast stress relief" },
  ];

  // "Days you showed up": how many of the last 30 calendar days hold any
  // check-in, practice, sleep or gratitude entry. A count, not a chain: a
  // missed day never resets anything.
  const SHOWED_UP_WINDOW_DAYS = 30;
  function daysShowedUp(dateset) {
    let n = 0;
    const d = new Date();
    for (let i = 0; i < SHOWED_UP_WINDOW_DAYS; i++) {
      if (dateset.has(d.toISOString().slice(0, 10))) n += 1;
      d.setUTCDate(d.getUTCDate() - 1);
    }
    return n;
  }

  // ── Meditation sessions ─────────────────────────────────────────────
  registerLensAction("mental-health", "session-log", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const err = mhFirstErr(mhStrict(params.title, 120, "Title"), mhStrict(params.notes, 500, "Notes"));
    if (err) return { ok: false, error: err };
    const dateS = mhRecordDay(params.date);
    if (dateS.error) return { ok: false, error: dateS.error };
    // Pinned contract: unknown type defaults, duration clamps >=1.
    const type = SESSION_TYPES.includes(String(params.type).toLowerCase())
      ? String(params.type).toLowerCase() : "meditation";
    const durationMin = Math.max(1, Math.round(mhNum(params.durationMin, 10)));
    const session = {
      id: mhId("ses"), type, durationMin,
      title: typeof params.title === "string" && params.title.trim() ? params.title.trim() : null,
      notes: typeof params.notes === "string" && params.notes.trim() ? params.notes.trim() : null,
      date: dateS.value,
      at: mhNow(),
    };
    mhListB(s.sessions, mhAid(ctx)).push(session);
    saveMhState();
    return { ok: true, result: { session } };
  });

  registerLensAction("mental-health", "session-history", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    let sessions = [...(s.sessions.get(mhAid(ctx)) || [])];
    if (params.type) sessions = sessions.filter((x) => x.type === String(params.type).toLowerCase());
    sessions.sort((a, b) => b.at.localeCompare(a.at));
    return { ok: true, result: { sessions: sessions.slice(0, 60), count: sessions.length } };
  });

  // Remove one sit. A row copied in by mind-migrate also leaves the older store
  // it came from, or the next copy would bring it back.
  registerLensAction("mental-health", "session-delete", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const uid = mhAid(ctx);
    const list = s.sessions.get(uid) || [];
    const i = list.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "session not found" };
    const [gone] = list.splice(i, 1);
    const [, store, oldId] = /^(meditation|wellness):(.+)$/.exec(gone.migratedFrom || "") || [];
    if (store) {
      const STATE = globalThis._concordSTATE;
      const old = (store === "meditation" ? STATE.meditationLens : STATE.wellnessTherapy)?.sessions?.get?.(uid);
      const j = Array.isArray(old) ? old.findIndex((x) => x.id === oldId) : -1;
      if (j >= 0) old.splice(j, 1);
    }
    saveMhState();
    return { ok: true, result: { deleted: gone.id, count: list.length } };
  });

  registerLensAction("mental-health", "session-stats", (ctx, _a, _params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const sessions = s.sessions.get(mhAid(ctx)) || [];
    const totalMin = sessions.reduce((a, x) => a + x.durationMin, 0);
    const byType = {};
    for (const x of sessions) byType[x.type] = (byType[x.type] || 0) + x.durationMin;
    const daysPractised = daysShowedUp(new Set(sessions.map((x) => x.date)));
    return {
      ok: true,
      result: { totalSessions: sessions.length, totalMinutes: totalMin, byType, daysPractised, windowDays: SHOWED_UP_WINDOW_DAYS },
    };
  });

  registerLensAction("mental-health", "mindfulness-minutes", (ctx, _a, _params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const sessions = s.sessions.get(mhAid(ctx)) || [];
    const weekAgo = new Date(Date.now() - 7 * MH_DAY).toISOString().slice(0, 10);
    const today = mhDay(mhNow());
    return {
      ok: true,
      result: {
        allTime: sessions.reduce((a, x) => a + x.durationMin, 0),
        thisWeek: sessions.filter((x) => x.date >= weekAgo).reduce((a, x) => a + x.durationMin, 0),
        today: sessions.filter((x) => x.date === today).reduce((a, x) => a + x.durationMin, 0),
      },
    };
  });

  // ── Courses ─────────────────────────────────────────────────────────
  registerLensAction("mental-health", "course-create", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const courseErr = mhFirstErr(mhStrict(params.name, 120, "Course name"),
      mhStrict(params.category, 40, "Category"),
      mhStrictNum(params.totalSessions, "Total sessions", { min: 1, integer: true }));
    if (courseErr) return { ok: false, error: courseErr };
    const name = typeof params.name === "string" ? params.name.trim() : "";
    if (!name) return { ok: false, error: "course name required" };
    const course = {
      id: mhId("crs"), name,
      category: typeof params.category === "string" && params.category.trim() ? params.category.trim().toLowerCase() : "foundations",
      totalSessions: params.totalSessions ?? 10,
      completedSessions: 0, createdAt: mhNow(),
    };
    mhListB(s.courses, mhAid(ctx)).push(course);
    saveMhState();
    return { ok: true, result: { course } };
  });

  registerLensAction("mental-health", "course-list", (ctx, _a, _params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const courses = (s.courses.get(mhAid(ctx)) || []).map((c) => ({
      ...c,
      progressPct: Math.round((c.completedSessions / c.totalSessions) * 100),
      complete: c.completedSessions >= c.totalSessions,
    }));
    return { ok: true, result: { courses, count: courses.length } };
  });

  registerLensAction("mental-health", "course-detail", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const course = (s.courses.get(mhAid(ctx)) || []).find((c) => c.id === params.id);
    if (!course) return { ok: false, error: "course not found" };
    return {
      ok: true,
      result: {
        course: {
          ...course,
          progressPct: Math.round((course.completedSessions / course.totalSessions) * 100),
          complete: course.completedSessions >= course.totalSessions,
        },
      },
    };
  });

  registerLensAction("mental-health", "course-complete-session", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = mhAid(ctx);
    const course = (s.courses.get(userId) || []).find((c) => c.id === params.id);
    if (!course) return { ok: false, error: "course not found" };
    if (course.completedSessions >= course.totalSessions) {
      return { ok: false, error: "course already complete" };
    }
    course.completedSessions += 1;
    // a completed course session also counts as a meditation session
    mhListB(s.sessions, userId).push({
      id: mhId("ses"), type: "meditation",
      durationMin: typeof params.durationMin === "number" && Number.isInteger(params.durationMin) && params.durationMin >= 1 ? params.durationMin : 10,
      title: `${course.name} — session ${course.completedSessions}`,
      notes: null, date: mhDay(mhNow()), at: mhNow(),
    });
    saveMhState();
    return {
      ok: true,
      result: {
        course, complete: course.completedSessions >= course.totalSessions,
        progressPct: Math.round((course.completedSessions / course.totalSessions) * 100),
      },
    };
  });

  registerLensAction("mental-health", "course-delete", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.courses.get(mhAid(ctx)) || [];
    const i = arr.findIndex((c) => c.id === params.id);
    if (i < 0) return { ok: false, error: "course not found" };
    arr.splice(i, 1);
    saveMhState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── Mood ────────────────────────────────────────────────────────────
  registerLensAction("mental-health", "mood-log", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const err = mhFirstErr(mhStrictNum(params.mood, "Mood", { min: 1, max: 5, integer: true }),
      mhStrictNum(params.energy, "Energy", { min: 0, max: 5, integer: true }),
      mhStrict(params.label, 100000, "Label"), mhStrict(params.note, 100000, "Note"));
    if (err) return { ok: false, error: err };
    if (typeof params.mood !== "number") return { ok: false, error: "mood must be 1–5" };
    const dateS = mhRecordDay(params.date);
    if (dateS.error) return { ok: false, error: dateS.error };
    const entry = {
      id: mhId("mood"), mood: params.mood,
      energy: params.energy ?? null,
      label: typeof params.label === "string" && params.label.trim() ? params.label.trim().slice(0, 40).toLowerCase() : null,
      note: typeof params.note === "string" && params.note.trim() ? params.note.trim().slice(0, 500) : null,
      date: dateS.value,
      at: mhNow(),
    };
    mhListB(s.moods, mhAid(ctx)).push(entry);
    saveMhState();
    return { ok: true, result: { entry, riskFlag: riskCheck(entry.note).flag } };
  });

  registerLensAction("mental-health", "mood-history", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const days = Math.max(1, Math.min(365, Math.round(mhNum(params.days, 30))));
    const cutoff = new Date(Date.now() - days * MH_DAY).toISOString().slice(0, 10);
    const series = (s.moods.get(mhAid(ctx)) || [])
      .filter((m) => m.date >= cutoff)
      .sort((a, b) => a.at.localeCompare(b.at));
    return { ok: true, result: { series, count: series.length } };
  });

  registerLensAction("mental-health", "mood-delete", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = s.moods.get(mhAid(ctx)) || [];
    const id = String(params.id || "");
    const idx = list.findIndex((m) => m.id === id);
    if (idx < 0) return { ok: false, error: "mood entry not found" };
    list.splice(idx, 1);
    saveMhState();
    return { ok: true, result: { deleted: id } };
  });

  registerLensAction("mental-health", "mood-update", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = s.moods.get(mhAid(ctx)) || [];
    const entry = list.find((m) => m.id === String(params.id || ""));
    if (!entry) return { ok: false, error: "mood entry not found" };
    const err = mhFirstErr(mhStrictNum(params.mood, "Mood", { min: 1, max: 5, integer: true }),
      mhStrict(params.note, 500, "Note"), mhStrict(params.label, 40, "Label"));
    if (err) return { ok: false, error: err };
    if (params.mood != null) entry.mood = params.mood;
    if (params.note != null) entry.note = params.note.trim() || null;
    if (params.label != null) entry.label = params.label.trim().toLowerCase() || null;
    saveMhState();
    return { ok: true, result: { entry, riskFlag: riskCheck(params.note != null ? entry.note : "").flag } };
  });

  registerLensAction("mental-health", "mood-insights", (ctx, _a, _params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const moods = (s.moods.get(mhAid(ctx)) || []).slice().sort((a, b) => a.at.localeCompare(b.at));
    if (!moods.length) return { ok: true, result: { entries: 0, average: null, trend: "no_data", distribution: {} } };
    const avg = moods.reduce((a, m) => a + m.mood, 0) / moods.length;
    const distribution = {};
    for (let i = 1; i <= 5; i++) distribution[i] = moods.filter((m) => m.mood === i).length;
    let trend = moods.length >= 4 ? "stable" : "not-enough-data";
    if (moods.length >= 4) {
      const half = Math.floor(moods.length / 2);
      const early = moods.slice(0, half).reduce((a, m) => a + m.mood, 0) / half;
      const late = moods.slice(half).reduce((a, m) => a + m.mood, 0) / (moods.length - half);
      trend = late > early + 0.3 ? "improving" : late < early - 0.3 ? "declining" : "stable";
    }
    return {
      ok: true,
      result: { entries: moods.length, average: Math.round(avg * 100) / 100, trend, distribution },
    };
  });

  // ── Breathing ───────────────────────────────────────────────────────
  registerLensAction("mental-health", "breathing-patterns", (_ctx, _a, _params = {}) => {
    return { ok: true, result: { patterns: BREATHING_PATTERNS } };
  });

  registerLensAction("mental-health", "breathing-log", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const pattern = BREATHING_PATTERNS.find((p) => p.id === String(params.patternId));
    if (!pattern) return { ok: false, error: "unknown breathing pattern" };
    const roundsS = mhStrictNum(params.rounds, "Rounds", { min: 1, integer: true });
    if (roundsS.error) return { ok: false, error: roundsS.error };
    const rounds = params.rounds ?? 5;
    const cycleSec = pattern.inhale + pattern.hold1 + pattern.exhale + pattern.hold2;
    const entry = {
      id: mhId("brt"), patternId: pattern.id, patternName: pattern.name,
      rounds, durationSec: Math.round(cycleSec * rounds),
      date: mhDay(mhNow()), at: mhNow(),
    };
    mhListB(s.breathing, mhAid(ctx)).push(entry);
    saveMhState();
    return { ok: true, result: { entry } };
  });

  registerLensAction("mental-health", "breathing-stats", (ctx, _a, _params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = s.breathing.get(mhAid(ctx)) || [];
    const byPattern = {};
    for (const e of list) byPattern[e.patternName] = (byPattern[e.patternName] || 0) + 1;
    return {
      ok: true,
      result: {
        sessions: list.length,
        totalMinutes: Math.round(list.reduce((a, e) => a + e.durationSec, 0) / 60),
        byPattern,
      },
    };
  });

  // ── Sleep ───────────────────────────────────────────────────────────
  // Hours between a bedtime and a wake time (HH:MM), across midnight.
  const sleepHoursFrom = (bed, wake) => {
    const t = (v) => { const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(v || "")); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
    const b = t(bed), w = t(wake);
    if (b == null || w == null) return null;
    const mins = (w - b + 1440) % 1440;
    return mins === 0 ? null : Math.round((mins / 60) * 10) / 10;
  };

  registerLensAction("mental-health", "sleep-update", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const e = (s.sleep.get(mhAid(ctx)) || []).find((x) => x.id === String(params.id || ""));
    if (!e) return { ok: false, error: "sleep entry not found" };
    // hoursSlept 0 is the pinned "recompute from times" sentinel.
    const err = mhFirstErr(mhStrictNum(params.hoursSlept, "Hours slept", { min: 0, max: 24 }),
      mhStrictNum(params.quality, "Quality", { min: 1, max: 5, integer: true }));
    if (err) return { ok: false, error: err };
    const bedS = mhValidTime(params.bedtime, { optional: true });
    const wakeS = mhValidTime(params.wakeTime, { optional: true });
    if (bedS.error) return { ok: false, error: bedS.error };
    if (wakeS.error) return { ok: false, error: wakeS.error };
    const dateS = params.date === undefined ? { value: undefined } : mhRecordDay(params.date);
    if (dateS.error) return { ok: false, error: dateS.error };
    const nextBed = params.bedtime !== undefined ? bedS.value : e.bedtime;
    const nextWake = params.wakeTime !== undefined ? wakeS.value : e.wakeTime;
    let hours = params.hoursSlept ? params.hoursSlept : null;
    if (hours == null && (params.bedtime !== undefined || params.wakeTime !== undefined))
      {hours = sleepHoursFrom(nextBed, nextWake);}
    if (hours != null && (!(hours > 0) || hours > 24)) return { ok: false, error: "hoursSlept must be 0–24" };
    e.bedtime = nextBed; e.wakeTime = nextWake;
    if (hours != null) e.hoursSlept = Math.round(hours * 10) / 10;
    if (params.quality !== undefined) e.quality = params.quality;
    if (dateS.value) e.date = dateS.value;
    e.updatedAt = mhNow();
    saveMhState();
    return { ok: true, result: { entry: e } };
  });

  registerLensAction("mental-health", "sleep-delete", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = s.sleep.get(mhAid(ctx)) || [];
    const i = list.findIndex((x) => x.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "sleep entry not found" };
    list.splice(i, 1);
    saveMhState();
    return { ok: true, result: { deleted: String(params.id) } };
  });

  registerLensAction("mental-health", "sleep-log", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    // hoursSlept 0 is the pinned "recompute from times" sentinel.
    const err = mhFirstErr(mhStrictNum(params.hoursSlept, "Hours slept", { min: 0, max: 24 }),
      mhStrictNum(params.quality, "Quality", { min: 1, max: 5, integer: true }));
    if (err) return { ok: false, error: err };
    const bedS = mhValidTime(params.bedtime, { optional: true });
    const wakeS = mhValidTime(params.wakeTime, { optional: true });
    if (bedS.error) return { ok: false, error: bedS.error };
    if (wakeS.error) return { ok: false, error: wakeS.error };
    const dateS = mhRecordDay(params.date);
    if (dateS.error) return { ok: false, error: dateS.error };
    let hoursSlept = params.hoursSlept ?? 0;
    if (!(hoursSlept > 0)) { const d = sleepHoursFrom(bedS.value, wakeS.value); if (d != null) hoursSlept = d; }
    if (hoursSlept <= 0 || hoursSlept > 24) return { ok: false, error: "hoursSlept must be 0–24" };
    const entry = {
      id: mhId("slp"),
      hoursSlept: Math.round(hoursSlept * 10) / 10,
      quality: params.quality ?? 3,
      bedtime: bedS.value,
      wakeTime: wakeS.value,
      date: dateS.value,
      at: mhNow(),
    };
    mhListB(s.sleep, mhAid(ctx)).push(entry);
    saveMhState();
    return { ok: true, result: { entry } };
  });

  registerLensAction("mental-health", "sleep-history", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const days = Math.max(1, Math.min(365, Math.round(mhNum(params.days, 14))));
    const cutoff = new Date(Date.now() - days * MH_DAY).toISOString().slice(0, 10);
    const series = (s.sleep.get(mhAid(ctx)) || [])
      .filter((x) => x.date >= cutoff)
      .sort((a, b) => a.date.localeCompare(b.date));
    const avgHours = series.length ? Math.round((series.reduce((a, x) => a + x.hoursSlept, 0) / series.length) * 10) / 10 : null;
    const rated = series.filter((x) => x.quality != null);
    const avgQuality = rated.length ? Math.round((rated.reduce((a, x) => a + x.quality, 0) / rated.length) * 10) / 10 : null;
    return { ok: true, result: { series, avgHours, avgQuality, nights: series.length } };
  });

  // ── Gratitude journal ───────────────────────────────────────────────
  registerLensAction("mental-health", "gratitude-add", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const items = Array.isArray(params.entries)
      ? params.entries.map(gratitudeLine).filter(Boolean).slice(0, 10) : [];
    if (!items.length) return { ok: false, error: "at least one gratitude entry required" };
    const entry = { id: mhId("grt"), items, date: mhDay(mhNow()), at: mhNow() };
    mhListB(s.gratitude, mhAid(ctx)).push(entry);
    saveMhState();
    return { ok: true, result: { entry, riskFlag: riskCheck(items).flag } };
  });

  registerLensAction("mental-health", "gratitude-list", (ctx, _a, _params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const entries = [...(s.gratitude.get(mhAid(ctx)) || [])].sort((a, b) => b.at.localeCompare(a.at)).map((e) => ({
      ...e,
      items: (Array.isArray(e.items) ? e.items : []).map(gratitudeLine).filter(Boolean),
    }));
    return { ok: true, result: { entries, count: entries.length } };
  });

  registerLensAction("mental-health", "gratitude-delete", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = s.gratitude.get(mhAid(ctx)) || [];
    const id = String(params.id || "");
    const idx = list.findIndex((e) => e.id === id);
    if (idx < 0) return { ok: false, error: "gratitude entry not found" };
    list.splice(idx, 1);
    saveMhState();
    return { ok: true, result: { deleted: id } };
  });

  registerLensAction("mental-health", "gratitude-update", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = s.gratitude.get(mhAid(ctx)) || [];
    const entry = list.find((e) => e.id === String(params.id || ""));
    if (!entry) return { ok: false, error: "gratitude entry not found" };
    const items = Array.isArray(params.entries)
      ? params.entries.map(gratitudeLine).filter(Boolean).slice(0, 10) : [];
    if (!items.length) return { ok: false, error: "at least one gratitude entry required" };
    entry.items = items;
    saveMhState();
    return { ok: true, result: { entry, riskFlag: riskCheck(items).flag } };
  });

  // ── Journal ─────────────────────────────────────────────────────────
  // A free-form journal: prompts to start from, drafts that keep, edit,
  // delete, search and export. Owner-scoped and risk-checked like every
  // other free-text save here.
  const JOURNAL_PROMPTS = [
    "What is on your mind right now?",
    "What happened today that you want to remember?",
    "What is one thing that felt hard, and what helped even a little?",
    "What would you tell a friend who felt the way you do now?",
    "What are you looking forward to, however small?",
    "What do you need more of this week? Less of?",
  ];
  const JOURNAL_MAX_CHARS = 20000;

  registerLensAction("mental-health", "journal-prompts", (_ctx, _a, _params = {}) =>
    ({ ok: true, result: { prompts: JOURNAL_PROMPTS } }));

  registerLensAction("mental-health", "journal-save", (ctx, _a, params = {}) => {
    try {
      const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const err = mhFirstErr(mhStrict(params.body, JOURNAL_MAX_CHARS, "Journal body"),
        mhStrict(params.title, 120, "Journal title"), mhStrict(params.prompt, 200, "Prompt"),
        mhEnum(params.status, ["draft", "saved"], "Journal status"));
      if (err) return { ok: false, error: err };
      const body = typeof params.body === "string" ? params.body : "";
      const title = typeof params.title === "string" ? params.title.trim() : "";
      const prompt = params.prompt == null ? null : params.prompt.trim();
      const status = params.status || "saved";
      if (!body.trim() && status !== "draft") return { ok: false, error: "empty_entry", message: "Write something first." };
      const list = mhListB(s.journal, mhAid(ctx));
      let entry = params.id ? list.find((e) => e.id === String(params.id)) : null;
      if (params.id && !entry) return { ok: false, error: "not_found", message: "That entry is not in your journal." };
      const now = mhNow();
      if (!entry) {
        entry = { id: mhId("jrn"), title, body, prompt, status, date: mhDay(now), createdAt: now, updatedAt: now };
        list.push(entry);
      } else {
        entry.title = title; entry.body = body; entry.status = status;
        if (params.prompt !== undefined) entry.prompt = prompt;
        entry.updatedAt = now;
      }
      saveMhState();
      return { ok: true, result: { entry, riskFlag: riskCheck([title, body]).flag } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  registerLensAction("mental-health", "journal-list", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const q = String(params.q ?? "").trim().toLowerCase();
    const all = [...(s.journal.get(mhAid(ctx)) || [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const entries = q ? all.filter((e) => `${e.title}\n${e.body}`.toLowerCase().includes(q)) : all;
    return { ok: true, result: { entries, count: entries.length, total: all.length } };
  });

  registerLensAction("mental-health", "journal-delete", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = s.journal.get(mhAid(ctx)) || [];
    const idx = list.findIndex((e) => e.id === String(params.id || ""));
    if (idx < 0) return { ok: false, error: "not_found", message: "That entry is not in your journal." };
    list.splice(idx, 1);
    saveMhState();
    return { ok: true, result: { deleted: String(params.id) } };
  });

  registerLensAction("mental-health", "journal-export", (ctx, _a, _params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const entries = [...(s.journal.get(mhAid(ctx)) || [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const md = entries.map((e) => `## ${e.date}${e.title ? ` — ${e.title}` : ""}${e.status === "draft" ? " (draft)" : ""}\n\n${e.prompt ? `> ${e.prompt}\n\n` : ""}${e.body}\n`).join("\n");
    return { ok: true, result: { fileName: "journal.md", mime: "text/markdown", text: md || "No journal entries yet.\n", count: entries.length } };
  });

  // ── Goal ────────────────────────────────────────────────────────────
  registerLensAction("mental-health", "goal-set", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const goalS = mhStrictNum(params.dailyMinutes, "Daily minutes", { min: 1, integer: true });
    if (goalS.error) return { ok: false, error: goalS.error };
    const dailyMinutes = params.dailyMinutes ?? 10;
    s.goal.set(mhAid(ctx), { dailyMinutes, updatedAt: mhNow() });
    saveMhState();
    return { ok: true, result: { dailyMinutes } };
  });

  registerLensAction("mental-health", "goal-status", (ctx, _a, _params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = mhAid(ctx);
    const goal = s.goal.get(userId) || { dailyMinutes: 10 };
    const today = mhDay(mhNow());
    const todayMin = (s.sessions.get(userId) || [])
      .filter((x) => x.date === today)
      .reduce((a, x) => a + x.durationMin, 0);
    return {
      ok: true,
      result: {
        dailyMinutes: goal.dailyMinutes,
        todayMinutes: todayMin,
        pct: Math.round((todayMin / goal.dailyMinutes) * 100),
        met: todayMin >= goal.dailyMinutes,
        isDefault: !s.goal.has(userId),
      },
    };
  });

  // ── Dashboard ───────────────────────────────────────────────────────
  registerLensAction("mental-health", "wellness-dashboard", (ctx, _a, _params = {}) => {
  try {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = mhAid(ctx);
    const sessions = s.sessions.get(userId) || [];
    const moods = s.moods.get(userId) || [];
    const sleep = s.sleep.get(userId) || [];
    const weekAgo = new Date(Date.now() - 7 * MH_DAY).toISOString().slice(0, 10);
    const recentMood = moods.length ? moods[moods.length - 1].mood : null;
    // One entry per day of the last 30 (oldest first): did you show up, and what was the day's check-in mood.
    // The cairn is drawn from this; a day with no record is simply absent, never a gap to be filled.
    const kindsByDate = new Map();
    const mark = (date, kind) => { if (!date) return; const k = kindsByDate.get(date) || new Set(); k.add(kind); kindsByDate.set(date, k); };
    for (const x of sessions) mark(x.date, "practice");
    for (const x of moods) mark(x.date, "checkin");
    for (const x of sleep) mark(x.date, "sleep");
    for (const x of (s.gratitude.get(userId) || [])) mark(x.date, "gratitude");
    for (const x of (s.breathing.get(userId) || [])) mark(x.date, "breathing");
    const recentDays = [];
    const cur = new Date();
    for (let i = 0; i < SHOWED_UP_WINDOW_DAYS; i++) {
      const date = cur.toISOString().slice(0, 10);
      const ms = moods.filter((m) => m.date === date).map((m) => m.mood);
      recentDays.unshift({ date, showedUp: kindsByDate.has(date), kinds: [...(kindsByDate.get(date) || [])], mood: ms.length ? Math.round((ms.reduce((a, v) => a + v, 0) / ms.length) * 10) / 10 : null });
      cur.setUTCDate(cur.getUTCDate() - 1);
    }
    return {
      ok: true,
      result: {
        recentDays,
        daysShowedUp: daysShowedUp(new Set([
          ...sessions.map((x) => x.date),
          ...moods.map((x) => x.date),
          ...sleep.map((x) => x.date),
          ...(s.gratitude.get(userId) || []).map((x) => x.date),
          ...(s.breathing.get(userId) || []).map((x) => x.date),
        ])),
        sessionsThisWeek: sessions.filter((x) => x.date >= weekAgo).length,
        minutesThisWeek: sessions.filter((x) => x.date >= weekAgo).reduce((a, x) => a + x.durationMin, 0),
        latestMood: recentMood,
        moodEntries: moods.length,
        avgSleepHours: sleep.length
          ? Math.round((sleep.slice(-7).reduce((a, x) => a + x.hoursSlept, 0) / Math.min(7, sleep.length)) * 10) / 10
          : null,
        activeCourses: (s.courses.get(userId) || []).filter((c) => c.completedSessions < c.totalSessions).length,
        gratitudeEntries: (s.gratitude.get(userId) || []).length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Wellness score from the tracked store ─────────────────────────
  // The Analysis view's headline score: the wellnessScore formula fed
  // from the member's own tracked data instead of hand-typed boxes.
  //   sleep    = average hours over the last 7 sleep entries (dashboard basis)
  //   mood     = average check-in (1-5) over the last 14 days, x2 onto 0-10
  //   activity = practice minutes (sessions + breathing) over the last
  //              7 days, averaged per day
  // Social interactions are tracked nowhere in this lens and are never
  // invented: when the caller supplies them the score is the exact
  // four-pillar formula; otherwise it is the three tracked pillars
  // renormalized to 100, and the basis says so. With no tracked data
  // at all there is no score (the pass's zero-input form).
  registerLensAction("mental-health", "wellness-score-tracked", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = mhAid(ctx);
    const moods = s.moods.get(userId) || [];
    const sleep = s.sleep.get(userId) || [];
    const sessions = s.sessions.get(userId) || [];
    const breathing = s.breathing.get(userId) || [];
    const cutoff14 = new Date(Date.now() - 14 * MH_DAY).toISOString().slice(0, 10);
    const weekAgo = new Date(Date.now() - 7 * MH_DAY).toISOString().slice(0, 10);
    const recentMoods = moods.filter((m) => m.date >= cutoff14);
    const sleepHours = sleep.length
      ? Math.round((sleep.slice(-7).reduce((a, x) => a + x.hoursSlept, 0) / Math.min(7, sleep.length)) * 10) / 10
      : null;
    const moodAvg = recentMoods.length
      ? recentMoods.reduce((a, m) => a + m.mood, 0) / recentMoods.length : null;
    const practiceMinWeek = sessions.filter((x) => x.date >= weekAgo).reduce((a, x) => a + x.durationMin, 0)
      + breathing.filter((x) => x.date >= weekAgo).reduce((a, x) => a + x.durationSec, 0) / 60;
    const tracked = {
      sleepHours,
      moodScore: moodAvg == null ? null : Math.round(moodAvg * 2 * 10) / 10,
      exerciseMinutes: (sessions.length || breathing.length) ? Math.round((practiceMinWeek / 7) * 10) / 10 : null,
    };
    const present = Object.values(tracked).filter((v) => v != null).length;
    if (present === 0) {
      return { ok: true, result: { wellnessScore: null, basis: "no-tracked-data", tracked,
        message: "No tracked sleep, mood or practice data yet - log a check-in, a night's sleep or a practice session and your score appears here." } };
    }
    const social = params.socialInteractions == null ? null : Math.max(0, Math.trunc(mhNum(params.socialInteractions)));
    const parts = {
      sleep: tracked.sleepHours == null ? 0 : Math.min(tracked.sleepHours / 8, 1) * 25,
      exercise: tracked.exerciseMinutes == null ? 0 : Math.min(tracked.exerciseMinutes / 30, 1) * 25,
      mood: tracked.moodScore == null ? 0 : (tracked.moodScore / 10) * 25,
    };
    let wellnessScore, basis;
    if (social != null) {
      wellnessScore = Math.min(100, Math.round(parts.sleep + parts.exercise + parts.mood + Math.min(social / 3, 1) * 25));
      basis = "tracked+social";
    } else {
      wellnessScore = Math.min(100, Math.round(((parts.sleep + parts.exercise + parts.mood) / 75) * 100));
      basis = "tracked";
    }
    return { ok: true, result: {
      wellnessScore, basis, tracked, socialInteractions: social,
      breakdown: {
        sleep: tracked.sleepHours == null ? "not tracked" : `${tracked.sleepHours}h avg (last ${Math.min(7, sleep.length)} nights)`,
        exercise: tracked.exerciseMinutes == null ? "not tracked" : `${tracked.exerciseMinutes} practice min/day (last 7 days)`,
        social: social == null ? "not tracked - not counted" : `${social} interactions (supplied)`,
        mood: tracked.moodScore == null ? "not tracked" : `${tracked.moodScore}/10 (avg check-in x2, last 14 days)`,
      },
      areas: wellnessScore < 60 ? [
        tracked.sleepHours != null && tracked.sleepHours < 7 ? "Improve sleep" : null,
        tracked.exerciseMinutes != null && tracked.exerciseMinutes < 20 ? "Increase activity" : null,
        social == null ? "Add social interactions in the manual calculator for the full picture" : (social < 2 ? "Reach out to someone" : null),
      ].filter(Boolean) : ["Keep up the good work"],
      note: "Computed from your own tracked sleep, practice and mood in this lens. Self-reflection only - not a clinical assessment.",
    } };
  });

  // ── [M] Conversational AI check-in companion (Wysa-style) ───────────
  // Supportive, non-clinical chat backed by the conscious brain.
  registerLensAction("mental-health", "companion-history", (ctx, _a, _params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const turns = s.companion.get(mhAid(ctx)) || [];
    return { ok: true, result: { turns: turns.slice(-50), count: turns.length } };
  });

  registerLensAction("mental-health", "companion-reset", (ctx, _a, _params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    s.companion.set(mhAid(ctx), []);
    saveMhState();
    return { ok: true, result: { cleared: true } };
  });

  registerLensAction("mental-health", "companion-chat", async (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const message = mhClean(params.message, 1200);
    if (!message) return { ok: false, error: "message required" };
    const userId = mhAid(ctx);
    const turns = mhListB(s.companion, userId);
    const userTurn = { role: "user", content: message, at: mhNow() };
    turns.push(userTurn);

    const SUPPORT_SYS = [
      "You are a warm, non-judgmental wellbeing companion inside a self-reflection app.",
      "You are NOT a therapist or doctor and you never diagnose or give medical advice.",
      "Reflect feelings, ask gentle open questions, and suggest simple grounding/coping steps.",
      "Keep replies short (2-4 sentences), kind, and concrete.",
      "If the user expresses intent to harm themselves or others, calmly urge them to contact",
      "988 (US Suicide & Crisis Lifeline) or local emergency services right away.",
    ].join(" ");

    // Lightweight risk scan — surfaced to the UI regardless of LLM availability.
    const riskFlag = riskCheck(message).flag;

    let reply = "";
    if (ctx?.llm?.chat) {
      try {
        const hist = turns.slice(-12).map((t) => ({
          role: t.role === "user" ? "user" : "assistant",
          content: String(t.content || ""),
        }));
        const llmRes = await ctx.llm.chat({
          messages: [{ role: "system", content: SUPPORT_SYS }, ...hist],
          temperature: 0.6,
          maxTokens: 220,
          slot: "conscious",
        });
        reply = String(llmRes?.text || llmRes?.content || llmRes?.message?.content || "").trim();
      } catch (_e) { reply = ""; }
    }
    if (!reply) {
      reply = riskFlag
        ? "It sounds like you're carrying something really heavy right now. You don't have to face it alone — please reach out to the 988 Suicide & Crisis Lifeline (call or text 988) or your local emergency number. I'm here with you."
        : "Thank you for sharing that with me. It takes courage to put feelings into words. What feels like the heaviest part of this right now?";
    }
    const botTurn = { role: "companion", content: reply, at: mhNow(), riskFlag };
    turns.push(botTurn);
    if (turns.length > 200) turns.splice(0, turns.length - 200);
    saveMhState();
    return {
      ok: true,
      result: {
        reply, riskFlag,
        turn: botTurn,
        disclaimer: "This companion is for reflection only, not medical advice.",
      },
    };
  });

  // ── [M] Custom mood factors / activity tags (Daylio core) ───────────
  registerLensAction("mental-health", "factor-create", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const err = mhFirstErr(mhStrict(params.name, 40, "Factor name"),
      mhStrict(params.group, 24, "Factor group"), mhStrict(params.icon, 8, "Factor icon"));
    if (err) return { ok: false, error: err };
    const name = typeof params.name === "string" ? params.name.trim() : "";
    if (!name) return { ok: false, error: "factor name required" };
    const userId = mhAid(ctx);
    const list = mhListB(s.factors, userId);
    if (list.some((f) => f.name.toLowerCase() === name.toLowerCase())) {
      return { ok: false, error: "factor already exists" };
    }
    const factor = {
      id: mhId("fac"), name,
      group: typeof params.group === "string" && params.group.trim() ? params.group.trim().toLowerCase() : "activity",
      icon: typeof params.icon === "string" && params.icon.trim() ? params.icon.trim() : null,
      createdAt: mhNow(),
    };
    list.push(factor);
    saveMhState();
    return { ok: true, result: { factor } };
  });

  registerLensAction("mental-health", "factor-list", (ctx, _a, _params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const factors = [...(s.factors.get(mhAid(ctx)) || [])];
    return { ok: true, result: { factors, count: factors.length } };
  });

  registerLensAction("mental-health", "factor-delete", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.factors.get(mhAid(ctx)) || [];
    const i = arr.findIndex((f) => f.id === params.id);
    if (i < 0) return { ok: false, error: "factor not found" };
    arr.splice(i, 1);
    saveMhState();
    return { ok: true, result: { deleted: params.id } };
  });

  // Log a mood entry tagged with user-defined factors.
  registerLensAction("mental-health", "mood-log-tagged", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const err = mhFirstErr(mhStrictNum(params.mood, "Mood", { min: 1, max: 5, integer: true }),
      mhStrictNum(params.energy, "Energy", { min: 0, max: 5, integer: true }),
      mhStrict(params.label, 40, "Label"), mhStrict(params.note, 500, "Note"));
    if (err) return { ok: false, error: err };
    if (typeof params.mood !== "number") return { ok: false, error: "mood must be 1–5" };
    const dateS = mhRecordDay(params.date);
    if (dateS.error) return { ok: false, error: dateS.error };
    const userId = mhAid(ctx);
    const known = new Set((s.factors.get(userId) || []).map((f) => f.id));
    if (params.factors !== undefined && !Array.isArray(params.factors))
      {return { ok: false, error: "Factors must be a list — nothing was changed." };}
    const factors = [];
    for (const x of params.factors || []) {
      if (typeof x !== "string")
        {return { ok: false, error: "Each factor must be one of your factor ids — nothing was changed." };}
      // Pinned contract: unknown ids are dropped, known ids kept.
      if (known.has(x) && !factors.includes(x)) factors.push(x);
    }
    const entry = {
      id: mhId("mood"), mood: params.mood,
      energy: params.energy ?? null,
      label: typeof params.label === "string" && params.label.trim() ? params.label.trim().toLowerCase() : null,
      note: typeof params.note === "string" && params.note.trim() ? params.note.trim() : null,
      factors: factors.slice(0, 25),
      date: dateS.value,
      at: mhNow(),
    };
    mhListB(s.moods, userId).push(entry);
    saveMhState();
    return { ok: true, result: { entry, riskFlag: riskCheck(entry.note).flag } };
  });

  // ── One check-in: faces with words, feelings, factors, a note ───────
  // The single door for "how are you right now". Writes the same mood store
  // every pattern reads. Nothing is pre-selected: a mood must be chosen.
  const CHECKIN_FACES = [
    { value: 1, label: "Awful" }, { value: 2, label: "Bad" }, { value: 3, label: "Okay" },
    { value: 4, label: "Good" }, { value: 5, label: "Great" },
  ];
  const CHECKIN_FEELINGS = ["calm", "anxious", "sad", "angry", "tired", "hopeful", "lonely", "grateful", "stressed", "content", "restless", "overwhelmed"];
  const STARTER_FACTORS = [
    { name: "Sleep", group: "body" }, { name: "Exercise", group: "body" }, { name: "Caffeine", group: "body" },
    { name: "Alcohol", group: "body" }, { name: "Work", group: "life" }, { name: "Social", group: "life" },
    { name: "Family", group: "life" }, { name: "Weather", group: "life" }, { name: "Outdoors", group: "activity" },
    { name: "Screen time", group: "activity" },
  ];

  registerLensAction("mental-health", "checkin-options", (ctx, _a, _params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const mine = [...(s.factors.get(mhAid(ctx)) || [])];
    const have = new Set(mine.map((f) => f.name.toLowerCase()));
    const factors = [
      ...STARTER_FACTORS.filter((f) => !have.has(f.name.toLowerCase())).map((f) => ({ ...f, custom: false })),
      ...mine.map((f) => ({ name: f.name, group: f.group, custom: !STARTER_FACTORS.some((x) => x.name.toLowerCase() === f.name.toLowerCase()) })),
    ];
    return { ok: true, result: { faces: CHECKIN_FACES, feelings: CHECKIN_FEELINGS, factors } };
  });

  registerLensAction("mental-health", "checkin-save", (ctx, _a, params = {}) => {
    try {
      const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
      if (params.mood == null || params.mood === "") return { ok: false, error: "mood_required", message: "Pick how you are first." };
      const err = mhFirstErr(mhStrictNum(params.mood, "Mood", { min: 1, max: 5, integer: true }),
        mhStrict(params.note, 500, "Note"));
      if (err) return { ok: false, error: err };
      const mood = params.mood;
      const dateS = mhRecordDay(params.date);
      if (dateS.error) return { ok: false, error: dateS.error };
      if (params.factors !== undefined && !Array.isArray(params.factors))
        {return { ok: false, error: "Factors must be a list — nothing was changed." };}
      if ((params.factors || []).some((f) => typeof f !== "string" || f.trim().length > 40))
        {return { ok: false, error: "Each factor must be short text — nothing was changed." };}
      if (params.feelings !== undefined && !Array.isArray(params.feelings))
        {return { ok: false, error: "Feelings must be a list — nothing was changed." };}
      const feelings = [];
      for (const raw of params.feelings || []) {
        if (typeof raw !== "string" || !CHECKIN_FEELINGS.includes(raw.trim().toLowerCase()))
          {return { ok: false, error: `Feeling must be one of ${CHECKIN_FEELINGS.join(", ")} — nothing was changed.` };}
        const f = raw.trim().toLowerCase();
        if (!feelings.includes(f)) feelings.push(f);
      }
      const userId = mhAid(ctx);
      const factorList = mhListB(s.factors, userId);
      const factorIds = [];
      for (const raw of (params.factors || []).slice(0, 25)) {
        const name = raw.trim();
        if (!name) continue;
        let f = factorList.find((x) => x.name.toLowerCase() === name.toLowerCase());
        if (!f) {
          const starter = STARTER_FACTORS.find((x) => x.name.toLowerCase() === name.toLowerCase());
          f = { id: mhId("fac"), name: starter ? starter.name : name, group: starter ? starter.group : "activity", icon: null, createdAt: mhNow() };
          factorList.push(f);
        }
        if (!factorIds.includes(f.id)) factorIds.push(f.id);
      }
      const face = CHECKIN_FACES.find((f) => f.value === mood);
      const entry = {
        id: mhId("mood"), mood, label: face.label.toLowerCase(), feelings: feelings.slice(0, 12),
        energy: null, factors: factorIds,
        note: typeof params.note === "string" && params.note.trim() ? params.note.trim() : null,
        date: dateS.value, at: mhNow(),
      };
      mhListB(s.moods, userId).push(entry);
      saveMhState();
      return { ok: true, result: { entry, riskFlag: riskCheck([entry.note, ...feelings]).flag } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  // ── One store per thing (Mind step 10) ────────────────────────
  // Meditation and Wellness used to keep their own mood, session, reminder and
  // CBT lists. mind-migrate copies the caller's old rows into this domain's
  // stores once (each copied row carries `migratedFrom`, so a second run adds
  // nothing). Old stores are only read, never changed or deleted.
  registerLensAction("mental-health", "mind-migrate", (ctx, _a, _params = {}) => {
    try {
      const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const STATE = globalThis._concordSTATE;
      const uid = mhAid(ctx);
      const med = STATE.meditationLens || {};
      const well = STATE.wellnessLens || {};
      const ther = STATE.wellnessTherapy || {};
      const out = { moods: 0, sessions: 0, reminders: 0, worksheets: 0, sleep: 0 };
      const moods = mhListB(s.moods, uid);
      const sessions = mhListB(s.sessions, uid);
      const reminders = mhListB(s.reminders, uid);
      const sheets = mhListB(s.worksheets, uid);
      const nights = mhListB(s.sleep, uid);
      const seen = (list) => new Set(list.map((x) => x.migratedFrom).filter(Boolean));
      const haveMood = seen(moods), haveSes = seen(sessions), haveRem = seen(reminders), haveWs = seen(sheets), haveSleep = seen(nights);
      const lookup = (m) => (m instanceof Map ? m.get(uid) || [] : []);
      for (const m of lookup(med.moods)) {
        const from = `meditation:${m.id}`; if (haveMood.has(from)) continue;
        moods.push({ id: mhId("mood"), mood: m.mood, energy: null, label: null, note: m.note || null, date: mhDay(m.at), at: m.at, migratedFrom: from });
        haveMood.add(from); out.moods++;
      }
      for (const m of lookup(well.moods)) {
        const from = `wellness:${m.id}`; if (haveMood.has(from)) continue;
        moods.push({ id: mhId("mood"), mood: Math.max(1, Math.min(5, (m.moodScore ?? 2) + 1)), energy: null, label: m.mood || null, note: m.note || null, date: mhDay(m.date), at: m.at, migratedFrom: from });
        haveMood.add(from); out.moods++;
      }
      for (const x of lookup(med.sessions)) {
        const from = `meditation:${x.id}`; if (haveSes.has(from)) continue;
        const type = x.category === "breathwork" ? "breathing" : x.category === "sleep_story" ? "sleep" : "meditation";
        sessions.push({ id: mhId("ses"), type, durationMin: Math.max(1, x.durationMin || 0), title: x.title || null, notes: x.journal || null, date: mhDay(x.completedAt), at: x.completedAt, migratedFrom: from });
        haveSes.add(from); out.sessions++;
      }
      for (const x of lookup(ther.sessions)) {
        const from = `wellness:${x.id}`; if (haveSes.has(from)) continue;
        const type = SESSION_TYPES.includes(x.kind) ? x.kind : "meditation";
        sessions.push({ id: mhId("ses"), type, durationMin: Math.max(1, x.durationMin || 0), title: x.title || null, notes: x.note || null, date: mhDay(x.date), at: x.at, migratedFrom: from });
        haveSes.add(from); out.sessions++;
      }
      for (const r of lookup(med.reminders)) {
        const from = `meditation:${r.id}`; if (haveRem.has(from)) continue;
        reminders.push({ id: mhId("rem"), kind: "meditation", time: r.time, enabled: r.enabled !== false, createdAt: r.createdAt || mhNow(), migratedFrom: from });
        haveRem.add(from); out.reminders++;
      }
      for (const r of lookup(ther.thoughtRecords)) {
        const from = `wellness:${r.id}`; if (haveWs.has(from)) continue;
        const tpl = WORKSHEET_TEMPLATES.thought_record;
        const responses = {
          situation: mhClean(r.situation, 1000) || null, emotion: mhClean(r.emotion, 1000) || null,
          automaticThought: mhClean(r.automaticThought, 1000) || null, evidenceFor: mhClean(r.evidenceFor, 1000) || null,
          evidenceAgainst: mhClean(r.evidenceAgainst, 1000) || null, balancedThought: mhClean(r.reframe, 1000) || null,
          outcomeEmotion: r.intensityAfter != null ? String(r.intensityAfter) : null,
        };
        sheets.push({ id: mhId("wks"), templateId: "thought_record", title: tpl.title, modality: tpl.modality, date: mhDay(r.date), at: r.at, responses, answered: Object.values(responses).filter(Boolean).length, totalFields: tpl.fields.length, status: "done", step: 0, migratedFrom: from });
        haveWs.add(from); out.worksheets++;
      }
      // Wellness kept sleep as a plain hours reading, with no quality rating.
      for (const r of lookup(well.metrics)) {
        if (r.type !== "sleep_hours" || !(r.value > 0 && r.value <= 24)) continue;
        const from = `wellness:${r.id}`; if (haveSleep.has(from)) continue;
        nights.push({ id: mhId("slp"), hoursSlept: Math.round(r.value * 10) / 10, quality: null, bedtime: null, wakeTime: null, date: mhDay(r.date), at: r.at, migratedFrom: from });
        haveSleep.add(from); out.sleep++;
      }
      const total = out.moods + out.sessions + out.reminders + out.worksheets + out.sleep;
      if (total > 0) saveMhState();
      return { ok: true, result: { migrated: out, total } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  // mind-export — everything this account has in Mind, as one object (the
  // caller's own rows only). The round-trip test pins that it covers every store.
  registerLensAction("mental-health", "mind-export", (ctx, _a, _params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const uid = mhAid(ctx);
    const data = {};
    for (const k of ["moods", "sessions", "sleep", "gratitude", "factors", "reminders", "worksheets", "journal", "breathing", "screeners", "companion"]) data[k] = [...(s[k].get(uid) || [])];
    data.safetyPlan = s.safetyPlan.get(uid) || null;
    return { ok: true, result: { exportedAt: mhNow(), version: 1, data } };
  });

  // ── Patterns (Mind step 13) ───────────────────────────────────
  // mood-day: everything recorded for one day, in words — the check-ins, the
  // night's sleep and the sits. Powers "tap a day" on the calendar.
  registerLensAction("mental-health", "mood-day", (ctx, _a, params = {}) => {
    try {
      const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const date = mhDay(params.date);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: "date must be YYYY-MM-DD" };
      const uid = mhAid(ctx);
      const names = new Map((s.factors.get(uid) || []).map((f) => [f.id, f.name]));
      const checkins = (s.moods.get(uid) || []).filter((m) => m.date === date).sort((a, b) => a.at.localeCompare(b.at))
        .map((m) => ({ id: m.id, mood: m.mood, label: m.label || null, feelings: m.feelings || [], factors: (m.factors || []).map((id) => names.get(id)).filter(Boolean), note: m.note || null, at: m.at }));
      const sleep = (s.sleep.get(uid) || []).filter((x) => x.date === date).map((x) => ({ id: x.id, hoursSlept: x.hoursSlept, quality: x.quality }));
      const sits = (s.sessions.get(uid) || []).filter((x) => x.date === date).map((x) => ({ id: x.id, type: x.type, durationMin: x.durationMin }));
      return { ok: true, result: { date, checkins, sleep, sits } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  // sleep-vs-mood: compares mood on days after 7+ hours with days after less.
  // Needs the same 10 days as factors; otherwise says so instead of guessing.
  registerLensAction("mental-health", "sleep-vs-mood", (ctx, _a, params = {}) => {
    try {
      const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const minDays = Math.max(2, Math.round(mhNum(params.minDays, 10)));
      const uid = mhAid(ctx);
      const sleepByDay = new Map();
      for (const x of s.sleep.get(uid) || []) sleepByDay.set(x.date, x.hoursSlept);
      const moodByDay = new Map();
      for (const m of s.moods.get(uid) || []) { const a = moodByDay.get(m.date) || []; a.push(m.mood); moodByDay.set(m.date, a); }
      const pairs = [];
      for (const [date, hrs] of sleepByDay) {
        const ms = moodByDay.get(date);
        if (ms && ms.length) pairs.push({ date, hoursSlept: hrs, mood: Math.round((ms.reduce((a, v) => a + v, 0) / ms.length) * 100) / 100 });
      }
      if (pairs.length < minDays) {
        return { ok: true, result: { tooFewDays: true, daysCovered: pairs.length, minDays, message: "Too few days to tell yet." } };
      }
      const avg = (a) => (a.length ? Math.round((a.reduce((x, p) => x + p.mood, 0) / a.length) * 100) / 100 : null);
      const rested = pairs.filter((p) => p.hoursSlept >= 7);
      const short = pairs.filter((p) => p.hoursSlept < 7);
      const delta = rested.length && short.length ? Math.round((avg(rested) - avg(short)) * 100) / 100 : null;
      return { ok: true, result: { tooFewDays: false, daysCovered: pairs.length, restedDays: rested.length, shortDays: short.length, restedMood: avg(rested), shortMood: avg(short), delta, pairs } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  // ── [M] Correlation insights — which factors lift / lower mood ──────
  registerLensAction("mental-health", "factor-correlations", (ctx, _a, params = {}) => {
  try {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = mhAid(ctx);
    const minSamples = Math.max(2, Math.round(mhNum(params.minSamples, 3)));
    // Below this many distinct days a factor "pattern" is noise, so none is shown.
    const minDays = Math.max(1, Math.round(mhNum(params.minDays, 10)));
    const moods = (s.moods.get(userId) || []).filter((m) => Array.isArray(m.factors) && m.factors.length);
    const daysCovered = new Set(moods.map((m) => m.date)).size;
    if (daysCovered < minDays) {
      return { ok: true, result: { hasData: false, tooFewDays: true, daysCovered, minDays, message: "Too few days to tell yet.", baseline: null, correlations: [] } };
    }
    if (moods.length < minSamples) {
      return { ok: true, result: { hasData: false, daysCovered, minDays, baseline: null, correlations: [] } };
    }
    const baseline = moods.reduce((a, m) => a + m.mood, 0) / moods.length;
    const factorMeta = new Map((s.factors.get(userId) || []).map((f) => [f.id, f]));
    const buckets = new Map();
    for (const m of moods) {
      for (const fid of m.factors) {
        if (!buckets.has(fid)) buckets.set(fid, []);
        buckets.get(fid).push(m.mood);
      }
    }
    const correlations = [];
    for (const [fid, scores] of buckets) {
      if (scores.length < minSamples) continue;
      const avg = scores.reduce((a, v) => a + v, 0) / scores.length;
      const delta = Math.round((avg - baseline) * 100) / 100;
      const meta = factorMeta.get(fid);
      correlations.push({
        factorId: fid,
        name: meta ? meta.name : fid,
        group: meta ? meta.group : "activity",
        samples: scores.length,
        avgMood: Math.round(avg * 100) / 100,
        delta,
        effect: delta > 0.25 ? "lifts" : delta < -0.25 ? "lowers" : "neutral",
      });
    }
    correlations.sort((a, b) => b.delta - a.delta);
    return {
      ok: true,
      result: {
        hasData: true,
        daysCovered, minDays,
        baseline: Math.round(baseline * 100) / 100,
        entriesAnalyzed: moods.length,
        correlations,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── [S] Mood calendar / year-in-pixels ─────────────────────────────
  registerLensAction("mental-health", "mood-calendar", (ctx, _a, params = {}) => {
  try {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const year = Math.round(mhNum(params.year, new Date().getUTCFullYear()));
    if (year < 2000 || year > 2200) return { ok: false, error: "year out of range" };
    const moods = (s.moods.get(mhAid(ctx)) || []).filter((m) => m.date.startsWith(String(year)));
    // Average mood per day (a day can have multiple check-ins).
    const byDay = new Map();
    for (const m of moods) {
      if (!byDay.has(m.date)) byDay.set(m.date, []);
      byDay.get(m.date).push(m.mood);
    }
    const days = [];
    for (const [date, scores] of byDay) {
      days.push({ date, mood: Math.round((scores.reduce((a, v) => a + v, 0) / scores.length) * 10) / 10, count: scores.length });
    }
    days.sort((a, b) => a.date.localeCompare(b.date));
    const dist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    for (const d of days) dist[Math.round(d.mood)] = (dist[Math.round(d.mood)] || 0) + 1;
    return {
      ok: true,
      result: {
        year,
        days,
        loggedDays: days.length,
        distribution: dist,
        avgMood: days.length ? Math.round((days.reduce((a, d) => a + d.mood, 0) / days.length) * 100) / 100 : null,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── [S] Reminders for check-ins, breathing, gratitude ──────────────
  const REMINDER_KINDS = ["mood", "breathing", "gratitude", "journal", "meditation"];
  registerLensAction("mental-health", "reminder-set", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = mhAid(ctx);
    const list = mhListB(s.reminders, userId);
    const err = mhFirstErr(mhEnum(params.kind, REMINDER_KINDS, "Reminder kind"),
      mhStrictBool(params.enabled, "Enabled"));
    if (err) return { ok: false, error: err };
    const timeS = mhValidTime(params.time);
    if (timeS.error) return { ok: false, error: timeS.error };
    if (params.time === undefined || params.time === null || params.time === "")
      {return { ok: false, error: "Give a real time (HH:MM, 00:00-23:59) — nothing was changed." };}
    const kind = params.kind || "mood";
    const time = timeS.value;
    if (params.id) {
      const r = list.find((x) => x.id === params.id);
      if (!r) return { ok: false, error: "reminder not found" };
      r.kind = kind; r.time = time;
      if (params.enabled !== undefined) r.enabled = params.enabled;
      r.updatedAt = mhNow();
      saveMhState();
      return { ok: true, result: { reminder: r } };
    }
    const reminder = { id: mhId("rem"), kind, time, enabled: params.enabled ?? true, createdAt: mhNow() };
    list.push(reminder);
    saveMhState();
    return { ok: true, result: { reminder } };
  });

  registerLensAction("mental-health", "reminder-list", (ctx, _a, _params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const reminders = [...(s.reminders.get(mhAid(ctx)) || [])].sort((a, b) => a.time.localeCompare(b.time));
    return { ok: true, result: { reminders, count: reminders.length } };
  });

  registerLensAction("mental-health", "reminder-delete", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.reminders.get(mhAid(ctx)) || [];
    const i = arr.findIndex((r) => r.id === params.id);
    if (i < 0) return { ok: false, error: "reminder not found" };
    arr.splice(i, 1);
    saveMhState();
    return { ok: true, result: { deleted: params.id } };
  });

  // Surface which enabled reminders are still outstanding today.
  registerLensAction("mental-health", "reminder-due", (ctx, _a, _params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = mhAid(ctx);
    const today = mhDay(mhNow());
    const reminders = (s.reminders.get(userId) || []).filter((r) => r.enabled);
    const doneToday = {
      mood: (s.moods.get(userId) || []).some((x) => x.date === today),
      breathing: (s.breathing.get(userId) || []).some((x) => x.date === today),
      gratitude: (s.gratitude.get(userId) || []).some((x) => x.date === today),
      journal: false,
      meditation: (s.sessions.get(userId) || []).some((x) => x.date === today),
    };
    const due = reminders
      .filter((r) => !doneToday[r.kind])
      .map((r) => ({ id: r.id, kind: r.kind, time: r.time }));
    return { ok: true, result: { due, doneToday, total: reminders.length } };
  });

  // ── [M] Guided CBT/DBT worksheets — thought records, reframing ─────
  const WORKSHEET_TEMPLATES = {
    thought_record: {
      title: "Thought Record (CBT)",
      modality: "CBT",
      fields: [
        { key: "situation", label: "Situation — what happened?", type: "text" },
        { key: "emotion", label: "Emotion(s) and intensity (0-100%)", type: "text" },
        { key: "automaticThought", label: "Automatic / hot thought", type: "text" },
        { key: "evidenceFor", label: "Evidence supporting the thought", type: "text" },
        { key: "evidenceAgainst", label: "Evidence against the thought", type: "text" },
        { key: "balancedThought", label: "Balanced / alternative thought", type: "text" },
        { key: "outcomeEmotion", label: "Re-rate emotion intensity (0-100%)", type: "text" },
      ],
    },
    cognitive_reframe: {
      title: "Cognitive Reframing Worksheet (CBT)",
      modality: "CBT",
      fields: [
        { key: "trigger", label: "Triggering event or thought", type: "text" },
        { key: "distortion", label: "Cognitive distortion you notice", type: "text" },
        { key: "reframe", label: "A kinder, more accurate reframe", type: "text" },
        { key: "actionStep", label: "One small action you can take", type: "text" },
      ],
    },
    dbt_check_facts: {
      title: "Check the Facts (DBT)",
      modality: "DBT",
      fields: [
        { key: "emotion", label: "Emotion you want to check", type: "text" },
        { key: "promptingEvent", label: "Prompting event", type: "text" },
        { key: "interpretation", label: "Your interpretation / assumptions", type: "text" },
        { key: "factualAssessment", label: "What the facts actually support", type: "text" },
        { key: "fitsFacts", label: "Does the emotion fit the facts? (yes/partly/no)", type: "text" },
        { key: "skillToUse", label: "DBT skill to use next", type: "text" },
      ],
    },
    dbt_opposite_action: {
      title: "Opposite Action (DBT)",
      modality: "DBT",
      fields: [
        { key: "emotion", label: "Emotion and its urge", type: "text" },
        { key: "urge", label: "What the emotion makes you want to do", type: "text" },
        { key: "justified", label: "Is acting on the urge effective right now?", type: "text" },
        { key: "oppositeAction", label: "The opposite action to take, fully", type: "text" },
        { key: "result", label: "How you felt afterward", type: "text" },
      ],
    },
  };

  // One plain line under each step so nobody has to know the method first.
  const WORKSHEET_HELP = {
    situation: "Just the facts: where, when, who. No opinions yet.",
    emotion: "Name the feeling in a word or two and rate how strong it is, 0 to 100.",
    automaticThought: "The first thought that popped up, in your own words.",
    evidenceFor: "What actually happened that supports this thought?",
    evidenceAgainst: "What happened that does not fit the thought? Think of a friend's view.",
    balancedThought: "A fairer way to say it that fits both sides.",
    outcomeEmotion: "How strong is the feeling now, 0 to 100?",
    trigger: "What set this off: an event, a message, a memory?",
    distortion: "Common ones: all-or-nothing, mind-reading, catastrophising. It is fine to guess.",
    reframe: "Say it the way you would to someone you care about.",
    actionStep: "Something small you can do in the next day.",
    promptingEvent: "What happened right before the feeling?",
    interpretation: "What are you assuming about what it means?",
    factualAssessment: "What would a camera have recorded?",
    fitsFacts: "Yes, partly or no.",
    skillToUse: "For example: opposite action, self-soothe, ask for what you need.",
    urge: "What does the feeling push you to do?",
    justified: "Would acting on it help you right now?",
    oppositeAction: "The reverse of the urge, done fully.",
    result: "How did you feel after?",
  };

  registerLensAction("mental-health", "worksheet-templates", (_ctx, _a, _params = {}) => {
    const templates = Object.entries(WORKSHEET_TEMPLATES).map(([id, t]) => ({
      id, title: t.title, modality: t.modality, fieldCount: t.fields.length,
      fields: t.fields.map((f) => ({ ...f, help: WORKSHEET_HELP[f.key] || "" })),
    }));
    return { ok: true, result: { templates, count: templates.length } };
  });

  // Saves one worksheet. `status: "draft"` keeps what is filled so far and the
  // step the person is on, so a half-done worksheet reopens where it stopped;
  // `status: "done"` (the default) needs at least one answer. Pass `id` to
  // update the same worksheet instead of starting another.
  registerLensAction("mental-health", "worksheet-save", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = mhListB(s.worksheets, mhAid(ctx));
    let ws = params.id ? list.find((w) => w.id === String(params.id)) : null;
    if (params.id && !ws) return { ok: false, error: "worksheet not found" };
    const tplId = String(ws ? ws.templateId : params.templateId || "");
    const tpl = WORKSHEET_TEMPLATES[tplId];
    if (!tpl) return { ok: false, error: "unknown worksheet template" };
    const status = params.status === "draft" ? "draft" : "done";
    const responses = {};
    const input = params.responses && typeof params.responses === "object" ? params.responses : {};
    let answered = 0;
    for (const f of tpl.fields) {
      const v = mhClean(input[f.key], 1000);
      responses[f.key] = v || null;
      if (v) answered += 1;
    }
    if (!answered && !(status === "draft" && ws)) {
      return { ok: false, error: "at least one field must be filled in" };
    }
    const step = Math.max(0, Math.min(tpl.fields.length - 1, Math.round(Number(params.step) || 0)));
    const now = mhNow();
    if (!ws) {
      ws = { id: mhId("wks"), templateId: tplId, title: tpl.title, modality: tpl.modality, date: mhDay(now), at: now };
      list.push(ws);
    }
    Object.assign(ws, { responses, answered, totalFields: tpl.fields.length, status, step, at: now });
    saveMhState();
    return { ok: true, result: { worksheet: ws, riskFlag: riskCheck(Object.values(responses).filter(Boolean)).flag } };
  });

  registerLensAction("mental-health", "worksheet-list", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    let list = [...(s.worksheets.get(mhAid(ctx)) || [])].map((w) => ({ status: "done", step: 0, ...w }));
    if (params.templateId) list = list.filter((w) => w.templateId === String(params.templateId));
    if (params.status) list = list.filter((w) => w.status === String(params.status));
    list.sort((a, b) => b.at.localeCompare(a.at));
    return { ok: true, result: { worksheets: list, count: list.length } };
  });

  registerLensAction("mental-health", "worksheet-delete", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = s.worksheets.get(mhAid(ctx)) || [];
    const i = arr.findIndex((w) => w.id === params.id);
    if (i < 0) return { ok: false, error: "worksheet not found" };
    arr.splice(i, 1);
    saveMhState();
    return { ok: true, result: { deleted: params.id } };
  });

  // ── [M] Safety plan builder — personalized crisis coping plan ───────
  // Modeled on the Stanley-Brown Safety Planning Intervention.
  const SAFETY_SECTIONS = [
    { key: "warningSigns", label: "Warning signs that a crisis may be developing" },
    { key: "copingStrategies", label: "Internal coping strategies I can do on my own" },
    { key: "distractions", label: "People and settings that provide distraction" },
    { key: "supportContacts", label: "People I can ask for help" },
    { key: "professionals", label: "Professionals or agencies I can contact" },
    { key: "environmentSafety", label: "Making my environment safer" },
    { key: "reasonsToLive", label: "Reasons worth living / what matters to me" },
  ];

  registerLensAction("mental-health", "safety-plan-template", (_ctx, _a, _params = {}) => {
    return {
      ok: true,
      result: {
        sections: SAFETY_SECTIONS,
        crisisLine: { name: "988 Suicide & Crisis Lifeline", phone: "988", text: "988" },
        note: "Based on the Stanley-Brown Safety Planning Intervention. Build this when you feel calm, so it is ready when you need it.",
      },
    };
  });

  registerLensAction("mental-health", "safety-plan-save", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const input = params.sections && typeof params.sections === "object" ? params.sections : {};
    const sections = {};
    let filled = 0;
    for (const sec of SAFETY_SECTIONS) {
      const raw = input[sec.key];
      const items = Array.isArray(raw)
        ? raw.map((x) => mhClean(x, 300)).filter(Boolean).slice(0, 12)
        : (mhClean(raw, 300) ? [mhClean(raw, 300)] : []);
      sections[sec.key] = items;
      if (items.length) filled += 1;
    }
    if (!filled) return { ok: false, error: "fill in at least one section" };
    const plan = {
      sections,
      sectionsFilled: filled,
      totalSections: SAFETY_SECTIONS.length,
      updatedAt: mhNow(),
      createdAt: (s.safetyPlan.get(mhAid(ctx)) || {}).createdAt || mhNow(),
    };
    s.safetyPlan.set(mhAid(ctx), plan);
    saveMhState();
    return { ok: true, result: { plan, riskFlag: riskCheck(Object.values(sections).flat()).flag } };
  });

  registerLensAction("mental-health", "safety-plan-get", (ctx, _a, _params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const plan = s.safetyPlan.get(mhAid(ctx)) || null;
    return {
      ok: true,
      result: {
        plan,
        sections: SAFETY_SECTIONS,
        hasPlan: !!plan,
      },
    };
  });

  // ── Screeners: PHQ-9 and GAD-7 (public-domain instruments) ───────────
  // Scores and plain bands only. A screener is a prompt to talk to someone,
  // never a diagnosis. PHQ-9 item 9 above zero always raises riskFlag.
  const SCREENER_OPTIONS = [
    { value: 0, label: "Not at all" }, { value: 1, label: "Several days" },
    { value: 2, label: "More than half the days" }, { value: 3, label: "Nearly every day" },
  ];
  const SCREENERS = {
    phq9: {
      id: "phq9", name: "PHQ-9", about: "Mood over the last two weeks",
      items: [
        "Little interest or pleasure in doing things",
        "Feeling down, depressed, or hopeless",
        "Trouble falling or staying asleep, or sleeping too much",
        "Feeling tired or having little energy",
        "Poor appetite or overeating",
        "Feeling bad about yourself, or that you are a failure or have let yourself or your family down",
        "Trouble concentrating on things, such as reading or watching television",
        "Moving or speaking so slowly that other people could have noticed, or the opposite: being so fidgety or restless that you have been moving around a lot more than usual",
        "Thoughts that you would be better off dead, or of hurting yourself in some way",
      ],
      bands: [[4, "Minimal"], [9, "Mild"], [14, "Moderate"], [19, "Moderately severe"], [27, "Severe"]],
    },
    gad7: {
      id: "gad7", name: "GAD-7", about: "Anxiety over the last two weeks",
      items: [
        "Feeling nervous, anxious, or on edge",
        "Not being able to stop or control worrying",
        "Worrying too much about different things",
        "Trouble relaxing",
        "Being so restless that it is hard to sit still",
        "Becoming easily annoyed or irritable",
        "Feeling afraid, as if something awful might happen",
      ],
      bands: [[4, "Minimal"], [9, "Mild"], [14, "Moderate"], [21, "Severe"]],
    },
  };

  registerLensAction("mental-health", "screener-items", (_ctx, _a, params = {}) => {
    const def = SCREENERS[String(params.id || "")];
    if (!def) return { ok: true, result: { screeners: Object.values(SCREENERS).map((d) => ({ id: d.id, name: d.name, about: d.about })) } };
    return { ok: true, result: { id: def.id, name: def.name, about: def.about, prompt: "Over the last 2 weeks, how often have you been bothered by the following?", items: def.items, options: SCREENER_OPTIONS } };
  });

  registerLensAction("mental-health", "screener-score", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const def = SCREENERS[String(params.id || "")];
    if (!def) return { ok: false, error: "unknown screener" };
    const ans = Array.isArray(params.answers) ? params.answers : [];
    if (ans.length !== def.items.length || ans.some((v) => !Number.isInteger(v) || v < 0 || v > 3)) {
      return { ok: false, error: `Answer all ${def.items.length} questions with a number from 0 to 3.` };
    }
    const score = ans.reduce((a, b) => a + b, 0);
    const band = (def.bands.find(([max]) => score <= max) || def.bands[def.bands.length - 1])[1];
    const riskFlag = def.id === "phq9" && ans[8] > 0;
    const entry = { id: mhId("scr"), screener: def.id, score, band, answers: ans, date: mhDay(mhNow()), at: mhNow() };
    mhListB(s.screeners, mhAid(ctx)).push(entry);
    saveMhState();
    return { ok: true, result: { entry: { id: entry.id, screener: def.id, score, band, date: entry.date, max: def.items.length * 3 }, riskFlag } };
  });

  registerLensAction("mental-health", "screener-history", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const id = params.id ? String(params.id) : null;
    const rows = (s.screeners.get(mhAid(ctx)) || []).filter((e) => !id || e.screener === id)
      .map((e) => ({ id: e.id, screener: e.screener, score: e.score, band: e.band, date: e.date, at: e.at }));
    return { ok: true, result: { entries: rows.slice(-50).reverse() } };
  });

  // ── [S] Export / shareable report for a therapist ──────────────────
  registerLensAction("mental-health", "therapist-report", (ctx, _a, params = {}) => {
  try {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = mhAid(ctx);
    const daysS = mhStrictNum(params.days, "Report days", { min: 1, max: 365, integer: true });
    if (daysS.error) return { ok: false, error: daysS.error };
    const days = Math.max(7, params.days ?? 30);
    const cutoff = new Date(Date.now() - days * MH_DAY).toISOString().slice(0, 10);

    // Only the sections the person ticks go into the report. Journal is never
    // included unless asked for by name.
    const ALL = ["mood", "sleep", "practice", "checkups", "worksheets", "gratitude", "journal"];
    if (params.sections !== undefined
      && (!Array.isArray(params.sections) || params.sections.some((x) => !ALL.includes(x))))
      {return { ok: false, error: `Report sections must be chosen from ${ALL.join(", ")} — nothing was changed.` };}
    const picked = new Set(Array.isArray(params.sections) ? params.sections : ["mood", "sleep", "practice"]);
    const today = mhDay(mhNow());

    const out = {};
    const lines = [`Mind Self-Tracking Report`, `Period: ${cutoff} to ${today} (${days} days)`, ``];
    const summary = { periodDays: days, from: cutoff, to: today, sections: ALL.filter((x) => picked.has(x)) };
    let csv = "";
    let moodLog = [];

    if (picked.has("mood")) {
      moodLog = (s.moods.get(userId) || []).filter((m) => m.date >= cutoff).sort((a, b) => a.date.localeCompare(b.date));
      const avg = moodLog.length ? Math.round((moodLog.reduce((a, m) => a + m.mood, 0) / moodLog.length) * 100) / 100 : null;
      Object.assign(summary, {
        moodEntries: moodLog.length, avgMood: avg,
        lowestMood: moodLog.length ? Math.min(...moodLog.map((m) => m.mood)) : null,
        highestMood: moodLog.length ? Math.max(...moodLog.map((m) => m.mood)) : null,
      });
      const header = "date,mood,energy,label,note";
      const rows = moodLog.map((m) => [m.date, m.mood, m.energy == null ? "" : m.energy, m.label || "", (m.note || "").replace(/"/g, '""')]
        .map((c) => (/[",\n]/.test(String(c)) ? `"${c}"` : String(c))).join(","));
      csv = [header, ...rows].join("\n");
      lines.push(`Mood: ${moodLog.length} check-ins, average ${avg ?? "n/a"}/5 (range ${summary.lowestMood ?? "-"}-${summary.highestMood ?? "-"})`);
      out.moodLog = moodLog;
    }
    if (picked.has("sleep")) {
      const sleep = (s.sleep.get(userId) || []).filter((x) => x.date >= cutoff);
      const avg = sleep.length ? Math.round((sleep.reduce((a, x) => a + x.hoursSlept, 0) / sleep.length) * 100) / 100 : null;
      Object.assign(summary, { sleepNights: sleep.length, avgSleepHours: avg });
      lines.push(`Sleep: ${sleep.length} nights logged, average ${avg ?? "n/a"} hours`);
    }
    if (picked.has("practice")) {
      const sessions = (s.sessions.get(userId) || []).filter((x) => x.date >= cutoff);
      Object.assign(summary, { mindfulnessSessions: sessions.length, mindfulnessMinutes: sessions.reduce((a, x) => a + x.durationMin, 0) });
      lines.push(`Practice: ${sessions.length} sits, ${summary.mindfulnessMinutes} minutes`);
    }
    if (picked.has("checkups")) {
      // Scores and bands only; the answers to each question stay private.
      const c = (s.screeners.get(userId) || []).filter((x) => x.date >= cutoff)
        .map((x) => ({ date: x.date, name: SCREENERS[x.screener]?.name || x.screener, score: x.score, max: (SCREENERS[x.screener]?.items.length || 0) * 3, band: x.band }));
      summary.checkupsTaken = c.length;
      lines.push(`Check-ups: ${c.length} taken`);
      for (const x of c) lines.push(`  ${x.date} ${x.name}: ${x.score}/${x.max} (${x.band})`);
      out.checkups = c;
    }
    if (picked.has("worksheets")) {
      const w = (s.worksheets.get(userId) || []).filter((x) => x.date >= cutoff && x.status !== "draft");
      summary.worksheetsCompleted = w.length;
      lines.push(`Worksheets completed: ${w.length}`);
      out.worksheets = w;
    }
    if (picked.has("gratitude")) {
      const g = (s.gratitude.get(userId) || []).filter((x) => x.date >= cutoff);
      summary.gratitudeEntries = g.length;
      lines.push(`Gratitude entries: ${g.length}`);
    }
    if (picked.has("journal")) {
      const j = mhListB(s.journal, userId).filter((x) => String(x.date || x.createdAt || "").slice(0, 10) >= cutoff);
      summary.journalEntries = j.length;
      lines.push(`Journal entries: ${j.length} (titles only)`);
      out.journalTitles = j.map((x) => ({ date: String(x.date || x.createdAt || "").slice(0, 10), title: x.title || "" }));
    }
    lines.push(``, `Generated from Concord Mind for sharing with a care provider.`, `This is self-reported tracking data, not a clinical assessment.`);

    return { ok: true, result: { summary, csv, text: lines.join("\n"), ...out } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});
  // ── The Weather Inside (Affect room in Mind Patterns, approved
  // maintainer 2026-12-22 12:22 ET) ─────────────────────────────────────
  // Mood map over the one mood store: word (Heavy/Flat/Steady/Bright)
  // + energy 0–10 recorded together, so marker, selection and button
  // agree from one recorded state. Missed days are a labelled gap.
  // Triggers are factor aggregates with counts — "often before"
  // association, never causal. Coping helped-counts only from the
  // person's own tap, deduped per day. Share toggles off by default;
  // summary is aggregate-only, notes never included, nothing sent.
  const WEATHER_WORDS = { Heavy: 2, Flat: 3, Steady: 4, Bright: 5 };
  function weatherStores(s) {
    if (!(s.weatherCoping instanceof Map)) s.weatherCoping = new Map();
    if (!(s.weatherShare instanceof Map)) s.weatherShare = new Map();
    if (!(s.weatherReceipts instanceof Map)) s.weatherReceipts = new Map();
    return s;
  }
  function weatherValidDay(v) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ""));
    if (!m) return null;
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return null;
    return `${m[1]}-${m[2]}-${m[3]}`;
  }
  function weatherEntries(s, uid) {
    return [...(s.moods.get(uid) || [])].sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.at).localeCompare(String(b.at)));
  }
  function weatherMarker(e, isNow) {
    const energy = e.energy10 != null ? Number(e.energy10)
      : e.energy != null ? Number(e.energy) * 2 : null;
    if (energy == null || !Number.isFinite(energy)) return null;
    const word = e.weatherWord || (e.label ? e.label[0].toUpperCase() + e.label.slice(1) : null);
    return {
      id: e.id, date: e.date, at: e.at, word, mood: e.mood,
      energy: Math.max(0, Math.min(10, energy)),
      pleasantPct: Math.round(((Math.max(1, Math.min(5, e.mood)) - 1) / 4) * 100),
      isNow: !!isNow,
    };
  }
  function weatherBoard(ctx, s, uid, today) {
    weatherStores(s);
    const entries = weatherEntries(s, uid);
    const markersAll = entries.map((e, i) => weatherMarker(e, i === entries.length - 1)).filter(Boolean);
    const markers = markersAll.slice(-14);
    const latestEntry = entries.at(-1) || null;
    const latest = latestEntry ? weatherMarker(latestEntry, true) : null;
    // Gaps: days with no check-in inside the last 14 days up to today.
    const have = new Set(entries.map((e) => e.date));
    let missedDays = 0;
    const cursor = new Date(`${today}T00:00:00Z`);
    for (let i = 0; i < 14; i++) {
      const d = new Date(cursor.getTime() - i * 86400000).toISOString().slice(0, 10);
      if (!have.has(d)) missedDays++;
    }
    const factorNames = new Map((s.factors.get(uid) || []).map((f) => [f.id, f.name]));
    const byFactor = new Map();
    for (const e of entries) {
      for (const fid of e.factors || []) {
        const name = factorNames.get(fid);
        if (!name) continue;
        if (!byFactor.has(name)) byFactor.set(name, []);
        byFactor.get(name).push(e);
      }
    }
    const avg = (list) => list.length ? Math.round((list.reduce((n, e) => n + e.mood, 0) / list.length) * 10) / 10 : null;
    const triggers = [...byFactor.entries()].map(([name, withList]) => {
      const without = entries.filter((e) => !withList.includes(e));
      const avgWith = avg(withList), avgWithout = avg(without);
      const smallN = withList.length < 3;
      const wording = smallN
        ? `${name} — in ${withList.length} of ${entries.length} check-ins. Too few check-ins to read a pattern yet; association only, never proof of cause.`
        : `${name} — often before ${avgWith != null && avgWithout != null && avgWith < avgWithout ? "heavier" : "these"} check-ins: in ${withList.length} of ${entries.length} check-ins. Association from your check-ins, never proof of cause.`;
      return { name, count: withList.length, ofCheckins: entries.length, smallN, wording };
    }).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    const coping = [...(s.weatherCoping.get(uid) || [])].map((c) => ({
      id: c.id, title: c.title, note: c.note || "",
      helpedCount: (c.helpedDates || []).length,
      lastHelped: (c.helpedDates || []).at(-1) || null,
      helpedToday: (c.helpedDates || []).includes(today),
    }));
    const share = { weeklyPattern: false, copingList: false, ...(s.weatherShare.get(uid) || {}) };
    return {
      today,
      checkins: entries.length,
      markers,
      latest,
      lastCheckin: latestEntry ? { date: latestEntry.date, at: latestEntry.at, word: latest?.word || latestEntry.label || null } : null,
      unplotted: entries.length - markersAll.length,
      gaps: {
        missedDays, windowDays: 14,
        wording: missedDays
          ? `Gap — no check-in on ${missedDays} of the last 14 days. Nothing broken; the trail just rests there.`
          : "A check-in on every one of the last 14 days. Either way, the day is never judged.",
      },
      triggers,
      coping,
      share,
      words: Object.keys(WEATHER_WORDS),
      note: "Mind is not therapy. Weather passes; a check-in only moves the marker — it never judges the day. Attention to yourself is enough.",
    };
  }

  registerLensAction("mental-health", "weather-board", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const todayS = mhTodayOrErr(params.today);
    if (todayS.error) return { ok: false, error: todayS.error };
    return { ok: true, result: weatherBoard(ctx, s, mhAid(ctx), todayS.value) };
  });

  registerLensAction("mental-health", "weather-checkin", (ctx, _a, params = {}) => {
    try {
      const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const wordS = mhStrict(params.word, 20, "Word");
      const noteS = mhStrict(params.note, 500, "Note");
      const checkErr = mhFirstErr(wordS, noteS);
      if (checkErr) return { ok: false, error: checkErr };
      if (params.factors !== undefined && !Array.isArray(params.factors))
        {return { ok: false, error: "What came before must be a list — nothing was changed." };}
      if (Array.isArray(params.factors) && params.factors.some((f) => typeof f !== "string" || f.trim().length > 40))
        {return { ok: false, error: "Each factor must be short text — nothing was changed." };}
      const word = wordS.value || "";
      if (!(word in WEATHER_WORDS)) return { ok: false, error: "Pick a word first: Heavy, Flat, Steady or Bright." };
      const energyS = mhStrictNum(params.energy, "Energy", { min: 0, max: 10, integer: true });
      if (energyS.error) return { ok: false, error: energyS.error };
      const energy = params.energy;
      if (typeof energy !== "number") return { ok: false, error: "Energy must be a whole number between 0 and 10." };
      const todayS = mhTodayOrErr(params.today);
      if (todayS.error) return { ok: false, error: todayS.error };
      const today = todayS.value;
      const date = params.date ? weatherValidDay(params.date) : today;
      if (!date) return { ok: false, error: "Give a real date (YYYY-MM-DD)." };
      if (date > today) return { ok: false, error: "A check-in cannot be recorded for a future day." };
      const userId = mhAid(ctx);
      const identical = (s.moods.get(userId) || []).find((e) => e.date === date
        && e.weatherWord === word && Number(e.energy10) === Math.round(energy * 10) / 10
        && (e.note || null) === (noteS.value || null));
      if (identical) {
        return { ok: true, result: {
          deduped: true,
          entry: { id: identical.id, date: identical.date, word, energy: identical.energy10 },
          marker: weatherMarker(identical, true),
          note: `Already recorded ${word.toLowerCase()}, energy ${identical.energy10}/10 for ${date} — counted once. The marker is where you left it.`,
        } };
      }
      const factorList = mhListB(s.factors, userId);
      const factorIds = [];
      for (const raw of (Array.isArray(params.factors) ? params.factors : []).slice(0, 25)) {
        const name = mhClean(raw, 40);
        if (!name) continue;
        let f = factorList.find((x) => x.name.toLowerCase() === name.toLowerCase());
        if (!f) {
          const starter = STARTER_FACTORS.find((x) => x.name.toLowerCase() === name.toLowerCase());
          f = { id: mhId("fac"), name: starter ? starter.name : name, group: starter ? starter.group : "activity", icon: null, createdAt: mhNow() };
          factorList.push(f);
        }
        if (!factorIds.includes(f.id)) factorIds.push(f.id);
      }
      const entry = {
        id: mhId("mood"), mood: WEATHER_WORDS[word], label: word.toLowerCase(),
        weatherWord: word, feelings: [],
        energy: Math.round(energy / 2), energy10: Math.round(energy * 10) / 10,
        factors: factorIds, note: mhClean(params.note, 500) || null,
        date, at: mhNow(),
      };
      mhListB(s.moods, userId).push(entry);
      saveMhState();
      return {
        ok: true,
        result: {
          entry: { id: entry.id, date: entry.date, word, energy: entry.energy10 },
          marker: weatherMarker(entry, true),
          riskFlag: riskCheck(entry.note).flag,
          note: `Recorded ${word.toLowerCase()}, energy ${entry.energy10}/10${date === today ? "" : ` for ${date}`}. The marker moved because you recorded it — saved only when you record.`,
        },
      };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
  });

  registerLensAction("mental-health", "weather-coping-add", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    weatherStores(s);
    const titleS = mhStrict(params.title, 120, "Coping title");
    const copeNoteS = mhStrict(params.note, 300, "Coping note");
    const copeErr = mhFirstErr(titleS, copeNoteS);
    if (copeErr) return { ok: false, error: copeErr };
    const title = titleS.value || "";
    if (!title) return { ok: false, error: "Name what has helped, in your own words." };
    const existingCard = (s.weatherCoping.get(mhAid(ctx)) || []).find((c) => c.title.toLowerCase() === title.toLowerCase());
    if (existingCard) {
      return { ok: true, result: { deduped: true,
        card: { id: existingCard.id, title: existingCard.title, note: existingCard.note || "", helpedCount: (existingCard.helpedDates || []).length, lastHelped: (existingCard.helpedDates || []).at(-1) || null },
        note: "Already on your coping list — no duplicate made." } };
    }
    const card = { id: mhId("cope"), title, note: copeNoteS.value || null, helpedDates: [], createdAt: mhNow() };
    mhListB(s.weatherCoping, mhAid(ctx)).push(card);
    saveMhState();
    return { ok: true, result: { card: { id: card.id, title: card.title, note: card.note || "", helpedCount: 0, lastHelped: null }, note: "On your coping list. It counts as helped only when you tap that it helped." } };
  });

  registerLensAction("mental-health", "weather-coping-helped", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    weatherStores(s);
    const dateS = mhRecordDay(params.date, "Helped date");
    if (dateS.error) return { ok: false, error: dateS.error };
    const date = dateS.value;
    const card = (s.weatherCoping.get(mhAid(ctx)) || []).find((c) => c.id === String(params.id || ""));
    if (!card) return { ok: false, error: "coping card not found" };
    if (!Array.isArray(card.helpedDates)) card.helpedDates = [];
    const deduped = card.helpedDates.includes(date);
    if (!deduped) { card.helpedDates.push(date); card.helpedDates.sort(); saveMhState(); }
    return {
      ok: true,
      result: {
        deduped,
        card: { id: card.id, title: card.title, note: card.note || "", helpedCount: card.helpedDates.length, lastHelped: card.helpedDates.at(-1) || null },
        note: deduped ? `Already marked as helped on ${date} — counted once.` : `Marked as helped on ${date}. Your record, your words.`,
      },
    };
  });

  registerLensAction("mental-health", "weather-coping-delete", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    weatherStores(s);
    const list = s.weatherCoping.get(mhAid(ctx)) || [];
    const i = list.findIndex((c) => c.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "coping card not found" };
    list.splice(i, 1);
    saveMhState();
    return { ok: true, result: { deleted: params.id, note: "Coping card removed. Check-ins are untouched." } };
  });

  registerLensAction("mental-health", "weather-share-save", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    weatherStores(s);
    if ((params.weeklyPattern !== undefined && typeof params.weeklyPattern !== "boolean")
      || (params.copingList !== undefined && typeof params.copingList !== "boolean"))
      {return { ok: false, error: "Share sections are on or off — nothing was changed." };}
    const share = { weeklyPattern: params.weeklyPattern === true, copingList: params.copingList === true };
    s.weatherShare.set(mhAid(ctx), share);
    saveMhState();
    return {
      ok: true,
      result: {
        share,
        note: share.weeklyPattern || share.copingList
          ? "Saved. The summary below includes only the sections you turned on, aggregate only — notes are never included, and nothing is sent from here."
          : "Sharing is off. Nothing is shared until you turn a section on.",
      },
    };
  });

  registerLensAction("mental-health", "weather-share-summary", (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const todayS = mhTodayOrErr(params.today);
    if (todayS.error) return { ok: false, error: todayS.error };
    const today = todayS.value;
    const board = weatherBoard(ctx, s, mhAid(ctx), today);
    const lines = [`The Weather Inside — summary to ${today} (self-reported check-ins, not a clinical assessment)`];
    if (!board.share.weeklyPattern && !board.share.copingList) {
      lines.push("Nothing is shared. Turn on a section in Share and this summary will include only that aggregate.");
    }
    if (board.share.weeklyPattern) {
      const entries = weatherEntries(s, mhAid(ctx));
      const words = {};
      for (const e of entries) { const w = e.weatherWord || e.label || "unworded"; words[w] = (words[w] || 0) + 1; }
      lines.push(`Weekly pattern: ${board.checkins} check-in${board.checkins === 1 ? "" : "s"} recorded in total.`);
      lines.push(`Words recorded: ${Object.entries(words).map(([w, n]) => `${w} × ${n}`).join(", ") || "none yet"}.`);
      if (board.triggers.length) {
        lines.push(`Often before (association from check-ins, never proof of cause): ${board.triggers.slice(0, 3).map((t) => `${t.name} in ${t.count} of ${t.ofCheckins}`).join("; ")}.`);
      }
    }
    if (board.share.copingList) {
      lines.push(board.coping.length
        ? `Coping list — what has helped: ${board.coping.map((c) => `${c.title} (helped ${c.helpedCount}×)`).join("; ")}.`
        : "Coping list: nothing recorded yet.");
    }
    lines.push("Notes and feelings text are never included in this summary.");
    return {
      ok: true,
      result: {
        text: lines.join("\n"), share: board.share,
        note: "Aggregate only. Nothing is sent from here — copy or download it and share it yourself, only if you want to.",
      },
    };
  });

  registerLensAction("mental-health", "weather-calendar", async (ctx, _a, params = {}) => {
    const s = getMhState(); if (!s) return { ok: false, error: "STATE unavailable" };
    weatherStores(s);
    const userId = mhAid(ctx);
    const titleS = mhStrict(params.title, 200, "Reminder title");
    if (titleS.error) return { ok: false, error: titleS.error };
    const title = titleS.value || "Weather check-in";
    const date = weatherValidDay(params.date);
    if (!date) return { ok: false, error: "Give a real date (YYYY-MM-DD) for the reminder." };
    const timeS = mhValidTime(params.time);
    if (timeS.error) return { ok: false, error: timeS.error };
    const endParts = timeS.value.split(":").map(Number);
    const endTotal = endParts[0] * 60 + endParts[1] + 30;
    const endTime = `${String(Math.floor(endTotal / 60) % 24).padStart(2, "0")}:${String(endTotal % 60).padStart(2, "0")}`;
    const key = `calendar:${userId}:${title.toLowerCase()}:${date}`;
    const marker = `affect-weather:${title.toLowerCase()}:${date}`;
    if (s.weatherReceipts.has(key)) {
      const existing = s.weatherReceipts.get(key);
      const searchFn = globalThis.__concordLensActions?.get?.("calendar.events-search");
      let verifiedAlive = false;
      if (typeof searchFn === "function") {
        let alive = false; let conclusive = true;
        for (const query of [title, existing.marker || marker]) {
          try {
            const sr = await searchFn({ actor: { userId }, userId }, { id: null, data: {}, meta: {} }, { query, limit: 100 });
            if (!sr || sr.ok === false) { conclusive = false; continue; }
            const events = sr?.result?.events || sr?.events || [];
            const total = sr?.result?.total ?? sr?.total;
            if (events.some((e) => (existing.eventId && e.id === existing.eventId) || String(e.description || "").includes(existing.marker || marker))) { alive = true; verifiedAlive = true; }
            if (typeof total !== "number" || total > events.length) conclusive = false;
          } catch { conclusive = false; }
        }
        if (!alive && conclusive) s.weatherReceipts.delete(key);
      }
      if (s.weatherReceipts.has(key) && verifiedAlive) {
        return { ok: true, result: { confirmed: true, deduped: true, note: "Already in Calendar for that title and date — verified alive, no duplicate made." } };
      }
      if (s.weatherReceipts.has(key)) {
        return { ok: true, result: { confirmed: false, deduped: false, note: "A Calendar receipt exists for that title and date but Calendar search could not verify the reminder is still there — it may have been moved or deleted. No duplicate was made and no reminder is confirmed." } };
      }
    }
    const dispatch = globalThis.__concordLensActions?.get?.("calendar.events-create");
    if (!dispatch) {
      return { ok: true, result: { confirmed: false, recordOnly: true, note: "Calendar dispatch unavailable — record-only here. No reminder was created anywhere else." } };
    }
    let calEventId = null;
    try {
      const res = await dispatch({ actor: { userId }, userId }, { id: null, data: {}, meta: {} }, {
        title, start: `${date}T${timeS.value}:00.000Z`, end: `${date}T${endTime}:00.000Z`, allDay: false,
        description: `A gentle Weather Inside check-in reminder. A missed day is a gap, nothing broken. [${marker}]`,
      });
      if (res?.ok === false) throw new Error(res.error || "calendar refused");
      calEventId = res?.result?.event?.id || res?.event?.id || null;
    } catch {
      return { ok: true, result: { confirmed: false, recordOnly: true, note: "Calendar did not confirm — record-only here. No reminder was created." } };
    }
    s.weatherReceipts.set(key, { eventId: calEventId || null, marker, at: mhNow() });
    saveMhState();
    return { ok: true, result: { confirmed: true, deduped: false, note: `Reminder in Calendar for ${date}. A reminder only — the check-in is recorded when you record it.` } };
  });

  // Generic export: own check-ins + coping exactly once; no
  // streak/score/diagnosis fields; raw state leg excluded.
  registerLensExportProvider("mental-health", (ctx) => {
    const s = getMhState();
    if (!s) return [];
    weatherStores(s);
    const uid = mhAid(ctx);
    const rows = [];
    for (const e of weatherEntries(s, uid)) {
      const m = weatherMarker(e, false);
      rows.push({ id: e.id, type: "weather-checkin", title: `${e.date} ${m?.word || e.label || "check-in"}`,
        content: `${e.date}: ${m?.word || e.label || ""}, energy ${m?.energy ?? "not recorded"}/10${e.note ? ` — ${e.note}` : ""}`,
        data: { date: e.date, word: m?.word || null, energy: m?.energy ?? null, note: e.note || null } });
    }
    for (const c of s.weatherCoping.get(uid) || []) {
      rows.push({ id: c.id, type: "weather-coping", title: c.title,
        content: `${c.title} — helped ${(c.helpedDates || []).length} time(s)`,
        data: { title: c.title, note: c.note || null, helpedDates: c.helpedDates || [] } });
    }
    return rows;
  }, { excludeStateLeg: true });
}
