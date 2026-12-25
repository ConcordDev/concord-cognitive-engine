// server/lib/fitness/floor.js
//
// The Platform: a person's lifting, runs and rides, plan and body weight.
//
// It reads and writes the same workouts, activities, plans and gear as the older
// fitness actions, and body weight stays in the one place Mind keeps it.
//
// Everything a lifter does mid-session carries an id made on their own phone. Sending
// it twice lands once, so a set logged in a basement with no signal is safe to retry.
//
// No calories, no diet, no streaks, no scores for a person.
import crypto from "node:crypto";
import { momentAt } from "../handoff/read.js";
import { exercise, LIST, named, STARTERS } from "./library.js";
import { AIMS, buildPlan, mendPlan, plusDays, weekOf } from "./plan.js";
import { beaten, clean, finished, histories, isDay, keyOf, KINDS, LB, liftRecords, muscleSets, r2, sayWeight, sessionView, setView, suggest, weightTrend, workSets } from "./records.js";
import { bests, cleanTrack, cut, DISTANCES, measure, pack, passes, predict, readGpx, splits, unpack, zonesFor, zoneTime } from "./track.js";

export const bad = (error) => ({ ok: false, error });
const MOVES = { run: "Run", ride: "Ride", walk: "Walk", hike: "Hike", swim: "Swim", row: "Row", ski: "Ski", elliptical: "Elliptical", yoga: "Yoga", workout: "Other" };
const TAPE = { waist: "Waist", hips: "Hips", chest: "Chest", arm: "Upper arm", thigh: "Thigh", calf: "Calf", neck: "Neck" };
const FEELS = { easy: "Easy", good: "Good", hard: "Hard", all: "Everything I had" };
const between = (v, lo, hi) => { if (v === "" || v == null) return null; const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? n : undefined; };
const whole = (v, lo, hi) => { const n = between(v, lo, hi); return n == null ? n : Number.isInteger(n) ? n : undefined; };
const isTime = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ""));
const zoneOk = (tz) => { try { new Intl.DateTimeFormat("en", { timeZone: tz }); return !!tz; } catch { return false; } };
const isId = (v) => /^[A-Za-z0-9_-]{8,48}$/.test(String(v || ""));
export const many = (n, one, more = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`;
const DAY = 86_400_000, MAX_LIFTS = 40, MAX_SETS = 60, KM_MILE = 1.609344;
const STORES = ["workouts", "activities", "gpsTracks", "trainingPlans", "gear", "goals", "routes", "segments", "segmentEfforts", "clubs", "challenges", "recoveryEntries", "hrvSamples", "floorSettings", "routines", "stretches", "measures", "sharedWorkouts", "coachGroups"];

export function settingsOf(s, userId) {
  const was = s.floorSettings.get(userId) || {};
  return { set: !!was.unit, unit: was.unit || "kg", dist: was.dist || "km", bar: was.bar || (was.unit === "lb" ? 45 * LB : 20), plates: was.plates || null, rest: was.rest ?? 120, figure: was.figure || "m", age: was.age || null, maxHr: was.maxHr || null, restHr: was.restHr || null, name: was.name || null };
}
export const listOf = (map, userId) => { if (!map.has(userId)) map.set(userId, []); return map.get(userId); };

/** Reads a routine's lifts, from the list or in the person's own words. */
export function readLifts(raw) {
  if (!Array.isArray(raw) || !raw.length) return bad("Add at least one exercise."); if (raw.length > MAX_LIFTS) return bad(`${MAX_LIFTS} exercises is the most a workout can hold.`);
  const lifts = [];
  for (const l of raw) {
    const x = exercise(l?.ex) || named(l?.name), name = x?.name || clean(l?.name, 80); if (!name) return bad("Every exercise needs a name.");
    const mode = ["load", "body", "time"].includes(l.mode) ? l.mode : x?.mode || "load", top = mode === "time" ? 3600 : 100;
    const sets = whole(l.sets ?? 3, 1, 20), lo = whole(l.lo ?? (mode === "time" ? 30 : 8), 1, top), hi = whole(l.hi ?? l.lo ?? (mode === "time" ? 60 : 12), 1, top), rest = whole(l.rest ?? 120, 0, 900);
    if (!sets) return bad(`${name}: sets go from 1 to 20.`); if (!lo || !hi) return bad(`${name}: ${mode === "time" ? "seconds go from 1 to 3,600" : "reps go from 1 to 100"}.`); if (rest === undefined) return bad(`${name}: rest can be up to 15 minutes.`);
    lifts.push({ ex: x?.id || null, name, mode, sets, lo: Math.min(lo, hi), hi: Math.max(lo, hi), rest: rest ?? 120, pair: l.pair && lifts.length ? true : null, note: clean(l.note, 200) || null });
  }
  return { ok: true, lifts };
}

// Plans saved by the old screens keep their shape: a list of dated sessions.
const kindOf = (x) => x.kind || (x.type === "strength" ? "lift" : x.type === "rest" ? "rest" : "run");
export function planDays(s, userId, today) {
  const done = finished((s.workouts.get(userId) || []).map(sessionView)), acts = s.activities.get(userId) || [], used = new Set(), out = [];
  const all = (s.trainingPlans.get(userId) || []).flatMap((p) => (p.sessions || []).map((x) => ({ p, x }))).filter(({ x }) => isDay(x.date)).sort((a, b) => a.x.date.localeCompare(b.x.date));
  for (const { x } of all) for (const id of [x.doneId, x.completedActivityId]) if (id) used.add(id);
  for (const { p, x } of all) {
    const kind = kindOf(x); let doneId = [x.doneId, x.completedActivityId].find((id) => id && (done.some((d) => d.id === id) || acts.some((a) => a.id === id))) || null;
    if (!doneId && !x.skipped && kind !== "rest" && x.date <= today) { const hit = kind === "lift" ? done.find((d) => d.day === x.date && !used.has(d.id)) : acts.find((a) => a.date === x.date && !used.has(a.id) && (kind !== "run" || ["run", "walk", "hike"].includes(a.type))); if (hit) { doneId = hit.id; used.add(hit.id); } }
    const state = doneId ? "done" : kind === "rest" ? "rest" : x.skipped ? "skipped" : x.date < today ? "missed" : x.date === today ? "today" : "ahead";
    out.push({ id: x.id, planId: p.id, plan: p.name, date: x.date, kind, title: x.title || { lift: "Lift", run: "Run", rest: "Rest", other: "Session" }[kind] || "Session", type: x.type || null, km: x.targetDistanceKm || null, minutes: x.targetDurationMin || null, note: x.notes || null, routineId: x.routineId || null, lifts: x.lifts || null, lo: x.lo || null, hi: x.hi || null, easy: !!x.easy, from: x.from || null, state, doneId, calendar: x.calendarId ? { eventId: x.calendarId } : null });
  }
  return out;
}

export function actView(a, track) {
  const secs = Number(a.durationSec) || 0, km = Number(a.distanceKm) || 0;
  return { id: a.id, kind: MOVES[a.type] ? a.type : "workout", name: a.name || MOVES[a.type] || "Activity", day: isDay(a.date) ? a.date : String(a.createdAt || "").slice(0, 10), start: a.startedAt || null, km: r2(km), secs, pace: km > 0 && secs > 0 ? Math.round(secs / km) : null, climbM: Number(a.elevationGainM) || 0, avgHr: a.avgHr || null, maxHr: a.maxHr || null, effort: a.effort || null, note: a.note || null, gearId: a.gearId || null, track: !!track, photos: (a.photos || []).map((p) => ({ id: p.id, dataUrl: p.dataUrl })), source: a.source || null };
}
/** A track as a line in a square, north up, for drawing. */
export function sketch(points, n = 60) {
  if (!points || points.length < 2) return null; const step = Math.max(1, Math.floor(points.length / n)), p = points.filter((_, i) => i % step === 0 || i === points.length - 1), k = Math.cos((p[0].lat * Math.PI) / 180);
  const xs = p.map((q) => q.lon * k), ys = p.map((q) => -q.lat), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0, size = Math.max(w, h) || 1;
  return p.map((_, i) => [Math.round(((xs[i] - x0 + (size - w) / 2) / size) * 1000) / 1000, Math.round(((ys[i] - y0 + (size - h) / 2) / size) * 1000) / 1000]);
}

export function registerFloor(registerLensAction, { getState, save, uid, body, call }) {
  const who = (ctx) => ctx?.actor?.userId || ctx?.userId || null, stamp = () => new Date().toISOString();
  const done = (result) => { save(); return { ok: true, result }; };
  const store = () => { const s = getState(); if (s) for (const k of STORES) if (!(s[k] instanceof Map)) s[k] = new Map(); return s; };
  const on = (name, f, opts) => registerLensAction("fitness", name, async (ctx, _a, p = {}) => {
    const s = store(); if (!s) return bad("Fitness is not available right now."); const userId = who(ctx); if (!userId && !opts?.guestRead) return bad("Sign in to keep your training.");
    return f({ s, ctx, userId, set: settingsOf(s, userId), today: isDay(p.today) ? p.today : stamp().slice(0, 10) }, p);
  }, opts);
  const rows = (c) => listOf(c.s.workouts, c.userId), views = (c) => rows(c).map(sessionView), live = (c) => rows(c).find((w) => w.live) || null;
  /** A weight as typed, in the person's unit unless the caller names one. Undefined when it can't be a weight. */
  const kilos = (c, v, unit) => { const n = between(v, 0, 2000); return n == null ? n : Math.round((((unit || c.set.unit) === "lb") ? n * LB : n) * 1000) / 1000; };
  const planDay = (c, id) => { for (const p of c.s.trainingPlans.get(c.userId) || []) { const x = (p.sessions || []).find((q) => q.id === id); if (x) return x; } return null; };
  const routineOf = (c, id) => STARTERS.find((r) => r.id === id) || (c.s.routines.get(c.userId) || []).find((r) => r.id === id) || null;

  /** The open session, with last time's numbers and what to try beside each lift. */
  function liveView(c, past) {
    const w = live(c); if (!w) return null; const v = sessionView(w);
    for (const l of v.lifts) { const h = past.get(l.key) || []; l.last = h[0] ? { day: h[0].day, sets: h[0].sets, pain: h[0].pain, note: h[0].note } : null; l.next = suggest(h, l.aim, c.set.unit, l.ex); }
    return v;
  }
  const bodyRows = (c) => body.list(c.ctx, c.userId);
  // The newest are sent first; `show` asks for more of them, or for one old record by its id.
  const shown = (list, n, first, id) => { const l = list.slice(0, Math.min(5000, Math.max(first, Number(n) || 0))), one = id && !l.some((x) => x.id === id) && list.find((x) => x.id === id); return one ? [...l, one] : l; };
  async function board(c, show = {}) {
    const { s, userId, set, today } = c, all = views(c), over = finished(all), past = histories(over), records = liftRecords(over), monday = weekOf(today);
    const acts = listOf(s.activities, userId).map((a) => actView(a, s.gpsTracks.has(a.id))).sort((a, b) => String(b.start || b.day).localeCompare(String(a.start || a.day)));
    const inWeek = (from) => (x) => x.day >= from && x.day < plusDays(from, 7), sum = (l, f) => l.reduce((n, x) => n + f(x), 0);
    const weekSum = (from) => { const l = over.filter(inWeek(from)), a = acts.filter(inWeek(from)); return { from, sessions: l.length, activities: a.length, sets: sum(l, (x) => x.sets), kg: sum(l, (x) => x.kg), km: r2(sum(a, (x) => x.km)), minutes: Math.round(sum(l, (x) => x.minutes || 0) + sum(a, (x) => x.secs) / 60), climbM: sum(a, (x) => x.climbM) }; };
    const weeks = Array.from({ length: 12 }, (_, i) => weekSum(plusDays(monday, -7 * (11 - i)))), days = planDays(s, userId, today).filter((d) => d.date >= plusDays(today, -42)), weigh = await bodyRows(c);
    const missed = days.filter((d) => d.state === "missed" && d.date >= plusDays(today, -21)), zones = zonesFor(set), trend = weightTrend(weigh.filter((r) => r.kind === "weight").map((r) => ({ day: r.day, kg: r.value })));
    const routines = (s.routines.get(userId) || []).map((r) => ({ ...r, last: over.find((x) => x.routineId === r.id)?.day || null }));
    const now = liveView(c, past), next = days.find((d) => d.state === "today") || days.find((d) => d.state === "ahead") || null, seen = new Map(); for (const v of over) for (const l of v.lifts) seen.set(l.key, (seen.get(l.key) || 0) + 1);
    return {
      me: userId, today, settings: set, live: now, sessions: shown(over, show?.sessions, 60, show?.id), sessionCount: over.length, routines, starters: STARTERS, often: [...seen].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([key]) => { const r = records.get(key); return { key, ex: r.ex, name: r.name, mode: r.mode }; }),
      records: { lifts: [...records.values()].sort((a, b) => (b.heavy?.kg || 0) - (a.heavy?.kg || 0) || b.times - a.times), runs: runRecords(c, acts) },
      week: weeks[11], weeks, muscles: muscleSets(over.filter((x) => x.day > plusDays(today, -7) && x.day <= today)),
      activities: shown(acts, show?.activities, 80, show?.id).map((a, i) => ({ ...a, line: a.track && (i < 24 || a.id === show?.id) ? sketch(unpack(s.gpsTracks.get(a.id), a.kind)) : null, photos: a.photos.length })), activityCount: acts.length,
      gear: (s.gear.get(userId) || []).map((g) => ({ id: g.id, name: g.name, kind: g.kind, km: r2(g.distanceKm), until: g.retireAtKm || null, retired: !!g.retired })), routes: (s.routes.get(userId) || []).map((r) => ({ id: r.id, name: r.name, km: r.distanceKm, climbM: r.elevationGainM || 0, kind: r.activityType || "run" })), stretches: stretchTimes(c),
      zones, plan: { days, missed: missed.length, plans: (s.trainingPlans.get(userId) || []).map((p) => ({ id: p.id, name: p.name, days: p.sessions?.length || 0, notes: p.about || [] })), aims: Object.fromEntries(Object.entries(AIMS).map(([k, a]) => [k, a.name])) },
      body: { rows: weigh.slice(-400), trend, measures: (s.measures.get(userId) || []).slice(-200), tape: TAPE }, goals: goalsFor(c, over, acts), next: whatNext({ c, now, next, over, acts, missed, set }), ...people(c),
    };
  }
  let people = () => ({});
  function whatNext({ now, next, over, acts, missed, set }) {
    if (now) return { text: now.sets ? `Carry on with ${now.name}` : `${now.name} is open`, why: now.sets ? `${many(now.sets, "set")} logged so far.` : "Nothing logged yet.", room: "lift", act: null };
    if (next?.state === "today") return { text: next.title, why: `Planned for today${next.km ? `, ${shownKm(next.km, set.dist)}` : next.minutes ? `, ${next.minutes} minutes` : ""}.`, room: next.kind === "lift" ? "lift" : "activities", act: next.kind === "lift" ? { do: "floor-start", input: { planDayId: next.id } } : null };
    if (missed.length) return { text: `${many(missed.length, "planned day")} went by`, why: "Move them along or let them go.", room: "plan", act: null };
    if (!over.length && !acts.length) return { text: "Log your first session", why: "Start empty, or pick one of four ready-made workouts.", room: "lift", act: null };
    return next ? { text: `Next: ${next.title}`, why: new Date(`${next.date}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }), room: "plan", act: null } : { text: "Nothing planned", why: "Start a session, or lay out a few weeks.", room: "plan", act: null };
  }
  const shownKm = (km, dist) => (dist === "mi" ? `${r2(km / KM_MILE)} mi` : `${r2(km)} km`);
  function goalsFor(c, over, acts) {
    const { s, userId, today } = c, from = { week: weekOf(today), month: `${today.slice(0, 7)}-01`, year: `${today.slice(0, 4)}-01-01` }, by = { distance: (a) => a.km, duration: (a) => a.secs / 3600, elevation: (a) => a.climbM, activity_count: () => 1 };
    const count = (metric, a, b, kind) => { if (metric === "sessions") return over.filter((x) => x.day >= a && x.day <= b).length + acts.filter((x) => x.day >= a && x.day <= b).length; return r2(acts.filter((x) => x.day >= a && x.day <= b && (!kind || x.kind === kind)).reduce((n, x) => n + (by[metric]?.(x) || 0), 0)); };
    const own = (s.goals.get(userId) || []).filter((g) => g.metric !== "relative_effort").map((g) => ({ id: g.id, metric: g.metric, target: g.target, period: g.period, kind: g.activityType || null, name: g.label || null, value: count(g.metric, from[g.period], today, g.activityType) }));
    // A challenge joined on the old screens carries on as the person's own target. Nobody is ranked.
    const old = [...s.challenges.values()].filter((h) => h.participants?.includes(userId) && h.endDate >= today).map((h) => ({ id: h.id, metric: h.metric, target: h.target, period: null, until: h.endDate, kind: h.activityType || null, name: h.name, value: count(h.metric, h.startDate, h.endDate, h.activityType) }));
    return [...own, ...old];
  }
  function runRecords(c, acts) {
    const out = new Map(), runs = acts.filter((a) => a.kind === "run"); for (const a of runs) if (a.track) for (const b of (c.s.gpsTracks.get(a.id).bests ||= bests(unpack(c.s.gpsTracks.get(a.id), a.kind)))) if (!out.has(b.name) || b.secs < out.get(b.name).secs) out.set(b.name, { name: b.name, m: b.m, secs: b.secs, day: a.day, activityId: a.id });
    // A run logged by hand counts for a distance when it was that distance, near enough.
    for (const a of runs) if (!a.track && a.secs) for (const [name, m] of DISTANCES) if (a.km * 1000 >= m && a.km * 1000 <= m * 1.03) { const secs = Math.round((a.secs / (a.km * 1000)) * m); if (!out.has(name) || secs < out.get(name).secs) out.set(name, { name, m, secs, day: a.day, activityId: a.id }); }
    const times = DISTANCES.map(([name]) => out.get(name)).filter(Boolean), far = runs.reduce((x, a) => (a.km > (x?.km || 0) ? a : x), null), high = acts.reduce((x, a) => (a.climbM > (x?.climbM || 0) ? a : x), null);
    const from = [...times].reverse().find((t) => t.m >= 1500 && t.day >= plusDays(c.today, -120));
    return { times, longest: far && { km: far.km, day: far.day, activityId: far.id }, climb: high && { climbM: high.climbM, day: high.day, activityId: high.id }, guess: from ? { from: from.name, secs: from.secs, times: DISTANCES.filter(([n, m]) => m >= 5000 && n !== from.name).map(([name, m]) => ({ name, secs: predict(from.m, from.secs, m) })) } : null };
  }
  function stretchTimes(c) {
    const { s, userId } = c, acts = s.activities.get(userId) || [], own = (s.stretches.get(userId) || []).map((x) => {
      const times = []; for (const a of acts) { const t = s.gpsTracks.get(a.id); if (!t || a.type !== x.kind) continue; for (const p of passes(unpack(t, a.type), x)) times.push({ secs: p.secs, day: a.date, activityId: a.id }); }
      return { id: x.id, name: x.name, kind: x.kind, m: x.m, line: sketch(x.line, 40), times: times.sort((a, b) => a.secs - b.secs) };
    });
    // Old segments keep this person's own times. Everyone else's stay out of it.
    const old = [...s.segments.values()].map((g) => ({ g, mine: (s.segmentEfforts.get(g.id) || []).filter((e) => e.userId === userId) })).filter(({ g, mine }) => mine.length || g.ownerUserId === userId).map(({ g, mine }) => ({ id: g.id, name: g.name, kind: g.activityType || "run", m: Math.round(g.distanceKm * 1000), line: null, old: true, times: mine.map((e) => ({ secs: e.timeSeconds, day: e.date, activityId: null })).sort((a, b) => a.secs - b.secs) }));
    return [...own, ...old];
  }

  on("floor-board", async (c, p) => ({ ok: true, result: await board(c, p.show) }));
  on("floor-exercises", () => ({ ok: true, result: { exercises: LIST } }), { guestRead: true });
  on("floor-exercise", (c, p) => {
    const x = exercise(p.ex) || named(p.name), key = keyOf({ ex: x?.id || null, name: p.name || x?.name }); if (!x && !p.name) return bad("Which exercise?");
    const over = c.userId ? finished(views(c)) : [], past = histories(over).get(key) || [];
    if (!x && !past.length) return bad("That exercise isn't in the list, and you haven't logged it."); return { ok: true, result: { exercise: x || { id: null, name: past[0].name, does: [], helps: [], kit: null, kind: null, level: null, mode: past[0].mode, how: [] }, past: past.slice(0, 40), record: liftRecords(over).get(key) || null } };
  }, { guestRead: true });

  on("floor-settings-save", (c, p) => {
    const was = c.s.floorSettings.get(c.userId) || {}, next = { ...was };
    if (p.unit !== undefined) { if (!["kg", "lb"].includes(p.unit)) return bad("Weights are in kg or lb."); if (p.unit !== was.unit) { delete next.plates; delete next.bar; } next.unit = p.unit; }
    if (p.dist !== undefined) { if (!["km", "mi"].includes(p.dist)) return bad("Distances are in km or miles."); next.dist = p.dist; }
    const unit = next.unit || "kg";
    if (p.bar !== undefined) { const n = between(p.bar, 0, unit === "lb" ? 110 : 50); if (n == null) return bad("That's not a bar weight."); next.bar = unit === "lb" ? n * LB : n; }
    if (p.plates !== undefined) { if (p.plates === null) delete next.plates; else { const list = Array.isArray(p.plates) ? p.plates.slice(0, 20) : [], out = []; for (const x of list) { const w = between(x?.w, 0.1, 100), pairs = whole(x?.pairs, 0, 20); if (w == null || pairs == null) return bad("Each plate needs a weight and how many pairs you have."); if (pairs) out.push({ w, pairs }); } if (!out.length) return bad("Keep at least one pair of plates."); next.plates = out.sort((a, b) => b.w - a.w); } }
    if (p.rest !== undefined) { const n = whole(p.rest, 0, 900); if (n == null) return bad("Rest can be up to 15 minutes."); next.rest = n; }
    if (p.figure !== undefined) { if (!["m", "f"].includes(p.figure)) return bad("Choose one of the two figures."); next.figure = p.figure; }
    for (const [k, lo, hi, what] of [["age", 10, 110, "age"], ["maxHr", 100, 240, "highest heart rate"], ["restHr", 25, 120, "resting heart rate"]]) if (p[k] !== undefined) { const n = whole(p[k], lo, hi); if (n === undefined) return bad(`Your ${what} should be a whole number from ${lo} to ${hi}.`); if (n === null) delete next[k]; else next[k] = n; }
    if (next.maxHr && next.restHr && next.restHr >= next.maxHr - 20) return bad("Your resting heart rate should be well below your highest.");
    if (p.name !== undefined) next.name = clean(p.name, 60) || null;
    c.s.floorSettings.set(c.userId, next); return done({ settings: settingsOf(c.s, c.userId), note: "Saved." });
  });

  // ── Lift ─────────────────────────────────────────────────────────────
  const liftFrom = (l, id) => ({ id: id || uid("lift"), ex: l.ex || null, name: l.name, mode: l.mode, rest: l.rest ?? null, pair: l.pair || null, aim: { sets: l.sets, lo: l.lo, hi: l.hi }, ...(l.note ? { hint: l.note } : {}), sets: [] });
  on("floor-start", (c, p) => {
    if (p.id && !isId(p.id)) return bad("That session id isn't one this page made."); const again = p.id && rows(c).find((w) => w.id === p.id); if (again) return { ok: true, result: { session: sessionView(again), again: true, note: "Already started." } };
    const open = live(c); if (open) return bad(`${sessionView(open).name} is still open. Finish it or discard it first.`);
    let name = clean(p.name, 80), lifts = [], routineId = null, planDayId = null;
    if (p.planDayId) {
      const d = planDay(c, p.planDayId); if (!d) return bad("That day isn't in your plan."); if (d.doneId) return bad("That one's already done.");
      const r = d.lifts ? { name: d.title, lifts: d.lifts } : routineOf(c, d.routineId); planDayId = d.id; name ||= d.title; routineId = r?.id || null;
      lifts = (r?.lifts || []).map((l, i) => ({ ...l, ...(d.lo && i < 2 && l.mode === "load" ? { lo: d.lo, hi: d.hi } : {}), sets: d.easy ? Math.max(1, l.sets - 1) : l.sets }));
    } else if (p.routineId) { const r = routineOf(c, p.routineId); if (!r) return bad("That workout was not found."); name ||= r.name; routineId = r.id; lifts = r.lifts; }
    else if (p.repeatId) { const v = views(c).find((x) => x.id === p.repeatId); if (!v) return bad("That session was not found."); name ||= v.name; routineId = v.routineId; lifts = v.lifts.map((l) => { const n = workSets(l), of = n.map((x) => (l.mode === "time" ? x.secs : x.reps)).filter(Boolean); return { ex: l.ex, name: l.name, mode: l.mode, sets: Math.max(1, n.length), lo: l.aim?.lo || Math.min(...of, 100), hi: l.aim?.hi || Math.max(...of, 1), rest: l.rest, pair: l.pair }; }); }
    const at = between(Date.parse(p.at), Date.now() - 2 * DAY, Date.now() + 60_000), hour = isTime(p.clock) ? Number(p.clock.slice(0, 2)) : new Date().getUTCHours();
    const w = { id: p.id || uid("lift"), name: name || `${hour < 12 ? "Morning" : hour < 17 ? "Afternoon" : "Evening"} session`, day: c.today, startedAt: at ? new Date(at).toISOString() : stamp(), endedAt: null, live: true, routineId, planDayId, exercises: lifts.map((l, i) => liftFrom(l, p.id ? `${p.id}_${i}` : null)) };
    rows(c).push(w); return done({ session: sessionView(w), note: `${w.name} is open.` });
  });
  const sessionOf = (c, id) => (id ? rows(c).find((w) => w.id === id) : live(c)) || null;
  /** Old sessions have no ids on their lifts and sets. Give them some before the first change. */
  const steady = (w) => { (w.exercises ||= []).forEach((l, i) => { l.id ||= `${w.id}.${i}`; (l.sets ||= []).forEach((x, j) => { x.id ||= `${w.id}.${i}.${j}`; }); }); return w; };
  const at = (c, p) => { const w = sessionOf(c, p.sessionId); if (!w) return {}; steady(w); return { w, l: p.liftId ? w.exercises.find((x) => x.id === p.liftId) : null }; };
  on("floor-lift-add", (c, p) => {
    const { w } = at(c, p); if (!w) return bad("Start a session first."); if (p.id && !isId(p.id)) return bad("That id isn't one this page made."); if (p.id && w.exercises.some((l) => l.id === p.id)) return { ok: true, result: { session: sessionView(w), again: true } };
    const read = readLifts([p]); if (!read.ok) return read; if (w.exercises.length >= MAX_LIFTS) return bad(`${MAX_LIFTS} exercises is the most a session can hold.`);
    const l = liftFrom(read.lifts[0], p.id); if (p.sets == null) l.aim = null; w.exercises.push(l); return done({ session: sessionView(w), liftId: l.id, note: `${l.name} added.` });
  });
  on("floor-lift-save", (c, p) => {
    const { w, l } = at(c, p); if (!l) return bad("That exercise isn't in this session.");
    if (p.ex || p.name) { const x = exercise(p.ex) || named(p.name); if (l.sets.length) return bad(`${l.name} already has sets. Add the other one instead.`); l.ex = x?.id || null; l.name = x?.name || clean(p.name, 80); l.mode = x?.mode || l.mode; }
    if (p.mode !== undefined) { if (!["load", "body", "time"].includes(p.mode)) return bad("Count it by weight, reps or time."); l.mode = p.mode; }
    if (p.note !== undefined) l.note = clean(p.note, 400) || null; if (p.pain !== undefined) l.pain = !!p.pain;
    if (p.rest !== undefined) { const n = whole(p.rest, 0, 900); if (n == null) return bad("Rest can be up to 15 minutes."); l.rest = n; }
    if (p.to !== undefined) { const from = w.exercises.indexOf(l), to = whole(p.to, 0, w.exercises.length - 1); if (to == null) return bad("There's nowhere to move it."); w.exercises.splice(from, 1); w.exercises.splice(to, 0, l); }
    return done({ session: sessionView(w), note: p.pain ? "Noted. Nothing here will tell you to add weight to it next time." : "Saved." });
  });
  on("floor-lift-delete", (c, p) => { const { w, l } = at(c, p); if (!l) return bad("That exercise isn't in this session."); w.exercises.splice(w.exercises.indexOf(l), 1); return done({ session: sessionView(w), note: `${l.name} taken out.` }); });
  on("floor-set-save", (c, p) => {
    const { w, l } = at(c, p); if (!w) return bad("That session was not found."); if (!l) return bad("That exercise isn't in this session."); if (p.id && !isId(p.id) && !l.sets.some((x) => x.id === p.id)) return bad("That id isn't one this page made.");
    const was = p.id ? l.sets.find((x) => x.id === p.id) : null, mode = l.mode || sessionView(w).lifts.find((x) => x.id === l.id).mode;
    if (!was && l.sets.length >= MAX_SETS) return bad(`${MAX_SETS} sets is the most one exercise can hold.`);
    const kg = p.weight === undefined ? was?.weight ?? 0 : kilos(c, p.weight, p.unit) ?? (p.weight === "" || p.weight === null ? 0 : undefined); if (kg === undefined || kg > 1000) return bad("That weight doesn't look right.");
    const reps = p.reps === undefined ? was?.reps ?? null : whole(p.reps, 0, 1000), secs = p.secs === undefined ? was?.secs ?? null : whole(p.secs, 0, 86_400), rir = p.rir === undefined ? was?.rir ?? null : whole(p.rir, 0, 10), kind = p.kind === undefined ? was?.kind || "work" : p.kind;
    if (mode === "time" ? !secs : !reps) return bad(mode === "time" ? "How many seconds did you hold it?" : "How many reps did you get?"); if (rir === undefined) return bad("Reps left goes from 0 to 10."); if (!KINDS[kind]) return bad("That isn't a kind of set.");
    const next = { id: was?.id || p.id || uid("set"), weight: kg, reps: reps || 0, secs: secs || 0, kind, rir, done: true, at: was?.at || (between(Date.parse(p.at), Date.now() - 2 * DAY, Date.now() + 60_000) ? new Date(p.at).toISOString() : stamp()), note: p.note === undefined ? was?.note || null : clean(p.note, 200) || null };
    // The same set sent twice, after a lost reply. It counts once and says so.
    if (was && p.fresh) return { ok: true, result: { session: sessionView(w), set: setView(was), again: true, record: null, note: "Already counted." } };
    const v = sessionView(w), here = v.lifts.find((x) => x.id === l.id), before = finished(views(c).filter((x) => x.id !== w.id)), sofar = liftRecords([...before, { ...v, live: false, lifts: [{ ...here, sets: here.sets.filter((x) => x.id !== next.id) }] }]).get(here.key);
    if (was) Object.assign(was, next); else l.sets.push(next);
    const record = before.length ? beaten(sofar, here, setView(next), c.set.unit) : null; return done({ session: sessionView(w), set: setView(next), record, note: record?.text || (was ? "Set changed." : "Set logged.") });
  });
  on("floor-set-delete", (c, p) => { const { w } = at(c, p); if (!w) return bad("That session was not found."); for (const l of w.exercises) { const i = l.sets.findIndex((x) => x.id === p.id); if (i >= 0) { l.sets.splice(i, 1); return done({ session: sessionView(w), note: "Set taken back." }); } } return p.fresh ? { ok: true, result: { session: sessionView(w), again: true } } : bad("That set isn't there."); });
  on("floor-finish", (c, p) => {
    const w = sessionOf(c, p.sessionId); if (!w) return bad("There's no session open."); if (!w.live) return { ok: true, result: { session: sessionView(w), again: true, note: "Already finished." } };
    const v = sessionView(w); if (!v.lifts.some((l) => l.sets.length)) return bad("Nothing is logged yet. Log a set, or discard this session."); if (p.effort && !FEELS[p.effort]) return bad("How did it feel: easy, good, hard, or everything you had?");
    const last = v.lifts.flatMap((l) => l.sets.map((x) => x.at)).filter(Boolean).sort().pop(), asked = between(Date.parse(p.at), Date.now() - 2 * DAY, Date.now() + 60_000);
    // Left open overnight, a session ends at its last set.
    const end = asked || (last && Date.now() - Date.parse(last) > 3 * 3_600_000 ? Date.parse(last) : Date.now());
    delete w.live; w.endedAt = new Date(end).toISOString(); w.exercises = w.exercises.filter((l) => l.sets.length); w.effort = p.effort || null; if (p.note !== undefined) w.note = clean(p.note, 1000) || null; if (p.name) w.name = clean(p.name, 80) || w.name;
    if (w.planDayId) { const d = planDay(c, w.planDayId); if (d) d.doneId = w.id; }
    const s = sessionView(w), before = liftRecords(finished(views(c).filter((x) => x.id !== w.id))), marks = finished(views(c)).length > 1 ? s.lifts.flatMap((l) => { const out = new Map(); for (const x of workSets(l)) { const b = beaten(before.get(l.key), l, x, c.set.unit); if (b) out.set(b.kind, b); } return [...(out.has("heavy") ? [out.get("heavy")] : out.values())]; }) : [];
    return done({ session: s, records: marks, note: `${s.name}: ${many(s.sets, "set")}${s.kg ? `, ${sayWeight(s.kg, c.set.unit)} in all` : ""}.` });
  });
  on("floor-session-save", (c, p) => {
    const w = sessionOf(c, p.sessionId); if (!w) return bad("That session was not found."); if (p.name !== undefined) { const n = clean(p.name, 80); if (!n) return bad("Give it a name."); w.name = n; } if (p.note !== undefined) w.note = clean(p.note, 1000) || null; if (p.effort !== undefined) { if (p.effort && !FEELS[p.effort]) return bad("How did it feel?"); w.effort = p.effort || null; }
    if (p.day !== undefined) { if (!isDay(p.day) || p.day > plusDays(c.today, 1)) return bad("Choose a day up to today."); w.day = p.day; } return done({ session: sessionView(w), note: "Saved." });
  });
  on("floor-session-delete", (c, p) => { const w = sessionOf(c, p.sessionId); if (!w) return bad("That session was not found."); rows(c).splice(rows(c).indexOf(w), 1); if (w.planDayId) { const d = planDay(c, w.planDayId); if (d?.doneId === w.id) delete d.doneId; } return done({ note: w.live ? "Session discarded." : `${sessionView(w).name} deleted.` }); });

  // ── Routines ─────────────────────────────────────────────────────────
  on("floor-routine-save", (c, p) => {
    const list = listOf(c.s.routines, c.userId), was = p.id ? list.find((r) => r.id === p.id) : null; if (p.id && !was) return bad(p.id.startsWith?.("starter-") ? "The ready-made ones stay as they are. Save a copy instead." : "That workout was not found."); const name = clean(p.name ?? was?.name, 80); if (!name) return bad("Give the workout a name.");
    let raw = p.lifts ?? was?.lifts; if (p.sessionId) { const v = views(c).find((x) => x.id === p.sessionId); if (!v) return bad("That session was not found."); raw = v.lifts.filter((l) => l.sets.length).map((l) => { const n = workSets(l), of = n.map((x) => (l.mode === "time" ? x.secs : x.reps)).filter(Boolean); return { ex: l.ex, name: l.name, mode: l.mode, sets: Math.max(1, n.length), lo: l.aim?.lo || Math.min(...of, 3600), hi: l.aim?.hi || Math.max(...of, 1), rest: l.rest ?? c.set.rest, pair: l.pair }; }); }
    const read = readLifts(raw); if (!read.ok) return read; if (!was && list.length >= 200) return bad("200 workouts is the most you can keep.");
    const r = was || { id: uid("rout"), createdAt: stamp() }; Object.assign(r, { name, about: clean(p.about ?? was?.about, 300) || null, lifts: read.lifts, updatedAt: stamp() }); if (!was) list.push(r);
    return done({ routine: r, note: was ? "Saved." : `${name} is in your workouts.` });
  });
  on("floor-routine-delete", (c, p) => { const list = listOf(c.s.routines, c.userId), i = list.findIndex((r) => r.id === p.id); if (i < 0) return bad("That workout was not found."); const [r] = list.splice(i, 1); for (const [k, x] of c.s.sharedWorkouts) if (x.userId === c.userId && x.routineId === r.id) c.s.sharedWorkouts.delete(k); return done({ note: `${r.name} deleted. Sessions you did with it stay.` }); });

  // ── Activities ───────────────────────────────────────────────────────
  const act = (c, id) => (c.s.activities.get(c.userId) || []).find((a) => a.id === id);
  const wear = (c, gearId, km) => { const g = gearId && (c.s.gear.get(c.userId) || []).find((x) => x.id === gearId); if (g) g.distanceKm = Math.max(0, r2((Number(g.distanceKm) || 0) + km)); };
  on("floor-activity-save", (c, p) => {
    const list = listOf(c.s.activities, c.userId), was = p.id ? act(c, p.id) : null; if (p.id && !was) return bad("That activity was not found."); const kind = p.kind ?? was?.type; if (!MOVES[kind]) return bad("What kind of activity was it?");
    let track = null, got = {}, name = clean(p.name ?? was?.name, 120), start = null, dropped = 0;
    if (!was && (p.points || p.gpx)) {
      const file = p.gpx ? readGpx(p.gpx) : { points: p.points }, first = file.points?.find?.((x) => x?.t != null)?.t; name ||= file.name || "";
      const t = cleanTrack(file.points, kind); dropped = t.dropped; if (t.points.length < 2 || t.points[t.points.length - 1].d < 20) return bad("There's no route in that. It needs at least two places a few steps apart."); // A watch's own distance (a wheel, a footpod, more fixes than its file keeps) wins when it's close to what the route adds up to.
      const own = Number(p.deviceKm) * 1000, end = t.points[t.points.length - 1].d; if (own / end > 0.9 && own / end < 1.1) for (const x of t.points) x.d *= own / end;
      got = measure(t.points); track = t.points;
      const when = typeof first === "string" ? Date.parse(first) : typeof first === "number" && first > 1e11 ? first : Date.parse(p.start); if (Number.isFinite(when)) start = new Date(when).toISOString();
    } else if (p.start !== undefined && Number.isFinite(Date.parse(p.start))) start = new Date(p.start).toISOString();
    const dist = p.distance === undefined ? undefined : between(p.distance, 0, 2000), km = dist === undefined ? (p.distance === undefined ? got.km ?? was?.distanceKm ?? 0 : undefined) : dist === null ? got.km ?? 0 : (p.dist || c.set.dist) === "mi" ? dist * KM_MILE : dist; if (km === undefined) return bad("That distance doesn't look right.");
    const secs = p.secs === undefined || p.secs === null || p.secs === "" ? got.secs ?? was?.durationSec : whole(p.secs, 1, 30 * 86_400); if (!secs) return bad(track ? "That file has no times in it. How long did it take?" : "How long did it take?"); if (km > 0 && km / (secs / 3600) > 130) return bad("That's faster than a person goes. Check the distance and the time.");
    const day = p.day ?? was?.date ?? (isDay(p.fileDay) ? p.fileDay : start ? start.slice(0, 10) : c.today); if (!isDay(day) || day > plusDays(c.today, 1)) return bad("Choose a day up to today.");
    const hr = (k, v) => (p[k] === undefined || p[k] === null || p[k] === "" ? v ?? null : whole(p[k], 25, 250)), avgHr = hr("avgHr", got.avgHr ?? was?.avgHr), maxHr = hr("maxHr", got.maxHr ?? was?.maxHr); if (avgHr === undefined || maxHr === undefined) return bad("Heart rates go from 25 to 250.");
    const climb = p.climbM === undefined || p.climbM === "" || p.climbM === null ? got.climbM ?? was?.elevationGainM ?? 0 : between(p.climbM, 0, 20_000); if (climb === undefined) return bad("That climb doesn't look right."); if (p.effort && !FEELS[p.effort]) return bad("How did it feel?");
    if (p.gearId && !(c.s.gear.get(c.userId) || []).some((g) => g.id === p.gearId)) return bad("That gear was not found.");
    if (!was && start) { const twin = list.find((a) => a.startedAt && Math.abs(Date.parse(a.startedAt) - Date.parse(start)) < 90_000 && Math.abs((a.distanceKm || 0) - km) < 0.2); if (twin) return bad(`You already have this one: ${twin.name}, ${twin.date}.`); }
    const a = was || { id: uid("act"), kudos: [], comments: [], photos: [], source: track ? (p.recorded ? "gps_recording" : p.gpx ? "gpx_import" : "file_import") : "manual", createdAt: stamp() }; if (was) wear(c, was.gearId, -(was.distanceKm || 0));
    Object.assign(a, { type: kind, name: name || MOVES[kind], distanceKm: Math.round(km * 1000) / 1000, durationSec: Math.round(secs), elevationGainM: Math.round(climb), avgHr: avgHr || 0, maxHr: maxHr || 0, date: day, startedAt: start || was?.startedAt || null, gearId: p.gearId === undefined ? was?.gearId || null : p.gearId || null, effort: p.effort === undefined ? was?.effort || null : p.effort || null, note: p.note === undefined ? was?.note || null : clean(p.note, 1000) || null });
    a.paceSecPerKm = a.distanceKm > 0 ? Math.round(a.durationSec / a.distanceKm) : null; a.speedKmh = a.distanceKm > 0 ? r2(a.distanceKm / (a.durationSec / 3600)) : null; if (!was) list.push(a); wear(c, a.gearId, a.distanceKm);
    const before = !was && kind === "run" ? new Map(runRecords(c, list.filter((x) => x !== a).map((x) => actView(x, c.s.gpsTracks.has(x.id)))).times.map((t) => [t.name, t])) : null;
    if (track) { a.hasGps = true; c.s.gpsTracks.set(a.id, { activityId: a.id, points: pack(track), bests: bests(track), createdAt: stamp() }); }
    const marks = before ? runRecords(c, [actView(a, !!track)]).times.filter((t) => before.has(t.name) && t.secs < before.get(t.name).secs).map((t) => ({ kind: "run", text: `Fastest ${t.name}: ${sayTime(t.secs)}` })) : [];
    return done({ activity: actView(a, !!track), records: marks, note: `${a.name} ${was ? "saved" : "added"}.${dropped > 3 ? ` ${many(dropped, "point")} where the signal jumped were left out.` : ""}` });
  });
  const sayTime = (n) => { const h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), x = String(Math.round(n % 60)).padStart(2, "0"); return h ? `${h}:${String(m).padStart(2, "0")}:${x}` : `${m}:${x}`; };
  on("floor-activity", (c, p) => {
    const a = act(c, p.id); if (!a) return bad("That activity was not found."); const t = c.s.gpsTracks.get(a.id), pts = t ? unpack(t, a.type) : null, unit = c.set.dist === "mi" ? 1000 * KM_MILE : 1000, zones = zonesFor(c.set);
    const every = pts ? Math.max(1, Math.ceil(pts.length / 240)) : 1;
    return { ok: true, result: { activity: actView(a, !!t), line: pts ? sketch(pts, 400) : null, profile: pts && pts.some((x) => x.ele !== null) ? pts.filter((x, i) => x.ele !== null && i % every === 0).map((x) => [Math.round(x.d), Math.round(x.ele)]) : null, splits: pts ? splits(pts, unit) : [], bests: pts && a.type === "run" ? bests(pts) : [], zones: pts && zones ? zoneTime(pts, zones.zones) : null, zoneHow: zones?.how || null, hasHr: !!pts?.some((x) => x.hr !== null), points: p.points ? pts : undefined } };
  });
  on("floor-activity-delete", (c, p) => { const a = act(c, p.id); if (!a) return bad("That activity was not found."); wear(c, a.gearId, -(a.distanceKm || 0)); const l = c.s.activities.get(c.userId); l.splice(l.indexOf(a), 1); c.s.gpsTracks.delete(a.id); return done({ note: `${a.name} deleted.` }); });
  on("floor-gear-save", (c, p) => {
    const list = listOf(c.s.gear, c.userId), g = p.id ? list.find((x) => x.id === p.id) : { id: uid("gear"), createdAt: stamp(), distanceKm: 0, retired: false }; if (!g) return bad("That gear was not found."); const name = clean(p.name ?? g.name, 80), k = c.set.dist === "mi" ? KM_MILE : 1; if (!name) return bad("What is it called?");
    const used = p.used === undefined ? undefined : between(p.used, 0, 1e6), until = p.until === undefined ? undefined : between(p.until, 1, 1e6); if ((p.used !== undefined && used == null) || (p.until !== undefined && p.until !== "" && p.until !== null && until == null)) return bad("That distance doesn't look right.");
    const kind = ["shoes", "bike", "other"].includes(p.kind) ? p.kind : g.kind || "shoes"; Object.assign(g, { name, kind, retired: p.retired === undefined ? !!g.retired : !!p.retired, distanceKm: used == null ? g.distanceKm : r2(used * k), retireAtKm: until ? r2(until * k) : p.until !== undefined ? null : g.retireAtKm ?? null }); if (!p.id) list.push(g); return done({ note: p.retired ? `${name} is put away.` : `${name} saved.` });
  });
  on("floor-gear-delete", (c, p) => { const list = listOf(c.s.gear, c.userId), i = list.findIndex((g) => g.id === p.id); if (i < 0) return bad("That gear was not found."); const [g] = list.splice(i, 1); for (const a of c.s.activities.get(c.userId) || []) if (a.gearId === g.id) a.gearId = null; return done({ note: `${g.name} deleted. Your activities stay.` }); });
  on("floor-stretch-save", (c, p) => {
    const a = act(c, p.activityId), t = a && c.s.gpsTracks.get(a.id); if (!t) return bad("Choose an activity with a route."); const name = clean(p.name, 80); if (!name) return bad("Name this stretch."); const k = c.set.dist === "mi" ? 1000 * KM_MILE : 1000, from = between(p.from, 0, 2000), to = between(p.to, 0, 2000); if (from == null || to == null || (to - from) * k < 100) return bad("A stretch is at least 100 metres. Check where it starts and ends.");
    const part = cut(unpack(t, a.type), from * k, to * k); if (!part || part.m < 80) return bad("The route doesn't cover that far."); const x = { id: uid("stretch"), name, kind: a.type, ...part, createdAt: stamp() }; listOf(c.s.stretches, c.userId).push(x); const got = stretchTimes(c).find((q) => q.id === x.id);
    return done({ stretch: got, note: got.times.length > 1 ? `${name}: found ${many(got.times.length, "time")} you've already covered it.` : `${name} saved. Every new route that covers it gets timed.` });
  });
  on("floor-stretch-delete", (c, p) => { const l = listOf(c.s.stretches, c.userId), i = l.findIndex((x) => x.id === p.id); if (i >= 0) { const [x] = l.splice(i, 1); return done({ note: `${x.name} deleted.` }); } const g = c.s.segments.get(p.id); if (g?.ownerUserId !== c.userId) return bad("That stretch was not found."); c.s.segments.delete(p.id); c.s.segmentEfforts.delete(p.id); return done({ note: `${g.name} deleted.` }); });

  // ── Plan ─────────────────────────────────────────────────────────────
  const planShape = (x) => ({ id: uid("psess"), date: x.date, type: x.type || (x.kind === "lift" ? "strength" : x.kind === "rest" ? "rest" : "easy"), kind: x.kind, title: x.title, targetDistanceKm: x.km || 0, targetDurationMin: x.minutes || 0, notes: x.note || null, status: "planned", ...(x.routineId ? { routineId: x.routineId } : {}), ...(x.lo ? { lo: x.lo, hi: x.hi } : {}), ...(x.easy ? { easy: true } : {}), ...(x.lifts ? { lifts: x.lifts } : {}), ...(x.from ? { from: x.from } : {}) });
  const ownPlan = (c) => { const l = listOf(c.s.trainingPlans, c.userId); let p = l.find((x) => x.own); if (!p) l.push(p = { id: uid("plan"), name: "My own days", own: true, sessions: [], createdAt: stamp() }); return p; };
  /** A day already on the calendar moves there too, keeping its hour. */
  async function moveDay(c, d, date) {
    const by = Date.parse(date) - Date.parse(d.date); d.date = date; if (!by || !d.calendarId || !d.calendarAt) return; const at = { start: new Date(Date.parse(d.calendarAt.start) + by).toISOString(), end: new Date(Date.parse(d.calendarAt.end) + by).toISOString() };
    const r = await call("calendar", "events-update", c.ctx, { id: d.calendarId, ...at }); if (r?.ok) d.calendarAt = at; else { delete d.calendarId; delete d.calendarAt; }
  }
  /** Used by the coach's side too: puts one day in somebody's plan. */
  const putDay = (c, x) => { const row = planShape(x); ownPlan(c).sessions.push(row); return row; };
  on("floor-plan-day-save", async (c, p) => {
    const was = p.id ? planDay(c, p.id) : null; if (p.id && !was) return bad("That day isn't in your plan."); const date = p.date ?? was?.date; if (!isDay(date)) return bad("Which day?"); if (was && Object.keys(p).every((k) => ["id", "date", "today", "tz"].includes(k))) { await moveDay(c, was, date); delete was.skipped; return done({ planDayId: was.id, note: "Moved." }); }
    const kind = p.kind ?? (was ? kindOf(was) : null); if (!["lift", "run", "other", "rest"].includes(kind)) return bad("Is it a lift, a run, something else, or a rest?"); const r = p.routineId ? routineOf(c, p.routineId) : null; if (p.routineId && !r) return bad("That workout was not found.");
    const title = clean(p.title ?? (r?.name || was?.title), 120) || { lift: "Lift", run: "Run", other: "Session", rest: "Rest" }[kind], dist = p.distance === undefined ? undefined : between(p.distance, 0, 2000), minutes = p.minutes === undefined ? was?.targetDurationMin : between(p.minutes, 0, 1440); if ((p.distance && dist == null) || minutes === undefined && p.minutes) return bad("That target doesn't look right.");
    const km = p.distance === undefined ? was?.targetDistanceKm || 0 : r2((dist || 0) * (c.set.dist === "mi" ? KM_MILE : 1)), next = { date, kind, title, km, minutes: minutes || 0, note: p.note === undefined ? was?.notes : clean(p.note, 300) || null, routineId: p.routineId === undefined ? was?.routineId : p.routineId || null };
    let id = was?.id; if (was) { await moveDay(c, was, date); Object.assign(was, planShape(next), { id }); } else { const row = putDay(c, next); id = row.id; if (/^[a-z]+\.[a-z]+:\S{1,80}$/.test(String(p.source || ""))) row.source = p.source; } return done({ planDayId: id, note: was ? "Saved." : `${title} is in your plan.` });
  });
  on("floor-plan-day-delete", async (c, p) => { for (const l of c.s.trainingPlans.get(c.userId) || []) { const i = (l.sessions || []).findIndex((x) => x.id === p.id); if (i >= 0) { const [x] = l.sessions.splice(i, 1); if (x.calendarId) await call("calendar", "events-delete", c.ctx, { id: x.calendarId }); return done({ note: `${x.title || "That day"} taken out of your plan.` }); } } return bad("That day isn't in your plan."); });
  on("floor-plan-build", (c, p) => {
    const a = AIMS[p.aim]; if (!a) return bad("What are you training for?"); const days = [...new Set((Array.isArray(p.days) ? p.days : []).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6); if (days.length < 2) return bad("Choose at least two days a week."); if (days.length > 6) return bad("Leave at least one day a week to rest.");
    const [lo, hi] = a.weeks || [4, 16], weeks = whole(p.weeks ?? 8, lo, hi); if (!weeks) return bad(`${a.name} takes ${lo} to ${hi} weeks here.`); const start = p.start || c.today; if (!isDay(start) || start < c.today) return bad("Start today or later.");
    const longest = between(p.longest ?? 3, 1, 100); if (longest == null) return bad("How far is the longest you've run lately?"); const picked = (Array.isArray(p.routineIds) ? p.routineIds : []).map((id) => routineOf(c, id)); if (picked.some((r) => !r)) return bad("One of those workouts was not found.");
    const routines = picked.length ? picked : days.length >= 4 ? [STARTERS[1], STARTERS[2]] : [STARTERS[0]], plan = buildPlan({ aim: p.aim, days, weeks, start, longest: c.set.dist === "mi" ? longest * KM_MILE : longest, routines });
    if (p.look) return { ok: true, result: { plan } }; const list = listOf(c.s.trainingPlans, c.userId); if (list.length >= 40) return bad("40 plans is the most you can keep. Delete an old one first."); const row = { id: uid("plan"), name: clean(p.name, 80) || plan.name, about: plan.notes, sessions: plan.days.map(planShape), createdAt: stamp() }; list.push(row); return done({ planId: row.id, note: `${row.name}: ${many(row.sessions.length, "day")} in your plan.` });
  });
  on("floor-plan-mend", async (c, p) => {
    if (!["skip", "shift", "week"].includes(p.how)) return bad("Move them or let them go?"); const days = planDays(c.s, c.userId, c.today).filter((d) => d.date >= plusDays(c.today, -21)), m = mendPlan(days, c.today, p.how); if (!m) return bad("Nothing in your plan was missed.");
    const undo = m.moves.map((x) => ({ id: x.id, date: planDay(c, x.id).date })); for (const x of m.moves) await moveDay(c, planDay(c, x.id), x.date); for (const id of m.skip) planDay(c, id).skipped = true; return done({ note: m.why, undo: { moves: undo, skip: m.skip } });
  });
  on("floor-plan-unmend", async (c, p) => { let n = 0; for (const x of Array.isArray(p.moves) ? p.moves.slice(0, 500) : []) { const d = planDay(c, x?.id); if (d && isDay(x.date)) { await moveDay(c, d, x.date); n++; } } for (const id of Array.isArray(p.skip) ? p.skip.slice(0, 500) : []) { const d = planDay(c, id); if (d) { delete d.skipped; n++; } } return n ? done({ note: "Put back how it was." }) : bad("There's nothing to put back."); });
  on("floor-plan-delete", (c, p) => { const l = listOf(c.s.trainingPlans, c.userId), i = l.findIndex((x) => x.id === p.id); if (i < 0) return bad("That plan was not found."); const [x] = l.splice(i, 1); return done({ note: `${x.name} deleted. What you trained stays.` }); });
  on("floor-plan-calendar", async (c, p) => {
    const d = planDay(c, p.id); if (!d) return bad("That day isn't in your plan.");
    if (p.remove) { if (!d.calendarId) return bad("That isn't on your calendar."); await call("calendar", "events-delete", c.ctx, { id: d.calendarId }); delete d.calendarId; delete d.calendarAt; return done({ note: "Off your calendar. It's still in your plan." }); }
    if (d.calendarId) return bad("It's already on your calendar."); if (p.time && !isTime(p.time)) return bad("What time?"); const mins = d.targetDurationMin || (kindOf(d) === "lift" ? 60 : d.targetDistanceKm ? Math.round(d.targetDistanceKm * 7) : 45);
    const start = p.time ? momentAt(d.date, p.time, zoneOk(p.tz) ? p.tz : "UTC") : null;
    const at = start !== null ? { start: new Date(start).toISOString(), end: new Date(start + mins * 60_000).toISOString() } : { start: `${d.date}T00:00:00.000Z`, end: `${plusDays(d.date, 1)}T00:00:00.000Z` }, r = await call("calendar", "events-create", c.ctx, { title: d.title || "Training", ...at, ...(start === null ? { allDay: true } : {}), description: d.notes || "" });
    const id = r?.result?.event?.id; if (!r?.ok || !id) return bad(r?.error || "The calendar didn't take it."); d.calendarId = id; d.calendarAt = at; return done({ eventId: id, note: `${d.title || "Training"} is on your calendar.` });
  });
  on("floor-goal-save", (c, p) => { if (!["sessions", "distance", "duration", "elevation"].includes(p.metric)) return bad("Count sessions, distance, hours or climb."); if (!["week", "month", "year"].includes(p.period)) return bad("Each week, month or year?"); const n = between(p.target, 0.1, 1e6); if (!n) return bad("What are you aiming for?"); listOf(c.s.goals, c.userId).push({ id: uid("goal"), metric: p.metric, target: p.metric === "distance" && c.set.dist === "mi" ? n * KM_MILE : n, period: p.period, activityType: MOVES[p.kind] ? p.kind : null, label: null, createdAt: stamp() }); return done({ note: "Target set." }); });
  on("floor-goal-delete", (c, p) => { const l = listOf(c.s.goals, c.userId), i = l.findIndex((g) => g.id === p.id); if (i >= 0) { l.splice(i, 1); return done({ note: "Target removed." }); } const h = c.s.challenges.get(p.id); if (!h?.participants?.includes(c.userId)) return bad("That target was not found."); h.participants = h.participants.filter((x) => x !== c.userId); return done({ note: "Target removed." }); });

  // ── Body ─────────────────────────────────────────────────────────────
  on("floor-body-save", async (c, p) => {
    const day = p.day || c.today; if (!isDay(day) || day > plusDays(c.today, 1)) return bad("Choose a day up to today."); const add = [], tape = [];
    if (p.weight != null && p.weight !== "") { const kg = kilos(c, p.weight, p.unit); if (!kg || kg < 20 || kg > 450) return bad("That body weight doesn't look right."); add.push(["weight", r2(kg)]); }
    for (const [k, lo, hi, what] of [["sleep", 0.5, 24, "Sleep is up to 24 hours."], ["restHr", 25, 200, "Resting heart rate goes from 25 to 200."], ["hrv", 1, 300, "HRV goes from 1 to 300 milliseconds."]]) if (p[k] != null && p[k] !== "") { const n = between(p[k], lo, hi); if (n == null) return bad(what); add.push([k, n]); }
    for (const k of Object.keys(TAPE)) if (p[k] != null && p[k] !== "") { const n = between(p[k], 5, 300); if (n == null) return bad(`${TAPE[k]} doesn't look right.`); tape.push({ id: uid("tape"), day, what: k, cm: r2(p.inches ? n * 2.54 : n) }); }
    if (!add.length && !tape.length) return bad("Fill in at least one."); for (const [kind, value] of add) { const r = await body.add(c.ctx, c.userId, { kind, value, day }); if (!r?.ok) return bad(r?.error || "That did not save."); } listOf(c.s.measures, c.userId).push(...tape); return done({ note: add.length + tape.length === 1 ? "Saved." : `${add.length + tape.length} readings saved.` });
  });
  on("floor-body-import", async (c, p) => {
    const raw = Array.isArray(p.rows) ? p.rows : []; if (!raw.length) return bad("There were no readings in that file."); if (raw.length > 4000) return bad("4,000 readings at a time is the most."); const have = new Set((await bodyRows(c)).map((r) => `${r.kind}|${r.day}|${r.value}`)); let added = 0, same = 0, skipped = 0; const LIMIT = { weight: [20, 450], restHr: [25, 200], sleep: [0.5, 24], hrv: [1, 300] };
    for (const r of raw) { const n = LIMIT[r?.kind] ? between(r.value, ...LIMIT[r.kind]) : undefined; if (n == null || !isDay(r.day) || r.day > plusDays(c.today, 1)) { skipped++; continue; } const value = r2(n), k = `${r.kind}|${r.day}|${value}`; if (have.has(k)) { same++; continue; } const ok = await body.add(c.ctx, c.userId, { kind: r.kind, value, day: r.day }); if (ok?.ok) { added++; have.add(k); } else skipped++; }
    return done({ added, same, skipped, note: `${many(added, "reading")} added.${same ? ` ${same} you already had.` : ""}${skipped ? ` ${skipped} left out because they didn't make sense.` : ""}` });
  });
  on("floor-body-delete", async (c, p) => { const l = listOf(c.s.measures, c.userId), i = l.findIndex((x) => x.id === p.id); if (i >= 0) { l.splice(i, 1); return done({ note: "Deleted." }); } const r = await body.remove(c.ctx, c.userId, String(p.id || "")); return r?.ok ? done({ note: "Deleted." }) : bad(r?.error || "That reading was not found."); });

  // ── In and out ───────────────────────────────────────────────────────
  on("floor-sessions-import", (c, p) => {
    const raw = Array.isArray(p.sessions) ? p.sessions : []; if (!raw.length) return bad("There were no workouts in that file."); if (raw.length > 2000) return bad("2,000 workouts at a time is the most."); const have = new Set(rows(c).map((w) => String(w.startedAt || w.day).slice(0, 16))); let added = 0, same = 0, skipped = 0, sets = 0;
    for (const x of raw) {
      const t = Date.parse(x?.start), day = isDay(x?.day) ? x.day : Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null, start = Number.isFinite(t) ? new Date(t).toISOString() : null; if (!day || day > plusDays(c.today, 1)) { skipped++; continue; } if (have.has(String(start || day).slice(0, 16))) { same++; continue; }
      const exercises = (Array.isArray(x.lifts) ? x.lifts : []).slice(0, MAX_LIFTS).map((l) => { const e = named(l?.name), name = e?.name || clean(l?.name, 80); return { id: uid("lift"), ex: e?.id || null, name, mode: e?.mode || (l.sets?.some?.((q) => q.weight) ? "load" : l.sets?.some?.((q) => q.secs) ? "time" : "body"), note: clean(l?.note, 400) || null, sets: (Array.isArray(l?.sets) ? l.sets : []).slice(0, MAX_SETS).map((q) => ({ id: uid("set"), weight: kilos(c, q?.weight ?? 0, x.unit) ?? 0, reps: whole(q?.reps, 0, 1000) || 0, secs: whole(q?.secs, 0, 86_400) || 0, kind: KINDS[q?.kind] ? q.kind : "work", rir: null, done: true, at: null })).filter((q) => q.reps || q.secs) }; }).filter((l) => l.name && l.sets.length);
      if (!exercises.length) { skipped++; continue; } const mins = between(x.minutes, 1, 1440); rows(c).push({ id: uid("lift"), name: clean(x.name, 80) || "Session", day, startedAt: start, endedAt: start && mins ? new Date(t + mins * 60_000).toISOString() : null, note: clean(x.note, 1000) || null, source: clean(p.from, 40) || "file", exercises }); have.add(String(start || day).slice(0, 16)); added++; sets += exercises.reduce((n, l) => n + l.sets.length, 0);
    }
    return done({ added, same, skipped, note: `${many(added, "session")} and ${many(sets, "set")} added.${same ? ` ${same} you already had.` : ""}${skipped ? ` ${skipped} had nothing in them.` : ""}` });
  });
  on("floor-export", async (c) => ({ ok: true, result: { from: "Concord Fitness", at: stamp(), weightsIn: "kg", settings: c.set, sessions: views(c), routines: c.s.routines.get(c.userId) || [], activities: (c.s.activities.get(c.userId) || []).map((a) => ({ ...actView(a, c.s.gpsTracks.has(a.id)), track: c.s.gpsTracks.get(a.id)?.points || null })), plan: c.s.trainingPlans.get(c.userId) || [], body: await bodyRows(c), measures: c.s.measures.get(c.userId) || [], gear: c.s.gear.get(c.userId) || [], stretches: c.s.stretches.get(c.userId) || [] } }));

  return { on, done, store, uid, stamp, putDay, routineOf, views, planDay, setPeople: (f) => { people = f; }, code: (n = 6) => Array.from(crypto.randomBytes(n), (b) => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[b % 31]).join("") };
}
