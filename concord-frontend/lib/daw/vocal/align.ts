/**
 * Line one take up with another, and make a double from a single take.
 *
 * lineUp compares the two voices every 10 ms, finds which moment of the double
 * belongs to which moment of the lead, and moves the double to match. It moves
 * by sliding between nearby repeats of the same sound, so pitch and tone stay
 * put, and it copies the take untouched wherever the timing already fits.
 */

import { Fft, db, percentile } from './fft';
import { resampleMono } from '../dsp/stretch';

const HOP_S = 0.01;
const REACH_S = 0.35;
const BANDS = 18;

interface Voice { bands: Float32Array; level: Float32Array; frames: number; silent: boolean }

function listen(x: Float32Array, sampleRate: number, frames: number): Voice {
  const size = sampleRate > 32000 ? 1024 : 512;
  const fft = new Fft(size);
  const win = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  const mel = (f: number) => 2595 * Math.log10(1 + f / 700);
  const top = mel(Math.min(8000, sampleRate / 2));
  const base = mel(120);
  const bandOf = Int16Array.from({ length: size / 2 }, (_, k) => {
    const m = mel((k * sampleRate) / size);
    return m < base || m >= top ? -1 : Math.floor(((m - base) / (top - base)) * BANDS);
  });
  const bands = new Float32Array(frames * BANDS);
  const level = new Float32Array(frames);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let f = 0; f < frames; f++) {
    const at = Math.round(f * HOP_S * sampleRate) - size / 2;
    for (let i = 0; i < size; i++) { const j = at + i; re[i] = j >= 0 && j < x.length ? x[j] * win[i] : 0; im[i] = 0; }
    fft.run(re, im);
    for (let k = 1; k < size / 2; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      if (bandOf[k] >= 0) bands[f * BANDS + bandOf[k]] += p;
      level[f] += p;
    }
  }
  // Compare shapes, not loudness: every band is measured against the voice's own level.
  const loud = percentile(level, 0.9);
  const ref = db(loud);
  for (let i = 0; i < bands.length; i++) bands[i] = Math.max(-50, db(bands[i]) - ref);
  for (let f = 0; f < frames; f++) level[f] = db(level[f]) - ref;
  return { bands, level, frames, silent: loud < 1e-6 };
}

export interface TimeMap {
  /** For each 10 ms of the lead, the second of the double that belongs there. */
  at: Float32Array;
  /** Average and largest gap while both voices sound, in milliseconds. */
  averageMs: number;
  worstMs: number;
  /** 0..1: how alike the two takes are once lined up. Two different lines score low. */
  alike: number;
}

/** How well the two takes move together once lined up: what is left after each voice's own average tone is taken away. */
function likeness(a: Voice, b: Voice, heard: number[], path: Float32Array): number {
  let ab = 0;
  let aa = 1e-9;
  let bb = 1e-9;
  for (let k = 0; k < BANDS; k++) {
    const x = heard.map((i) => a.bands[i * BANDS + k]);
    const y = heard.map((i) => b.bands[Math.max(0, Math.min(b.frames - 1, i + path[i])) * BANDS + k]);
    const mx = x.reduce((s, v) => s + v, 0) / x.length;
    const my = y.reduce((s, v) => s + v, 0) / y.length;
    for (let n = 0; n < x.length; n++) { ab += (x[n] - mx) * (y[n] - my); aa += (x[n] - mx) ** 2; bb += (y[n] - my) ** 2; }
  }
  return Math.max(0, ab / Math.sqrt(aa * bb));
}

