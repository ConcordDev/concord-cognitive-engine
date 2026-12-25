/**
 * A finished vocal sound, set from the take itself: where the voice starts,
 * what is muddy or dull about it, how loud its S's are and how much its level
 * jumps. Every setting lands on an ordinary device the person can open and move.
 */

import type { DAWProject, EffectInstance } from '../types';
import { effect } from '../project';
import { eq8Params, type EqBand } from '../dsp/eq-bands';
import { Fft, db, percentile } from './fft';
import { levelBetween, toneOf } from './tone';

export type VocalStyle = 'natural' | 'warm' | 'airy' | 'rap';

interface StyleSpec {
  label: string;
  blurb: string;
  /** Where each part of the voice should sit against its middle (400 Hz to 1 kHz), in dB per third-octave. */
  tone: { body: number; mud: number; bite: number; air: number };
  /** How hard the level is held, 0..1. */
  hold: number;
  drive: number;
  room: { decay: number; wet: number };
  echo: { beats: number; wet: number };
  tune: boolean;
}

export const VOCAL_STYLES: Record<VocalStyle, StyleSpec> = {
  natural: { label: 'Natural', blurb: 'Clear and close, like the singer is in the room', tone: { body: -3, mud: 0, bite: -8, air: -12 }, hold: 0.25, drive: 0, room: { decay: 1.1, wet: 0.09 }, echo: { beats: 0, wet: 0 }, tune: true },
  warm: { label: 'Warm', blurb: 'Rounder and softer on top, for soul and slow songs', tone: { body: -1, mud: 1, bite: -10, air: -14 }, hold: 0.5, drive: 14, room: { decay: 1.8, wet: 0.13 }, echo: { beats: 0.5, wet: 0.06 }, tune: true },
  airy: { label: 'Airy pop', blurb: 'Bright, polished and wide open', tone: { body: -5, mud: -1, bite: -7, air: -7 }, hold: 0.7, drive: 6, room: { decay: 2.2, wet: 0.15 }, echo: { beats: 0.5, wet: 0.09 }, tune: true },
  rap: { label: 'Rap', blurb: 'Up front, tight and hard to miss', tone: { body: -2, mud: -1, bite: -6, air: -10 }, hold: 0.85, drive: 12, room: { decay: 0.5, wet: 0.05 }, echo: { beats: 0.25, wet: 0.05 }, tune: false },
};

export interface VocalChain { devices: EffectInstance[]; notes: string[] }

/** Devices this tool or the automatic mix put there, which a new pass replaces. */
export const isMadeDevice = (e: EffectInstance): boolean => /^(vx|am)-/.test(e.id);

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const round = (v: number, to = 0.5) => Math.round(v / to) * to;

/** Where the S's sit and how loud they are, in dBFS. Null when the take has none to speak of. */
export function findEsses(x: Float32Array, sampleRate: number): { hz: number; levelDb: number; share: number } | null {
  const size = 1024;
  if (sampleRate < 22000 || x.length < size * 8) return null;
  const fft = new Fft(size);
  const win = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const split = Math.round((4000 * size) / sampleRate);
  const top = Math.min(size / 2 - 1, Math.round((13000 * size) / sampleRate));
  const hop = Math.max(size, Math.floor(x.length / 6000));
  const levels: number[] = [];
  let centre = 0;
  let weight = 0;
  let heard = 0;
  for (let at = 0; at + size <= x.length; at += hop) {
    let e = 0;
    for (let i = 0; i < size; i++) { re[i] = x[at + i] * win[i]; im[i] = 0; e += x[at + i] ** 2; }
    if (e / size < 1e-5) continue;
    heard++;
    fft.run(re, im);
    let low = 0;
    let high = 0;
    let c = 0;
    for (let k = 1; k <= top; k++) {
      const p = re[k] ** 2 + im[k] ** 2;
      if (k < split) low += p; else { high += p; c += p * k; }
    }
    if (high < low) continue;
    levels.push((e / size) * (high / (low + high)));
    centre += c;
    weight += high;
  }
  if (levels.length < 4) return null;
  return { hz: (centre / weight) * (sampleRate / size), levelDb: db(percentile(levels, 0.7)), share: levels.length / heard };
}

