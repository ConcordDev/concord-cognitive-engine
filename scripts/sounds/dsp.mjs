/**
 * Signal tools for the Studio sound library build (scripts/sounds/build.mjs).
 * Plain arrays in, plain arrays out. Nothing here is used by the running site.
 */
import { spawn } from 'node:child_process';

export const SR = 44100;

function run(cmd, args, input) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const out = [];
    let err = '';
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`${cmd} failed: ${err.slice(0, 400)}`))));
    p.stdin.on('error', () => { /* ffmpeg closed early; the exit code says why */ });
    if (input) p.stdin.write(input);
    p.stdin.end();
  });
}

/** Decode any audio file to stereo float channels at SR. */
export async function decode(file) {
  const raw = await run('ffmpeg', ['-v', 'error', '-i', file, '-f', 'f32le', '-ar', String(SR), '-ac', '2', '-']);
  const n = Math.floor(raw.length / 8);
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  for (let i = 0; i < n; i++) { l[i] = raw.readFloatLE(i * 8); r[i] = raw.readFloatLE(i * 8 + 4); }
  return [l, r];
}

/** Encode channels. `codec` is 'flac' (16-bit) or an MP3 VBR quality such as 'v3'. */
export async function encode(channels, codec) {
  const ch = channels.length;
  const n = channels[0].length;
  const buf = Buffer.alloc(n * ch * 4);
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) buf.writeFloatLE(channels[c][i], (i * ch + c) * 4);
  const tail = codec === 'flac'
    ? ['-sample_fmt', 's16', '-c:a', 'flac', '-compression_level', '12', '-f', 'flac', '-']
    : ['-c:a', 'libmp3lame', '-q:a', codec.slice(1), '-joint_stereo', '1', '-id3v2_version', '0', '-f', 'mp3', '-'];
  return run('ffmpeg', ['-v', 'error', '-f', 'f32le', '-ar', String(SR), '-ac', String(ch), '-i', '-', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact', ...tail], buf);
}

export const dbToGain = (db) => 10 ** (db / 20);
export const gainToDb = (g) => (g > 1e-9 ? 20 * Math.log10(g) : -180);

export function peakOf(channels) {
  let p = 0;
  for (const c of channels) for (let i = 0; i < c.length; i++) { const a = Math.abs(c[i]); if (a > p) p = a; }
  return p;
}

export function monoOf(channels) {
  if (channels.length === 1) return channels[0];
  const m = new Float32Array(channels[0].length);
  for (let i = 0; i < m.length; i++) m[i] = (channels[0][i] + channels[1][i]) * 0.5;
  return m;
}

/** Drop to one channel when the two sides are the same recording. */
export function collapse(channels, floorDb = -46) {
  if (channels.length < 2) return channels;
  let side = 0;
  let mid = 0;
  for (let i = 0; i < channels[0].length; i++) {
    const s = channels[0][i] - channels[1][i];
    const m = channels[0][i] + channels[1][i];
    side += s * s;
    mid += m * m;
  }
  return 10 * Math.log10((side + 1e-20) / (mid + 1e-20)) < floorDb ? [monoOf(channels)] : channels;
}

/** Sum several microphones of one hit, sample for sample. */
export function mixMics(takes) {
  const n = Math.max(...takes.map((t) => t.channels[0].length));
  const out = [new Float32Array(n), new Float32Array(n)];
  for (const { channels, gain, pan = 0 } of takes) {
    const gl = gain * Math.min(1, 1 - pan);
    const gr = gain * Math.min(1, 1 + pan);
    for (let i = 0; i < channels[0].length; i++) {
      out[0][i] += channels[0][i] * gl;
      out[1][i] += (channels[1] || channels[0])[i] * gr;
    }
  }
  return out;
}

/** RMS envelope of the mono mix, one value per `hop` samples. */
export function envelope(mono, win = 882, hop = 441) {
  const out = new Float32Array(Math.max(1, Math.floor(mono.length / hop)));
  for (let k = 0; k < out.length; k++) {
    const a = Math.max(0, k * hop - (win >> 1));
    const b = Math.min(mono.length, a + win);
    let s = 0;
    for (let i = a; i < b; i++) s += mono[i] * mono[i];
    out[k] = Math.sqrt(s / Math.max(1, b - a));
  }
  return out;
}

/** First sample of the note: where a fast envelope rises above `belowPeakDb` under the peak. */
export function onset(mono, belowPeakDb) {
  const win = 64;
  let peak = 0;
  const env = [];
  for (let i = 0; i + win <= mono.length; i += win) {
    let p = 0;
    for (let j = 0; j < win; j++) { const a = Math.abs(mono[i + j]); if (a > p) p = a; }
    env.push(p);
    if (p > peak) peak = p;
  }
  const floor = [...env.slice(0, Math.min(env.length, 12))].sort((a, b) => a - b)[3] || 0;
  const gate = Math.max(peak * dbToGain(-belowPeakDb), Math.min(floor * 3, peak * 0.1));
  const k = env.findIndex((v) => v > gate);
  return Math.max(0, k) * win;
}

function biquad(x, b0, b1, b2, a1, a2) {
  const y = new Float32Array(x.length);
  let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}

/** BS.1770 K-weighting at 44.1 kHz. */
export function kWeight(x) {
  const shelf = biquad(x, 1.5308412300498355, -2.6509799951536985, 1.1690790799210682, -1.6636551132560204, 0.7125954280732254);
  return biquad(shelf, 1, -2, 1, -1.9891696736297957, 0.9891990357870394);
}

/** Loudest `winSec` stretch, K-weighted, in dB. */
export function loudness(channels, winSec = 0.3) {
  const win = Math.min(channels[0].length, Math.round(winSec * SR));
  const hop = Math.max(1, win >> 2);
  const k = channels.map(kWeight);
  let best = 0;
  for (let a = 0; a + win <= k[0].length; a += hop) {
    let s = 0;
    for (const c of k) for (let i = a; i < a + win; i++) s += c[i] * c[i];
    best = Math.max(best, s / win / (channels.length === 1 ? 0.5 : 1));
  }
  return best > 0 ? 10 * Math.log10(best / 2) : -120;
}

/** Fundamental in Hz by YIN near `at` samples, searching around `nearHz`. 0 when unsure. */
export function pitchNear(mono, at, nearHz) {
  const lo = Math.max(2, Math.floor(SR / (nearHz * 1.12)));
  const hi = Math.ceil(SR / (nearHz * 0.89));
  const win = Math.max(2048, Math.min(16384, hi * 6));
  if (at + win + hi >= mono.length) at = Math.max(0, mono.length - win - hi - 1);
  if (at + win + hi >= mono.length) return 0;
  let best = Infinity;
  let bestLag = 0;
  const diff = new Float64Array(hi + 2);
  let energy = 0;
  for (let i = 0; i < win; i++) energy += mono[at + i] * mono[at + i];
  if (energy < 1e-9) return 0;
  for (let lag = lo - 1; lag <= hi + 1; lag++) {
    let d = 0;
    for (let i = 0; i < win; i++) { const e = mono[at + i] - mono[at + i + lag]; d += e * e; }
    diff[lag] = d;
    if (d < best && lag >= lo && lag <= hi) { best = d; bestLag = lag; }
  }
  if (!bestLag || best / (2 * energy) > 0.35) return 0;
  const [a, b, c] = [diff[bestLag - 1], diff[bestLag], diff[bestLag + 1]];
  const shift = a - 2 * b + c !== 0 ? (0.5 * (a - c)) / (a - 2 * b + c) : 0;
  return SR / (bestLag + Math.max(-1, Math.min(1, shift)));
}

/** How strongly the sound repeats at `hz` (0..1), used to settle which octave a file name means. */
export function periodicity(mono, at, hz) {
  const lag = Math.round(SR / hz);
  const win = Math.min(16384, Math.max(4096, lag * 4));
  if (at + win + lag >= mono.length) return 0;
  let xy = 0; let xx = 0; let yy = 0;
  for (let i = 0; i < win; i++) { const x = mono[at + i]; const y = mono[at + i + lag]; xy += x * y; xx += x * x; yy += y * y; }
  return xx * yy > 0 ? xy / Math.sqrt(xx * yy) : 0;
}

/**
 * How far a take sits from the note it is named after, in cents, read at several
 * places and trusted only where the wave clearly repeats and the readings agree.
 * `early` reads the strike alone, for strings that are bent afterwards.
 */
export function readTuning(mono, note, { early = false, short = false } = {}) {
  const near = noteHz(note);
  const spots = early ? [0.06, 0.1, 0.14] : short ? [0.05, 0.09, 0.14, 0.2] : note > 90 ? [0.05, 0.1, 0.16, 0.25] : [0.12, 0.25, 0.4, 0.6, 0.85, 1.1, 1.4];
  const need = note < 40 ? 0.72 : 0.9;
  const reads = [];
  for (const t of spots) {
    const at = Math.round(t * SR);
    const hz = pitchNear(mono, at, near);
    const p = hz ? periodicity(mono, at, hz) : 0;
    if (p >= need) reads.push(1200 * Math.log2(hz / near));
  }
  if (reads.length < 2) return { cents: 0, sure: false };
  reads.sort((a, b) => a - b);
  const mid = reads[reads.length >> 1];
  const close = reads.filter((r) => Math.abs(r - mid) <= 22);
  return { cents: close.reduce((a, b) => a + b, 0) / close.length, sure: close.length >= 2 && close.length >= reads.length * 0.6 };
}

/**
 * Tuning of a struck bar, bell or tongue from its strongest partial near the
 * named note. Their overtones are not in tune with each other, so the wave
 * never quite repeats and the usual reading fails.
 */
export function readBarTuning(mono, note) {
  const near = noteHz(note);
  const at = Math.round(0.04 * SR);
  const win = Math.min(mono.length - at, Math.round(0.4 * SR));
  if (win < 0.08 * SR) return { cents: 0, sure: false };
  const w = new Float64Array(win);
  let total = 0;
  for (let i = 0; i < win; i++) { w[i] = mono[at + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / win)); total += w[i] * w[i]; }
  const power = (hz) => {
    const k = 2 * Math.cos((2 * Math.PI * hz) / SR);
    let a = 0; let b = 0;
    for (let i = 0; i < win; i++) { const t = w[i] + k * a - b; b = a; a = t; }
    return a * a + b * b - k * a * b;
  };
  let best = { p: 0, c: 0 };
  for (let c = -110; c <= 110; c += 4) { const p = power(near * 2 ** (c / 1200)); if (p > best.p) best = { p, c }; }
  for (let c = best.c - 3; c <= best.c + 3; c++) { const p = power(near * 2 ** (c / 1200)); if (p > best.p) best = { p, c }; }
  // A pure tone puts about win/3 times the total into its peak; ask for a clear share of that.
  return { cents: best.c, sure: best.p > (total * win) / 3 * 0.08 && Math.abs(best.c) < 105 };
}

