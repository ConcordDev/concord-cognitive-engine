/**
 * Clean up a recorded voice: steady background noise, the ring of the room,
 * breaths, and the thump of a P or B on the mic.
 *
 * Everything is read from the take itself. The noise is what is left when
 * nobody is singing; the room is how slowly the sound dies after a phrase.
 * Each part turns down what it found and leaves the rest alone, and the
 * result is the same length as the take, so it drops in where the take was.
 */

import { Fft, db, percentile } from './fft';

export interface CleanSettings {
  /** 0 leaves it alone, 1 takes out as much as sounds natural. */
  noise: number;
  room: number;
  breaths: number;
  pops: boolean;
}

export interface CleanReport {
  /** Level between phrases, in dBFS, before and after. Null when the take never goes quiet. */
  noiseBefore: number | null;
  noiseAfter: number | null;
  /** Seconds for the room to die away by 60 dB. Null when no clear ring was found. */
  roomSeconds: number | null;
  breaths: number;
  pops: number;
}

export interface CleanResult { channels: Float32Array[]; report: CleanReport }

export const GENTLE: CleanSettings = { noise: 0.6, room: 0.5, breaths: 0.5, pops: true };
export const STRONG: CleanSettings = { noise: 1, room: 1, breaths: 0.9, pops: true };

/** Below this a frame is digital silence (an edit, or a gate), not the room. */
const SILENCE = 1e-10;
const MIN_ROOM_S = 0.25;

interface Frames { count: number; hop: number; size: number; bins: number; power: Float32Array; level: Float32Array; pad: number }

function analyse(channels: Float32Array[], size: number, hop: number, fft: Fft, win: Float64Array): Frames {
  const length = channels[0].length;
  const pad = size - hop;
  const count = Math.ceil((length + pad) / hop);
  const bins = size / 2 + 1;
  const power = new Float32Array(count * bins);
  const level = new Float32Array(count);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  let norm = 0;
  for (const w of win) norm += w * w;
  for (const ch of channels) {
    for (let f = 0; f < count; f++) {
      const at = f * hop - pad;
      for (let i = 0; i < size; i++) { const j = at + i; re[i] = j >= 0 && j < length ? ch[j] * win[i] : 0; im[i] = 0; }
      fft.run(re, im);
      let sum = 0;
      for (let k = 0; k < bins; k++) {
        const p = (re[k] * re[k] + im[k] * im[k]) / channels.length;
        power[f * bins + k] += p;
        sum += k === 0 || k === bins - 1 ? p : 2 * p;
      }
      level[f] += sum / (size * norm);
    }
  }
  return { count, hop, size, bins, power, level, pad };
}

/** The frames where only the room is heard, or none when the take never goes quiet. */
function quietFrames(level: Float32Array): number[] {
  const heard = Array.from(level).filter((l) => l > SILENCE);
  if (heard.length < 20) return [];
  const floor = percentile(heard, 0.04);
  const loud = percentile(heard, 0.9);
  // A take with no gaps has no floor to learn from; guessing would eat the voice.
  if (db(loud) - db(floor) < 12) return [];
  const out: number[] = [];
  for (let f = 0; f < level.length; f++) if (level[f] > SILENCE && level[f] <= floor * 3) out.push(f);
  return out.length >= 8 ? out : [];
}

function noiseSpectrum(fr: Frames, quiet: number[]): Float64Array {
  const { bins, power, count, level } = fr;
  const mean = new Float64Array(bins);
  for (const f of quiet) for (let k = 0; k < bins; k++) mean[k] += power[f * bins + k] / quiet.length;
  // A held note under the "quiet" frames must not count as noise: no bin may claim more than its own quiet moments show.
  const step = Math.max(1, Math.floor(count / 400));
  const col: number[] = [];
  for (let k = 0; k < bins; k++) {
    col.length = 0;
    for (let f = 0; f < count; f += step) if (level[f] > SILENCE) col.push(power[f * bins + k]);
    mean[k] = Math.min(mean[k], percentile(col, 0.2) * 4.48);
  }
  return mean;
}

/**
 * How long the room rings, from how fast the level falls after each phrase.
 * A voice can stop at any speed but never faster than the room lets it, so the
 * quickest falls are the room.
 */
