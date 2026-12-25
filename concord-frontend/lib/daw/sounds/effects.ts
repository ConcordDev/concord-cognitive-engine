/**
 * Recorded sound effects: rain, doors, footsteps, engines, swells and more.
 * The list and each sound are fetched only when somebody asks for them.
 *
 * In a song an effect is an ordinary audio clip whose asset remembers
 * `stockId: "fx:<id>"`, so it is fetched again on another device instead of
 * being uploaded with the project.
 */

import type { PcmAudio } from '../render';
import type { TrackRole } from '../types';
import { decoderPadding } from './bank';

export interface SoundEffect {
  id: string;
  name: string;
  group: string;
  /** A background that repeats without a seam. */
  loop?: 1;
  /** Length in samples at 44.1 kHz. */
  n: number;
  /** Channels; one when absent. */
  ch?: 2;
  tags: string;
  /** Waveform, one character per bucket. */
  peaks: string;
  rev: string;
  bytes: number;
  /** Freesound clip number and who recorded it. */
  clip?: number;
  by?: string;
  /** Or the orchestral collection it came from. */
  from?: string;
}

export const EFFECT_RATE = 44100;
export const EFFECT_GROUPS: Array<{ id: string; label: string }> = [
  { id: 'transitions', label: 'Swells & zaps' },
  { id: 'whooshes', label: 'Whooshes' },
  { id: 'impacts', label: 'Impacts' },
  { id: 'weather', label: 'Weather' },
  { id: 'water', label: 'Water' },
  { id: 'ambience', label: 'Places' },
  { id: 'people', label: 'People' },
  { id: 'footsteps', label: 'Footsteps' },
  { id: 'doors', label: 'Doors' },
  { id: 'home', label: 'Home' },
  { id: 'foley', label: 'Objects' },
  { id: 'machines', label: 'Machines' },
  { id: 'vehicles', label: 'Vehicles' },
  { id: 'signals', label: 'Bells & alarms' },
  { id: 'animals', label: 'Animals' },
  { id: 'texture', label: 'Textures' },
];

const PREFIX = 'fx:';
export const effectStockId = (id: string) => `${PREFIX}${id}`;
export const effectIdOf = (stockId: string | undefined): string | null => (stockId?.startsWith(PREFIX) ? stockId.slice(PREFIX.length) : null);

export const effectSeconds = (e: SoundEffect): number => e.n / EFFECT_RATE;
/** The library page for the original recording, when there is one. */
export const effectCredit = (e: SoundEffect): { text: string; url?: string } =>
  e.clip ? { text: `Recorded by ${e.by}`, url: `https://freesound.org/s/${e.clip}/` } : { text: 'From the Versilian Studios orchestral collections' };

let list: Promise<SoundEffect[]> | null = null;
let known: SoundEffect[] | null = null;

export function loadEffects(): Promise<SoundEffect[]> {
  if (!list) {
    list = fetch('/sounds/effects.json').then(async (r) => {
      if (!r.ok) throw new Error(`The effects list did not load (${r.status}).`);
      known = ((await r.json()) as { effects: SoundEffect[] }).effects;
      return known;
    });
    // A failed load must not stick: the next try fetches again.
    list.catch(() => { list = null; });
  }
  return list;
}

/** The list if it has already arrived. */
export const effectsNow = (): SoundEffect[] | null => known;

/** Every word must match the name, the kind or a tag. */
export function filterEffects(all: SoundEffect[], query: string, group: string | 'all' = 'all'): SoundEffect[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const label = new Map(EFFECT_GROUPS.map((g) => [g.id, g.label.toLowerCase()]));
  return all.filter((e) => {
    if (group !== 'all' && e.group !== group) return false;
    const text = `${e.name} ${e.tags} ${label.get(e.group) || e.group}${e.loop ? ' loop background ambience' : ''}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

export const effectTrackRole = (): TrackRole => 'fx';

/** Trim the decoder's padding, keep the exact length, and widen a one-channel background. */
export function shapeEffect(e: Pick<SoundEffect, 'n' | 'loop'>, decoded: PcmAudio, padSec: number): PcmAudio {
  const rate = decoded.sampleRate;
  const lead = Math.round(padSec * rate);
  const len = Math.max(1, Math.round((e.n / EFFECT_RATE) * rate));
  const channels = decoded.channels.map((c) => {
    const out = new Float32Array(len);
    out.set(c.subarray(lead, Math.min(c.length, lead + len)));
    return out;
  });
  if (e.loop) {
    // Coding leaves a tiny step where the end meets the start: ease the last 8 ms across it.
    const n = Math.min(Math.round(rate * 0.008), len >> 2);
    for (const c of channels) {
      const gap = c[0] - c[len - 1];
      for (let i = 0; i < n; i++) { const t = (i + 1) / n; c[len - n + i] += gap * t * t; }
    }
    if (channels.length === 1) {
      // The same recording half a loop apart on the other side: wide, and never the same moment twice.
      const half = len >> 1;
      const right = new Float32Array(len);
      right.set(channels[0].subarray(half), 0);
      right.set(channels[0].subarray(0, half), len - half);
      channels.push(right);
    }
  }
  return { channels, sampleRate: rate };
}

const audio = new Map<string, Promise<PcmAudio>>();
const ready = new Map<string, PcmAudio>();
const keyOf = (id: string, rate: number) => `${id}@${rate}`;
let padding: Promise<number> | null = null;

/** An effect as audio at the context's sample rate. Shared: copy before changing it. */
export function effectAudio(ctx: BaseAudioContext, id: string): Promise<PcmAudio> {
  const key = keyOf(id, ctx.sampleRate);
  let p = audio.get(key);
  if (!p) {
    p = (async () => {
      const e = (await loadEffects()).find((x) => x.id === id);
      if (!e) throw new Error('That sound is not in the library any more.');
      const res = await fetch(`/sounds/effects/${id}.mp3?v=${e.rev}`);
      if (!res.ok) throw new Error(`The sound did not load (${res.status}).`);
      padding ??= decoderPadding(ctx).catch(() => 0);
      const [buf, pad] = await Promise.all([ctx.decodeAudioData(await res.arrayBuffer()), padding]);
      const made = shapeEffect(e, { channels: Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i)), sampleRate: buf.sampleRate }, pad);
      ready.set(key, made);
      // Keep the last few dozen; a song's own copies live in the project.
      while (ready.size > 60) { const old = ready.keys().next().value as string; ready.delete(old); audio.delete(old); }
      return made;
    })();
    audio.set(key, p);
    p.catch(() => { audio.delete(key); });
  }
  return p;
}

/** The decoded effect if it is already here. */
export const effectNow = (id: string, rate: number): PcmAudio | null => ready.get(keyOf(id, rate)) || null;

/** For tests. */
export function resetEffects(): void { list = null; known = null; audio.clear(); ready.clear(); padding = null; }
