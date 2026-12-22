/**
 * Spectrum analyzer maths for the master.
 *
 * The analyser node gives linear FFT bins; ears hear in octaves. Bins are
 * grouped into 1/6-octave bands from 20 Hz to 20 kHz, taking each band's
 * power sum (so a wide band isn't louder just for holding more bins).
 * Bands too narrow to hold a bin at the low end read the nearest bin.
 *
 * Display options: a slope that tilts the curve by so many dB per octave
 * around 1 kHz (4.5 dB/oct makes a balanced mix look roughly flat), and
 * a peak hold that falls back slowly.
 */

export const SPECTRUM_LO_HZ = 20;
export const SPECTRUM_HI_HZ = 20000;
export const BANDS_PER_OCTAVE = 6;
export const SPECTRUM_FLOOR_DB = -90;
export const SPECTRUM_TOP_DB = 0;
export const DEFAULT_SLOPE_DB_PER_OCT = 4.5;
/** How fast held peaks fall back, in dB per second. */
export const PEAK_FALL_DB_PER_SEC = 12;

export interface Band { lo: number; hi: number; center: number }

/**
 * Bands centred on the standard series around 1 kHz (… 63 Hz, 1 kHz,
 * 1.1 kHz …), so readouts land on the frequencies engineers use.
 */
export function makeBands(lo = SPECTRUM_LO_HZ, hi = SPECTRUM_HI_HZ, perOctave = BANDS_PER_OCTAVE): Band[] {
  const first = Math.ceil(perOctave * Math.log2(lo / 1000));
  const lastK = Math.floor(perOctave * Math.log2(hi / 1000));
  const half = Math.pow(2, 1 / (2 * perOctave));
  const out: Band[] = [];
  for (let k = first; k <= lastK; k++) {
    const center = 1000 * Math.pow(2, k / perOctave);
    out.push({ lo: center / half, hi: center * half, center });
  }
  return out;
}

/**
 * Band levels in dB from analyser bins in dB (getFloatFrequencyData).
 * Bin k sits at k · sampleRate / fftSize.
 */
export function binsToBands(binsDb: ArrayLike<number>, sampleRate: number, fftSize: number, bands: Band[]): Float32Array {
  const out = new Float32Array(bands.length);
  const hzPerBin = sampleRate / fftSize;
  const last = binsDb.length - 1;
  const lvl = (k: number) => {
    const v = binsDb[Math.max(0, Math.min(last, k))];
    return Number.isFinite(v) ? v : SPECTRUM_FLOOR_DB;
  };
  for (let i = 0; i < bands.length; i++) {
    const b = bands[i];
    const k0 = Math.ceil(b.lo / hzPerBin);
    const k1 = Math.min(last, Math.ceil(b.hi / hzPerBin) - 1);
    if (k0 > last) { out[i] = SPECTRUM_FLOOR_DB; continue; }
    if (k1 < k0) {
      out[i] = Math.max(SPECTRUM_FLOOR_DB, lvl(Math.round(b.center / hzPerBin)));
      continue;
    }
    // Bins at or under the floor add nothing, so silence stays on the floor however wide the band.
    let p = 0;
    for (let k = k0; k <= k1; k++) { const v = lvl(k); if (v > SPECTRUM_FLOOR_DB) p += Math.pow(10, v / 10); }
    out[i] = p > 0 ? Math.max(SPECTRUM_FLOOR_DB, 10 * Math.log10(p)) : SPECTRUM_FLOOR_DB;
  }
  return out;
}

/** Tilt a band level by `slope` dB per octave, pivoting at 1 kHz. */
export function tilt(db: number, centerHz: number, slope: number): number {
  return db + slope * Math.log2(centerHz / 1000);
}

/** Peak hold: jump up at once, fall back at `fallDbPerSec`. */
export function holdPeaks(held: Float32Array, now: Float32Array, dtSec: number, fallDbPerSec = PEAK_FALL_DB_PER_SEC): Float32Array {
  const out = new Float32Array(now.length);
  const fall = Math.max(0, dtSec) * fallDbPerSec;
  for (let i = 0; i < now.length; i++) out[i] = Math.max(now[i], (held[i] ?? SPECTRUM_FLOOR_DB) - fall);
  return out;
}

/** Vertical position (0 top, 1 bottom) of a level on the display. */
export function levelToY(db: number): number {
  const t = (db - SPECTRUM_TOP_DB) / (SPECTRUM_FLOOR_DB - SPECTRUM_TOP_DB);
  return Math.max(0, Math.min(1, t));
}

/** Horizontal position (0 left, 1 right) of a frequency on the log axis. */
export function freqToX(hz: number): number {
  const t = Math.log2(hz / SPECTRUM_LO_HZ) / Math.log2(SPECTRUM_HI_HZ / SPECTRUM_LO_HZ);
  return Math.max(0, Math.min(1, t));
}

export function fmtHz(hz: number): string {
  if (hz >= 1000) {
    const k = hz / 1000;
    return `${k >= 10 ? Math.round(k) : Math.round(k * 10) / 10} kHz`;
  }
  return `${Math.round(hz)} Hz`;
}

/** The band with the most energy, or null when everything is near the floor. */
export function strongestBand(levels: ArrayLike<number>, bands: Band[], gateDb = SPECTRUM_FLOOR_DB + 10): Band | null {
  let best = -1;
  let bestDb = gateDb;
  for (let i = 0; i < levels.length; i++) if (levels[i] > bestDb) { bestDb = levels[i]; best = i; }
  return best < 0 ? null : bands[best];
}
