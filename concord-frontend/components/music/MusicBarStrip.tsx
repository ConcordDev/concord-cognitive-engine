'use client';

/**
 * Music's strip in the shell's lens bar (concept B: the bar belongs to the
 * lens). A transport readout of what is actually loaded in the shared
 * player — title, artist, play/pause. Renders nothing when no track is
 * loaded: no placeholder track, no fake "on air".
 */

import { useCallback } from 'react';
import { Pause, Play } from 'lucide-react';
import { useMusicStore } from '@/lib/music/store';
import { getPlayer } from '@/lib/music/player';
import { LensBarSlot } from '@/components/shell/LensBarSlot';

export function MusicBarStrip() {
  const track = useMusicStore((s) => s.nowPlaying.track);
  const playbackState = useMusicStore((s) => s.nowPlaying.playbackState);
  const playing = playbackState === 'playing';

  const toggle = useCallback(() => {
    const player = getPlayer();
    if (playing) player.pause();
    else void player.play().catch(() => {});
  }, [playing]);

  if (!track) return null;

  return (
    <LensBarSlot>
      <div
        data-testid="music-bar-strip"
        className="flex min-w-0 max-w-xs items-center gap-2.5 rounded-full border border-pink-300/20 bg-pink-400/[0.06] py-1 pl-1 pr-3.5"
      >
        <button
          type="button"
          onClick={toggle}
          aria-label={playing ? 'Pause' : 'Play'}
          className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-pink-400 text-[#1a0b14] transition-colors hover:bg-pink-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink-200"
        >
          {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="ml-0.5 h-3.5 w-3.5" />}
        </button>
        <span className="min-w-0 truncate text-[13px]">
          <span className="font-medium text-stone-100">{track.title}</span>
          {track.artistName && <span className="text-stone-400"> · {track.artistName}</span>}
        </span>
      </div>
    </LensBarSlot>
  );
}

export default MusicBarStrip;
