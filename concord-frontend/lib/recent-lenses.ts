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

export function recordLensVisit(id: string): void {
  if (typeof window === 'undefined' || !id) return;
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
