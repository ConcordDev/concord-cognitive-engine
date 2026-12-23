/**
 * Recent lenses — the lenses this browser opened most recently, newest first.
 * Kept in localStorage (no account needed, nothing sent anywhere); the sidebar
 * records a visit on every /lenses/<id> route and shows the list with each
 * lens's identity mark.
 */

import { useSyncExternalStore } from 'react';

export const RECENT_LENSES_KEY = 'concord:recent-lenses';
export const RECENT_LENSES_MAX = 8;
const EVENT = 'concord:recent-lenses';

/** Pure: move `id` to the front, de-duplicated, capped at `max`. */
export function pushRecentLens(list: readonly string[], id: string, max = RECENT_LENSES_MAX): string[] {
  if (!id) return list.slice(0, max);
  return [id, ...list.filter((x) => x !== id)].slice(0, max);
}

/** Pure: the lens id a pathname belongs to, or null (sub-lens paths count as the parent). */
export function lensIdFromPath(pathname: string | null | undefined): string | null {
  const m = (pathname || '').match(/^\/lenses\/([a-z0-9][a-z0-9-]*)(?:\/|$|\?)/i);
  return m ? m[1] : null;
}

function parse(raw: string | null): string[] {
  try {
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string').slice(0, RECENT_LENSES_MAX) : [];
  } catch {
    return [];
  }
}

function readRaw(): string | null {
  try {
    return window.localStorage.getItem(RECENT_LENSES_KEY);
  } catch {
    return null;
  }
}

// Snapshot is cached against the stored string, so useSyncExternalStore gets a
// stable array until the list actually changes (here or in another tab).
let lastRaw: string | null | undefined;
let cache: string[] = [];
/** Used only when storage is unavailable (private mode / quota). */
let memoryOnly: string[] | null = null;
const EMPTY: string[] = [];

function snapshot(): string[] {
  if (typeof window === 'undefined') return EMPTY;
  if (memoryOnly) return memoryOnly;
  const raw = readRaw();
  if (raw !== lastRaw) {
    lastRaw = raw;
    cache = parse(raw);
  }
  return cache;
}

export const VISIT_DAYS_KEY = 'concord:lens-days';
const VISIT_DAYS_KEPT = 14;

/** The person's own calendar day, YYYY-MM-DD. */
export function localDay(at = new Date()): string {
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
}

/** The days each lens was opened in this browser over the last two weeks. */
export function readVisitDays(): Record<string, string[]> {
  try {
    const days: unknown = JSON.parse(window.localStorage.getItem(VISIT_DAYS_KEY) || '{}');
    if (!days || typeof days !== 'object') return {};
    return Object.fromEntries(Object.entries(days).filter(([, list]) =>
      Array.isArray(list) && list.every((day) => typeof day === 'string')));
  } catch {
    return {};
  }
}

function recordVisitDay(id: string): void {
  const today = localDay();
  const days = readVisitDays();
  if (days[id]?.includes(today)) return;
  days[id] = [...(days[id] ?? []), today];
  const oldest = new Date();
  oldest.setDate(oldest.getDate() - VISIT_DAYS_KEPT);
  const cutoff = localDay(oldest);
  const kept = Object.entries(days).map(([lens, list]) => [lens, list.filter((day) => day > cutoff)] as const);
  try {
    window.localStorage.setItem(VISIT_DAYS_KEY, JSON.stringify(Object.fromEntries(kept.filter(([, list]) => list.length))));
  } catch { /* private mode: Home just has nothing to suggest */ }
}

export function recordLensVisit(id: string): void {
  if (typeof window === 'undefined' || !id) return;
  recordVisitDay(id);
  const cur = snapshot();
  if (cur[0] === id) return;
  const next = pushRecentLens(cur, id);
  try {
    window.localStorage.setItem(RECENT_LENSES_KEY, JSON.stringify(next));
    memoryOnly = null;
  } catch {
    memoryOnly = next;
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(cb: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === RECENT_LENSES_KEY) cb();
  };
  window.addEventListener(EVENT, cb);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener('storage', onStorage);
  };
}

export function useRecentLenses(): string[] {
  return useSyncExternalStore(subscribe, snapshot, () => EMPTY);
}
