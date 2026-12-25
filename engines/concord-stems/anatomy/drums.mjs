/** Every hit in a drum recording: when, how hard, and whether it is a kick, a snare or a hat. */
import { Fft, median, toMono } from "./spectrum.mjs";

const SIZE = 1024;
/** Frequencies that belong mostly to one piece, Hz. Snares are read by the crack, clear of kick and hat. */
const BANDS = { kick: [30, 130], snare: [900, 4200], hat: [7000, 15000] };
const PIECES = ["kick", "snare", "hat"];
const LONGEST = { kick: 0.9, snare: 0.6, hat: 0.25 };

/** Onset strength of each band per frame. Frames are `hop` samples apart. */
export function bandOnsets(x, rate, hop) {
  const fft = new Fft(SIZE);
  const frames = Math.max(1, Math.floor(x.length / hop));
  const mag = new Float32Array(SIZE / 2);
  const out = { kick: new Float32Array(frames), snare: new Float32Array(frames), hat: new Float32Array(frames) };
  const last = { kick: [], snare: [], hat: [] };
  for (let f = 0; f < frames; f++) {
    fft.frame(x, f * hop - SIZE / 2, mag);
    for (const p of PIECES) {
      const [lo, hi] = BANDS[p];
      const a = Math.max(1, Math.round((lo * SIZE) / rate));
      const b = Math.min(SIZE / 2 - 1, Math.max(a, Math.round((hi * SIZE) / rate)));
      let e = 0;
      for (let k = a; k <= b; k++) e += mag[k] * mag[k];
      e = Math.sqrt(e);
      const prev = last[p];
      // Rise over the quietest of the last few frames, so a hit on top of a ringing 808 still counts.
      out[p][f] = Math.max(0, e - (prev.length ? Math.min(...prev) : e));
      prev.push(e);
      if (prev.length > 3) prev.shift();
    }
  }
  return out;
}

function peaks(env, floor, gap) {
  const out = [];
  for (let i = 1; i < env.length - 1; i++) {
    if (env[i] < floor || env[i] < env[i - 1] || env[i] <= env[i + 1]) continue;
    const prev = out[out.length - 1];
    if (prev !== undefined && i - prev < gap) {
      if (env[i] > env[prev]) out[out.length - 1] = i;
      continue;
    }
    out.push(i);
  }
  return out;
}

/** Move an onset to the moment the sound really begins, within a few milliseconds. */
function attackAt(x, rate, near) {
  const reach = Math.round(rate * 0.03);
  const a = Math.max(0, near - reach);
  const b = Math.min(x.length, near + reach);
  let top = 0;
  for (let i = a; i < b; i++) top = Math.max(top, Math.abs(x[i]));
  for (let i = a; i < b; i++) if (Math.abs(x[i]) > top * 0.12) return Math.max(0, i - Math.round(rate * 0.001));
  return near;
}

/** How much louder one range of frequencies is than another in the first moment of a hit. */
function balance(x, rate) {
  const size = 4096;
  const fft = new Fft(size);
  const mag = new Float32Array(size / 2);
  const sum = (lo, hi) => {
    let e = 0;
    for (let k = Math.max(1, Math.round((lo * size) / rate)); k <= Math.min(size / 2 - 1, (hi * size) / rate); k++) e += mag[k] * mag[k];
    return Math.sqrt(e) + 1e-9;
  };
  return (time, a, b) => { fft.frame(x, Math.round((time - 0.0045) * rate), mag); return sum(...a) / sum(...b); };
}

/**
 * Drums bleed into each other's ranges, so a hit also has to have the sound of
 * its piece: a snare carries more crack than sizzle, and a faint kick is only
 * a kick when it is shaped like the loud ones.
 */
function soundsRight(hits, x, rate) {
  const compare = balance(x, rate);
  const seen = hits.map((h) => (h.piece === "kick" ? compare(h.time, [30, 125], [140, 320]) : h.piece === "snare" ? compare(h.time, [1000, 4000], [6000, 14000]) : 0));
  const strong = (piece, over) => { const l = seen.filter((_, i) => hits[i].piece === piece && hits[i].own > 0.7 && seen[i] > over); return l.length ? median(l) : 0; };
  const kick = strong("kick", 0);
  // A kit whose snare is all top end (a bright clap) has no crack to go by.
  const crack = strong("snare", 1);
  return hits.filter((h, i) => {
    if (h.piece === "kick") return h.own > 0.45 || !kick || Math.abs(Math.log(seen[i] / kick)) < Math.log(1.6);
    if (h.piece === "snare") return !crack || seen[i] > Math.max(1, crack * 0.5);
    return true;
  });
}

export function findHits(channels, sampleRate) {
  const x = toMono(channels);
  const hop = Math.round(sampleRate * 0.0058);
  const env = bandOnsets(x, sampleRate, hop);
  const gap = Math.round((0.055 * sampleRate) / hop);
  const top = {};
  for (const p of PIECES) {
    const s = Float32Array.from(env[p]).sort();
    top[p] = s[Math.floor(s.length * 0.998)] || 0;
  }
  const near = (p, f) => {
    let m = 0;
    for (let i = Math.max(0, f - 2); i <= Math.min(env[p].length - 1, f + 2); i++) m = Math.max(m, env[p][i]);
    return top[p] > 0 ? m / top[p] : 0;
  };
  const hits = [];
  for (const p of PIECES) {
    if (top[p] < 1e-4) continue;
    for (const f of peaks(env[p], top[p] * 0.22, gap)) {
      const own = Math.min(1, env[p][f] / top[p]);
      const others = PIECES.filter((q) => q !== p).map((q) => near(q, f));
      // A kick's click reaches the snare band: the bigger neighbour owns it.
      if (p === "snare" && near("kick", f) > own * 2.2) continue;
      hits.push({ time: attackAt(x, sampleRate, f * hop) / sampleRate, piece: p, velocity: Math.max(1, Math.round(127 * own ** 0.6)), own, clean: own / (own + Math.max(...others)) });
    }
  }
  const real = soundsRight(hits, x, sampleRate);
  // A snare's sizzle reaches the hat band. Under a real snare, only a hat louder than the sizzle counts.
  const snares = real.filter((h) => h.piece === "snare");
  return real
    .filter((h) => h.piece !== "hat" || !snares.some((s) => Math.abs(s.time - h.time) < 0.02 && s.own > h.own * 0.75))
    .sort((a, b) => a.time - b.time);
}

/** The cleanest full-strength example of each piece, cut where the next hit starts. */
export function bestShots(hits, seconds) {
  const out = [];
  for (const piece of PIECES) {
    const mine = hits.filter((h) => h.piece === piece);
    if (mine.length < 2) continue;
    const usual = median(mine.map((h) => h.velocity));
    let best = null;
    let top = -Infinity;
    for (const h of mine) {
      const next = hits.find((o) => o.time > h.time + 0.03);
      const end = Math.min(seconds, next ? next.time - 0.004 : seconds, h.time + LONGEST[piece]);
      const room = Math.min(1, (end - h.time) / LONGEST[piece]);
      const score = h.clean * 2 + room - Math.abs(h.velocity - Math.max(usual, 100)) / 90;
      if (end - h.time > 0.06 && score > top) {
        top = score;
        best = { piece, start: h.time, end, velocity: h.velocity };
      }
    }
    if (best) out.push(best);
  }
  return out;
}
