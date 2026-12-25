/**
 * Stock sound library: drum kits, 808s, keys, bells, pads, risers and drops
 * that ship with the studio.
 *
 * Every sound is synthesized here, in plain TypeScript, from oscillators,
 * filtered noise and envelopes. There are no third-party sample files, so
 * there is nothing to license and nothing to download: a sound is rendered
 * the first time it is previewed or placed, at the engine's own sample rate,
 * and cached. Renders are deterministic (seeded noise), so the same id gives
 * the same samples on every device and in every export.
 */

import { mulberry32, hashString } from './dsp/rng';
import type { TrackRole } from './types';

export type StockCategory = 'kick' | '808' | 'snare' | 'clap' | 'hat' | 'open-hat' | 'perc' | 'cymbal' | 'keys' | 'bell' | 'pad' | 'fx';

export interface StockSound {
  id: string;
  name: string;
  category: StockCategory;
  /** The kit or style it belongs to, shown next to the name and matched by search. */
  pack: string;
  /** MIDI note the sound is pitched at, for pitched one-shots (808s, keys, bells, pads). */
  rootNote?: number;
  /** Approximate length in seconds (the render is trimmed of trailing silence). */
  seconds: number;
}

export interface StockRender {
  channels: Float32Array[];
  sampleRate: number;
}

export const STOCK_CATEGORIES: Array<{ id: StockCategory; label: string }> = [
  { id: 'kick', label: 'Kicks' },
  { id: '808', label: '808s' },
  { id: 'snare', label: 'Snares' },
  { id: 'clap', label: 'Claps' },
  { id: 'hat', label: 'Hats' },
  { id: 'open-hat', label: 'Open hats' },
  { id: 'perc', label: 'Percs' },
  { id: 'cymbal', label: 'Cymbals' },
  { id: 'keys', label: 'Keys' },
  { id: 'bell', label: 'Bells' },
  { id: 'pad', label: 'Pads' },
  { id: 'fx', label: 'Risers & drops' },
];

// ───────────────────────── DSP primitives ─────────────────────────

const TAU = Math.PI * 2;
const hz = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12);

type BiquadKind = 'lowpass' | 'highpass' | 'bandpass';

/** RBJ cookbook biquad, applied in place. Bandpass is the constant 0 dB peak form. */
function biquad(x: Float32Array, sr: number, kind: BiquadKind, freq: number, q = 0.707): Float32Array {
  const f = Math.min(freq, sr * 0.45);
  const w = (TAU * f) / sr;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  let b0: number, b1: number, b2: number;
  if (kind === 'lowpass') { b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2; }
  else if (kind === 'highpass') { b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2; }
  else { b0 = alpha; b1 = 0; b2 = -alpha; }
  const a0 = 1 + alpha;
  const a1 = -2 * cos;
  const a2 = 1 - alpha;
  const nb0 = b0 / a0, nb1 = b1 / a0, nb2 = b2 / a0, na1 = a1 / a0, na2 = a2 / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const xi = x[i];
    const y = nb0 * xi + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2;
    x2 = x1; x1 = xi; y2 = y1; y1 = y;
    x[i] = y;
  }
  return x;
}

function noise(n: number, seed: string): Float32Array {
  const rnd = mulberry32(hashString(seed));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = rnd() * 2 - 1;
  return out;
}

/** Exponential decay to -60 dB over `t60` seconds, with a short linear attack. */
function expEnv(t: number, t60: number, attack = 0.001): number {
  if (t < attack) return t / attack;
  return Math.exp((-6.9078 * (t - attack)) / t60);
}

/** Band-limited sawtooth (polyBLEP) so pads stay clean in the high octaves. */
function polyBlep(t: number, dt: number): number {
  if (t < dt) { const x = t / dt; return x + x - x * x - 1; }
  if (t > 1 - dt) { const x = (t - 1) / dt; return x * x + x + x + 1; }
  return 0;
}

function drive(x: Float32Array, amount: number): void {
  if (amount <= 0) return;
  const k = 1 + amount * 6;
  const norm = Math.tanh(k);
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh(k * x[i]) / norm;
}

function mixInto(dst: Float32Array, src: Float32Array, gain = 1): void {
  const n = Math.min(dst.length, src.length);
  for (let i = 0; i < n; i++) dst[i] += src[i] * gain;
}

/** Peak-normalize to -1 dBFS and fade the last 5 ms so a one-shot never ends on a click. */
function finish(chs: Float32Array[], sr: number): Float32Array[] {
  let peak = 0;
  for (const c of chs) for (let i = 0; i < c.length; i++) { const a = Math.abs(c[i]); if (a > peak) peak = a; }
  const g = peak > 0 ? 0.891 / peak : 0;
  const fade = Math.min(chs[0].length, Math.floor(sr * 0.005));
  for (const c of chs) {
    for (let i = 0; i < c.length; i++) c[i] *= g;
    for (let i = 0; i < fade; i++) c[c.length - 1 - i] *= i / fade;
  }
  return trimTail(chs, sr);
}

/** Drop trailing samples below -66 dB, keeping at least 50 ms. */
function trimTail(chs: Float32Array[], sr: number): Float32Array[] {
  const floor = 0.0005;
  let end = chs[0].length;
  while (end > sr * 0.05 && chs.every((c) => Math.abs(c[end - 1]) < floor)) end--;
  if (end === chs[0].length) return chs;
  const fade = Math.min(end, Math.floor(sr * 0.005));
  return chs.map((c) => {
    const out = c.slice(0, end);
    for (let i = 0; i < fade; i++) out[end - 1 - i] *= i / fade;
    return out;
  });
}

const len = (sr: number, seconds: number) => Math.max(1, Math.round(sr * seconds));

// ───────────────────────── Voices ─────────────────────────

interface KickSpec { f0: number; f1: number; sweep: number; decay: number; click: number; drive: number; seconds: number }

