/**
 * Find the tempo of a finished song, so an imported track lands on the grid.
 *
 * Onset strength is spectral flux (how much louder each frequency gets from
 * one frame to the next), computed on a mono copy downsampled to ~11 kHz.
 * Its autocorrelation peaks at the beat period; each candidate tempo is
 * scored by the peaks at one, two and four beats, with a gentle preference
 * for the 70-180 BPM range so a half- or double-time reading isn't picked
 * over the felt tempo. Reads at most `maxSeconds` from the middle of the
 * song. Returns null when there's no steady pulse to lock to.
 */

export interface TempoEstimate {
  bpm: number;
  /** 0..1: how strongly the onsets repeat at the beat. A busy full mix reads ~0.07, a drum stem ~0.2. */
  confidence: number;
}

const FRAME = 512;
const HOP = 64;

function fftMag(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const tr = re[i]; re[i] = re[j]; re[j] = tr; const ti = im[i]; im[i] = im[j]; im[j] = ti; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

/** Onset strength per hop, and the frame rate it runs at. */
export function onsetEnvelope(channels: Float32Array[], sampleRate: number, maxSeconds = 60): { env: Float64Array; fps: number } {
  const len = channels[0]?.length || 0;
  const factor = Math.max(1, Math.round(sampleRate / 11025));
  const sr = sampleRate / factor;
  const want = Math.min(len, Math.round(maxSeconds * sampleRate));
  const start = Math.max(0, Math.floor((len - want) / 2));
  const n = Math.floor(want / factor);
  const mono = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 0; k < factor; k++) {
      const idx = start + i * factor + k;
      for (const ch of channels) s += ch[idx] || 0;
    }
    mono[i] = s / (factor * channels.length);
  }
  // Level-independent: a quiet master and a loud one read the same.
  let peakAmp = 0;
  for (let i = 0; i < n; i++) peakAmp = Math.max(peakAmp, Math.abs(mono[i]));
  if (peakAmp > 0) for (let i = 0; i < n; i++) mono[i] /= peakAmp;
  const frames = Math.max(0, Math.floor((n - FRAME) / HOP) + 1);
  const env = new Float64Array(frames);
  const win = new Float64Array(FRAME);
  for (let i = 0; i < FRAME; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME);
  const bins = FRAME / 2;
  let prev = new Float64Array(bins);
  const re = new Float64Array(FRAME);
  const im = new Float64Array(FRAME);
  for (let f = 0; f < frames; f++) {
    const o = f * HOP;
    for (let i = 0; i < FRAME; i++) { re[i] = mono[o + i] * win[i]; im[i] = 0; }
    fftMag(re, im);
    const cur = new Float64Array(bins);
    let flux = 0;
    for (let b = 1; b < bins; b++) {
      const m = Math.log1p(100 * Math.hypot(re[b], im[b]));
      cur[b] = m;
      const d = m - prev[b];
      if (d > 0 && f > 0) flux += d;
    }
    env[f] = flux;
    prev = cur;
  }
  return { env, fps: sr / HOP };
}

function autocorr(x: Float64Array, maxLag: number): Float64Array {
  const n = x.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += x[i];
  mean /= n || 1;
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) y[i] = x[i] - mean;
  let zero = 0;
  for (let i = 0; i < n; i++) zero += y[i] * y[i];
  const out = new Float64Array(maxLag + 1);
  if (zero <= 0) return out;
  for (let lag = 0; lag <= maxLag && lag < n; lag++) {
    let s = 0;
    for (let i = lag; i < n; i++) s += y[i] * y[i - lag];
    out[lag] = s / zero;
  }
  return out;
}

function at(ac: Float64Array, lag: number): number {
  const i = Math.floor(lag);
  if (i + 1 >= ac.length) return 0;
  const f = lag - i;
  return ac[i] * (1 - f) + ac[i + 1] * f;
}

export function detectTempo(channels: Float32Array[], sampleRate: number, opts: { min?: number; max?: number; maxSeconds?: number } = {}): TempoEstimate | null {
  const min = opts.min ?? 60;
  const max = opts.max ?? 200;
  const { env, fps } = onsetEnvelope(channels, sampleRate, opts.maxSeconds ?? 60);
  if (env.length < fps * 6) return null; // under ~6 s there's no tempo to speak of
  let total = 0;
  for (const v of env) total += v;
  // A held tone or silence has almost no onsets (music at full scale
  // averages 30+): nothing to lock to.
  if (total / env.length < 2) return null;
  const maxLag = Math.min(env.length - 1, Math.ceil((60 / min) * fps * 8) + 2);
  const ac = autocorr(env, maxLag);
  // Coarse: which beat period. The half and double lags count equally, so
  // eighth-note hats don't pull the pick up to double time.
  let best = 0;
  let bestScore = -Infinity;
  for (let bpm = min; bpm <= max; bpm += 0.25) {
    const lag = (60 / bpm) * fps;
    const raw = at(ac, lag) + 0.5 * (at(ac, 2 * lag) + at(ac, lag / 2));
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 115) / 0.75) ** 2);
    const score = raw * (0.6 + 0.4 * prior);
    if (score > bestScore) { bestScore = score; best = bpm; }
  }
  // Fine: long lags pin the period down, so sum the peaks over eight beats.
  let fine = best;
  let fineScore = -Infinity;
  for (let bpm = best * 0.98; bpm <= best * 1.02; bpm += 0.02) {
    const lag = (60 / bpm) * fps;
    let sc = 0;
    for (let k = 1; k <= 8; k++) if (k * lag < ac.length - 1) sc += at(ac, k * lag);
    if (sc > fineScore) { fineScore = sc; fine = bpm; }
  }
  const conf = at(ac, (60 / fine) * fps);
  if (!(conf > 0)) return null;
  return { bpm: Math.round(fine * 10) / 10, confidence: Math.max(0, Math.min(1, conf)) };
}

/**
 * The tempo to set for a project built around one imported song: whole
 * numbers when the estimate is within 0.3 BPM of one (most produced music
 * is), otherwise one decimal.
 */
export function projectBpmFrom(est: TempoEstimate): number {
  const r = Math.round(est.bpm);
  return Math.abs(r - est.bpm) <= 0.3 ? r : Math.round(est.bpm * 10) / 10;
}
