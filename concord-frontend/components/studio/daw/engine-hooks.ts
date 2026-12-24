'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { getStudioEngine, type TransportState } from '@/lib/daw/playback-engine';
import type { SoundStatus } from '@/lib/daw/sounds/live';

const QUIET: SoundStatus = { loading: [], failed: [] };

/** Transport state (re-renders only on play/stop/launch changes, never per tick). */
const EMPTY_LAUNCHED = {};

export function useTransportState(): { state: TransportState; launched: Record<string, { clipId: string; launchBeat: number } | undefined> } {
  const engine = getStudioEngine();
  const state = useSyncExternalStore((cb) => engine.subscribe(cb), () => engine.transportState, () => 'stopped' as TransportState);
  const launched = useSyncExternalStore((cb) => engine.subscribe(cb), () => engine.launchedClips, () => EMPTY_LAUNCHED);
  return { state, launched: launched as Record<string, { clipId: string; launchBeat: number } | undefined> };
}

/** Run `fn` every animation frame while mounted, without touching the audio engine. */
export function useFrame(fn: () => void): void {
  const ref = useRef(fn);
  useEffect(() => { ref.current = fn; });
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      ref.current();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
}

/**
 * Run `fn(beat)` every animation frame while mounted. Writes go straight to
 * the DOM through refs, so the audio clock never triggers React renders.
 */
export function useBeatFrame(fn: (beat: number) => void): void {
  useFrame(() => fn(getStudioEngine().getBeat()));
}

export function formatPosition(beat: number, beatsPerBar: number): string {
  if (beat < 0) return `-${Math.ceil(-beat / beatsPerBar)}.${(((Math.floor(beat) % beatsPerBar) + beatsPerBar) % beatsPerBar) + 1}`;
  const bar = Math.floor(beat / beatsPerBar) + 1;
  const b = Math.floor(beat % beatsPerBar) + 1;
  const sixteenth = Math.floor((beat % 1) * 4) + 1;
  return `${bar}.${b}.${sixteenth}`;
}

export function formatTime(beat: number, bpm: number): string {
  const s = Math.max(0, (beat * 60) / bpm);
  const m = Math.floor(s / 60);
  return `${m}:${(s % 60).toFixed(1).padStart(4, '0')}`;
}

/** Recorded sounds on their way, or that didn't arrive. */
export function useSoundStatus(): SoundStatus {
  const engine = getStudioEngine();
  return useSyncExternalStore((cb) => engine.subscribe(cb), () => engine.soundStatus ?? QUIET, () => QUIET);
}

/** A recording's samples once they are loaded on this device. */
export function useAudio(id: string | undefined): { channels: Float32Array[]; sampleRate: number } | undefined {
  const engine = getStudioEngine();
  const read = () => (id ? engine.audioMap?.().get(id) : undefined);
  return useSyncExternalStore((cb) => engine.subscribe(cb), read, () => undefined);
}