function kick(sr: number, s: KickSpec, seed: string): Float32Array[] {
  const n = len(sr, s.seconds);
  const out = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = s.f1 + (s.f0 - s.f1) * Math.exp(-t / s.sweep);
    ph += (TAU * f) / sr;
    out[i] = Math.sin(ph) * expEnv(t, s.decay, 0.0015);
  }
  if (s.click > 0) {
    const c = biquad(noise(n, seed), sr, 'highpass', 3000, 0.7);
    for (let i = 0; i < n; i++) c[i] *= expEnv(i / sr, 0.012, 0.0003);
    mixInto(out, c, s.click);
  }
  drive(out, s.drive);
  return finish([out], sr);
}

interface Spec808 { note: number; decay: number; drive: number; punch: number; slideTo?: number; slideAt?: number; seconds: number }

/** Tuned sub with a fast pitch drop for punch, optional slide (drill), and saturation for harmonics. */
function eight08(sr: number, s: Spec808): Float32Array[] {
  const n = len(sr, s.seconds);
  const out = new Float32Array(n);
  const base = hz(s.note);
  const slide = s.slideTo !== undefined ? hz(s.slideTo) : base;
  const slideAt = s.slideAt ?? 0.25;
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    let f = base;
    if (s.slideTo !== undefined && t > slideAt) f = slide + (base - slide) * Math.exp(-(t - slideAt) / 0.06);
    f *= 1 + s.punch * Math.exp(-t / 0.018);
    ph += (TAU * f) / sr;
    out[i] = Math.sin(ph) * expEnv(t, s.decay, 0.002);
  }
  drive(out, s.drive);
  return finish([out], sr);
}

interface SnareSpec { tone: number; toneDecay: number; toneLevel: number; noiseHp: number; noiseLp: number; noiseDecay: number; noiseLevel: number; drive: number; seconds: number }

function snare(sr: number, s: SnareSpec, seed: string): Float32Array[] {
  const n = len(sr, s.seconds);
  const out = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = s.tone * (1 + 0.35 * Math.exp(-t / 0.01));
    ph += (TAU * f) / sr;
    out[i] = (Math.sin(ph) + 0.4 * Math.sin(ph * 1.6)) * expEnv(t, s.toneDecay) * s.toneLevel;
  }
  const nz = biquad(biquad(noise(n, seed), sr, 'highpass', s.noiseHp, 0.7), sr, 'lowpass', s.noiseLp, 0.7);
  for (let i = 0; i < n; i++) nz[i] *= expEnv(i / sr, s.noiseDecay);
  mixInto(out, nz, s.noiseLevel);
  drive(out, s.drive);
  return finish([out], sr);
}

interface ClapSpec { freq: number; q: number; bursts: number; gap: number; tail: number; seconds: number; width: number }

/** Several short bandpassed noise bursts, then a longer tail. Slightly different noise per side for width. */
function clap(sr: number, s: ClapSpec, seed: string): Float32Array[] {
  const n = len(sr, s.seconds);
  const side = (k: string) => {
    const nz = biquad(noise(n, seed + k), sr, 'bandpass', s.freq, s.q);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let env = 0;
      for (let b = 0; b < s.bursts; b++) {
        const tb = t - b * s.gap;
        if (tb >= 0) env = Math.max(env, expEnv(tb, b === s.bursts - 1 ? s.tail : 0.03, 0.0005));
      }
      out[i] = nz[i] * env;
    }
    return out;
  };
  const l = side('L');
  const r = side('R');
  for (let i = 0; i < n; i++) { const m = (l[i] + r[i]) / 2; l[i] = m + (l[i] - m) * s.width; r[i] = m + (r[i] - m) * s.width; }
  return finish([l, r], sr);
}

/** 808-style metal: six detuned square waves through a bandpass, plus a little noise. */
const METAL = [205.3, 304.4, 369.6, 522.7, 540, 800];

function metallic(sr: number, n: number, scale: number): Float32Array {
  const out = new Float32Array(n);
  const ph = new Array<number>(METAL.length).fill(0);
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let k = 0; k < METAL.length; k++) {
      ph[k] += (METAL[k] * scale) / sr;
      ph[k] -= Math.floor(ph[k]);
      v += ph[k] < 0.5 ? 1 : -1;
    }
    out[i] = v / METAL.length;
  }
  return out;
}

interface HatSpec { scale: number; hp: number; bp: number; decay: number; noise: number; seconds: number }

function hat(sr: number, s: HatSpec, seed: string): Float32Array[] {
  const n = len(sr, s.seconds);
  const m = metallic(sr, n, s.scale);
  mixInto(m, noise(n, seed), s.noise);
  biquad(m, sr, 'bandpass', s.bp, 0.9);
  biquad(m, sr, 'highpass', s.hp, 0.7);
  for (let i = 0; i < n; i++) m[i] *= expEnv(i / sr, s.decay, 0.0005);
  return finish([m], sr);
}

function cymbal(sr: number, s: { scale: number; hp: number; decay: number; noise: number; seconds: number; bell?: number }, seed: string): Float32Array[] {
  const n = len(sr, s.seconds);
  const l = metallic(sr, n, s.scale);
  const r = metallic(sr, n, s.scale * 1.013);
  mixInto(l, noise(n, seed + 'L'), s.noise);
  mixInto(r, noise(n, seed + 'R'), s.noise);
  for (const c of [l, r]) {
    biquad(c, sr, 'highpass', s.hp, 0.6);
    for (let i = 0; i < n; i++) c[i] *= expEnv(i / sr, s.decay, 0.002);
  }
  if (s.bell) {
    let ph = 0;
    for (let i = 0; i < n; i++) {
      ph += (TAU * 2400) / sr;
      const v = Math.sin(ph) * expEnv(i / sr, s.decay * 0.6) * s.bell;
      l[i] += v; r[i] += v;
    }
  }
  return finish([l, r], sr);
}

function tone(sr: number, s: { f0: number; f1: number; sweep: number; decay: number; noise?: number; seconds: number }, seed: string): Float32Array[] {
  const n = len(sr, s.seconds);
  const out = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = s.f1 + (s.f0 - s.f1) * Math.exp(-t / s.sweep);
    ph += (TAU * f) / sr;
    out[i] = Math.sin(ph) * expEnv(t, s.decay, 0.0008);
  }
  if (s.noise) {
    const nz = biquad(noise(n, seed), sr, 'bandpass', s.f0 * 2, 1.5);
    for (let i = 0; i < n; i++) nz[i] *= expEnv(i / sr, 0.02, 0.0005);
    mixInto(out, nz, s.noise);
  }
  return finish([out], sr);
}

