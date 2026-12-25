/** What the Platform works with, and how it is written out. The server's own pages use it too, so nothing here needs a browser. */
export type Room = 'today' | 'lift' | 'activities' | 'plan' | 'body' | 'coach' | 'club';
export type Mode = 'load' | 'body' | 'time';
export type SetKind = 'warmup' | 'work' | 'drop' | 'fail';
export type Unit = 'kg' | 'lb';
export type Dist = 'km' | 'mi';
export type Feel = 'easy' | 'good' | 'hard' | 'all';
export interface DoneSet { id: string; kind: SetKind; kg: number; reps: number; secs: number; rir: number | null; at: string | null; note: string | null }
export interface Aim { sets: number; lo: number; hi: number }
export interface Next { kg: number; reps: number | null; secs: number | null; why: string; hold?: boolean }
export interface Lift { id: string; ex: string | null; key: string; name: string; mode: Mode; sets: DoneSet[]; aim: Aim | null; rest: number | null; note: string | null; pain: boolean; pair: boolean | null; last?: { day: string; sets: DoneSet[]; pain: boolean; note: string | null } | null; next?: Next | null }
export interface Session { id: string; name: string; day: string; start: string | null; end: string | null; live: boolean; minutes: number | null; note: string | null; effort: Feel | null; lifts: Lift[]; sets: number; kg: number; routineId: string | null; planId: string | null }
export interface RoutineLift { ex: string | null; name: string; mode: Mode; sets: number; lo: number; hi: number; rest: number; pair?: boolean | null; note?: string | null }
export interface Routine { id: string; name: string; about: string | null; lifts: RoutineLift[]; last?: string | null; by?: string | null }
export interface Settings { set: boolean; unit: Unit; dist: Dist; bar: number; plates: Plate[] | null; rest: number; figure: 'm' | 'f'; age: number | null; maxHr: number | null; restHr: number | null; name: string | null }
export interface Plate { w: number; pairs: number }
export interface Mark { kg: number; reps: number; secs: number; day: string; sessionId: string }
export interface LiftRecord { key: string; ex: string | null; name: string; mode: Mode; heavy: Mark | null; one: (Mark & { est: number }) | null; most: Mark | null; times: number; last: string }
export interface Activity { id: string; kind: string; name: string; day: string; start: string | null; km: number; secs: number; pace: number | null; climbM: number; avgHr: number | null; maxHr: number | null; effort: Feel | null; note: string | null; gearId: string | null; track: boolean; line?: Line; photos: number; source: string | null }
export type Line = [number, number][] | null;
export interface Week { from: string; sessions: number; activities: number; sets: number; kg: number; km: number; minutes: number; climbM: number }
export interface PlanDay { id: string; planId: string; plan: string; date: string; kind: 'lift' | 'run' | 'other' | 'rest'; title: string; type: string | null; km: number | null; minutes: number | null; note: string | null; routineId: string | null; lifts: RoutineLift[] | null; lo: number | null; hi: number | null; easy: boolean; from: string | null; state: 'done' | 'rest' | 'skipped' | 'missed' | 'today' | 'ahead'; doneId: string | null; calendar: { eventId: string } | null }
export interface BodyRow { id: string; kind: 'weight' | 'sleep' | 'restHr' | 'hrv'; value: number; day: string }
export interface Gear { id: string; name: string; kind: 'shoes' | 'bike' | 'other'; km: number; until: number | null; retired: boolean }
export interface Stretch { id: string; name: string; kind: string; m: number; line: Line; old?: boolean; times: { secs: number; day: string; activityId: string | null }[] }
export interface Goal { id: string; metric: string; target: number; period: string | null; until?: string; kind: string | null; name: string | null; value: number }
export interface Zones { max: number; how: string; zones: { n: number; name: string; from: number; to: number; secs?: number }[] }
export interface Exercise { id: string; name: string; does: string[]; helps: string[]; kit: string | null; kind: string | null; level: string | null; mode: Mode; how?: string[] }
export type Shares = Record<'sessions' | 'lifts' | 'runs' | 'body', boolean>;
export interface Group { id: string; name: string; coach: string; code: string; members: number; sharing: number; trained: number; sessions: number; minutes: number; sent: { id: string; title: string; date: string; to: number; taken: number; done: number }[] }
export interface MyCoach { id: string; name: string; coach: string; as: string; shares: Shares; sent: { id: string; title: string; date: string; note: string | null; km: number | null; lifts: number }[] }
export interface Club { id: string; name: string; about: string | null; open: boolean; code: string | null; mine: boolean; members: number; sharing: number; me: boolean; short: number; week: Record<string, number> | null; goals: { id: string; metric: string; target: number; from: string; to: string; name: string | null; value: number | null }[] }
export interface Board {
  me: string; today: string; settings: Settings; live: Session | null; sessions: Session[]; sessionCount: number; routines: Routine[]; starters: Routine[]; often: { key: string; ex: string | null; name: string; mode: Mode }[];
  records: { lifts: LiftRecord[]; runs: { times: { name: string; m: number; secs: number; day: string; activityId: string }[]; longest: { km: number; day: string; activityId: string } | null; climb: { climbM: number; day: string; activityId: string } | null; guess: { from: string; secs: number; times: { name: string; secs: number }[] } | null } };
  week: Week; weeks: Week[]; muscles: { sets: Record<string, number>; unplaced: number }; activities: Activity[]; activityCount: number; gear: Gear[]; routes: { id: string; name: string; km: number; climbM: number; kind: string }[]; stretches: Stretch[]; zones: Zones | null;
  plan: { days: PlanDay[]; missed: number; plans: { id: string; name: string; days: number; notes: string[] }[]; aims: Record<string, string> };
  body: { rows: BodyRow[]; trend: { line: { day: string; kg: number }[]; perWeek: number | null }; measures: { id: string; day: string; what: string; cm: number }[]; tape: Record<string, string> };
  goals: Goal[]; next: { text: string; why: string; room: Room; act: { do: string; input: Record<string, unknown> } | null };
  shared: Record<string, { link: string; by: string | null; stale: boolean }>;
  coaching: { shares: Record<keyof Shares, string>; mine: Group[]; with: MyCoach[] }; clubs: { counts: Record<string, string>; enough: number; mine: Club[] };
}

