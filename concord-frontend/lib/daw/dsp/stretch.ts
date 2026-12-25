/**
 * Offline clip playback: reverse, region edits, pitch and stretch.
 * Pitch keeps the length by resampling and stretching back in one pass.
 * timeStretch 1 is the original length. Values above 1 make it longer.
 *
 * Stretching joins pieces of the recording where its own wave lines up, with
 * one set of joins for every channel so the stereo picture holds, and starts a
 * fresh piece on each drum hit so hits stay sharp and in time.
 */

export interface RegionEdit {
  start: number;
  end: number;
  gainDb: number;
  reverse: boolean;
}

export interface ClipPlayback {
  reverse: boolean;
  semitones: number;
  stretch: number;
  regions?: RegionEdit[];
}

/** Read faster when `step` > 1 (shorter, higher pitch). Band-limited, so pitching up doesn't fold highs back down. */
export function resampleMono(input: Float32Array, step: number): Float32Array {
  const rate = step > 0 ? step : 1;
  const outLen = Math.max(1, Math.round(input.length / rate));
  const out = new Float32Array(outLen);
  const { table, half } = sincTable(Math.min(1, 1 / rate));
  for (let i = 0; i < outLen; i++) {
    const x = i * rate;
    const i0 = Math.floor(x);
    const row = Math.min(PHASES - 1, Math.floor((x - i0) * PHASES)) * half * 2;
    let v = 0;
    for (let k = 0; k < half * 2; k++) {
      const at = i0 - half + 1 + k;
      if (at >= 0 && at < input.length) v += input[at] * table[row + k];
    }
    out[i] = v;
  }
  return out;
}

const PHASES = 512;
const sincTables = new Map<number, { table: Float32Array; half: number }>();
function sincTable(cutoff: number) {
  const had = sincTables.get(cutoff);
  if (had) return had;
  const half = Math.ceil(8 / cutoff);
  const table = new Float32Array(PHASES * half * 2);
  for (let p = 0; p < PHASES; p++) {
    let sum = 0;
    for (let k = 0; k < half * 2; k++) {
      const x = k - half + 1 - p / PHASES;
      const a = Math.PI * x * cutoff;
      const w = Math.abs(x) >= half ? 0 : 0.5 + 0.5 * Math.cos((Math.PI * x) / half);
      sum += table[p * half * 2 + k] = (Math.abs(a) < 1e-9 ? 1 : Math.sin(a) / a) * w;
    }
    for (let k = 0; k < half * 2; k++) table[p * half * 2 + k] /= sum;
  }
  if (sincTables.size > 40) sincTables.clear();
  sincTables.set(cutoff, { table, half });
  return { table, half };
}

/** Where hits begin, as sample indexes: the energy above the bass jumps. */
function attacks(mono: Float32Array, sampleRate: number): number[] {
  const hop = Math.max(16, Math.round(sampleRate * 0.0029));
  const level: number[] = [];
  let prev = 0;
  for (let i = 0; i + hop <= mono.length; i += hop) {
    let e = 0;
    for (let j = i; j < i + hop; j++) { const d = mono[j] - prev; prev = mono[j]; e += d * d; }
    level.push(Math.sqrt(e / hop));
  }
  const out: number[] = [];
  for (let i = 1; i < level.length; i++) {
    let before = 0;
    for (let k = Math.max(0, i - 8); k < i; k++) before = Math.max(before, level[k]);
    if (level[i] < 0.004 || level[i] < before * 2.2) continue;
    const at = i * hop;
    if (!out.length || at - out[out.length - 1] > sampleRate * 0.05) out.push(at);
  }
  return out;
}