export function roomRing(level: ArrayLike<number>, hopSeconds: number, floorDb: number): number | null {
  const n = level.length;
  const span = Math.max(4, Math.round(0.12 / hopSeconds));
  const loud = percentile(level, 0.9);
  const falls: number[] = [];
  for (let f = 1; f + span < n; f++) {
    const top = db(level[f]);
    const end = db(level[f + span]);
    if (top < db(loud) - 25 || end < floorDb + 6 || top - end < 5) continue;
    let steady = true;
    for (let i = 1; i <= span && steady; i++) steady = db(level[f + i]) <= db(level[f + i - 1]) + 0.3;
    if (steady) { falls.push((top - end) / (span * hopSeconds)); f += span >> 1; }
  }
  if (falls.length < 4) return null;
  const seconds = 60 / percentile(falls, 0.8);
  return seconds >= MIN_ROOM_S && seconds < 4 ? seconds : null;
}

/** Mean power of one windowed frame, on the same scale as the analysis. */
function levelAt(channels: Float32Array[], at: number, win: Float64Array): number {
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < win.length; i++) {
    norm += win[i] * win[i];
    const j = at + i;
    if (j >= 0 && j < channels[0].length) for (const ch of channels) sum += (ch[j] * win[i]) ** 2 / channels.length;
  }
  return sum / norm;
}

/** A pop is a short burst below the lowest note anyone sings, louder there than the voice above it. */
function findPops(fr: Frames, binAt: (hz: number) => number, floorDb: number): { cut: Float32Array; count: number } {
  const { count, bins, power, level, hop, size } = fr;
  const top = binAt(75);
  const body = binAt(300);
  const thump = new Float32Array(count);
  const voice = new Float32Array(count);
  for (let f = 0; f < count; f++) {
    for (let k = 1; k <= top; k++) thump[f] += power[f * bins + k];
    for (let k = top + 2; k <= body; k++) voice[f] += power[f * bins + k];
  }
  const usual = percentile(Array.from(thump).filter((_, f) => db(level[f]) > floorDb + 10), 0.6);
  const cut = new Float32Array(count).fill(1);
  const longest = Math.ceil(size / hop) + 6;
  let found = 0;
  for (let f = 0; f < count; f++) {
    const is = (i: number) => i < count && thump[i] > usual * 15 && thump[i] > voice[i] * 2;
    if (!is(f)) continue;
    let end = f;
    while (is(end + 1)) end++;
    // A long rumble is a bass note or a passing truck, not a pop.
    if (end - f + 1 <= longest) {
      found++;
      for (let i = Math.max(0, f - 1); i <= Math.min(count - 1, end + 1); i++) cut[i] = Math.min(1, Math.sqrt((usual * 2) / Math.max(thump[i], 1e-20)));
    }
    f = end;
  }
  return { cut, count: found };
}

const smoothstep = (x: number) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };

function cleanPart(input: Float32Array[], sampleRate: number, set: CleanSettings, onProgress?: (f: number) => void): CleanResult {
  const empty: CleanReport = { noiseBefore: null, noiseAfter: null, roomSeconds: null, breaths: 0, pops: 0 };
  const length = input[0]?.length || 0;
  if (length < sampleRate * 0.25) return { channels: input.map((c) => c.slice()), report: empty };
  // About 46 ms: long enough to tell a hum from a voice, short enough to stay off the consonants.
  const size = sampleRate > 64000 ? 4096 : sampleRate > 27000 ? 2048 : 1024;
  const hop = size / 4;
  const fft = new Fft(size);
  const win = Float64Array.from({ length: size }, (_, i) => Math.sin((Math.PI * (i + 0.5)) / size));
  const fr = analyse(input, size, hop, fft, win);
  onProgress?.(0.35);
  const { count, bins, power, level } = fr;
  const hz = (k: number) => (k * sampleRate) / size;
  const binAt = (f: number) => Math.max(1, Math.min(bins - 1, Math.round((f * size) / sampleRate)));

  const quiet = quietFrames(level);
  const floorDb = quiet.length ? db(quiet.reduce((s, f) => s + level[f], 0) / quiet.length) : -100;
  const noise = quiet.length ? noiseSpectrum(fr, quiet) : new Float64Array(bins);
  const ring = roomRing(level, hop / sampleRate, floorDb);
  const voiceLevel = percentile(Array.from(level).filter((l) => db(l) > floorDb + 10), 0.6);

  // ── a gain for every frame and bin ──
  const gain = new Float32Array(count * bins).fill(1);
  const noiseFloor = Math.pow(10, (-24 * set.noise) / 20);
  const roomFloor = Math.pow(10, (-14 * set.room) / 20);
  const doNoise = set.noise > 0 && quiet.length > 0;
  const doRoom = set.room > 0 && ring !== null;
  const lateFrames = Math.max(1, Math.round((0.045 * sampleRate) / hop));
  const lateScale = ring ? Math.pow(10, (-6 * 0.045) / ring) * (0.5 + 0.5 * set.room) : 0;
  const tail = new Float64Array(bins);
  const hold = ring ? Math.pow(10, (-6 * hop) / sampleRate / ring) : 0;
  const prev = new Float64Array(bins);
  const raw = new Float64Array(bins);
  const popAt = set.pops ? findPops(fr, binAt, floorDb) : null;

  for (let f = 0; f < count; f++) {
    const row = f * bins;
    if (level[f] <= SILENCE) { prev.fill(0); tail.fill(0); continue; }
    if (doRoom && f >= lateFrames) {
      // What the last 45 ms and earlier would still be ringing at now.
      const from = (f - lateFrames) * bins;
      for (let k = 0; k < bins; k++) tail[k] = Math.max(tail[k] * hold, power[from + k]);
    }
    for (let k = 0; k < bins; k++) {
      const p = power[row + k];
      let g = 1;
      if (doNoise && noise[k] > 0) {
        const post = p / noise[k];
        const prior = 0.92 * (prev[k] / noise[k]) + 0.08 * Math.max(0, post - 1);
        g = Math.max(noiseFloor, prior / (1 + prior));
        const kept = g * g * p;
        prev[k] = kept;
      }
      if (doRoom) {
        const late = tail[k] * lateScale;
        if (late > 0) g *= Math.max(roomFloor, Math.sqrt(Math.max(0, 1 - Math.min(1, late / Math.max(p, 1e-20)))));
      }
      raw[k] = g;
    }
    // Neighbouring bins move together, which is what stops the watery sound.
    for (let k = 0; k < bins; k++) {
      const a = raw[Math.max(0, k - 1)];
      const b = raw[Math.min(bins - 1, k + 1)];
      gain[row + k] = 0.25 * a + 0.5 * raw[k] + 0.25 * b;
    }
    if (popAt && popAt.cut[f] < 1) {
      const cut = popAt.cut[f];
      for (let k = 0; hz(k) <= 160; k++) gain[row + k] *= cut + (1 - cut) * smoothstep((hz(k) - 90) / 70);
    }
  }
  onProgress?.(0.5);

  // ── breaths: noisy, airy, well under the voice, between phrases ──
  const breath = new Float32Array(count).fill(1);
  let breaths = 0;
  if (set.breaths > 0 && voiceLevel > 0) {
    const lo = binAt(400);
    const mid = binAt(1500);
    const hi = binAt(7000);
    const airy = new Uint8Array(count);
    for (let f = 0; f < count; f++) {
      const below = db(voiceLevel) - db(level[f]);
      if (below < 14 || below > 45 || db(level[f]) < floorDb + 5) continue;
      let logs = 0; let sum = 0; let low = 0; let high = 0;
      for (let k = 1; k < bins; k++) {
        const p = power[f * bins + k];
        if (k >= lo && k <= hi) { logs += Math.log(p + 1e-20); sum += p; }
        if (k < lo) low += p;
        if (k > hi) high += p;
      }
      const flat = Math.exp(logs / (hi - lo + 1)) / (sum / (hi - lo + 1) + 1e-20);
      let upper = 0;
      for (let k = mid; k <= hi; k++) upper += power[f * bins + k];
      airy[f] = flat > 0.16 && low < sum && upper > sum * 0.25 && high < sum * 1.2 ? 1 : 0;
    }
    const min = Math.round((0.09 * sampleRate) / hop);
    const max = Math.round((1.2 * sampleRate) / hop);
    const down = Math.pow(10, (-18 * set.breaths) / 20);
    for (let f = 0; f < count; f++) {
      if (!airy[f]) continue;
      let end = f;
      while (end + 1 < count && (airy[end + 1] || airy[Math.min(count - 1, end + 2)])) end++;
      const run = end - f + 1;
      if (run >= min && run <= max) { breaths++; for (let i = f; i <= end; i++) breath[i] = down; }
      f = end;
    }
    // Ease in and out over about 30 ms.
    for (let f = 1; f < count; f++) breath[f] = Math.min(breath[f], breath[f - 1] * 1.45);
    for (let f = count - 2; f >= 0; f--) breath[f] = Math.min(breath[f], breath[f + 1] * 1.45);
  }

  // ── put it back together ──
  const channels = input.map((ch, c) => {
    const out = new Float32Array(length);
    const re = new Float64Array(size);
    const im = new Float64Array(size);
    for (let f = 0; f < count; f++) {
      const at = f * hop - fr.pad;
      for (let i = 0; i < size; i++) { const j = at + i; re[i] = j >= 0 && j < length ? ch[j] * win[i] : 0; im[i] = 0; }
      fft.run(re, im);
      const row = f * bins;
      for (let k = 0; k < bins; k++) {
        const g = gain[row + k] * breath[f];
        re[k] *= g; im[k] *= g;
        if (k > 0 && k < bins - 1) { re[size - k] *= g; im[size - k] *= g; }
      }
      fft.run(re, im, true);
      for (let i = 0; i < size; i++) { const j = at + i; if (j >= 0 && j < length) out[j] += re[i] * win[i] * 0.5; }
      if (f % 256 === 0) onProgress?.(0.5 + (0.45 * (c + f / count)) / input.length);
    }
    return out;
  });

  // Measured on the finished sound, in the same quiet moments.
  let noiseAfter: number | null = null;
  if (quiet.length) {
    let sum = 0;
    for (const f of quiet) sum += levelAt(channels, f * hop - fr.pad, win);
    noiseAfter = db(sum / quiet.length);
  }
  onProgress?.(1);
  return { channels, report: { noiseBefore: quiet.length ? floorDb : null, noiseAfter, roomSeconds: ring, breaths, pops: popAt?.count ?? 0 } };
}