export function compareTiming(lead: Float32Array, double: Float32Array, sampleRate: number): TimeMap | null {
  const frames = Math.floor(Math.min(lead.length, double.length) / sampleRate / HOP_S);
  if (frames < 30) return null;
  const a = listen(lead, sampleRate, frames);
  const b = listen(double, sampleRate, frames);
  if (a.silent || b.silent) return null;
  const reach = Math.round(REACH_S / HOP_S);
  const width = 2 * reach + 1;
  const local = (i: number, j: number) => {
    let s = 0;
    for (let k = 0; k < BANDS; k++) {
      const d = a.bands[i * BANDS + k] - b.bands[j * BANDS + k];
      s += Math.abs(d);
      // The way each band is moving matters more than where it is: that's what a syllable is.
      if (i > 1 && j > 1) s += 0.8 * Math.abs((a.bands[i * BANDS + k] - a.bands[(i - 2) * BANDS + k]) - (b.bands[j * BANDS + k] - b.bands[(j - 2) * BANDS + k]));
    }
    return s / BANDS;
  };
  // steps: (1,1) together, (1,2) the double runs faster, (1,0) it waits. Leaving the diagonal costs a little.
  const back = new Int8Array(frames * width);
  let row = new Float64Array(width).fill(Infinity);
  for (let w = 0; w < width; w++) { const j = w - reach; if (j >= 0 && j < frames) row[w] = local(0, j) + Math.abs(j) * 0.02; }
  for (let i = 1; i < frames; i++) {
    const next = new Float64Array(width).fill(Infinity);
    for (let w = 0; w < width; w++) {
      const j = i + w - reach;
      if (j < 0 || j >= frames) continue;
      let best = row[w];
      let step = 1;
      if (w > 0 && row[w - 1] + 1.6 < best) { best = row[w - 1] + 1.6; step = 2; }
      if (w + 1 < width && row[w + 1] + 1.6 < best) { best = row[w + 1] + 1.6; step = 0; }
      if (best === Infinity) continue;
      next[w] = best + local(i, j);
      back[i * width + w] = step;
    }
    row = next;
  }
  let w = 0;
  for (let i = 1; i < width; i++) if (row[i] < row[w]) w = i;
  const path = new Float32Array(frames);
  for (let i = frames - 1; i >= 0; i--) {
    path[i] = w - reach;
    const step = back[i * width + w];
    if (i > 0) w += step === 2 ? -1 : step === 0 ? 1 : 0;
    w = Math.max(0, Math.min(width - 1, w));
  }
  // Trust the path where both voices sound, and glide between those places.
  const heard: number[] = [];
  for (let i = 0; i < frames; i++) {
    const j = Math.max(0, Math.min(frames - 1, i + path[i]));
    if (a.level[i] > -30 && b.level[j] > -30) heard.push(i);
  }
  if (heard.length < 15) return null;
  const smooth = new Float32Array(frames);
  const near: number[] = [];
  let h = 0;
  for (let i = 0; i < frames; i++) {
    while (h < heard.length && heard[h] < i - 6) h++;
    near.length = 0;
    for (let q = h; q < heard.length && heard[q] <= i + 6; q++) near.push(path[heard[q]]);
    smooth[i] = near.length >= 3 ? near.reduce((s, v) => s + v, 0) / near.length : NaN;
  }
  let last = -1;
  for (let i = 0; i <= frames; i++) {
    if (i < frames && Number.isNaN(smooth[i])) continue;
    const from = last >= 0 ? smooth[last] : i < frames ? smooth[i] : 0;
    const to = i < frames ? smooth[i] : from;
    for (let q = last + 1; q < i; q++) smooth[q] = from + ((to - from) * (q - last)) / (i - last);
    last = i;
  }
  const at = new Float32Array(frames);
  let sum = 0;
  let worst = 0;
  for (let i = 0; i < frames; i++) at[i] = i * HOP_S + smooth[i] * HOP_S;
  for (const i of heard) { const ms = Math.abs(smooth[i]) * HOP_S * 1000; sum += ms; worst = Math.max(worst, ms); }
  return { at, averageMs: sum / heard.length, worstMs: worst, alike: likeness(a, b, heard, path) };
}

/**
 * Play `input` along a time map: output second t comes from input second
 * `at(t)`. Grains overlap by half and only jump when the timing asks for it,
 * landing on the spot that carries the wave on smoothly.
 */