export function planVocalChain(pcm: { mono: Float32Array; sampleRate: number; /** Every pitch sung, lowest first. */ sung: number[] }, style: VocalStyle, project: Pick<DAWProject, 'bpm'>, opts: { polish: boolean; space: boolean }): VocalChain {
  const s = VOCAL_STYLES[style];
  const { mono, sampleRate } = pcm;
  const devices: EffectInstance[] = [];
  const notes: string[] = [];
  if (opts.polish) {
    // ── tone ──
    const { sung } = pcm;
    const lowest = sung.length > 20 ? percentile(sung, 0.05) : 110;
    const cut = Math.round(clamp(lowest * 0.75, 60, 150) / 5) * 5;
    const tone = toneOf([mono], sampleRate);
    const fix = { body: 0, mud: 0, bite: 0, air: 0 };
    if (tone) {
      const mid = levelBetween(tone.bands, 400, 1000);
      const near = (lo: number, hi: number, want: number, least: number, most: number) => round(clamp((want - (levelBetween(tone.bands, lo, hi) - mid)) * 0.6, least, most));
      fix.body = near(125, 200, s.tone.body, -4, 2.5);
      fix.mud = near(250, 315, s.tone.mud, -5, 0);
      // A dull voice can take a lot of help on top. A bright one is usually meant to be, so it is only eased,
      // and a style that is about brightness never takes any away.
      const ease = style === 'airy' ? 0 : 1;
      fix.bite = near(2500, 5000, s.tone.bite, -2 * ease, 5);
      fix.air = near(8000, 12500, s.tone.air, -1.5 * ease, 5);
    }
    const band = (type: EqBand['type'], freq: number, gain: number, q = 0.707, slope = 12): EqBand => ({ type, freq, gain, q, slope });
    devices.push(effect('eq8', 'Vocal EQ', eq8Params([
      band('highpass', cut, 0, 0.707, 24),
      band('peak', 160, fix.body, 0.9),
      band('peak', 280, fix.mud, 1.1),
      band('peak', 1000, 0),
      band('peak', 3500, fix.bite, 0.8),
      band('peak', 6000, 0),
      band('highshelf', 9000, fix.air),
      band('peak', 14000, 0),
    ]), 1, 'vx-eq'));
    const said = [
      fix.mud <= -1 && `${-fix.mud} dB less mud`,
      Math.abs(fix.body) >= 1 && `${Math.abs(fix.body)} dB ${fix.body > 0 ? 'more' : 'less'} body`,
      Math.abs(fix.bite) >= 1 && `${Math.abs(fix.bite)} dB ${fix.bite > 0 ? 'more' : 'less'} bite`,
      Math.abs(fix.air) >= 1 && `${Math.abs(fix.air)} dB ${fix.air > 0 ? 'more' : 'less'} air`,
    ].filter(Boolean);
    notes.push(`Rumble below ${cut} Hz out${said.length ? `, ${said.join(', ')}` : ', tone already sits right'}.`);

    // ── S's: the air and bite just added make them louder, so they count too ──
    const ess = findEsses(mono, sampleRate);
    if (ess) {
      const split = Math.round(clamp(ess.hz * 0.72, 4000, 8000) / 100) * 100;
      devices.push(effect('deesser', 'S control', { freq: split, threshold: round(clamp(ess.levelDb + (fix.bite + fix.air) / 2 - 7, -48, -6)), ratio: 4, listen: 0 }, 1, 'vx-ess'));
      notes.push(`Harsh S's held back above ${(split / 1000).toFixed(1)} kHz.`);
    }

    // ── level ──
    const step = Math.round(sampleRate * 0.05);
    const levels: number[] = [];
    for (let at = 0; at + step <= mono.length; at += step) {
      let e = 0;
      for (let i = at; i < at + step; i += 2) e += mono[i] ** 2;
      const l = db((2 * e) / step);
      if (l > -45) levels.push(l);
    }
    const usual = levels.length ? percentile(levels, 0.5) : -20;
    const loud = levels.length ? percentile(levels, 0.95) : -14;
    devices.push(effect('compressor', 'Catch the peaks', { threshold: round(clamp(loud - 1, -40, -3)), ratio: 3 + 3 * s.hold, attack: 0.003, release: 0.07, knee: 6, makeup: 0 }, 1, 'vx-fast'));
    devices.push(effect('compressor', 'Hold the level', { threshold: round(clamp(usual - 2 - 5 * s.hold, -45, -6)), ratio: 2 + 1.5 * s.hold, attack: 0.015, release: 0.2, knee: 10, makeup: 0 }, 1, 'vx-level'));
    notes.push(`Level evened out: quiet and loud words were ${Math.round(loud - (levels.length ? percentile(levels, 0.2) : loud))} dB apart.`);
    if (s.drive) devices.push(effect('distortion', 'Warmth', { amount: s.drive }, 0.2, 'vx-warm'));
  }
  if (opts.space) {
    const beat = 60 / Math.max(40, project.bpm || 120);
    if (s.echo.wet) devices.push(effect('delay', 'Echo', { time: Number(clamp(beat * s.echo.beats, 0.05, 1.5).toFixed(3)), feedback: 0.22, tone: 3500 }, s.echo.wet, 'vx-echo'));
    devices.push(effect('reverb', 'Room', { decay: s.room.decay, preDelay: 0.03 }, s.room.wet, 'vx-room'));
    notes.push(s.echo.wet ? 'An echo in time with the song and a room around the voice.' : 'A small room around the voice.');
  }
  return { devices, notes };
}
