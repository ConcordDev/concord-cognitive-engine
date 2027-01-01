'use client';
/** Talking to /api/founder. Every read says plainly when it failed and keeps the last good copy on screen. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api/client';

const BASE = '/api/founder';
/** The time zone the founder is in, so days start and end when theirs do. */
export const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const statusOf = (err: unknown) => (err as { statusCode?: number; response?: { status?: number } } | null)?.statusCode ?? (err as { response?: { status?: number } } | null)?.response?.status;

export type Answer<T = object> = ({ ok: true } & T) | { ok: false; error: string; message: string };

/** `once`: never sent again by itself, because the first try may have gone through. */
export async function send<T = object>(path: string, body: object = {}, { once = false } = {}): Promise<Answer<T>> {
  try {
    return (await api.post(`${BASE}${path}`, body, once ? { concordBackground: true } : undefined)).data as Answer<T>;
  } catch (err) {
    const status = statusOf(err);
    if (status === 401 || status === 403) return { ok: false, error: 'signed_out', message: "You're signed out. Sign in again." };
    return { ok: false, error: 'no_answer', message: once ? "I lost the connection, so I don't know if that went through. Look at “What you've done” on the System screen before you try again." : "Concord didn't answer, so nothing was changed. Try again." };
  }
}

export interface Loaded<T> { data: T | null; error: string; /** Gives back what it loaded, or null when it couldn't. */ reload: () => Promise<T | null> }

/** Load a screen, and again every `every` ms while it's on show, so two computers stay in step. */
export function useLoad<T>(path: string, every = 0): Loaded<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const turn = useRef(0);
  const reload = useCallback(async () => {
    const mine = (turn.current += 1);
    try {
      const r = await api.get(`${BASE}${path}`, { params: { tz: zone() }, concordBackground: true });
      if (!r.data?.ok) throw new Error('not ok');
      if (mine === turn.current) { setData(r.data as T); setError(''); } // otherwise a newer answer is already on its way
      return r.data as T;
    } catch (err) {
      if (mine !== turn.current) return null;
      const status = statusOf(err);
      setError(status === 401 || status === 403 ? "You're signed out. Sign in again." : "Concord isn't answering. Trying again.");
      return null;
    }
  }, [path]);
  useEffect(() => {
    void reload();
    const look = () => { if (document.visibilityState === 'visible') void reload(); };
    const timer = every ? setInterval(look, every) : undefined;
    document.addEventListener('visibilitychange', look); window.addEventListener('focus', look);
    return () => { turn.current += 1; clearInterval(timer); document.removeEventListener('visibilitychange', look); window.removeEventListener('focus', look); };
  }, [reload, every]);
  return { data, error, reload };
}
