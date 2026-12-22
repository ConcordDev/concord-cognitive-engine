/** Slice points for the sampler. Playback uses these as buffer offsets. */

import { transientSamples } from './dsp/stretch';
import { PAD_PITCHES } from './drum-steps';
import type { Voice } from './dsp/instruments';
import type { DAWTrack } from './types';

/** Most slices one chop makes. Each slice needs its own row note. */
export const MAX_SLICES = 32;

export interface SampleSlice {
  start: number;
  end: number;
  pitch: number;
  reverse: boolean;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
}

export interface SliceSpan { start: number; end: number }

export function sliceSpans(channel: Float32Array, sampleRate: number, mode: 'transient' | 'grid', gridSec = 0.25): SliceSpan[] {
  if (!channel.length || !(sampleRate > 0)) return [];
  const total = channel.length / sampleRate;
  if (mode === 'grid') {
    const out: SliceSpan[] = [];
    for (let t = 0; t < total - 0.01; t += gridSec) out.push({ start: t, end: Math.min(total, t + gridSec) });
    return out;
  }
  const hits = transientSamples(channel, sampleRate);
  const points = hits.length ? hits : [0];
  if (points[0] > sampleRate * 0.01) points.unshift(0);
  const out: SliceSpan[] = [];
  for (let i = 0; i < points.length; i++) {
    const start = points[i] / sampleRate;
    const end = (i + 1 < points.length ? points[i + 1] : channel.length) / sampleRate;
    if (end - start >= 0.02) out.push({ start, end });
  }
  return out;
}

export const DEFAULT_SLICE_ENV = { attack: 0.005, decay: 0.1, sustain: 0.8, release: 0.05 };

/** The audio the sampler plays: its loaded sample, else (older songs) the first audio clip on the track. */
export function samplerAssetId(track: { sampleId?: string; clips: Array<{ audioBufferId?: string }> } | null | undefined): string | undefined {
  return track?.sampleId || track?.clips.find((c) => c.audioBufferId)?.audioBufferId;
}

export function trackSampleChannel(track: { sampleId?: string; clips: Array<{ audioBufferId?: string }> } | null, audio: Map<string, { channels: Float32Array[]; sampleRate: number }>): { channel: Float32Array; sampleRate: number } | null {
  const id = samplerAssetId(track);
  const hit = id ? audio.get(id) : undefined;
  return hit?.channels[0] ? { channel: hit.channels[0], sampleRate: hit.sampleRate } : null;
}

/** Ways to chop a sample. Beat grids follow the song tempo, so 1/8 means an eighth note at that tempo. */
export type Chop =
  | { kind: 'transient'; sensitivity?: number }
  | { kind: 'equal'; count: number }
  | { kind: 'beats'; beats: number; bpm: number };

/** Onsets in samples. Sensitivity 0..1: higher finds quieter hits. 0.5 matches the time-stretch detector. */
function onsets(channel: Float32Array, sampleRate: number, sensitivity: number): number[] {
  const s = clamp(sensitivity, 0, 1);
  const ratio = 7 - 6 * s; // 0.5 -> 4x the running energy
  const floor = 1e-4 * 10 ** (2 * (0.5 - s)); // quieter floor when more sensitive
  const hop = Math.max(32, Math.round(0.005 * sampleRate));
  const hits: number[] = [];
  let prev = 0;
  for (let i = 0; i + hop <= channel.length; i += hop) {
    let energy = 0;
    for (let j = 0; j < hop; j++) energy += channel[i + j] * channel[i + j];
    energy /= hop;
    const gap = !hits.length || i - hits[hits.length - 1] > sampleRate * 0.05;
    if (gap && energy > floor && energy > prev * ratio + 1e-6) hits.push(i);
    prev = prev * 0.6 + energy * 0.4;
  }
  return hits;
}

function spansFromPoints(points: number[], length: number, sampleRate: number): SliceSpan[] {
  const pts = points.length ? [...points] : [0];
  if (pts[0] > sampleRate * 0.01) pts.unshift(0);
  const out: SliceSpan[] = [];
  for (let i = 0; i < pts.length; i++) {
    const start = pts[i] / sampleRate;
    const end = (i + 1 < pts.length ? pts[i + 1] : length) / sampleRate;
    if (end - start >= 0.02) out.push({ start, end });
  }
  return out;
}

/** Slice spans for a chop, at most MAX_SLICES. A transient chop that finds more merges its shortest slices into a neighbour. */
export function chopSpans(channel: Float32Array, sampleRate: number, chop: Chop): SliceSpan[] {
  if (!channel.length || !(sampleRate > 0)) return [];
  const total = channel.length / sampleRate;
  if (chop.kind === 'equal') {
    const n = clamp(Math.round(chop.count) || 1, 1, MAX_SLICES);
    return Array.from({ length: n }, (_, i) => ({ start: (total * i) / n, end: (total * (i + 1)) / n }));
  }
  if (chop.kind === 'beats') {
    const sec = (clamp(chop.beats, 1 / 16, 16) * 60) / clamp(chop.bpm || 120, 20, 400);
    const out: SliceSpan[] = [];
    for (let t = 0; t < total - 0.01 && out.length < MAX_SLICES; t += sec) out.push({ start: t, end: Math.min(total, t + sec) });
    return out;
  }
  const spans = spansFromPoints(onsets(channel, sampleRate, chop.sensitivity ?? 0.5), channel.length, sampleRate);
  if (spans.length <= MAX_SLICES) return spans;
  // Too many: merge the shortest neighbours until it fits.
  const merged = [...spans];
  while (merged.length > MAX_SLICES) {
    let k = 0;
    for (let i = 1; i < merged.length; i++) if (merged[i].end - merged[i].start < merged[k].end - merged[k].start) k = i;
    const j = k === 0 ? 1 : k - 1;
    const a = Math.min(j, k);
    merged.splice(a, 2, { start: merged[a].start, end: merged[a + 1].end });
  }
  return merged;
}

