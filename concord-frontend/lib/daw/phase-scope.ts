/**
 * Phase scope (goniometer) helpers for the master.
 *
 * Each sample pair is drawn as a point rotated 45°: mono content stands on
 * the vertical line, wide content spreads sideways, and out-of-phase
 * content lies along the horizontal. The correlation number beside it says
 * the same in one figure: +1 is mono, 0 is very wide, below 0 parts of the
 * mix will cancel when played in mono.
 */

import { correlation } from './dsp/live-loudness';

export interface ScopePoint { x: number; y: number }

const R2 = Math.SQRT1_2;

/** Rotate L/R pairs to mid/side scope points, every `step`-th sample, clamped to −1..1. */
export function scopePoints(left: ArrayLike<number>, right: ArrayLike<number>, step = 2): ScopePoint[] {
  const n = Math.min(left.length, right.length);
  const out: ScopePoint[] = [];
  const s = Math.max(1, Math.floor(step));
  for (let i = 0; i < n; i += s) {
    const l = left[i] || 0;
    const r = right[i] || 0;
    out.push({ x: clamp((r - l) * R2), y: clamp((l + r) * R2) });
  }
  return out;
}

const clamp = (v: number) => Math.max(-1, Math.min(1, v));

/** True when the window holds no signal worth reading. */
export function isSilent(left: ArrayLike<number>, right: ArrayLike<number>, floor = 1e-4): boolean {
  const n = Math.min(left.length, right.length);
  for (let i = 0; i < n; i++) if (Math.abs(left[i]) > floor || Math.abs(right[i]) > floor) return false;
  return true;
}

export type PhaseZone = 'silent' | 'mono' | 'wide' | 'out-of-phase';

export function phaseReading(left: ArrayLike<number>, right: ArrayLike<number>): { correlation: number; zone: PhaseZone } {
  if (isSilent(left, right)) return { correlation: 0, zone: 'silent' };
  const c = correlation(left, right);
  return { correlation: c, zone: c < 0 ? 'out-of-phase' : c >= 0.9 ? 'mono' : 'wide' };
}

export function phaseLabel(zone: PhaseZone): string {
  switch (zone) {
    case 'silent': return 'No signal';
    case 'mono': return 'Close to mono';
    case 'wide': return 'Stereo, mono-safe';
    case 'out-of-phase': return 'Out of phase: parts will cancel in mono';
  }
}