function cowbell(sr: number, seconds: number): Float32Array[] {
  const n = len(sr, seconds);
  const out = new Float32Array(n);
  let a = 0, b = 0;
  for (let i = 0; i < n; i++) {
    a += 562 / sr; a -= Math.floor(a);
    b += 845 / sr; b -= Math.floor(b);
    out[i] = ((a < 0.5 ? 1 : -1) + (b < 0.5 ? 1 : -1)) * 0.5;
  }
  biquad(out, sr, 'bandpass', 900, 2.5);
  for (let i = 0; i < n; i++) { const t = i / sr; out[i] *= t < 0.02 ? expEnv(t, 0.06, 0.0005) : expEnv(t, 0.35, 0.0005); }
  return finish([out], sr);
}

function shaker(sr: number, seconds: number, seed: string): Float32Array[] {
  const n = len(sr, seconds);
  const out = biquad(biquad(noise(n, seed), sr, 'bandpass', 6500, 1.2), sr, 'highpass', 3500, 0.7);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const env = t < 0.03 ? t / 0.03 : Math.exp((-6.9 * (t - 0.03)) / 0.09);
    out[i] *= env;
  }
  return finish([out], sr);
}

/** Electric piano: two-operator FM (1:1) with a decaying index, plus a short high "tine". */
function ePiano(sr: number, notes: number[], seconds: number, bright: number): Float32Array[] {
  const n = len(sr, seconds);
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  notes.forEach((note, k) => {
    const f = hz(note);
    const pan = notes.length > 1 ? (k / (notes.length - 1) - 0.5) * 0.5 : 0;
    const decay = 2.6 - Math.min(1.6, (note - 48) * 0.03);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const idx = (0.6 + bright * 2.4 * Math.exp(-t / 0.25));
      const mod = Math.sin(TAU * f * t) * idx;
      let v = Math.sin(TAU * f * t + mod) * expEnv(t, decay, 0.002);
      v += Math.sin(TAU * f * 14 * t) * 0.08 * bright * expEnv(t, 0.08, 0.0005);
      v += Math.sin(TAU * f * 0.5 * t) * 0.15 * expEnv(t, decay * 0.8, 0.003);
      l[i] += v * (1 - pan); r[i] += v * (1 + pan);
    }
  });
  return finish([l, r], sr);
}

/** Piano-like additive tone: stretched (inharmonic) partials, upper ones dying faster, slight detune per side. */
function softPiano(sr: number, notes: number[], seconds: number): Float32Array[] {
  const n = len(sr, seconds);
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  const B = 0.0004;
  notes.forEach((note) => {
    const f = hz(note);
    for (let p = 1; p <= 10; p++) {
      const fp = f * p * Math.sqrt(1 + B * p * p);
      if (fp > sr * 0.45) break;
      const amp = 1 / Math.pow(p, 1.4);
      const decay = 3.2 / (1 + (p - 1) * 0.45);
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const e = expEnv(t, decay, 0.003) * amp;
        l[i] += Math.sin(TAU * fp * t) * e;
        r[i] += Math.sin(TAU * fp * 1.0007 * t) * e;
      }
    }
  });
  const lp = 2800;
  biquad(l, sr, 'lowpass', lp, 0.6);
  biquad(r, sr, 'lowpass', lp, 0.6);
  return finish([l, r], sr);
}

/** FM bell: carrier with an inharmonic modulator (ratio 3.5) and a slowly falling index. */
function fmBell(sr: number, notes: number[], seconds: number, ratio: number, index: number, decay: number, detune = 0): Float32Array[] {
  const n = len(sr, seconds);
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  notes.forEach((note) => {
    const f = hz(note);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const idx = index * Math.exp(-t / (decay * 0.35));
      const e = expEnv(t, decay, 0.001);
      l[i] += Math.sin(TAU * f * t + idx * Math.sin(TAU * f * ratio * t)) * e;
      r[i] += Math.sin(TAU * f * (1 + detune) * t + idx * Math.sin(TAU * f * (1 + detune) * ratio * t)) * e;
    }
  });
  return finish([l, r], sr);
}

/** Glockenspiel / music box: additive bar partials (1, 2.76, 5.40, 8.93). */
function bars(sr: number, notes: number[], seconds: number, decay: number): Float32Array[] {
  const n = len(sr, seconds);
  const out = new Float32Array(n);
  const partials: Array<[number, number, number]> = [[1, 1, 1], [2.76, 0.45, 0.5], [5.4, 0.22, 0.25], [8.93, 0.1, 0.12]];
  notes.forEach((note) => {
    const f = hz(note);
    for (const [ratio, amp, dk] of partials) {
      if (f * ratio > sr * 0.45) continue;
      for (let i = 0; i < n; i++) { const t = i / sr; out[i] += Math.sin(TAU * f * ratio * t) * amp * expEnv(t, decay * dk, 0.0008); }
    }
  });
  return finish([out, out.slice()], sr);
}

/**
 * Pad: three detuned band-limited saws per note, split left and right, through
 * a lowpass, with a slow attack and release. `formant` adds two vowel bands.
 */
function pad(sr: number, notes: number[], seconds: number, s: { cutoff: number; attack: number; release: number; detune: number; formant?: boolean }): Float32Array[] {
  const n = len(sr, seconds);
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  const det = [-s.detune, 0, s.detune];
  notes.forEach((note) => {
    const f0 = hz(note);
    det.forEach((cents, v) => {
      const f = f0 * Math.pow(2, cents / 1200);
      const dt = f / sr;
      let ph = (v * 0.37 + note * 0.11) % 1;
      const gl = v === 0 ? 1 : v === 1 ? 0.6 : 0.2;
      const gr = v === 2 ? 1 : v === 1 ? 0.6 : 0.2;
      for (let i = 0; i < n; i++) {
        const saw = 2 * ph - 1 - polyBlep(ph, dt);
        ph += dt; if (ph >= 1) ph -= 1;
        l[i] += saw * gl; r[i] += saw * gr;
      }
    });
  });
  for (const c of [l, r]) {
    if (s.formant) {
      const a = biquad(c.slice(), sr, 'bandpass', 700, 3);
      const b = biquad(c.slice(), sr, 'bandpass', 1150, 3);
      for (let i = 0; i < n; i++) c[i] = a[i] + b[i] * 0.6;
    }
    biquad(c, sr, 'lowpass', s.cutoff, 0.8);
    const hold = seconds - s.release;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let e = t < s.attack ? t / s.attack : 1;
      if (t > hold) e *= Math.max(0, 1 - (t - hold) / s.release);
      c[i] *= e;
    }
  }
  return finish([l, r], sr);
}