export function fadeIn(channels, samples) {
  const n = Math.min(samples, channels[0].length);
  for (const c of channels) for (let i = 0; i < n; i++) c[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / n);
}

export function fadeOut(channels, samples) {
  const len = channels[0].length;
  const n = Math.min(samples, len);
  for (const c of channels) for (let i = 0; i < n; i++) c[len - 1 - i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / n);
}

export const cut = (channels, a, b) => channels.map((c) => c.slice(Math.max(0, a), Math.min(c.length, b)));

function correlationAt(x, a, b, win) {
  let xy = 0; let xx = 0; let yy = 0;
  for (let i = 0; i < win; i++) { const p = x[a + i]; const q = x[b + i]; xy += p * q; xx += p * p; yy += q * q; }
  return xx * yy > 0 ? xy / Math.sqrt(xx * yy) : 0;
}

/**
 * Make a held note loop without a click or a pulse. Picks two places in the
 * steady part where the wave lines up, levels the stretch between them, and
 * blends the end into the start so the jump is inaudible.
 */
export function bakeLoop(channels, { from = 0.9, minLoop = 1.2, maxEnd = 4.2 } = {}) {
  const mono = monoOf(channels);
  const env = envelope(mono, 6615, 2205);
  const mid = [...env].sort((a, b) => a - b)[Math.floor(env.length * 0.6)] || 0;
  let last = env.length - 1;
  while (last > 0 && env[last] < mid * 0.62) last--;
  const steadyEnd = Math.min(last * 2205 - 4410, Math.round(maxEnd * SR));
  let a = Math.round(from * SR);
  if (steadyEnd - a < minLoop * SR * 1.3) a = Math.round(0.35 * SR);
  if (steadyEnd - a < 0.7 * SR) return null;
  const least = Math.min(minLoop * SR, (steadyEnd - a) * 0.6);
  const dec = 4;
  const small = new Float32Array(Math.floor(mono.length / dec));
  for (let i = 0; i < small.length; i++) { let s = 0; for (let j = 0; j < dec; j++) s += mono[i * dec + j]; small[i] = s; }
  const win = 1100;
  let best = { c: -2, s: 0, e: 0 };
  for (let k = 0; k < 6; k++) {
    const e = Math.floor((steadyEnd - k * 0.11 * SR) / dec) - win;
    const sMax = e - Math.floor(least / dec);
    for (let s = Math.floor(a / dec); s < sMax; s++) {
      const c = correlationAt(small, s, e, win);
      if (c > best.c) best = { c, s, e };
    }
  }
  if (best.c < -1) return null;
  let start = best.s * dec;
  const end = best.e * dec;
  let fine = -2;
  let at = start;
  for (let d = -8; d <= 8; d++) {
    const c = correlationAt(mono, start + d, end, 4400);
    if (c > fine) { fine = c; at = start + d; }
  }
  start = at;
  // Level: the far end of the loop meets the near end.
  const rms = (p) => { let s = 0; const w = 13230; for (let i = 0; i < w; i++) { const v = mono[Math.min(mono.length - 1, p - (w >> 1) + i)]; s += v * v; } return Math.sqrt(s / w); };
  const ratio = Math.max(0.5, Math.min(2, rms(start) / Math.max(1e-6, rms(end))));
  const rho = Math.max(0, Math.min(1, fine));
  const blend = Math.round(Math.min(rho > 0.9 ? 0.12 * SR : 0.35 * SR, start - 64, (end - start) * 0.4));
  const guard = 2646;
  const out = channels.map((c) => {
    const y = new Float32Array(end + guard);
    y.set(c.subarray(0, end));
    for (let i = start; i < end; i++) y[i] *= ratio ** ((i - start) / (end - start));
    for (let i = 0; i < blend; i++) {
      const t = (i + 0.5) / blend;
      const w1 = Math.cos((t * Math.PI) / 2);
      const w2 = Math.sin((t * Math.PI) / 2);
      const k = 1 / Math.sqrt(w1 * w1 + w2 * w2 + 2 * rho * w1 * w2);
      y[end - blend + i] = (y[end - blend + i] * w1 + c[start - blend + i] * w2) * k;
    }
    for (let i = 0; i < guard; i++) y[end + i] = y[start + i];
    return y;
  });
  return { channels: out, start, end, match: fine };
}

/** Peak per bucket, 0..63, as a short base64-ish string for drawing a waveform without the audio. */
export function peakString(channels, buckets = 64) {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const mono = monoOf(channels);
  const per = mono.length / buckets;
  const top = peakOf([mono]) || 1;
  let s = '';
  for (let b = 0; b < buckets; b++) {
    let p = 0;
    for (let i = Math.floor(b * per); i < Math.floor((b + 1) * per); i++) { const a = Math.abs(mono[i]); if (a > p) p = a; }
    s += abc[Math.max(0, Math.min(63, Math.round((p / top) ** 0.7 * 63)))];
  }
  return s;
}

const NOTE = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
/** "A#3", "gb4" or "C-1" to a MIDI number with C4 = 60. */
export function noteNumber(text) {
  const m = /^([a-g])([#b]?)(-?\d)$/i.exec(text);
  if (!m) return null;
  return NOTE[m[1].toLowerCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + (Number(m[3]) + 1) * 12;
}
export const noteHz = (n) => 440 * 2 ** ((n - 69) / 12);
