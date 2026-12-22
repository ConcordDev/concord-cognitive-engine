/**
 * One chore system. Chores are the "Chore" records in Chore Management; the board,
 * rotation, templates and allowance are all views of those same records.
 */
import { localDateString } from './household-math';

export interface ChoreData {
  name?: string; assignee?: string; frequency?: string; room?: string;
  estimatedMinutes?: number; points?: number; lastCompleted?: string;
  isRecurring?: boolean; notes?: string;
}
export interface ChoreRecord { id: string; title: string; data: ChoreData; meta: { status?: string } }

export const FREQUENCY_DAYS: Record<string, number> = { daily: 1, weekly: 7, biweekly: 14, monthly: 30, quarterly: 91, yearly: 365 };

export function isDone(c: ChoreRecord): boolean { return c.meta?.status === 'completed'; }

/** Patch that marks a chore done (or puts it back on the to-do side). */
export function tickPatch(c: ChoreRecord, today = localDateString()): { data: ChoreData; meta: { status: string } } {
  if (isDone(c)) return { data: { ...c.data }, meta: { status: 'active' } };
  return { data: { ...c.data, lastCompleted: today }, meta: { status: 'completed' } };
}

/** Round-robin: chore i goes to person (i + shift) mod n. Every person gets work when chores >= people. */
export function rotate(chores: ChoreRecord[], people: string[], shift = 0): Array<{ id: string; title: string; from: string; to: string }> {
  if (people.length === 0) return [];
  return chores.map((c, i) => ({ id: c.id, title: c.title, from: c.data.assignee || '', to: people[(i + shift) % people.length] }));
}

export interface PersonTotals { person: string; points: number; choresDone: number; allowance: number }
/** Points and allowance come from the chores that are really marked done. */
export function totals(chores: ChoreRecord[], dollarsPerPoint = 0.05): PersonTotals[] {
  const by = new Map<string, PersonTotals>();
  for (const c of chores) {
    if (!isDone(c) || !c.data.assignee) continue;
    const t = by.get(c.data.assignee) || { person: c.data.assignee, points: 0, choresDone: 0, allowance: 0 };
    t.points += Number(c.data.points) || 0;
    t.choresDone += 1;
    by.set(c.data.assignee, t);
  }
  return [...by.values()]
    .map((t) => ({ ...t, allowance: Math.round(t.points * dollarsPerPoint * 100) / 100 }))
    .sort((a, b) => b.points - a.points || a.person.localeCompare(b.person));
}

/** Group chores by room (unnamed rooms go under "Anywhere"). */
export function byRoom(chores: ChoreRecord[]): Array<{ room: string; chores: ChoreRecord[] }> {
  const m = new Map<string, ChoreRecord[]>();
  for (const c of chores) {
    const r = (c.data.room || '').trim() || 'Anywhere';
    m.set(r, [...(m.get(r) || []), c]);
  }
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([room, list]) => ({ room, chores: list }));
}

export interface TemplateLike { name: string; frequency: string; room: string | null; assignee: string | null; effort: string }
const EFFORT_POINTS: Record<string, number> = { light: 5, medium: 10, heavy: 20 };
/** A template becomes a normal chore record. */
export function choreFromTemplate(t: TemplateLike): { title: string; data: ChoreData; meta: { status: string } } {
  return {
    title: t.name,
    data: { name: t.name, frequency: t.frequency, room: t.room || '', assignee: t.assignee || '', points: EFFORT_POINTS[t.effort] ?? 10, isRecurring: true },
    meta: { status: 'active' },
  };
}
