/**
 * Drum pads on kit tracks: which sound each note plays, and its tune, level
 * and pan. A pad with a stock sound plays that one-shot; a pad without one
 * plays the kit's own synthesized voice through the pad's level and pan.
 */

import type { DAWTrack, KitPad, KitShape } from './types';
import type { DrumVoiceShape } from './dsp/instruments';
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

export const DECAY_MIN = 0.25;
export const DECAY_MAX = 4;

/** Length multiplier, 0.25..4, 1 when unset. */
export function padDecay(pad: Pick<KitPad, 'decay'> | undefined): number {
  const d = Number(pad?.decay);
  return Number.isFinite(d) && d > 0 ? clamp(d, DECAY_MIN, DECAY_MAX) : 1;
}

/** The kit-wide shape with every value in range. */
export function kitShape(track: Pick<DAWTrack, 'kit'>): Required<KitShape> {
  const k = track.kit || {};
  return {
    tune: clamp(Math.round(Number(k.tune) || 0), -24, 24),
    decay: padDecay(k),
    drive: clamp(Number(k.drive) || 0, 0, 1),
  };
}

/** What one built-in drum voice plays with: kit tune plus pad tune, kit length times pad length, kit drive. */
export function voiceShape(track: Pick<DAWTrack, 'kit'>, pad: KitPad | undefined): DrumVoiceShape {
  const k = kitShape(track);
  return {
    tune: clamp(k.tune + padTune(pad), -36, 36),
    decay: clamp(k.decay * padDecay(pad), DECAY_MIN, DECAY_MAX * DECAY_MAX),
    drive: k.drive,
  };
}

/** Returns a kit shape with `patch` applied; defaults are dropped so saved songs stay small. */
export function setKit(kit: KitShape | undefined, patch: Partial<KitShape>): KitShape | undefined {
  const next: KitShape = { ...(kit || {}), ...patch };
  if (!next.tune) delete next.tune;
  if (next.decay === undefined || next.decay === 1) delete next.decay;
  if (!next.drive) delete next.drive;
  return Object.keys(next).length ? next : undefined;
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
  const rate = 2 ** (padTune(pad) / 12);
  src.playbackRate.setValueAtTime(rate, time);
  const length = padDecay(pad);
  if (length < 1) {
    // A sample can't ring longer than it is, so Length only shortens it, with a fade.
    const env = ctx.createGain();
    const end = time + (buffer.duration / rate) * length;
    env.gain.setValueAtTime(1, time);
    env.gain.setValueAtTime(1, Math.max(time, end - 0.03));
    env.gain.linearRampToValueAtTime(0, end);
    src.connect(env).connect(out.input);
    src.stop(end + 0.01);
  } else {
    src.connect(out.input);
  }
  src.start(time);
  return {
    stop(at?: number) {
      const t = Math.max(at ?? 0, (ctx as AudioContext).currentTime ?? 0);
      try { src.stop(t + 0.01); } catch { /* already stopped */ }
    },
  };
}
