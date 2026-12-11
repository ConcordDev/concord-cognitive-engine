/**
 * Drum pads on kit tracks: which sound each note plays, and its tune, level
 * and pan. A pad with a stock sound plays that one-shot; a pad without one
 * plays the kit's own synthesized voice through the pad's level and pan.
 */

import type { DAWTrack, KitPad } from './types';
import type { Voice } from './dsp/instruments';
import { dbToGain } from './dsp/rng';

export function padFor(track: Pick<DAWTrack, 'drumPads'>, pitch: number): KitPad | undefined {
  return track.drumPads?.[String(pitch)];
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

export function padTune(pad: KitPad | undefined): number {
  return clamp(Math.round(Number(pad?.tune) || 0), -24, 24);
}

export function padGainDb(pad: KitPad | undefined): number {
  return clamp(Number(pad?.gain) || 0, -48, 12);
}

export function padPan(pad: KitPad | undefined): number {
  return clamp(Number(pad?.pan) || 0, -1, 1);
}

/** True when the pad changes nothing, so the kit voice can go straight to the track. */
export function padIsNeutral(pad: KitPad | undefined): boolean {
  return !pad || (!pad.sound && padGainDb(pad) === 0 && padPan(pad) === 0);
}

/** Returns a new map with `pitch` patched; empty pads are removed so saved songs stay small. */
export function setPad(pads: DAWTrack['drumPads'], pitch: number, patch: Partial<KitPad>): Record<string, KitPad> {
  const key = String(pitch);
  const next: Record<string, KitPad> = { ...(pads || {}) };
  const merged: KitPad = { ...(next[key] || {}), ...patch };
  for (const k of Object.keys(merged) as Array<keyof KitPad>) if (merged[k] === undefined || merged[k] === '') delete merged[k];
  if (Object.keys(merged).length) next[key] = merged;
  else delete next[key];
  return next;
}

/** Level and pan stage for one hit. Callers connect the voice into the returned node. */
export function padOutput(ctx: BaseAudioContext, dest: AudioNode, pad: KitPad | undefined, velocity: number, time: number): { input: AudioNode; nodes: AudioNode[] } {
  const g = ctx.createGain();
  g.gain.setValueAtTime(dbToGain(padGainDb(pad)) * Math.max(0.05, Math.min(1, velocity / 127)), time);
  const pan = padPan(pad);
  if (pan !== 0 && typeof ctx.createStereoPanner === 'function') {
    const p = ctx.createStereoPanner();
    p.pan.setValueAtTime(pan, time);
    g.connect(p).connect(dest);
    return { input: g, nodes: [g, p] };
  }
  g.connect(dest);
  return { input: g, nodes: [g] };
}

/** One stock one-shot through the pad. Tune changes playback rate (and length), like a hardware sampler. */
export function playPadSample(ctx: BaseAudioContext, dest: AudioNode, buffer: AudioBuffer, pad: KitPad | undefined, velocity: number, time: number): Voice {
  const out = padOutput(ctx, dest, pad, velocity, time);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.setValueAtTime(2 ** (padTune(pad) / 12), time);
  src.connect(out.input);
  src.start(time);
  return {
    stop(at?: number) {
      const t = Math.max(at ?? 0, (ctx as AudioContext).currentTime ?? 0);
      try { src.stop(t + 0.01); } catch { /* already stopped */ }
    },
  };
}
