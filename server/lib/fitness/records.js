// server/lib/fitness/records.js
//
// Reading training records: one shape for sessions old and new, what was lifted last
// time, what to try next and why, personal bests, and which muscles got the work.
// Weights are kept in kilograms. A person's unit is only how they are shown.
import { exercise, named } from "./library.js";

export const LB = 0.45359237;
export const clean = (v, max = 200) => String(v ?? "").replace(/[^\P{Cc}\n\t]/gu, " ").trim().slice(0, max);
export const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) && !Number.isNaN(Date.parse(v)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
export const r2 = (n) => Math.round(n * 100) / 100;
export const KINDS = { warmup: "Warm-up", work: "Working", drop: "Drop", fail: "To failure" };
/** Read back in the person's unit: 61.235 kg is 135 lb, not 134.999. */
export const shown = (kg, unit) => { const n = unit === "lb" ? kg / LB : kg; return Math.round(n * 10) / 10; };
export const sayWeight = (kg, unit) => `${shown(kg, unit).toLocaleString("en-US")} ${unit}`;

/** The same exercise keeps one history, whether it came from the list or was typed. */
export const keyOf = (lift) => lift.ex || named(lift.name)?.id || `own:${clean(lift.name, 120).toLowerCase()}`;
const modeOf = (lift) => lift.mode || (exercise(lift.ex) || named(lift.name))?.mode || "load";
export function setView(x) {
  return { id: x.id, kind: KINDS[x.kind] ? x.kind : "work", kg: Math.max(0, Number(x.weight) || 0), reps: Math.max(0, Math.round(Number(x.reps) || 0)), secs: Math.max(0, Math.round(Number(x.secs) || 0)), rir: x.rir ?? null, at: x.at || null, note: x.note || null };
}
/** A session as a room shows it. Sets the old logger saved but never ticked weren't done. */
export function sessionView(w) {
  const lifts = (w.exercises || []).map((l, i) => {
    const sets = (l.sets || []).map((x, j) => ({ ...x, id: x.id || `${w.id}.${i}.${j}` })).filter((x) => x.done !== false).map(setView);
    return { id: l.id || `${w.id}.${i}`, ex: l.ex || named(l.name)?.id || null, key: keyOf(l), name: clean(l.name, 120) || "Lift", mode: modeOf(l), sets, aim: l.aim || null, rest: l.rest ?? null, note: l.note || null, pain: !!l.pain, pair: l.pair || null };
  });
  const work = lifts.flatMap((l) => l.sets.filter((x) => x.kind !== "warmup").map((x) => ({ ...x, l })));
  const start = w.startedAt || null, end = w.endedAt || null, mins = start && end ? Math.round((Date.parse(end) - Date.parse(start)) / 60_000) : null;
  return {
    id: w.id, name: clean(w.name || w.title, 120) || "Session", day: isDay(w.day) ? w.day : String(start || end || w.date || "").slice(0, 10) || null, start, end, live: !!w.live, minutes: mins !== null && mins >= 0 && mins < 1440 ? mins : null, note: w.note || null, effort: w.effort || null,
    lifts, sets: work.length, kg: Math.round(work.reduce((n, x) => n + x.kg * x.reps, 0) * 10) / 10, routineId: w.routineId || null, planId: w.planId || null,
  };
}
export const workSets = (l) => l.sets.filter((x) => x.kind !== "warmup");
/** Finished sessions, newest first. */
export const finished = (views) => views.filter((s) => !s.live && s.sets).sort((a, b) => String(b.start || b.day).localeCompare(String(a.start || a.day)));

/** Every past turn at each exercise, newest first. */
export function histories(done) {
  const out = new Map();
  for (const s of done) {
    for (const l of s.lifts) { const sets = workSets(l); if (!sets.length) continue; if (!out.has(l.key)) out.set(l.key, []); out.get(l.key).push({ sessionId: s.id, day: s.day, sets, pain: l.pain, note: l.note, name: l.name, mode: l.mode, ex: l.ex }); }
  }
  return out;
}

/** Epley's estimate. Rough past ten reps, so nothing past twelve is estimated. */
export const oneRep = (kg, reps) => (kg <= 0 || reps < 1 || reps > 12 ? null : reps === 1 ? kg : kg * (1 + reps / 30));
const LOWER = new Set(["quadriceps", "hamstrings", "glutes"]);
export const stepFor = (ex, unit) => { const x = exercise(ex), big = x && x.does.some((m) => LOWER.has(m)) && x.kit === "barbell"; return unit === "lb" ? (big ? 10 : 5) * LB : big ? 5 : 2.5; };
const toStep = (kg, unit) => { const one = unit === "lb" ? 5 * LB : 2.5; return Math.max(0, Math.round(kg / one) * one); };

/** What to try this time, from what was really done. Pain always beats progress. */
export function suggest(past, aim, unit, ex) {
  const last = past?.[0], lo = aim?.lo || null, hi = aim?.hi || null; if (!last) return null;
  const kg3 = (n) => Math.round(n * 1000) / 1000;
  if (last.mode !== "load") {
    const time = last.mode === "time", best = Math.max(...last.sets.map((x) => (time ? x.secs : x.reps))), top = Math.max(...last.sets.map((x) => x.kg));
    if (last.pain) return { kg: top, reps: time ? null : lo || best, secs: time ? lo || best : null, why: "You marked pain here last time. Do less, or swap it for something that doesn't hurt.", hold: true };
    if (hi && best >= hi && !time) return { kg: top, reps: hi, secs: null, why: `You did ${best} last time. Add a little weight, slow it down, or pick a harder version.` };
    return time ? { kg: top, reps: null, secs: best + 5, why: `${best} seconds last time. Try five more.` } : { kg: top, reps: best + 1, secs: null, why: `${best} was your best set last time. Try one more.` };
  }
  const top = Math.max(...last.sets.map((x) => x.kg)), at = last.sets.filter((x) => x.kg === top), least = Math.min(...at.map((x) => x.reps));
  if (last.pain) return { kg: kg3(toStep(top * 0.85, unit)), reps: lo || least, secs: null, why: "You marked pain here last time. Go lighter, or swap it. If it keeps hurting, see someone about it.", hold: true };
  const enough = !aim?.sets || at.length >= aim.sets;
  if (hi && least >= hi && enough) { const step = stepFor(ex, unit); return { kg: kg3(toStep(top + step, unit)), reps: lo || least, secs: null, why: `Every set got to ${hi} last time, so add ${sayWeight(step, unit)}.` }; }
  const before = past[1], stuck = lo && least < lo && before && Math.max(...before.sets.map((x) => x.kg)) === top && Math.min(...before.sets.filter((x) => x.kg === top).map((x) => x.reps)) < lo;
  if (stuck) return { kg: kg3(toStep(top * 0.9, unit)), reps: hi || lo, secs: null, why: `Short of ${lo} two sessions running. Take a tenth off and build back up.` };
  return { kg: top, reps: hi ? Math.min(hi, least + 1) : least, secs: null, why: hi && least < hi ? `${least} was your lowest set at this weight. Same weight, one more rep.` : "Same as last time." };
}

/** The best of each exercise: heaviest set, best estimated single, most reps or longest hold. */
export function liftRecords(done) {
  const out = new Map();
  for (const s of [...done].reverse()) {for (const l of s.lifts) {for (const x of workSets(l)) {
    const r = out.get(l.key) || { key: l.key, ex: l.ex, name: l.name, mode: l.mode, heavy: null, one: null, most: null, times: 0, last: s.day }; r.last = s.day; r.name = l.name;
    const mark = { kg: x.kg, reps: x.reps, secs: x.secs, day: s.day, sessionId: s.id };
    if (x.kg > 0 && x.reps > 0 && (!r.heavy || x.kg > r.heavy.kg || (x.kg === r.heavy.kg && x.reps > r.heavy.reps))) r.heavy = mark;
    const one = l.mode === "load" ? oneRep(x.kg, x.reps) : null; if (one && (!r.one || one > r.one.est + 0.01)) r.one = { ...mark, est: r2(one) };
    if (l.mode === "time" ? x.secs > (r.most?.secs || 0) : x.reps > (r.most?.reps || 0)) r.most = mark;
    r.times++; out.set(l.key, r);
  }}}
  return out;
}
/** What a new set beat, in words, or null. A first go sets a mark; it doesn't break one. */
export function beaten(was, l, x, unit) {
  if (!was || x.kind === "warmup") return null;
  if (l.mode === "time") return was.most && x.secs > was.most.secs ? { kind: "time", text: `Longest ${l.name}: ${x.secs} seconds` } : null;
  if (x.kg > 0 && x.reps > 0 && was.heavy && x.kg > was.heavy.kg) return { kind: "heavy", text: `Heaviest ${l.name}: ${sayWeight(x.kg, unit)} for ${x.reps}` };
  if (l.mode === "load") { const one = oneRep(x.kg, x.reps); return one && was.one && one > was.one.est + 0.05 ? { kind: "one", text: `Best estimated ${l.name} single: ${sayWeight(one, unit)}` } : null; }
  return was.most && x.kg === 0 && x.reps > was.most.reps ? { kind: "reps", text: `Most ${l.name} in one set: ${x.reps}` } : null;
}

/** Working sets for each muscle: one for a muscle the lift is for, half for one that helps. */
export function muscleSets(views) {
  const out = {}; let unplaced = 0;
  for (const s of views) for (const l of s.lifts) { const n = workSets(l).length, x = exercise(l.ex); if (!n) continue; if (!x) { unplaced += n; continue; } for (const m of x.does) out[m] = (out[m] || 0) + n; for (const m of x.helps) if (!x.does.includes(m)) out[m] = (out[m] || 0) + n / 2; }
  return { sets: out, unplaced };
}

/** Seven-day average through each weigh-in, and the slope of the last four weeks. */
export function weightTrend(rows) {
  const byDay = new Map(); for (const r of rows) byDay.set(r.day, [...(byDay.get(r.day) || []), r.kg]);
  const days = [...byDay].map(([day, k]) => ({ day, kg: k.reduce((a, b) => a + b, 0) / k.length })).sort((a, b) => a.day.localeCompare(b.day)), at = (d) => Date.parse(d) / 86_400_000;
  const line = days.map((d) => { const near = days.filter((x) => at(x.day) <= at(d.day) && at(x.day) > at(d.day) - 7); return { day: d.day, kg: r2(near.reduce((n, x) => n + x.kg, 0) / near.length) }; });
  const end = days.length ? at(days[days.length - 1].day) : 0, late = days.filter((d) => at(d.day) > end - 28); let perWeek = null;
  if (late.length >= 4 && at(late[late.length - 1].day) - at(late[0].day) >= 10) { const mx = late.reduce((n, d) => n + at(d.day), 0) / late.length, my = late.reduce((n, d) => n + d.kg, 0) / late.length, top = late.reduce((n, d) => n + (at(d.day) - mx) * (d.kg - my), 0), low = late.reduce((n, d) => n + (at(d.day) - mx) ** 2, 0); perWeek = r2((top / low) * 7); }
  return { line, perWeek };
}
