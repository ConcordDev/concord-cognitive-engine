import { useCallback, useEffect, useRef, useState } from 'react';

export type DeskSave = 'idle' | 'saving' | 'saved' | 'error';

/**
 * What the job tools add to one job. Edits show at once and are saved to the
 * job shortly after; a failed save keeps them on screen and says so.
 * `store` saves some fields of one job and throws when the server refuses.
 */
export function useJobDesk<T extends object>(empty: T, store: (jobId: string, fields: Partial<T>) => Promise<void>) {
  const [fields, setFields] = useState<T>(empty);
  const [save, setSave] = useState<DeskSave>('idle');
  const [error, setError] = useState('');
  const storeRef = useRef(store);
  useEffect(() => { storeRef.current = store; });
  const jobId = useRef<string | null>(null);
  const live = useRef<T>(empty);
  // Unsaved fields per job, and what this visit has saved: the list behind the
  // desk refreshes later, so reopening a job must not bring back older values.
  const dirty = useRef(new Map<string, Partial<T>>());
  const known = useRef(new Map<string, Partial<T>>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busy = useRef(false);
  const alive = useRef(true);

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (busy.current) return;
    busy.current = true;
    let failed = '';
    for (const id of [...dirty.current.keys()]) {
      while (!failed && dirty.current.has(id)) {
        const batch = dirty.current.get(id)!;
        dirty.current.delete(id);
        if (alive.current) setSave('saving');
        try {
          await storeRef.current(id, batch);
        } catch (e) {
          dirty.current.set(id, { ...batch, ...dirty.current.get(id) });
          failed = e instanceof Error && e.message ? e.message : 'The server did not answer.';
        }
      }
      if (failed) break;
    }
    busy.current = false;
    if (!alive.current) return;
    setError(failed);
    setSave(failed ? 'error' : 'saved');
  }, []);

  const open = useCallback((id: string, stored: Partial<T>) => {
    if (dirty.current.size) void flush();
    jobId.current = id;
    const present = Object.fromEntries(Object.entries(stored).filter(([, v]) => v !== undefined)) as Partial<T>;
    live.current = { ...empty, ...present, ...known.current.get(id) };
    setFields(live.current);
    if (!dirty.current.size) setSave('idle');
  }, [empty, flush]);

  const edit = useCallback(<K extends keyof T>(key: K, next: (prev: T[K]) => T[K]) => {
    const id = jobId.current;
    if (!id) return;
    const change = { [key]: next(live.current[key]) } as unknown as Partial<T>;
    live.current = { ...live.current, ...change };
    setFields(live.current);
    known.current.set(id, { ...known.current.get(id), ...change });
    dirty.current.set(id, { ...dirty.current.get(id), ...change });
    setSave('saving');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void flush(); }, 600);
  }, [flush]);

  useEffect(() => {
    alive.current = true;
    const unsaved = dirty.current;
    const warn = (e: BeforeUnloadEvent) => { if (unsaved.size || busy.current) e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => {
      alive.current = false;
      window.removeEventListener('beforeunload', warn);
      if (unsaved.size) void flush();
    };
  }, [flush]);

  return { fields, edit, open, flush, save, error };
}
