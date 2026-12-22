/**
 * The multiband compressor's three bands. Each band has its own threshold,
 * ratio and output gain; a band with no value of its own uses the shared
 * one, so older projects sound the same. The DSP and the card both read
 * through here.
 */

export type MbBand = 'low' | 'mid' | 'high';
export const MB_BANDS: readonly MbBand[] = ['low', 'mid', 'high'];

export const LOW_CROSS_RANGE: readonly [number, number] = [40, 1000];
export const HIGH_CROSS_RANGE: readonly [number, number] = [800, 12000];
/** The high crossover stays at least this many times the low one. */
export const MIN_CROSS_RATIO = 1.5;

type Params = Record<string, unknown>;

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Crossovers in Hz, kept in range and in order. */
export function crossovers(p: Params): { low: number; high: number } {
  const low = clamp(num(p.lowCross, 200), LOW_CROSS_RANGE[0], LOW_CROSS_RANGE[1]);
  const high = clamp(Math.max(num(p.highCross, 3000), low * MIN_CROSS_RATIO), HIGH_CROSS_RANGE[0], HIGH_CROSS_RANGE[1]);
  return { low, high: Math.max(high, low * MIN_CROSS_RATIO) };
}

export interface BandSettings { threshold: number; ratio: number; gain: number }

export function bandSettings(p: Params, band: MbBand): BandSettings {
  return {
    threshold: num(p[`${band}Threshold`], num(p.threshold, -20)),
    ratio: num(p[`${band}Ratio`], num(p.ratio, 2)),
    gain: num(p[`${band}Gain`], 0),
  };
}

const KEY: Record<keyof BandSettings, string> = { threshold: 'Threshold', ratio: 'Ratio', gain: 'Gain' };

export function setBand<P extends Params>(p: P, band: MbBand, key: keyof BandSettings, value: number): P {
  return { ...p, [`${band}${KEY[key]}`]: value };
}

/** Move one crossover; the other is pushed along so they never cross. */
export function setCrossover<P extends Params>(p: P, which: 'low' | 'high', hz: number): P {
  const cur = crossovers(p);
  if (which === 'low') {
    const low = clamp(hz, LOW_CROSS_RANGE[0], LOW_CROSS_RANGE[1]);
    const high = Math.max(cur.high, Math.min(HIGH_CROSS_RANGE[1], low * MIN_CROSS_RATIO));
    return { ...p, lowCross: low, highCross: high };
  }
  const high = clamp(hz, HIGH_CROSS_RANGE[0], HIGH_CROSS_RANGE[1]);
  const low = Math.min(cur.low, Math.max(LOW_CROSS_RANGE[0], high / MIN_CROSS_RATIO));
  return { ...p, lowCross: low, highCross: high };
}