/** One-pole sweep through `cutoff(t)`, low or high side. */
function sweepFilter(x: Float32Array, sr: number, cutoff: (t: number) => number, high = false): Float32Array {
  let a = 0;
  let b = 0;
  let k = 0;
  for (let i = 0; i < x.length; i++) {
    if (i % 32 === 0) k = 1 - Math.exp((-TAU * Math.min(cutoff(i / sr), sr * 0.45)) / sr);
    a += k * (x[i] - a);
    b += k * (a - b);
    x[i] = high ? x[i] - b : b;
  }
  return x;
}

interface SweepSpec { seconds: number; from: number; to: number; noise: number; tone: number; up: boolean; pulse?: number }

/** Riser or fall: noise opening up (or closing) with a gliding pair of saws under it. */
function sweep(sr: number, s: SweepSpec, seed: string): Float32Array[] {
  const n = len(sr, s.seconds);
  const pos = (t: number) => (s.up ? t / s.seconds : 1 - t / s.seconds);
  return finish(['L', 'R'].map((side, k) => {
    const nz = sweepFilter(noise(n, seed + side), sr, (t) => 300 * Math.pow(36, pos(t)));
    const out = new Float32Array(n);
    let a = 0.1 + k * 0.3;
    let b = 0.6;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const p = pos(t);
      const f = s.from * Math.pow(s.to / s.from, s.up ? p : 1 - p);
      const da = f / sr;
      const db = (f * (k ? 1.008 : 0.992)) / sr;
      const saw = 2 * a - 1 - polyBlep(a, da) + 2 * b - 1 - polyBlep(b, db);
      a += da; if (a >= 1) a -= 1;
      b += db; if (b >= 1) b -= 1;
      // Pulses get closer together as a riser climbs.
      const gate = s.pulse ? 0.45 + 0.55 * Math.max(0, Math.cos(TAU * s.pulse * (t + (t * t) / s.seconds))) : 1;
      out[i] = (nz[i] * s.noise * 2.2 + saw * 0.5 * s.tone) * Math.pow(p, 1.8) * gate;
    }
    return out;
  }), sr);
}

/** Deep hit: a falling sub, a thump of low noise and a long dark tail. */
function boom(sr: number, s: { f0: number; f1: number; decay: number; tail: number; seconds: number; drive: number }, seed: string): Float32Array[] {
  const n = len(sr, s.seconds);
  return finish(['L', 'R'].map((side) => {
    const out = new Float32Array(n);
    let ph = 0;
    const nz = sweepFilter(noise(n, seed + side), sr, (t) => 90 + 2600 * Math.exp(-t / 0.12));
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      ph += (TAU * (s.f1 + (s.f0 - s.f1) * Math.exp(-t / 0.09))) / sr;
      out[i] = Math.sin(ph) * expEnv(t, s.decay, 0.002) + nz[i] * (2.4 * expEnv(t, 0.25, 0.001) + s.tail * expEnv(t, s.decay * 1.3, 0.004));
    }
    drive(out, s.drive);
    return out;
  }), sr);
}

/** The big trailer horn: low stacked saws that open, growl and fall away. */
function horn(sr: number, notes: number[], seconds: number): Float32Array[] {
  const n = len(sr, seconds);
  return finish([-1, 1].map((side) => {
    const out = new Float32Array(n);
    notes.forEach((note, j) => {
      for (const cents of [-14, -5, 6, 13]) {
        const f = hz(note) * Math.pow(2, (cents * side + j) / 1200);
        const dt = f / sr;
        let ph = (cents * 0.071 + note * 0.13 + 2) % 1;
        for (let i = 0; i < n; i++) { out[i] += (2 * ph - 1 - polyBlep(ph, dt)) / (1 + j * 0.35); ph += dt; if (ph >= 1) ph -= 1; }
      }
    });
    sweepFilter(out, sr, (t) => 140 + 2600 * Math.min(1, t / 0.12) * Math.exp(-t / (seconds * 0.35)));
    let top = 1e-6;
    for (let i = 0; i < n; i++) top = Math.max(top, Math.abs(out[i]));
    for (let i = 0; i < n; i++) { const t = i / sr; out[i] = (out[i] / top) * Math.min(1, t / 0.03) * expEnv(t, seconds * 0.95, 0.001); }
    drive(out, 0.55);
    return out;
  }), sr);
}

/** Little game sounds: a run of short notes, each able to slide. */
function blips(sr: number, s: { notes: number[]; step: number; ring: number; slide?: number; duty?: number }): Float32Array[] {
  const n = len(sr, s.step * (s.notes.length - 1) + s.ring);
  const out = new Float32Array(n);
  s.notes.forEach((note, k) => {
    const last = k === s.notes.length - 1;
    const from = Math.round(k * s.step * sr);
    const to = last ? n : Math.round((k + 1) * s.step * sr);
    const hold = (to - from) / sr;
    let ph = 0;
    for (let i = from; i < to; i++) {
      const t = (i - from) / sr;
      const f = hz(note + (s.slide || 0) * (t / hold));
      const d = s.duty ?? 0.5;
      const dt = f / sr;
      // A pulse is two saws a duty apart, which keeps it free of aliasing.
      const q = (ph + 1 - d) % 1;
      const v = (2 * ph - 1 - polyBlep(ph, dt)) - (2 * q - 1 - polyBlep(q, dt));
      ph += dt; if (ph >= 1) ph -= 1;
      out[i] += v * expEnv(t, last ? s.ring : s.step * 1.6, 0.0015) * Math.min(1, (hold - t) / 0.003);
    }
  });
  biquad(out, sr, 'lowpass', 9000, 0.7);
  return finish([out], sr);
}

