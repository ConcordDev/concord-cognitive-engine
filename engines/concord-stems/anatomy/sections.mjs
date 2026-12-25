/** The shape of a song: which bars are the intro, the hook, the verses and the outro. */
import { Fft, db, level, median } from "./spectrum.mjs";

const SLICES = 32;
const BANDS = 14;

/**
 * What is sung or played in each bar, as a picture of pitch against time with
 * the tone of voice averaged out. Two bars with the same words and delivery
 * look alike; two bars by the same singer with different words don't.
 */
export function barPrints(x, rate, starts, seconds) {
  const fft = new Fft(1024);
  const mag = new Float32Array(512);
  const edges = Array.from({ length: BANDS + 1 }, (_, i) => Math.round((150 * (7000 / 150) ** (i / BANDS) * 1024) / rate));
  return starts.map((t) => {
    const v = new Float32Array(SLICES * BANDS);
    for (let k = 0; k < SLICES; k++) {
      fft.frame(x, Math.round((t + ((k + 0.5) * seconds) / SLICES) * rate) - 512, mag);
      for (let b = 0; b < BANDS; b++) {
        let e = 0;
        for (let j = edges[b]; j <= Math.min(511, edges[b + 1]); j++) e += mag[j] ** 2;
        v[k * BANDS + b] = Math.log10(e + 1e-7);
      }
    }
    for (let b = 0; b < BANDS; b++) {
      let mean = 0;
      for (let k = 0; k < SLICES; k++) mean += v[k * BANDS + b] / SLICES;
      for (let k = 0; k < SLICES; k++) v[k * BANDS + b] -= mean;
    }
    const size = Math.hypot(...v);
    // A bar of near silence has no shape to compare.
    return size > 1.5 ? v.map((q) => q / size) : null;
  });
}

