/**
 * A session that keeps working with no signal.
 *
 * Everything done mid-session is written on this device first, shown at once, and sent in
 * order. Each step carries an id made here, so a step sent twice still counts once. A step
 * leaves the list only when the server has answered it. One it refuses is taken out and named.
 */
import { today, type Board, type Lift, type Mode, type Routine, type RoutineLift, type Session, type SetKind } from './say';

export interface Step { action: string; input: Record<string, unknown> }
export interface Held { me: string; steps: Step[]; live: Session | null }
export const newId = () => `p${Date.now().toString(36)}${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => (b % 36).toString(36)).join('')}`;
/** The steps that can wait. Everything else needs the server there and then. */
export const WAITS = new Set(['floor-start', 'floor-lift-add', 'floor-lift-save', 'floor-lift-delete', 'floor-set-save', 'floor-set-delete', 'floor-finish']);

const count = (s: Session): Session => { const w = s.lifts.flatMap((l) => l.sets.filter((x) => x.kind !== 'warmup')); return { ...s, sets: w.length, kg: Math.round(w.reduce((n, x) => n + x.kg * x.reps, 0) * 10) / 10 }; };
/** The last turn at an exercise, from the sessions this page already has. */
function lastTurn(b: Board, key: string): Lift['last'] { for (const s of b.sessions) { const l = s.lifts.find((x) => x.key === key), sets = l?.sets.filter((x) => x.kind !== 'warmup'); if (l && sets?.length) return { day: s.day, sets, pain: l.pain, note: l.note }; } return null; }
const liftOf = (b: Board, l: RoutineLift, id: string, aim = true): Lift => { const key = l.ex || `own:${l.name.toLowerCase()}`; return { id, ex: l.ex, key, name: l.name, mode: l.mode, sets: [], aim: aim ? { sets: l.sets, lo: l.lo, hi: l.hi } : null, rest: l.rest ?? null, note: null, pain: false, pair: l.pair || null, last: lastTurn(b, key), next: null }; };

/** What a step does to the open session, worked out here while the server's answer is on its way. */
export function apply(b: Board, live: Session | null, { action, input: p }: Step): Session | null {
  if (action === 'floor-start') {
    const d = b.plan.days.find((x) => x.id === p.planDayId), r: Routine | undefined = [...b.routines, ...b.starters].find((x) => x.id === (p.routineId || d?.routineId)), again = b.sessions.find((x) => x.id === p.repeatId), id = String(p.id);
    const lifts: RoutineLift[] = again ? again.lifts.map((l) => ({ ex: l.ex, name: l.name, mode: l.mode, sets: Math.max(1, l.sets.filter((x) => x.kind !== 'warmup').length), lo: l.aim?.lo || 1, hi: l.aim?.hi || 12, rest: l.rest ?? b.settings.rest, pair: l.pair })) : d?.lifts || r?.lifts || [];
    return { id, name: String(p.name || again?.name || d?.title || r?.name || 'Session'), day: today(), start: String(p.at || new Date().toISOString()), end: null, live: true, minutes: null, note: null, effort: null, lifts: lifts.map((l, i) => liftOf(b, l, `${id}_${i}`)), sets: 0, kg: 0, routineId: r?.id || null, planId: null };
  }
  if (!live) return null; if (action === 'floor-finish') return null;
  const on = (f: (l: Lift) => Lift) => count({ ...live, lifts: live.lifts.map((l) => (l.id === p.liftId ? f(l) : l)) });
  if (action === 'floor-lift-add') return { ...live, lifts: [...live.lifts, liftOf(b, { ex: (p.ex as string) || null, name: String(p.name), mode: (p.mode as Mode) || 'load', sets: Number(p.sets) || 3, lo: Number(p.lo) || 1, hi: Number(p.hi) || 1, rest: b.settings.rest }, String(p.id), p.sets != null)] };
  if (action === 'floor-lift-delete') return count({ ...live, lifts: live.lifts.filter((l) => l.id !== p.liftId) });
  if (action === 'floor-lift-save' && p.to !== undefined) { const l = live.lifts.find((x) => x.id === p.liftId), rest = live.lifts.filter((x) => x !== l); if (l) rest.splice(Number(p.to), 0, l); return { ...live, lifts: rest }; }
  if (action === 'floor-lift-save') return on((l) => ({ ...l, ...(p.note !== undefined ? { note: String(p.note) || null } : {}), ...(p.pain !== undefined ? { pain: !!p.pain } : {}), ...(p.rest !== undefined ? { rest: Number(p.rest) } : {}) }));
  if (action === 'floor-set-delete') return count({ ...live, lifts: live.lifts.map((l) => ({ ...l, sets: l.sets.filter((x) => x.id !== p.id) })) });
  if (action === 'floor-set-save') return on((l) => {
    const was = l.sets.find((x) => x.id === p.id), w = p.weight === undefined ? was?.kg ?? 0 : (Number(p.weight) || 0) * (p.unit === 'lb' ? 0.45359237 : 1);
    const next = { id: String(p.id), kind: (p.kind as SetKind) || was?.kind || 'work', kg: Math.round(w * 1000) / 1000, reps: p.reps === undefined ? was?.reps ?? 0 : Number(p.reps) || 0, secs: p.secs === undefined ? was?.secs ?? 0 : Number(p.secs) || 0, rir: p.rir === undefined ? was?.rir ?? null : (p.rir as number | null), at: was?.at || String(p.at || new Date().toISOString()), note: was?.note ?? null };
    return { ...l, sets: was ? l.sets.map((x) => (x.id === p.id ? next : x)) : [...l.sets, next] };
  });
  return live;
}
/** Which sets are still only here. */
export const waiting = (h: Held | null) => new Set((h?.steps || []).filter((s) => s.action === 'floor-set-save').map((s) => String(s.input.id)));

const KEY = 'concord.fitness.held.';
/** Kept per person, so somebody else signing in here never sends or loses them. */
export const readHeld = (me: string): Held | null => { try { const h = JSON.parse(localStorage.getItem(KEY + me) || 'null') as Held | null; return h?.me === me && Array.isArray(h.steps) && h.steps.length ? h : null; } catch { return null; } };
/** False when the browser wouldn't keep it, so the person can be told before they close the page. */
export const keepHeld = (h: Held): boolean => { try { if (h.steps.length) localStorage.setItem(KEY + h.me, JSON.stringify(h)); else localStorage.removeItem(KEY + h.me); return true; } catch { return false; } };

/** Which exercise comes next after a set, and whether to rest first. Paired lifts go back to back; the rest comes after the last of them. */
export function after(s: Session, liftId: string): { liftId: string; rest: boolean } {
  const i = s.lifts.findIndex((l) => l.id === liftId); if (i < 0) return { liftId, rest: false };
  let a = i, z = i; while (a > 0 && s.lifts[a].pair) a--; while (s.lifts[z + 1]?.pair) z++;
  const group = s.lifts.slice(a, z + 1), n = (l: Lift) => l.sets.filter((x) => x.kind !== 'warmup').length, full = (l: Lift) => !!l.aim && n(l) >= l.aim.sets, me = s.lifts[i];
  const round = group.slice(i - a + 1).find((l) => !full(l) && n(l) < n(me)); if (round) return { liftId: round.id, rest: false };
  const again = group.find((l) => !full(l)); if (again) return { liftId: again.id, rest: true };
  return { liftId: (s.lifts.slice(z + 1).find((l) => !full(l)) || s.lifts.find((l) => l.aim && !full(l)) || me).id, rest: true };
}