/** Stretch every channel together. `ratio` > 1 lengthens. */
export function stretchChannels(input: Float32Array[], ratio: number, sampleRate = 48000): Float32Array[] {
  const n = input[0]?.length || 0;
  if (!n || !(ratio > 0)) return input.map(() => new Float32Array(0));
  if (Math.abs(ratio - 1) < 1e-3) return input.map((c) => c.slice());
  if (n < 256) return input.map((c) => resampleMono(c, 1 / ratio));
  const outLen = Math.round(n * ratio);
  let mono = input[0];
  if (input.length > 1) {
    mono = new Float32Array(n);
    for (const c of input) for (let i = 0; i < n; i++) mono[i] += c[i] / input.length;
  }
  // Coarse copy for the first look, then the full-rate wave to settle the join.
  const D = 8;
  const low = new Float32Array(Math.floor(n / D));
  for (let i = 0; i < low.length; i++) { let v = 0; for (let j = 0; j < D; j++) v += mono[i * D + j]; low[i] = v / D; }

  const piece = Math.min(Math.round(sampleRate * 0.056), n >> 1); // new sound per piece
  const fade = Math.min(Math.round(sampleRate * 0.012), piece >> 1);
  const seek = Math.min(Math.round(sampleRate * 0.014), piece >> 1); // half a period of the lowest bass
  const settle = Math.round(sampleRate * 0.025);
  const quick = Math.min(Math.round(sampleRate * 0.0015), fade);
  const hits = attacks(mono, sampleRate);
  const out = input.map(() => new Float32Array(outLen));
  const match = (want: number, near: number) => {
    // The piece should carry on from where the last one stopped: find the spot that looks most like it.
    const score = (x: Float32Array, a: number, b: number, len: number, by: number) => {
      let xy = 0, yy = 1e-9;
      for (let i = 0; i < len; i += by) { xy += x[a + i] * x[b + i]; yy += x[b + i] * x[b + i]; }
      return xy / Math.sqrt(yy);
    };
    const wide = Math.min(fade * 2, n - want - 1);
    if (wide < 64) return near;
    let best = near, top = -Infinity;
    for (let c = Math.max(0, near - seek); c <= Math.min(n - wide - D, near + seek); c += D) {
      const s = score(low, Math.floor(want / D), Math.floor(c / D), Math.floor(wide / D) - 1, 1);
      if (s > top) { top = s; best = c; }
    }
    const from = best; top = -Infinity;
    for (let c = Math.max(0, from - D); c <= Math.min(n - wide, from + D); c++) {
      const s = score(mono, want, c, wide, 3);
      if (s > top) { top = s; best = c; }
    }
    return best;
  };

  let at = 0; // written so far
  let src = 0; // where the last piece stopped reading
  let h = 0;
  while (at < outLen) {
    while (h < hits.length && Math.round(hits[h] * ratio) <= at) h++;
    const hit = h < hits.length ? Math.round(hits[h] * ratio) : outLen;
    let len = Math.min(hit - at < piece * 1.5 ? hit - at : piece, outLen - at);
    // A piece that starts on a hit starts exactly there; others join where the waves agree.
    const onHit = h > 0 && at > 0 && Math.round(hits[h - 1] * ratio) === at;
    // Each hit plays once: never read into the next one early, or back over the last one.
    const wall = h < hits.length ? hits[h] - fade : n; // the join's tail needs that room
    const floor = h > 0 ? Math.min(hits[h - 1] + settle, wall) : 0;
    const inside = (c: number) => Math.max(floor, Math.min(c, wall - len));
    let start = 0;
    if (onHit) start = hits[h - 1];
    else if (at > 0) {
      len = Math.min(len, Math.max(fade * 2, wall - floor));
      start = inside(match(src, inside(Math.round(at / ratio))));
    }
    len = Math.max(1, Math.min(len, Math.max(fade * 2, wall - start)));
    const x = onHit ? quick : fade;
    out.forEach((o, ch) => {
      const c = input[ch];
      for (let i = 0; i < len; i++) {
        const fresh = c[start + i] || 0;
        if (at > 0 && i < x) {
          const g = 0.5 - 0.5 * Math.cos((Math.PI * (i + 0.5)) / x);
          o[at + i] = (c[src + i] || 0) * (1 - g) + fresh * g;
        } else o[at + i] = fresh;
      }
    });
    at += len;
    src = start + len;
  }
  return out;
}

export function stretchMono(input: Float32Array, ratio: number, sampleRate = 48000): Float32Array {
  return stretchChannels([input], ratio, sampleRate)[0];
}

export function reverseMono(input: Float32Array): Float32Array {
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) out[i] = input[input.length - 1 - i];
  return out;
}

function applyRegions(input: Float32Array, regions: RegionEdit[] | undefined, sampleRate: number): Float32Array {
  if (!regions?.length) return input;
  const out = input.slice();
  for (const region of regions) {
    const a = Math.max(0, Math.min(out.length, Math.round(region.start * sampleRate)));
    const b = Math.max(a, Math.min(out.length, Math.round(region.end * sampleRate)));
    if (b <= a) continue;
    if (region.reverse) {
      const span = b - a;
      for (let i = 0; i < span / 2; i++) {
        const tmp = out[a + i];
        out[a + i] = out[b - 1 - i];
        out[b - 1 - i] = tmp;
      }
    }
    const gain = Math.pow(10, (Number.isFinite(region.gainDb) ? region.gainDb : 0) / 20);
    if (gain !== 1) for (let i = a; i < b; i++) out[i] *= gain;
  }
  return out;
}