export function followTime(input: Float32Array[], sampleRate: number, outLength: number, at: (seconds: number) => number): Float32Array[] {
  const size = 2 * Math.round(sampleRate * 0.02);
  const hop = size / 2;
  const seek = Math.round(sampleRate * 0.011);
  const slack = Math.round(sampleRate * 0.006);
  const length = input[0].length;
  const guide = new Float32Array(length);
  for (const ch of input) for (let i = 0; i < length; i++) guide[i] += ch[i] / input.length;
  const win = Float32Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  const out = input.map(() => new Float32Array(outLength));
  const alike = (x: number, y: number) => {
    let dot = 0; let e = 1e-9;
    for (let i = 0; i < size; i += 3) {
      const u = guide[x + i] || 0;
      const v = guide[y + i] || 0;
      dot += u * v; e += v * v;
    }
    return dot / Math.sqrt(e);
  };
  let from: number | null = null;
  for (let start = -hop; start < outLength; start += hop) {
    const want = Math.round(at((start + hop) / sampleRate) * sampleRate) - hop;
    const next: number = from === null ? want : from + hop;
    let pick = next;
    if (from === null) pick = want;
    else if (Math.abs(next - want) > slack) {
      let best = -Infinity;
      let coarse = want;
      for (let p = want - seek; p <= want + seek; p += 4) { const s = alike(next, p); if (s > best) { best = s; coarse = p; } }
      pick = coarse;
      for (let p = coarse - 3; p <= coarse + 3; p++) { const s = alike(next, p); if (s > best) { best = s; pick = p; } }
    }
    from = pick;
    for (let c = 0; c < input.length; c++) {
      const src = input[c];
      const dst = out[c];
      for (let i = 0; i < size; i++) {
        const o = start + i;
        const s = pick + i;
        if (o >= 0 && o < outLength && s >= 0 && s < length) dst[o] += src[s] * win[i];
      }
    }
  }
  return out;
}

export interface LineUpResult { channels: Float32Array[]; before: TimeMap; after: TimeMap }

/** `tight` 1 lands on the lead; lower keeps some of the double's own feel. Null when the takes can't be compared. */
export function lineUp(lead: Float32Array, double: Float32Array[], sampleRate: number, tight = 1): LineUpResult | null {
  const mono = mixDown(double);
  const before = compareTiming(lead, mono, sampleRate);
  if (!before) return null;
  const { at } = before;
  const time = (t: number) => {
    const x = Math.max(0, Math.min(at.length - 1, t / HOP_S));
    const i = Math.min(at.length - 2, Math.floor(x));
    const shift = at[i] - i * HOP_S + (x - i) * (at[i + 1] - at[i] - HOP_S);
    return t + shift * tight;
  };
  const channels = followTime(double, sampleRate, double[0].length, time);
  const after = compareTiming(lead, mixDown(channels), sampleRate);
  return after ? { channels, before, after } : null;
}

export function mixDown(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0];
  const out = new Float32Array(channels[0].length);
  for (const ch of channels) for (let i = 0; i < out.length; i++) out[i] += ch[i] / channels.length;
  return out;
}

/**
 * A second pass of the same voice, the way a person would sing it again: a few
 * milliseconds early here and late there, and a few cents off.
 */
export function makeDouble(input: Float32Array[], sampleRate: number, side: -1 | 1): Float32Array[] {
  const cents = side * 7;
  const ratio = Math.pow(2, cents / 1200);
  const length = input[0].length;
  const late = side < 0 ? 0.016 : 0.022;
  // Slow drifts at rates that never line up with each other or with the other double.
  const drift = (t: number) => 0.007 * Math.sin(2 * Math.PI * 0.23 * t + side) + 0.004 * Math.sin(2 * Math.PI * 0.61 * t + 2 * side);
  const stretched = followTime(input, sampleRate, Math.ceil(length * ratio) + 8, (t) => t / ratio - late + drift(t));
  return stretched.map((ch) => {
    const tuned = resampleMono(ch, ratio);
    const out = new Float32Array(length);
    out.set(tuned.subarray(0, length));
    return out;
  });
}
