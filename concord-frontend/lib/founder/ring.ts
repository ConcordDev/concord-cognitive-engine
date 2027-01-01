/** The ring: one arc of light per client. What needs the founder comes first, clockwise from the top. */
import type { RingClient } from './types';
import { forHowLong, many } from './words';

export type Tone = 'wait' | 'on' | 'setup' | 'off';
export interface Arc { key: string; client: RingClient | null; name: string; line: string; tone: Tone; fill: number; from: number; to: number; label: boolean }

const MISSING = { paid: 'Not paid yet', facts: 'Needs business facts', owner: 'Owner not connected' } as const;
const RANK: Record<Tone, number> = { wait: 0, setup: 1, on: 2, off: 3 };
/** Past this many the arcs are slivers, so the ones running fine share a single arc. */
export const MOST_ARCS = 36;
const MOST_LABELS = 12;

export const toneOf = (c: RingClient): Tone => (c.waiting > 0 ? 'wait' : c.ready ? 'on' : c.on ? 'setup' : 'off');

export function lineOf(c: RingClient, now: number): string {
  if (c.waiting > 0) {
    const wait = c.waiting_since ? forHowLong(c.waiting_since, now) : '';
    const what = c.waiting_kind === 'complaint' ? 'Complaint' : c.waiting_kind === 'emergency' ? 'Urgent' : `${c.waiting} waiting`;
    return wait ? `${what}, ${wait}` : what;
  }
  if (!c.ready) return MISSING[c.missing ?? 'paid'];
  return c.people ? `${many(c.people, 'person', 'people')} this week` : 'Quiet this week';
}

export function arcsOf(clients: RingClient[], now: number): Arc[] {
  const urgent = (c: RingClient) => (c.waiting_kind === 'emergency' ? 0 : c.waiting_kind === 'complaint' ? 1 : 2);
  const sorted = [...clients].sort((a, b) => RANK[toneOf(a)] - RANK[toneOf(b)]
    || (toneOf(a) === 'wait' ? urgent(a) - urgent(b) || (a.waiting_since ?? 0) - (b.waiting_since ?? 0) : 0)
    || a.name.localeCompare(b.name));
  let rows = sorted.map((c) => {
    const tone = toneOf(c);
    return { key: c.id, client: c as RingClient | null, name: c.name, line: lineOf(c, now), tone, fill: tone === 'wait' || tone === 'on' ? 1 : c.steps ? c.done / c.steps : 0 };
  });
  if (rows.length > MOST_ARCS) {
    const fine = rows.filter((r) => r.tone === 'on');
    rows = [...rows.filter((r) => r.tone !== 'on'), { key: 'fine', client: null, name: many(fine.length, 'client'), line: 'Running fine', tone: 'on' as const, fill: 1 }].slice(0, MOST_ARCS);
  }
  const step = 360 / Math.max(1, rows.length), gap = Math.min(6, step * 0.16);
  return rows.map((r, i) => ({ ...r, from: i * step + gap / 2, to: (i + 1) * step - gap / 2, label: rows.length <= MOST_LABELS || (r.tone === 'wait' && i < 4) || r.client === null }));
}

export const CENTER = { x: 424, y: 380 }, RADIUS = 258;
export function point(angle: number, r: number) {
  const a = (angle * Math.PI) / 180;
  return { x: +(CENTER.x + r * Math.sin(a)).toFixed(1), y: +(CENTER.y - r * Math.cos(a)).toFixed(1) };
}
export function path(from: number, to: number, r = RADIUS) {
  const a = point(from, r), b = point(to, r);
  return `M${a.x} ${a.y}A${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${b.x} ${b.y}`;
}
/** Where an arc's label goes, and how many letters fit there: fewest at the sides, where the next column is close. */
export function labelAt(from: number, to: number) {
  const mid = (from + to) / 2, p = point(mid, RADIUS + 26), a = (mid * Math.PI) / 180;
  const side: 'middle' | 'start' | 'end' = Math.abs(Math.sin(a)) < 0.2 ? 'middle' : Math.sin(a) > 0 ? 'start' : 'end';
  return { x: p.x, y: +(p.y - Math.max(0, Math.cos(a)) * 24).toFixed(1), side, room: Math.abs(Math.sin(a)) > 0.9 ? 19 : 24 };
}
