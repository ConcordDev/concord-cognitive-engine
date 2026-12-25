/**
 * Undo/redo history of immutable project states.
 * Edits that share a `coalesceKey` within `coalesceMs` (a fader drag, a clip
 * drag) collapse into a single undo step.
 */

export interface History<T> {
  past: T[];
  present: T;
  future: T[];
  lastKey: string | null;
  lastAt: number;
}

export const HISTORY_LIMIT = 200;

export function createHistory<T>(present: T): History<T> {
  return { past: [], present, future: [], lastKey: null, lastAt: 0 };
}

export function pushHistory<T>(h: History<T>, next: T, opts: { coalesceKey?: string; now?: number; coalesceMs?: number } = {}): History<T> {
  if (next === h.present) return h;
  const now = opts.now ?? Date.now();
  const key = opts.coalesceKey ?? null;
  if (key && key === h.lastKey && now - h.lastAt < (opts.coalesceMs ?? 800)) {
    return { ...h, present: next, future: [], lastAt: now };
  }
  const past = [...h.past, h.present];
  if (past.length > HISTORY_LIMIT) past.splice(0, past.length - HISTORY_LIMIT);
  return { past, present: next, future: [], lastKey: key, lastAt: now };
}

/**
 * Apply a fact that is not an edit (the id the server gave the song, a recording
 * that finished uploading) to every state, so undoing cannot take it back.
 */
export function replaceAll<T>(h: History<T>, fn: (p: T) => T): History<T> {
  return { ...h, past: h.past.map(fn), present: fn(h.present), future: h.future.map(fn) };
}

/** Put steps kept from an earlier visit underneath the ones made since. */
export function recallHistory<T>(h: History<T>, past: T[], future: T[]): History<T> {
  return { ...h, past: [...past, ...h.past].slice(-HISTORY_LIMIT), future: h.past.length || h.future.length ? h.future : future };
}

export function undo<T>(h: History<T>): History<T> {
  if (!h.past.length) return h;
  const prev = h.past[h.past.length - 1];
  return { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future], lastKey: null, lastAt: 0 };
}

export function redo<T>(h: History<T>): History<T> {
  if (!h.future.length) return h;
  const [next, ...rest] = h.future;
  return { past: [...h.past, h.present], present: next, future: rest, lastKey: null, lastAt: 0 };
}

export const canUndo = <T,>(h: History<T>) => h.past.length > 0;
export const canRedo = <T,>(h: History<T>) => h.future.length > 0;
