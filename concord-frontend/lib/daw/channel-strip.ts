/**
 * Channel strip helpers: input trim and polarity (phase) flip at the top of
 * the strip, before the inserts, plus the insert slots shown on the strip.
 */

import type { DAWTrack, EffectInstance } from './types';
import { dbToGain } from './dsp/rng';

/** The strip's trim knob range. The engine accepts a wider range (Auto Mix can go past it). */
export const TRIM_MIN = -24;
export const TRIM_MAX = 24;

/** Gain at the channel input: trim, and a negative sign when the polarity is flipped. */
export function inputGain(t: Pick<DAWTrack, 'trimDb' | 'phaseInvert'>): number {
  const g = dbToGain(Math.max(-48, Math.min(36, Number.isFinite(t.trimDb) ? (t.trimDb as number) : 0)));
  return t.phaseInvert ? -g : g;
}

export function trimLabel(db: number | undefined): string {
  const v = Number.isFinite(db) ? (db as number) : 0;
  if (Math.abs(v) < 0.05) return '0 dB';
  return `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`;
}

/** Turn one insert on or off without removing it. */
export function toggleInsert(chain: EffectInstance[], fxId: string): EffectInstance[] {
  return chain.map((fx) => (fx.id === fxId ? { ...fx, enabled: fx.enabled === false } : fx));
}

/** The slots a strip shows: the first `max` inserts, and how many more are hidden. */
export function insertSlots(chain: EffectInstance[] | undefined, max = 4): { shown: EffectInstance[]; more: number } {
  const list = chain || [];
  return { shown: list.slice(0, max), more: Math.max(0, list.length - max) };
}