export function chopSlices(channel: Float32Array, sampleRate: number, chop: Chop): SampleSlice[] {
  return chopSpans(channel, sampleRate, chop).map((span) => ({ ...span, pitch: 0, reverse: false, ...DEFAULT_SLICE_ENV }));
}

/** The note that plays slice `index`: the same order the drum grid gives new rows. */
export function noteForSlice(index: number): number {
  return PAD_PITCHES[index] ?? -1;
}

/** Peak per bucket, 0..1, for drawing the sample. */
export function samplePeaks(channel: Float32Array, buckets: number): number[] {
  const n = Math.max(1, Math.floor(buckets));
  const per = Math.max(1, Math.floor(channel.length / n));
  const out: number[] = [];
  for (let b = 0; b < n; b++) {
    let peak = 0;
    const end = Math.min(channel.length, (b + 1) * per);
    for (let i = b * per; i < end; i++) { const v = Math.abs(channel[i]); if (v > peak) peak = v; }
    out.push(Math.min(1, peak));
  }
  return out;
}

export function buildSlices(channel: Float32Array, sampleRate: number, mode: 'transient' | 'grid'): SampleSlice[] {
  return sliceSpans(channel, sampleRate, mode).map((span) => ({ ...span, pitch: 0, reverse: false, ...DEFAULT_SLICE_ENV }));
}

/** Slice for a note, in the drum grid's row-note order. Pitch on the slice is a semitone offset, not the trigger. */
export function sliceForNote(slices: DAWTrack['slices'], pitch: number): SampleSlice | undefined {
  if (!slices?.length) return undefined;
  const index = PAD_PITCHES.indexOf(pitch);
  const hit = index >= 0 ? slices[index] : undefined;
  return hit ? { ...DEFAULT_SLICE_ENV, ...hit } : undefined;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

/** One slice. Reverse copies that region; the source buffer stays unchanged. Pitch changes rate and length. */
export function playSlice(ctx: BaseAudioContext, dest: AudioNode, buffer: AudioBuffer, slice: SampleSlice, velocity: number, time: number): Voice {
  const rate = 2 ** (clamp(slice.pitch || 0, -24, 24) / 12);
  const a0 = Math.max(0, Math.floor(slice.start * buffer.sampleRate));
  const b0 = Math.min(buffer.length, Math.ceil(slice.end * buffer.sampleRate));
  const frames = Math.max(0, b0 - a0);
  if (frames < 2) return { stop() { /* empty slice */ } };
  let playBuf = buffer;
  let offset = slice.start;
  if (slice.reverse) {
    const rev = ctx.createBuffer(buffer.numberOfChannels, frames, buffer.sampleRate);
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      const src = buffer.getChannelData(ch);
      const dst = rev.getChannelData(ch);
      for (let i = 0; i < frames; i++) dst[i] = src[b0 - 1 - i];
    }
    playBuf = rev;
    offset = 0;
  }
  const sourceDur = Math.max(0.01, slice.reverse ? frames / buffer.sampleRate : Math.max(0.01, slice.end - slice.start));
  const wall = sourceDur / rate;
  const src = ctx.createBufferSource();
  src.buffer = playBuf;
  src.playbackRate.value = rate;
  const amp = ctx.createGain();
  const vel = Math.max(0.05, Math.min(1, velocity / 127));
  const attack = clamp(slice.attack, 0.001, 2);
  const decay = clamp(slice.decay, 0.001, 2);
  const sustain = clamp(slice.sustain, 0, 1);
  const release = clamp(slice.release, 0.001, 2);
  amp.gain.setValueAtTime(0.0001, time);
  amp.gain.linearRampToValueAtTime(vel, time + attack);
  amp.gain.linearRampToValueAtTime(Math.max(0.0001, vel * sustain), time + attack + decay);
  const hold = Math.max(time + attack + decay, time + wall);
  amp.gain.setValueAtTime(Math.max(0.0001, vel * sustain), hold);
  amp.gain.linearRampToValueAtTime(0.0001, hold + release);
  src.connect(amp).connect(dest);
  const startOffset = slice.reverse ? 0 : Math.max(0, Math.min(Math.max(0, playBuf.duration - sourceDur), offset));
  src.start(time, startOffset, sourceDur);
  src.stop(time + wall + release + 0.05);
  return {
    stop(at?: number) {
      const t = at ?? 0;
      try { src.stop(t); } catch { /* already stopped */ }
    },
  };
}
