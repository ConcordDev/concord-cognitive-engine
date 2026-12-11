/**
 * Live master loudness. Blocks go through the same K-weight mean square and
 * the same gated integrated-loudness function as the offline report.
 */

import { integratedFromBlockPowers, kWeightedMeanSquare, loudnessRangeFromShortTerm, toLufs, truePeak } from './loudness';

/** 400 ms blocks every 100 ms that fit inside a 3 s short-term window. */
export const SHORT_TERM_BLOCKS = 27;
const HISTORY = 20000;

export class LiveLoudness {
  private pendingL: number[] = [];
  private pendingR: number[] = [];
  private powers: number[] = [];
  /** Short-term loudness once per block, for the loudness range. */
  private shortTerm: number[] = [];
  private peak = 0;
  private rate = 48000;

  reset(): void {
    this.pendingL = [];
    this.pendingR = [];
    this.powers = [];
    this.shortTerm = [];
    this.peak = 0;
  }

  push(left: Float32Array, right: Float32Array, sampleRate: number): void {
    this.rate = sampleRate || this.rate;
    for (let i = 0; i < left.length; i++) {
      this.pendingL.push(left[i] || 0);
      this.pendingR.push(right[i] || 0);
    }
    const step = Math.max(1, Math.round(0.1 * this.rate));
    const block = Math.max(step, Math.round(0.4 * this.rate));
    while (this.pendingL.length >= block) {
      const l = Float32Array.from(this.pendingL.slice(0, block));
      const r = Float32Array.from(this.pendingR.slice(0, block));
      this.powers.push(kWeightedMeanSquare([l, r], this.rate));
      const tp = truePeak([l, r]);
      if (tp > this.peak) this.peak = tp;
      this.pendingL.splice(0, step);
      this.pendingR.splice(0, step);
      if (this.powers.length > HISTORY) this.powers.splice(0, this.powers.length - HISTORY);
      const st = this.shortTermLufs();
      if (Number.isFinite(st)) {
        this.shortTerm.push(st);
        if (this.shortTerm.length > HISTORY) this.shortTerm.splice(0, this.shortTerm.length - HISTORY);
      }
    }
  }

  /** Momentary loudness: the latest 400 ms block (−Infinity before one is complete). */
  momentaryLufs(): number {
    const p = this.powers[this.powers.length - 1];
    return p === undefined ? Number.NEGATIVE_INFINITY : toLufs(p);
  }

  /** Short-term loudness over the last 3 s (−Infinity until 3 s have played). */
  shortTermLufs(): number {
    const n = this.powers.length;
    if (n < SHORT_TERM_BLOCKS) return Number.NEGATIVE_INFINITY;
    let sum = 0;
    for (let i = n - SHORT_TERM_BLOCKS; i < n; i++) sum += this.powers[i];
    return toLufs(sum / SHORT_TERM_BLOCKS);
  }

  /** Loudness range in LU over the current play (0 until there is enough to measure). */
  rangeLu(): number {
    return loudnessRangeFromShortTerm(this.shortTerm);
  }

  integratedLufs(): number {
    return integratedFromBlockPowers(this.powers);
  }

  truePeakDbtp(): number {
    return this.peak > 0 ? 20 * Math.log10(this.peak) : Number.NEGATIVE_INFINITY;
  }
}

export function correlation(left: ArrayLike<number>, right: ArrayLike<number>): number {
  const n = Math.min(left.length, right.length);
  let sl = 0;
  let sr = 0;
  let ml = 0;
  let mr = 0;
  for (let i = 0; i < n; i++) { ml += left[i]; mr += right[i]; }
  ml /= n || 1;
  mr /= n || 1;
  let dot = 0;
  for (let i = 0; i < n; i++) {
    const a = left[i] - ml;
    const b = right[i] - mr;
    dot += a * b;
    sl += a * a;
    sr += b * b;
  }
  const den = Math.sqrt(sl * sr);
  return den > 1e-12 ? Math.max(-1, Math.min(1, dot / den)) : 0;
}

export function rmsDb(frame: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < frame.length; i++) s += frame[i] * frame[i];
  const r = Math.sqrt(s / Math.max(1, frame.length));
  return r > 1e-8 ? 20 * Math.log10(r) : -120;
}
