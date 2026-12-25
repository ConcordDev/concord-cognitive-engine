'use client';

import { Loader2, RotateCw } from 'lucide-react';
import { getStudioEngine } from '@/lib/daw/playback-engine';
import { useSoundStatus } from './engine-hooks';

const names = (list: string[]) => (list.length > 1 ? `${list[0]} and ${list.length - 1} more` : list[0]);

/** Says so while a recorded instrument is still arriving, and offers another go when one didn't. */
export function SoundStatusChip() {
  const { loading, failed } = useSoundStatus();
  if (failed.length) {
    return (
      <button type="button" onClick={() => getStudioEngine().retrySounds()} className="flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md bg-rose-500/15 px-2 text-[11px] text-rose-200 hover:bg-rose-500/25" data-testid="studio-sound-status">
        <RotateCw className="h-3 w-3" aria-hidden /> {names(failed)} didn&apos;t load. Try again
      </button>
    );
  }
  if (!loading.length) return null;
  return (
    <span role="status" className="flex h-7 items-center gap-1.5 whitespace-nowrap px-1 text-[11px] text-[var(--bo-soft)]" data-testid="studio-sound-status">
      <Loader2 className="h-3 w-3 animate-spin text-[var(--bo-amber)]" aria-hidden /> Loading {names(loading)}
    </span>
  );
}