const PART_S = 150;
const LAP_S = 1;

/** Long takes go through in parts that overlap by a second, so memory stays flat on a phone. */
export function cleanVocal(input: Float32Array[], sampleRate: number, set: CleanSettings, onProgress?: (f: number) => void): CleanResult {
  const length = input[0]?.length || 0;
  const part = Math.round(PART_S * sampleRate);
  const lap = Math.round(LAP_S * sampleRate);
  if (length <= part * 1.5) return cleanPart(input, sampleRate, set, onProgress);
  const out = input.map(() => new Float32Array(length));
  const reports: CleanReport[] = [];
  const parts = Math.ceil(length / part);
  for (let n = 0; n < parts; n++) {
    const from = Math.max(0, n * part - lap);
    const to = Math.min(length, (n + 1) * part);
    const done = cleanPart(input.map((c) => c.subarray(from, to)), sampleRate, set, (f) => onProgress?.((n + f) / parts));
    done.channels.forEach((ch, c) => {
      for (let i = 0; i < ch.length; i++) {
        const mix = n > 0 && i < lap ? i / lap : 1;
        out[c][from + i] = out[c][from + i] * (1 - mix) + ch[i] * mix;
      }
    });
    reports.push(done.report);
  }
  const mean = (pick: (r: CleanReport) => number | null) => {
    const v = reports.map(pick).filter((x): x is number => x !== null);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  };
  return {
    channels: out,
    report: {
      noiseBefore: mean((r) => r.noiseBefore),
      noiseAfter: mean((r) => r.noiseAfter),
      roomSeconds: mean((r) => r.roomSeconds),
      breaths: reports.reduce((s, r) => s + r.breaths, 0),
      pops: reports.reduce((s, r) => s + r.pops, 0),
    },
  };
}