export const LB = 0.45359237, MILE = 1.609344;
export const MOVES: Record<string, string> = { run: 'Run', ride: 'Ride', walk: 'Walk', hike: 'Hike', swim: 'Swim', row: 'Row', ski: 'Ski', elliptical: 'Elliptical', yoga: 'Yoga', workout: 'Other' };
export const FEELS: Record<Feel, string> = { easy: 'Easy', good: 'Good', hard: 'Hard', all: 'Everything I had' };
export const SETS: Record<SetKind, string> = { work: 'Working', warmup: 'Warm-up', drop: 'Drop', fail: 'To failure' };
export const METRICS: Record<string, string> = { sessions: 'sessions', activity_count: 'activities', distance: 'distance', duration: 'hours', elevation: 'metres of climb' };

/** The person's own date, not the server's. */
export const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
export const plusDays = (iso: string, n: number) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
/** 0 is Monday. */
export const weekday = (iso: string) => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;
export const day = (iso: string, more: Intl.DateTimeFormatOptions = { weekday: 'short' }) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC', ...more });
export const near = (iso: string, now: string) => ({ 0: 'Today', 1: 'Tomorrow', [-1]: 'Yesterday' } as Record<number, string>)[Math.round((Date.parse(iso) - Date.parse(now)) / 86400000)] || day(iso, Math.abs(Date.parse(iso) - Date.parse(now)) > 300 * 86400000 ? { year: 'numeric' } : { weekday: 'short' });
export const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : more}`;
/** A stored weight as a number in the person's unit: 61.235 kg is 135 lb, not 134.999. */
export const inUnit = (kg: number, unit: Unit) => Math.round((unit === 'lb' ? kg / LB : kg) * 100) / 100;
export const weigh = (kg: number, unit: Unit) => `${(Math.round((unit === 'lb' ? kg / LB : kg) * 10) / 10).toLocaleString()} ${unit}`;
export const heap = (kg: number, unit: Unit) => `${Math.round(unit === 'lb' ? kg / LB : kg).toLocaleString()} ${unit}`;
export const inDist = (km: number, dist: Dist) => Math.round((dist === 'mi' ? km / MILE : km) * 100) / 100;
export const far = (km: number, dist: Dist) => `${inDist(km, dist).toLocaleString()} ${dist}`;
export const clock = (secs: number) => { const s = Math.round(secs), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
export const lasted = (min: number) => (min < 60 ? `${Math.round(min)} min` : `${Math.floor(min / 60)} h${Math.round(min % 60) ? ` ${Math.round(min % 60)} min` : ''}`);
/** Speed the way each sport says it: minutes a kilometre on foot, distance an hour on wheels. */
export const speed = (a: { kind: string; km: number; secs: number }, dist: Dist) => { if (!(a.km > 0 && a.secs > 0)) return null; const d = dist === 'mi' ? a.km / MILE : a.km; return ['ride', 'ski'].includes(a.kind) ? `${(d / (a.secs / 3600)).toFixed(1)} ${dist === 'mi' ? 'mph' : 'km/h'}` : a.kind === 'swim' ? `${clock(a.secs / (a.km * 10))} /100 m` : `${clock(a.secs / d)} /${dist}`; };
/** "1:05:30", "28:40" or "40" (minutes) into seconds. Null when it isn't a time. */
export const secsOf = (text: string) => { const t = text.trim(); if (!t) return null; if (/^\d+([.,]\d+)?$/.test(t)) return Math.round(Number(t.replace(',', '.')) * 60); if (!/^\d{1,3}(:[0-5]\d){1,2}$/.test(t)) return null; return t.split(':').reduce((n, x) => n * 60 + Number(x), 0); };
export const num = (v: FormDataEntryValue | null | undefined) => { const s = String(v ?? '').trim().replace(',', '.'); return s === '' ? null : Number(s); };
/** One set, said short: "100 kg × 5", "12 reps", "45 s". */
export const saySet = (x: { kg: number; reps: number; secs: number }, mode: Mode, unit: Unit) => (mode === 'time' ? `${clock(x.secs)}${x.kg ? ` with ${weigh(x.kg, unit)}` : ''}` : x.kg ? `${weigh(x.kg, unit)} × ${x.reps}` : many(x.reps, 'rep'));
export const aimed = (a: Aim | RoutineLift, mode: Mode) => `${a.sets} × ${a.lo === a.hi ? a.lo : `${a.lo} to ${a.hi}`}${mode === 'time' ? ' s' : ''}`;
export const worked = (l: { sets: DoneSet[] }) => l.sets.filter((x) => x.kind !== 'warmup');
export const goalText = (g: Goal, dist: Dist) => { const n = (v: number) => (g.metric === 'distance' ? far(v, dist) : `${(Math.round(v * 10) / 10).toLocaleString()}`); return { now: n(g.value), of: `${n(g.target)}${g.metric === 'distance' ? '' : ` ${g.metric === 'sessions' && g.target === 1 ? 'session' : METRICS[g.metric] || ''}`}`, when: g.period ? `this ${g.period}` : g.until ? `by ${day(g.until)}` : '' }; };
export interface SharedWorkoutPage { slug: string; by: string | null; at: string; name: string; about: string | null; lifts: RoutineLift[] }