// ───────────────────────── Catalog ─────────────────────────

type Render = (sr: number, id: string) => Float32Array[];
interface Entry extends StockSound { render: Render }

// Chord voicings (MIDI notes).
const Cm7 = [48, 51, 55, 58];
const Abmaj7 = [44, 51, 55, 60];
const Fm9 = [41, 48, 51, 55, 56];
const Ebmaj = [51, 55, 58];
const Gm = [43, 50, 55, 58];

const ENTRIES: Entry[] = [
  // Kicks
  { id: 'kick-trap-punch', name: 'Trap Kick Punch', category: 'kick', pack: 'Trap', seconds: 0.5, render: (sr, id) => kick(sr, { f0: 170, f1: 48, sweep: 0.03, decay: 0.42, click: 0.35, drive: 0.35, seconds: 0.5 }, id) },
  { id: 'kick-trap-sub', name: 'Trap Kick Sub', category: 'kick', pack: 'Trap', seconds: 0.8, render: (sr, id) => kick(sr, { f0: 140, f1: 44, sweep: 0.045, decay: 0.7, click: 0.2, drive: 0.2, seconds: 0.8 }, id) },
  { id: 'kick-drill-hard', name: 'Drill Kick Hard', category: 'kick', pack: 'Drill', seconds: 0.45, render: (sr, id) => kick(sr, { f0: 210, f1: 52, sweep: 0.022, decay: 0.32, click: 0.55, drive: 0.6, seconds: 0.45 }, id) },
  { id: 'kick-boombap-dusty', name: 'Boom Bap Kick Dusty', category: 'kick', pack: 'Boom Bap', seconds: 0.45, render: (sr, id) => kick(sr, { f0: 120, f1: 55, sweep: 0.04, decay: 0.3, click: 0.25, drive: 0.5, seconds: 0.45 }, id) },
  { id: 'kick-house-thump', name: 'House Kick Thump', category: 'kick', pack: 'House', seconds: 0.45, render: (sr, id) => kick(sr, { f0: 190, f1: 50, sweep: 0.028, decay: 0.38, click: 0.3, drive: 0.25, seconds: 0.45 }, id) },
  { id: 'kick-lofi-soft', name: 'Lo-fi Kick Soft', category: 'kick', pack: 'Lo-fi', seconds: 0.4, render: (sr, id) => kick(sr, { f0: 110, f1: 52, sweep: 0.035, decay: 0.28, click: 0.08, drive: 0.15, seconds: 0.4 }, id) },

  // 808s (root note tagged so the sampler and drum grid can retune them)
  { id: '808-long-f', name: '808 Long (F)', category: '808', pack: 'Trap', rootNote: 29, seconds: 2.4, render: (sr) => eight08(sr, { note: 29, decay: 2.2, drive: 0.25, punch: 1.2, seconds: 2.4 }) },
  { id: '808-long-c', name: '808 Long (C)', category: '808', pack: 'Trap', rootNote: 36, seconds: 2.4, render: (sr) => eight08(sr, { note: 36, decay: 2.2, drive: 0.25, punch: 1.0, seconds: 2.4 }) },
  { id: '808-short-g', name: '808 Short (G)', category: '808', pack: 'Trap', rootNote: 31, seconds: 0.8, render: (sr) => eight08(sr, { note: 31, decay: 0.7, drive: 0.35, punch: 1.4, seconds: 0.8 }) },
  { id: '808-dist-d', name: '808 Distorted (D)', category: '808', pack: 'Trap', rootNote: 38, seconds: 1.8, render: (sr) => eight08(sr, { note: 38, decay: 1.6, drive: 0.9, punch: 1.1, seconds: 1.8 }) },
  { id: '808-drill-slide', name: '808 Drill Slide (F# to C#)', category: '808', pack: 'Drill', rootNote: 30, seconds: 1.6, render: (sr) => eight08(sr, { note: 30, slideTo: 25, slideAt: 0.3, decay: 1.5, drive: 0.55, punch: 1.0, seconds: 1.6 }) },
  { id: '808-drill-punch-a', name: '808 Drill Punch (A)', category: '808', pack: 'Drill', rootNote: 33, seconds: 1.2, render: (sr) => eight08(sr, { note: 33, decay: 1.1, drive: 0.6, punch: 1.8, seconds: 1.2 }) },
  { id: '808-clean-e', name: '808 Clean Sub (E)', category: '808', pack: 'R&B', rootNote: 28, seconds: 2, render: (sr) => eight08(sr, { note: 28, decay: 1.8, drive: 0.05, punch: 0.6, seconds: 2 }) },

  // Snares
  { id: 'snare-trap-crack', name: 'Trap Snare Crack', category: 'snare', pack: 'Trap', seconds: 0.35, render: (sr, id) => snare(sr, { tone: 210, toneDecay: 0.1, toneLevel: 0.5, noiseHp: 1800, noiseLp: 11000, noiseDecay: 0.2, noiseLevel: 0.9, drive: 0.4, seconds: 0.35 }, id) },
  { id: 'snare-drill-rim', name: 'Drill Snare Tight', category: 'snare', pack: 'Drill', seconds: 0.25, render: (sr, id) => snare(sr, { tone: 260, toneDecay: 0.06, toneLevel: 0.6, noiseHp: 2500, noiseLp: 12000, noiseDecay: 0.12, noiseLevel: 0.8, drive: 0.6, seconds: 0.25 }, id) },
  { id: 'snare-boombap-fat', name: 'Boom Bap Snare Fat', category: 'snare', pack: 'Boom Bap', seconds: 0.4, render: (sr, id) => snare(sr, { tone: 180, toneDecay: 0.15, toneLevel: 0.7, noiseHp: 900, noiseLp: 7000, noiseDecay: 0.25, noiseLevel: 0.7, drive: 0.55, seconds: 0.4 }, id) },
  { id: 'snare-lofi-brush', name: 'Lo-fi Snare Brushy', category: 'snare', pack: 'Lo-fi', seconds: 0.35, render: (sr, id) => snare(sr, { tone: 200, toneDecay: 0.05, toneLevel: 0.25, noiseHp: 1200, noiseLp: 5500, noiseDecay: 0.28, noiseLevel: 0.9, drive: 0.1, seconds: 0.35 }, id) },
  { id: 'snare-house-snap', name: 'House Snare Snap', category: 'snare', pack: 'House', seconds: 0.3, render: (sr, id) => snare(sr, { tone: 240, toneDecay: 0.08, toneLevel: 0.45, noiseHp: 2200, noiseLp: 14000, noiseDecay: 0.16, noiseLevel: 0.85, drive: 0.3, seconds: 0.3 }, id) },

  // Claps
  { id: 'clap-trap-wide', name: 'Trap Clap Wide', category: 'clap', pack: 'Trap', seconds: 0.45, render: (sr, id) => clap(sr, { freq: 1250, q: 1.1, bursts: 4, gap: 0.011, tail: 0.25, seconds: 0.45, width: 1.4 }, id) },
  { id: 'clap-drill-tight', name: 'Drill Clap Tight', category: 'clap', pack: 'Drill', seconds: 0.3, render: (sr, id) => clap(sr, { freq: 1500, q: 1.4, bursts: 3, gap: 0.008, tail: 0.13, seconds: 0.3, width: 1.1 }, id) },
  { id: 'clap-house-big', name: 'House Clap Big', category: 'clap', pack: 'House', seconds: 0.6, render: (sr, id) => clap(sr, { freq: 1100, q: 0.9, bursts: 4, gap: 0.013, tail: 0.4, seconds: 0.6, width: 1.6 }, id) },
  { id: 'clap-snap', name: 'Finger Snap', category: 'clap', pack: 'R&B', seconds: 0.2, render: (sr, id) => clap(sr, { freq: 2600, q: 2.2, bursts: 1, gap: 0, tail: 0.07, seconds: 0.2, width: 1 }, id) },

  // Closed hats
  { id: 'hat-trap-tick', name: 'Trap Hat Tick', category: 'hat', pack: 'Trap', seconds: 0.08, render: (sr, id) => hat(sr, { scale: 1, hp: 8000, bp: 10500, decay: 0.045, noise: 0.25, seconds: 0.08 }, id) },
  { id: 'hat-trap-crisp', name: 'Trap Hat Crisp', category: 'hat', pack: 'Trap', seconds: 0.12, render: (sr, id) => hat(sr, { scale: 1.08, hp: 7000, bp: 9500, decay: 0.08, noise: 0.4, seconds: 0.12 }, id) },
  { id: 'hat-drill-shuffle', name: 'Drill Hat Shuffle', category: 'hat', pack: 'Drill', seconds: 0.1, render: (sr, id) => hat(sr, { scale: 0.95, hp: 6500, bp: 9000, decay: 0.06, noise: 0.5, seconds: 0.1 }, id) },
  { id: 'hat-boombap-dusty', name: 'Boom Bap Hat Dusty', category: 'hat', pack: 'Boom Bap', seconds: 0.12, render: (sr, id) => hat(sr, { scale: 0.9, hp: 5500, bp: 8000, decay: 0.07, noise: 0.7, seconds: 0.12 }, id) },
  { id: 'hat-lofi-soft', name: 'Lo-fi Hat Soft', category: 'hat', pack: 'Lo-fi', seconds: 0.1, render: (sr, id) => hat(sr, { scale: 0.85, hp: 5000, bp: 7000, decay: 0.05, noise: 0.8, seconds: 0.1 }, id) },

  // Open hats
  { id: 'ohat-trap', name: 'Trap Open Hat', category: 'open-hat', pack: 'Trap', seconds: 0.5, render: (sr, id) => hat(sr, { scale: 1, hp: 7000, bp: 9500, decay: 0.38, noise: 0.35, seconds: 0.5 }, id) },
  { id: 'ohat-house', name: 'House Open Hat', category: 'open-hat', pack: 'House', seconds: 0.4, render: (sr, id) => hat(sr, { scale: 1.1, hp: 7500, bp: 10000, decay: 0.28, noise: 0.5, seconds: 0.4 }, id) },
  { id: 'ohat-drill', name: 'Drill Open Hat', category: 'open-hat', pack: 'Drill', seconds: 0.35, render: (sr, id) => hat(sr, { scale: 0.95, hp: 6500, bp: 9000, decay: 0.24, noise: 0.45, seconds: 0.35 }, id) },

  // Percussion
  { id: 'perc-rim', name: 'Rimshot', category: 'perc', pack: 'Drill', seconds: 0.12, render: (sr, id) => tone(sr, { f0: 1750, f1: 1650, sweep: 0.01, decay: 0.05, noise: 0.6, seconds: 0.12 }, id) },
  { id: 'perc-cowbell', name: 'Cowbell', category: 'perc', pack: 'Trap', seconds: 0.5, render: (sr) => cowbell(sr, 0.5) },
  { id: 'perc-shaker', name: 'Shaker', category: 'perc', pack: 'Lo-fi', seconds: 0.18, render: (sr, id) => shaker(sr, 0.18, id) },
  { id: 'perc-tom-low', name: 'Low Tom', category: 'perc', pack: 'Boom Bap', seconds: 0.5, render: (sr, id) => tone(sr, { f0: 160, f1: 95, sweep: 0.06, decay: 0.42, seconds: 0.5 }, id) },
  { id: 'perc-tom-high', name: 'High Tom', category: 'perc', pack: 'Boom Bap', seconds: 0.4, render: (sr, id) => tone(sr, { f0: 260, f1: 170, sweep: 0.05, decay: 0.32, seconds: 0.4 }, id) },
  { id: 'perc-conga', name: 'Conga Hit', category: 'perc', pack: 'Afro', seconds: 0.35, render: (sr, id) => tone(sr, { f0: 330, f1: 280, sweep: 0.02, decay: 0.25, noise: 0.2, seconds: 0.35 }, id) },
  { id: 'perc-woodblock', name: 'Woodblock', category: 'perc', pack: 'Drill', seconds: 0.12, render: (sr, id) => tone(sr, { f0: 980, f1: 900, sweep: 0.01, decay: 0.07, noise: 0.15, seconds: 0.12 }, id) },

  // Cymbals
  { id: 'cym-crash', name: 'Crash', category: 'cymbal', pack: 'Kit', seconds: 2.2, render: (sr, id) => cymbal(sr, { scale: 1.3, hp: 4000, decay: 1.9, noise: 0.9, seconds: 2.2 }, id) },
  { id: 'cym-ride', name: 'Ride', category: 'cymbal', pack: 'Kit', seconds: 1.4, render: (sr, id) => cymbal(sr, { scale: 1.6, hp: 5500, decay: 1.2, noise: 0.25, seconds: 1.4, bell: 0.15 }, id) },
  { id: 'cym-reverse-swell', name: 'Crash Swell (reversed)', category: 'cymbal', pack: 'FX', seconds: 2, render: (sr, id) => finish(cymbal(sr, { scale: 1.3, hp: 4000, decay: 1.7, noise: 0.9, seconds: 2 }, id).map((c) => c.slice().reverse()), sr) },

  // Keys
  { id: 'keys-ep-c3', name: 'Electric Piano (C)', category: 'keys', pack: 'R&B', rootNote: 48, seconds: 3, render: (sr) => ePiano(sr, [48], 3, 0.8) },
  { id: 'keys-ep-cm7', name: 'Electric Piano Cm7 chord', category: 'keys', pack: 'R&B', rootNote: 48, seconds: 3, render: (sr) => ePiano(sr, Cm7, 3, 0.7) },
  { id: 'keys-ep-abmaj7', name: 'Electric Piano Abmaj7 chord', category: 'keys', pack: 'R&B', rootNote: 44, seconds: 3, render: (sr) => ePiano(sr, Abmaj7, 3, 0.6) },
  { id: 'keys-piano-c4', name: 'Soft Piano (C)', category: 'keys', pack: 'Lo-fi', rootNote: 60, seconds: 3.5, render: (sr) => softPiano(sr, [60], 3.5) },
  { id: 'keys-piano-fm9', name: 'Soft Piano Fm9 chord', category: 'keys', pack: 'Lo-fi', rootNote: 41, seconds: 3.5, render: (sr) => softPiano(sr, Fm9, 3.5) },
  { id: 'keys-piano-gm', name: 'Soft Piano Gm chord', category: 'keys', pack: 'Drill', rootNote: 43, seconds: 3.5, render: (sr) => softPiano(sr, Gm, 3.5) },

  // Bells
  { id: 'bell-fm-c5', name: 'Bell (C)', category: 'bell', pack: 'Trap', rootNote: 72, seconds: 2.5, render: (sr) => fmBell(sr, [72], 2.5, 3.5, 4, 2.2, 0.002) },
  { id: 'bell-drill-dark', name: 'Drill Bell Dark (G)', category: 'bell', pack: 'Drill', rootNote: 67, seconds: 2.5, render: (sr) => fmBell(sr, [67], 2.5, 1.41, 3.2, 2.2, 0.004) },
  { id: 'bell-glock-c6', name: 'Glockenspiel (C)', category: 'bell', pack: 'Trap', rootNote: 84, seconds: 2, render: (sr) => bars(sr, [84], 2, 1.6) },
  { id: 'bell-musicbox-eb', name: 'Music Box Eb chord', category: 'bell', pack: 'Lo-fi', rootNote: 75, seconds: 2.5, render: (sr) => bars(sr, Ebmaj.map((n) => n + 24), 2.5, 2) },
  { id: 'bell-pluck-tubular', name: 'Tubular Bell (A)', category: 'bell', pack: 'Cinematic', rootNote: 69, seconds: 3.5, render: (sr) => fmBell(sr, [69], 3.5, 2.76, 2.2, 3.2, 0.001) },

  // Pads
  { id: 'pad-dark-cm', name: 'Dark Pad Cm7', category: 'pad', pack: 'Trap', rootNote: 48, seconds: 4, render: (sr) => pad(sr, Cm7, 4, { cutoff: 1400, attack: 0.7, release: 1.2, detune: 12 }) },
  { id: 'pad-warm-ab', name: 'Warm Pad Abmaj7', category: 'pad', pack: 'R&B', rootNote: 44, seconds: 4, render: (sr) => pad(sr, Abmaj7, 4, { cutoff: 2200, attack: 0.5, release: 1.2, detune: 9 }) },
  { id: 'pad-choir-fm', name: 'Choir Pad Fm9', category: 'pad', pack: 'Cinematic', rootNote: 41, seconds: 4, render: (sr) => pad(sr, Fm9, 4, { cutoff: 3000, attack: 0.9, release: 1.4, detune: 7, formant: true }) },
  { id: 'pad-drill-gm', name: 'Drill Strings Pad Gm', category: 'pad', pack: 'Drill', rootNote: 43, seconds: 4, render: (sr) => pad(sr, Gm, 4, { cutoff: 1800, attack: 0.35, release: 1, detune: 15 }) },

  // Risers, drops and hits
  { id: 'fx-riser-noise-4', name: 'Noise Riser, 4 s', category: 'fx', pack: 'Build', seconds: 4, render: (sr, id) => sweep(sr, { seconds: 4, from: 110, to: 220, noise: 1, tone: 0, up: true }, id) },
  { id: 'fx-riser-synth-4', name: 'Synth Riser, 4 s', category: 'fx', pack: 'Build', seconds: 4, render: (sr, id) => sweep(sr, { seconds: 4, from: 110, to: 880, noise: 0.35, tone: 1, up: true }, id) },
  { id: 'fx-riser-pulse-8', name: 'Pulsing Riser, 8 s', category: 'fx', pack: 'Build', seconds: 8, render: (sr, id) => sweep(sr, { seconds: 8, from: 82, to: 660, noise: 0.6, tone: 0.8, up: true, pulse: 3 }, id) },
  { id: 'fx-riser-short-1', name: 'Quick Riser, 1 s', category: 'fx', pack: 'Build', seconds: 1, render: (sr, id) => sweep(sr, { seconds: 1, from: 220, to: 990, noise: 0.8, tone: 0.6, up: true }, id) },
  { id: 'fx-fall-4', name: 'Downlifter, 4 s', category: 'fx', pack: 'Drop', seconds: 4, render: (sr, id) => sweep(sr, { seconds: 4, from: 660, to: 82, noise: 0.9, tone: 0.5, up: false }, id) },
  { id: 'fx-fall-2', name: 'Downlifter, 2 s', category: 'fx', pack: 'Drop', seconds: 2, render: (sr, id) => sweep(sr, { seconds: 2, from: 880, to: 110, noise: 1, tone: 0.3, up: false }, id) },
  { id: 'fx-sub-drop', name: 'Sub Drop', category: 'fx', pack: 'Drop', seconds: 3, render: (sr, id) => tone(sr, { f0: 130, f1: 28, sweep: 0.55, decay: 2.8, seconds: 3 }, id) },
  { id: 'fx-boom', name: 'Trailer Boom', category: 'fx', pack: 'Cinematic', seconds: 4.5, render: (sr, id) => boom(sr, { f0: 95, f1: 34, decay: 3, tail: 0.35, seconds: 4.5, drive: 0.35 }, id) },
  { id: 'fx-boom-short', name: 'Deep Hit', category: 'fx', pack: 'Cinematic', seconds: 1.6, render: (sr, id) => boom(sr, { f0: 140, f1: 44, decay: 1.1, tail: 0.2, seconds: 1.6, drive: 0.6 }, id) },
  { id: 'fx-horn-low', name: 'Trailer Horn (D)', category: 'fx', pack: 'Cinematic', rootNote: 38, seconds: 4, render: (sr) => horn(sr, [26, 38, 45, 50], 4) },
  { id: 'fx-horn-dark', name: 'Trailer Horn, dark (C)', category: 'fx', pack: 'Cinematic', rootNote: 36, seconds: 5, render: (sr) => horn(sr, [24, 36, 37, 43], 5) },

  // Game
  { id: 'game-coin', name: 'Coin Pickup', category: 'fx', pack: 'Game', seconds: 0.6, render: (sr) => blips(sr, { notes: [83, 88], step: 0.07, ring: 0.5 }) },
  { id: 'game-jump', name: 'Jump', category: 'fx', pack: 'Game', seconds: 0.25, render: (sr) => blips(sr, { notes: [57], step: 0.2, ring: 0.24, slide: 17, duty: 0.25 }) },
  { id: 'game-laser', name: 'Laser', category: 'fx', pack: 'Game', seconds: 0.3, render: (sr) => blips(sr, { notes: [96], step: 0.2, ring: 0.28, slide: -38, duty: 0.3 }) },
  { id: 'game-power-up', name: 'Power Up', category: 'fx', pack: 'Game', seconds: 0.9, render: (sr) => blips(sr, { notes: [60, 64, 67, 72, 76, 79, 84], step: 0.06, ring: 0.5, duty: 0.35 }) },
  { id: 'game-hurt', name: 'Hurt', category: 'fx', pack: 'Game', seconds: 0.3, render: (sr) => blips(sr, { notes: [55, 50], step: 0.05, ring: 0.22, slide: -9, duty: 0.2 }) },
  { id: 'game-over', name: 'Game Over', category: 'fx', pack: 'Game', seconds: 1.5, render: (sr) => blips(sr, { notes: [67, 64, 60, 55], step: 0.2, ring: 0.8, duty: 0.4 }) },
  { id: 'game-select', name: 'Menu Select', category: 'fx', pack: 'Game', seconds: 0.12, render: (sr) => blips(sr, { notes: [79, 84], step: 0.03, ring: 0.09 }) },
  { id: 'game-unlock', name: 'Unlocked', category: 'fx', pack: 'Game', seconds: 1.4, render: (sr) => blips(sr, { notes: [67, 72, 76, 79, 84, 88], step: 0.09, ring: 0.9 }) },
];

