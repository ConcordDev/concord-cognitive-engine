'use client';
import { useEffect } from 'react';
import { useLoad, type Loaded } from '@/lib/founder/api';
import type { Ask } from './useApprove';

export interface ScreenProps { ask: Ask; now: number; focus: string | null; round: number; busy: boolean }

/** Load one screen, and load it again after anything is approved. */
export function useScreen<T>(path: string, round: number, every = 60_000): Loaded<T> {
  const loaded = useLoad<T>(path, every);
  const { reload } = loaded;
  useEffect(() => { if (round) void reload(); }, [round, reload]);
  return loaded;
}

/** What a screen shows until its numbers arrive, and over them when they stop arriving. */
export function Waiting({ loaded, what }: { loaded: Loaded<unknown>; what: string }) {
  if (loaded.data && !loaded.error) return null;
  return <p role="status" className={loaded.data ? 'fd-stale' : 'fd-mute'}>{loaded.error ? `${loaded.error}${loaded.data ? ' This is the last copy I got.' : ''}` : `Getting ${what}`}</p>;
}
