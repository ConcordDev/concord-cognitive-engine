/** Average tone of a recording in third-octave steps, read from its louder half. */

import { Fft, db, percentile } from './fft';

export const THIRDS = [31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000];

export interface Tone {
  /** dB in each third-octave of THIRDS. Only differences between them mean anything. */
  bands: number[];
  /** Side level against the middle, in dB. -Infinity for mono. */
  sideDb: number;
}

const SIZE = 8192;

export function toneOf(channels: Float32Array[], sampleRate: number, maxSeconds = 90): Tone | null {
  const length = channels[0]?.length || 0;
  if (length < SIZE) return null;
  const fft = new Fft(SIZE);
  const win = Float64Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE));
  // Evenly spaced looks across the whole recording, so a quiet intro can't stand in for the song.
  const looks = Math.min(Math.floor(length / SIZE), Math.ceil((maxSeconds * sampleRate) / SIZE));
  const step = (length - SIZE) / Math.max(1, looks - 1);
  const right = channels[1] || channels[0];
  const left = channels[0];
  const rows: Array<{ energy: number; bands: Float64Array; mid: number; side: number }> = [];
  const re = new Float64Array(SIZE);
  const im = new Float64Array(SIZE);
  for (let n = 0; n < looks; n++) {
    const at = Math.round(n * step);
    let mid = 0;
    let side = 0;
    for (let i = 0; i < SIZE; i++) {
      const l = left[at + i];
      const r = right[at + i];
      mid += ((l + r) / 2) ** 2;
      side += ((l - r) / 2) ** 2;
      // Left and right travel as one complex signal, so both are measured at the cost of one.
      re[i] = l * win[i];
      im[i] = r * win[i];
    }
    fft.run(re, im);
    const bands = new Float64Array(THIRDS.length);
    THIRDS.forEach((f, b) => {
      const lo = Math.max(1, Math.round((f / 1.1225) * (SIZE / sampleRate)));
      const hi = Math.min(SIZE / 2 - 1, Math.max(lo, Math.round(f * 1.1225 * (SIZE / sampleRate)) - 1));
      let s = 0;
      for (let k = lo; k <= hi; k++) s += (re[k] ** 2 + im[k] ** 2 + re[SIZE - k] ** 2 + im[SIZE - k] ** 2) / 2;
      bands[b] = s * (((f * 1.1225 - f / 1.1225) * SIZE) / sampleRate / (hi - lo + 1));
    });
    rows.push({ energy: mid + side, bands, mid, side });
  }
  const gate = percentile(rows.map((r) => r.energy), 0.5);
  const loud = rows.filter((r) => r.energy >= gate && r.energy > 1e-7);
  if (!loud.length) return null;
  const bands = THIRDS.map((_, b) => db(loud.reduce((s, r) => s + r.bands[b], 0) / loud.length));
  const mid = loud.reduce((s, r) => s + r.mid, 0);
  const side = loud.reduce((s, r) => s + r.side, 0);
  return { bands, sideDb: side > mid * 1e-6 ? 10 * Math.log10(side / mid) : -Infinity };
}

/** Mean level between two frequencies. */
export function levelBetween(bands: number[], lo: number, hi: number): number {
  const v = bands.filter((_, i) => THIRDS[i] >= lo && THIRDS[i] <= hi);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0;
}