const BY_ID = new Map(ENTRIES.map((e) => [e.id, e]));

/** The catalog, without render functions. Order is the browser order. */
export const STOCK_SOUNDS: StockSound[] = ENTRIES.map(({ render: _render, ...meta }) => meta);

export function stockSound(id: string): StockSound | undefined {
  const e = BY_ID.get(id);
  if (!e) return undefined;
  const { render: _render, ...meta } = e;
  return meta;
}

/** Search by name, pack or category label; optionally narrow to one category. */
export function filterStockSounds(query: string, category: StockCategory | 'all' = 'all'): StockSound[] {
  const q = query.trim().toLowerCase();
  const labels = new Map(STOCK_CATEGORIES.map((c) => [c.id, c.label.toLowerCase()]));
  return STOCK_SOUNDS.filter((s) => {
    if (category !== 'all' && s.category !== category) return false;
    if (!q) return true;
    return s.name.toLowerCase().includes(q) || s.pack.toLowerCase().includes(q) || (labels.get(s.category) || '').includes(q);
  });
}

/** Mixer role for a new track made from a stock sound, so auto-mix and the sidechain list read it right. */
export function stockTrackRole(category: StockCategory): TrackRole {
  if (category === 'kick') return 'kick';
  if (category === '808') return 'bass';
  if (category === 'keys') return 'keys';
  if (category === 'bell') return 'synth';
  if (category === 'pad') return 'pad';
  if (category === 'fx') return 'fx';
  return 'drums';
}

const cache = new Map<string, StockRender>();
const CACHE_MAX = 48;

/**
 * Render one stock sound at `sampleRate`. Returns null for an unknown id.
 * Cached per id and rate; callers must treat the arrays as read-only.
 */
export function renderStockSound(id: string, sampleRate: number): StockRender | null {
  const e = BY_ID.get(id);
  if (!e || !(sampleRate >= 8000)) return null;
  const key = `${id}@${sampleRate}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const out: StockRender = { channels: e.render(sampleRate, id), sampleRate };
  cache.set(key, out);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
  return out;
}