/** The stretch of the finished sound a clip plays, in seconds. */
export interface PlayWindow { from: number; to: number }

/**
 * The whole recording as the clip plays it. With a `window`, only that part is
 * worked out and the rest stays silent, so re-timing one bar of a long song is quick.
 */
export function renderPlayback(input: Float32Array[], sampleRate: number, spec: ClipPlayback, window?: PlayWindow): Float32Array[] {
  const n = input[0]?.length || 0;
  const semis = Number.isFinite(spec.semitones) ? Math.max(-12, Math.min(12, spec.semitones)) : 0;
  const stretch = Number.isFinite(spec.stretch) && spec.stretch > 0 ? spec.stretch : 1;
  const step = Math.pow(2, semis / 12);
  const cur = input.map((ch) => {
    const edited = applyRegions(ch, spec.regions, sampleRate);
    return spec.reverse ? reverseMono(edited) : edited;
  });
  if (semis === 0 && Math.abs(stretch - 1) < 1e-3) return cur;
  const outLen = Math.round(n * stretch);
  const a = window ? Math.max(0, Math.min(n, Math.floor((window.from / stretch) * sampleRate))) : 0;
  const b = window ? Math.max(a, Math.min(n, Math.ceil((window.to / stretch) * sampleRate))) : n;
  const part = cur.map((ch) => (semis === 0 ? ch.subarray(a, b) : resampleMono(ch.subarray(a, b), step)));
  const done = stretchChannels(part, step * stretch, sampleRate);
  if (a === 0 && b === n && done[0].length === outLen) return done;
  const to = Math.round(a * stretch);
  return done.map((ch) => { const o = new Float32Array(outLen); o.set(ch.subarray(0, Math.max(0, outLen - to)), to); return o; });
}

export function renderChannel(input: Float32Array, sampleRate: number, spec: ClipPlayback): Float32Array {
  return renderPlayback([input], sampleRate, spec)[0];
}

export function clipNeedsPlayback(spec: ClipPlayback): boolean {
  if (spec.reverse) return true;
  if (Math.abs(spec.semitones || 0) > 1e-6) return true;
  if (spec.stretch > 0 && Math.abs(spec.stretch - 1) > 1e-3) return true;
  return !!spec.regions?.length;
}

function fnv(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

export function clipPlaybackId(sourceId: string, spec: ClipPlayback, window?: PlayWindow): string {
  const regions = (spec.regions || []).map((r) => `${r.start.toFixed(4)}:${r.end.toFixed(4)}:${r.gainDb.toFixed(2)}:${r.reverse ? 1 : 0}`).join(',');
  return `play_${fnv(`${sourceId}|${spec.reverse ? 1 : 0}|${spec.semitones}|${spec.stretch}|${regions}${window ? `|${window.from}-${window.to}` : ''}`)}`;
}

/** Energy onsets. Returns sample indexes. */
export function transientSamples(channel: Float32Array, sampleRate: number): number[] {
  const hop = Math.max(32, Math.round(0.005 * sampleRate));
  const hits: number[] = [];
  let prev = 0;
  for (let i = 0; i + hop <= channel.length; i += hop) {
    let energy = 0;
    for (let j = 0; j < hop; j++) energy += channel[i + j] * channel[i + j];
    energy /= hop;
    const gap = !hits.length || i - hits[hits.length - 1] > sampleRate * 0.05;
    if (gap && energy > 1e-4 && energy > prev * 4 + 1e-6) hits.push(i);
    prev = prev * 0.6 + energy * 0.4;
  }
  return hits;
}

/** BPM from onset spacing, folded into 70–180. */
export function tempoFromHits(samples: number[], sampleRate: number): number | null {
  if (samples.length < 3) return null;
  const gaps: number[] = [];
  for (let i = 1; i < samples.length; i++) gaps.push((samples[i] - samples[i - 1]) / sampleRate);
  gaps.sort((a, b) => a - b);
  const med = gaps[Math.floor(gaps.length / 2)];
  if (!(med > 0)) return null;
  let bpm = 60 / med;
  while (bpm < 70) bpm *= 2;
  while (bpm > 180) bpm /= 2;
  return Math.round(bpm * 10) / 10;
}
