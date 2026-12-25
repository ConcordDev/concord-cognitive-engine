'use client';

import { useCallback, useRef } from 'react';
import { showToast } from '@/components/common/Toasts';
import { useSmartPolling } from '@/hooks/useSmartPolling';
import { soundQueue, type WaitingSound } from '@/lib/daw/studio-api';

const POLL_MS = 15000;

/**
 * Places sounds an agent chose for this song. Each one is placed once, the
 * song is saved, and only then does the server let go of it.
 */
export function useWaitingSounds({ projectId, busy, placed, place, save }: {
  projectId: string;
  /** Wait: a take is being recorded. */
  busy: boolean;
  /** Ids already in the song, from an earlier visit that saved but never got to say so. */
  placed: () => string[];
  /** Put one in the song. False when it could not be placed. */
  place: (sound: WaitingSound) => Promise<boolean>;
  /** Save the song now. False when the server does not have it yet. */
  save: () => Promise<boolean>;
}): void {
  const tried = useRef(new Set<string>());
  const running = useRef(false);
  const collect = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    try {
      const waiting = await soundQueue(projectId);
      const before = new Set(placed());
      const added: WaitingSound[] = [];
      for (const s of waiting) {
        if (before.has(s.id) || tried.current.has(s.id)) continue;
        tried.current.add(s.id);
        if (!(await place(s))) continue;
        added.push(s);
        await new Promise((r) => setTimeout(r, 0)); // let it land in the project before the next one
      }
      if (added.length) {
        showToast('success', added.length === 1 ? `${added[0].name} was added to this song.` : `${added.length} sounds were added to this song.`);
      }
      const done = waiting.filter((s) => before.has(s.id) || added.includes(s)).map((s) => s.id);
      if (done.length && await save()) await soundQueue(projectId, done);
    } catch { /* nothing is lost: they stay waiting and the next look finds them */ } finally {
      running.current = false;
    }
  }, [place, placed, projectId, save]);
  useSmartPolling(collect, POLL_MS, { enabled: !busy && !projectId.startsWith('local_'), authRequired: true });
}
