'use client';

/**
 * Liner Notes plays through the platform's one music player (lib/music/store +
 * lib/music/player, surfaced by the global Now Playing bar), so a song keeps
 * playing while you move to another lens. Starts happen inside the click so
 * the browser allows audio; each start of a release track is counted once by
 * the server (music.release-play, 30 s per listener).
 */

import { useEffect, useRef } from 'react';
import { useMusicStore } from '@/lib/music/store';
import { getPlayer } from '@/lib/music/player';
import { showToast } from '@/components/common/Toasts';
import type { MusicTrack } from '@/lib/music/types';
import { music, releaseRefOf, toPlayerTrack, type Release } from './linerApi';

export function playQueue(tracks: MusicTrack[], index: number, startAt = 0) {
  const list = tracks.filter((t) => !!t.audioUrl);
  if (!list.length) return;
  const i = Math.max(0, Math.min(list.length - 1, index));
  useMusicStore.getState().playAlbum(list, i);
  const player = getPlayer();
  void player.primeAndPlay(list[i]).then(() => {
    if (startAt > 0 && useMusicStore.getState().nowPlaying.track?.id === list[i].id) player.seek(startAt);
  }).catch(() => { /* the bar shows the stopped state */ });
}

export function playRelease(release: Release, index = 0, startAt = 0) {
  playQueue(release.tracks.map((t, i) => toPlayerTrack(release, t, i)), index, startAt);
}

export function useListeningPosition(release: Release | null) {
  const explicit = useRef<{ id: string; previous: number; played: number } | null>(null);
  const trackId = useMusicStore(s => s.nowPlaying.track?.id);
  const position = useMusicStore(s => s.nowPlaying.playbackState === 'playing' && (release?.receipt || release?.measureUse)
    ? Math.floor(s.nowPlaying.currentTime) : -1);
  const seconds = Math.floor(position / 10) * 10;
  useEffect(() => {
    const progress = explicit.current;
    if (!progress || !release?.measureUse || !trackId || position < 0) return;
    const ref = releaseRefOf(trackId);
    if (ref?.releaseId !== release.id || progress.id !== ref.mediaId) return;
    const delta = position - progress.previous;
    progress.previous = position;
    if (delta === 1) progress.played++;
    const threshold = release.streaming === 'preview' && release.priceCC > 0 ? release.previewSec + 1 : 30;
    if (progress.played < threshold) return;
    explicit.current = null;
    void music('qualified-listen', { id: release.id, mediaId: ref.mediaId, played: progress.played }).then(r => {
      if (!r.ok) showToast('warning', r.error || 'Pilot listen not counted.');
    });
  }, [trackId, position, release]);
  const last = useRef('');
  useEffect(() => {
    if (!release?.receipt || !trackId || seconds <= 0) return;
    const ref = releaseRefOf(trackId);
    if (ref?.releaseId !== release.id) return;
    const key = `${release.receipt.id}:${trackId}:${seconds}`;
    if (last.current === key) return;
    last.current = key;
    void music('release-position', { id: release.id, mediaId: ref.mediaId, seconds }).then(r => {
      if (!r.ok) showToast('warning', r.error || 'Listening position not saved.');
    });
  }, [trackId, seconds, release]);
  return (index: number, startAt = 0) => {
    if (!release?.tracks[index]) return;
    explicit.current = release.measureUse ? { id: release.tracks[index].mediaId, previous: startAt, played: 0 } : null;
    playRelease(release, index, startAt);
  };
}

export function togglePause() {
  const p = getPlayer();
  if (p.getPlaybackState() === 'playing') p.pause();
  else void p.play().catch(() => {});
}

/** Counts each newly started release track once, wherever playback was started from. */
export function usePlayCounter(onCounted?: (releaseId: string, mediaId: string, plays: number) => void) {
  const trackId = useMusicStore((s) => s.nowPlaying.track?.id);
  const state = useMusicStore((s) => s.nowPlaying.playbackState);
  const counted = useRef<string | null>(null);
  const cb = useRef(onCounted);
  // eslint-disable-next-line react-hooks/refs
  cb.current = onCounted;
  useEffect(() => {
    if (state !== 'playing' || !trackId || counted.current === trackId) return;
    const ref = releaseRefOf(trackId);
    counted.current = trackId;
    if (!ref) return;
    void music<{ counted: boolean; plays: number }>('release-play', { id: ref.releaseId, mediaId: ref.mediaId }).then((r) => {
      if (r.ok && r.result?.counted) cb.current?.(ref.releaseId, ref.mediaId, r.result.plays);
    });
  }, [state, trackId]);
}

export function useNowPlaying(): { trackId: string | null; playing: boolean } {
  const trackId = useMusicStore((s) => s.nowPlaying.track?.id ?? null);
  const playing = useMusicStore((s) => s.nowPlaying.playbackState === 'playing');
  return { trackId, playing };
}