const likeness = (a, b) => { if (!a || !b) return 0; let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

/** Groups of bars that come back later in the song: [{ bars:Set, times }], the most repeated first. */
export function repeats(prints, { alike = 0.62, run = 4, apart = 6 } = {}) {
  const n = prints.length;
  const group = new Int32Array(n).fill(-1);
  const find = (i) => { while (group[i] !== i) i = group[i]; return i; };
  for (let lag = apart; lag < n; lag++) {
    for (let i = 0; i + lag < n; i++) {
      let len = 0;
      while (i + len + lag < n && likeness(prints[i + len], prints[i + len + lag]) > alike) len++;
      if (len >= run) {
        for (let k = 0; k < len; k++) {
          for (const j of [i + k, i + k + lag]) if (group[j] < 0) group[j] = j;
          // Bars next to each other in a repeated stretch belong to the same part.
          group[find(i + k + lag)] = find(i + k);
          if (k) group[find(i + k)] = find(i + k - 1);
        }
        i += len;
      }
    }
  }
  const sets = new Map();
  for (let i = 0; i < n; i++) if (group[i] >= 0) { const r = find(i); sets.set(r, [...(sets.get(r) || []), i]); }
  return [...sets.values()].map((bars) => {
    const spans = [];
    for (const b of bars) { const last = spans[spans.length - 1]; if (last && b - last.end <= 1) last.end = b + 1; else spans.push({ start: b, end: b + 1 }); }
    return { spans, bars: bars.length };
  }).sort((a, b) => b.spans.length - a.spans.length || b.bars - a.bars);
}

/** Loudness of one part in each bar, dB. */
export const barLevels = (x, rate, starts, seconds) => starts.map((t) => db(level(x, rate, t, t + seconds)));

/** Bars where a part is really playing, against its own usual level. */
export function playing(levels) {
  const loud = [...levels].sort((a, b) => a - b)[Math.floor(levels.length * 0.8)] ?? -120;
  return levels.map((v) => v > -50 && v > loud - 13);
}

/**
 * @param {{ prints, vocals:number[], drums:number[], bass:number[], other:number[] }} song per-bar readings
 * @returns {{ name, start, length, kind, parts }[]} in bars
 */
export function findSections({ prints, vocals, drums, bass, other }) {
  const n = vocals.length;
  if (!n) return [];
  const on = { vocals: playing(vocals), drums: playing(drums), bass: playing(bass), other: playing(other) };
  const mark = new Array(n).fill(null);
  const found = repeats(prints);
  const singing = on.vocals.filter(Boolean).length;
  // If nearly every sung bar repeats, repetition says nothing about which part is the hook.
  const hook = found.find((g) => g.spans.length >= 2 && g.bars < singing * 0.75) || null;
  hook?.spans.forEach((s) => { if (s.end - s.start >= 3) for (let b = s.start; b < s.end; b++) mark[b] = "Hook"; });

  // Intro: everything before the beat first lands. Outro: what's left after it goes, or after the last hook.
  const beat = on.drums.map((d, i) => d || on.bass[i]);
  const first = beat.indexOf(true);
  if (first >= 2 && first <= n / 3) for (let b = 0; b < first; b++) mark[b] ??= "Intro";
  else if (!hook || hook.spans[0].start > 2) { const sung = on.vocals.indexOf(true); if (sung >= 2 && sung <= n / 3) for (let b = 0; b < sung; b++) mark[b] ??= "Intro"; }
  const lastHook = mark.lastIndexOf("Hook");
  let tail = n;
  while (tail > 0 && !beat[tail - 1]) tail--;
  if (lastHook > 0 && n - lastHook - 1 >= 2 && n - lastHook - 1 <= 9) tail = lastHook + 1;
  if (n - tail >= 2 && n - tail <= n / 3) for (let b = tail; b < n; b++) mark[b] ??= "Outro";

  // Whatever is left splits where a part joins or leaves for good, on phrase lengths.
  const out = [];
  let i = 0;
  while (i < n) {
    if (mark[i]) { let j = i; while (j < n && mark[j] === mark[i]) j++; out.push({ name: mark[i], start: i, length: j - i }); i = j; continue; }
    let j = i;
    while (j < n && !mark[j]) j++;
    let from = i;
    for (let b = i + 4; b <= j - 4; b += 2) {
      const change = Object.values(on).reduce((s, p) => {
        const before = p.slice(b - 4, b).filter(Boolean).length;
        const after = p.slice(b, b + 4).filter(Boolean).length;
        return s + (Math.abs(after - before) >= 4 ? 1 : 0);
      }, 0);
      if ((change && b - from >= 4) || (!hook && b - from >= 16 && j - b >= 8)) { out.push({ name: "", start: from, length: b - from }); from = b; }
    }
    out.push({ name: "", start: from, length: j - from });
    i = j;
  }
  // A stray bar at the very start or end belongs to its neighbour.
  for (let k = out.length - 1; k > 0; k--) if (out[k].length < 2) { out[k - 1].length += out[k].length; out.splice(k, 1); }
  const share = (list, s) => { const part = list.slice(s.start, s.start + s.length); return part.filter(Boolean).length / Math.max(1, part.length); };
  const loudness = (s) => median(Array.from({ length: s.length }, (_, k) => 10 * Math.log10([vocals, drums, bass, other].reduce((e, l) => e + 10 ** (l[s.start + k] / 10), 0))));
  const sung = singing > n * 0.12;
  for (const s of out) {
    s.parts = Object.keys(on).filter((p) => share(on[p], s) >= 0.5);
    s.loudness = Math.round(loudness(s) * 10) / 10;
    if (!s.name) s.name = out.length > 1 && first >= 0 && !s.parts.includes("drums") && !s.parts.includes("bass") ? "Break" : sung ? (s.parts.includes("vocals") ? "Verse" : "Instrumental") : "Part";
  }
  for (const name of new Set(out.map((s) => s.name))) {
    const same = out.filter((s) => s.name === name);
    if (same.length > 1 || name === "Part") same.forEach((s, k) => { s.kind = name; s.name = `${name} ${k + 1}`; });
    else same[0].kind = name;
  }
  return out;
}
