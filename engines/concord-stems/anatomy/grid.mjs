/** Where the bars fall: exact tempo, and which moment is a "one". */

/** How strongly pulses repeat every `period` seconds, and the offset where they gather. */
function comb(pulses, period) {
  let re = 0;
  let im = 0;
  let total = 0;
  for (const p of pulses) {
    const a = (2 * Math.PI * p.time) / period;
    re += p.weight * Math.cos(a);
    im += p.weight * Math.sin(a);
    total += p.weight;
  }
  const offset = (((Math.atan2(im, re) / (2 * Math.PI)) * period) + period) % period;
  return { pull: total > 0 ? Math.hypot(re, im) / total : 0, offset };
}

/** Refine a rough tempo against every hit in the song, so bar 60 lines up as well as bar 1. */
export function fitGrid(pulses, roughBpm) {
  const score = (bpm) => comb(pulses, 60 / bpm).pull + comb(pulses, 30 / bpm).pull + 0.5 * comb(pulses, 15 / bpm).pull;
  let best = roughBpm;
  let top = -Infinity;
  for (let bpm = roughBpm * 0.985; bpm <= roughBpm * 1.015; bpm += 0.01) {
    const s = score(bpm);
    if (s > top) { top = s; best = bpm; }
  }
  // Produced music sits on whole tempos: take the whole one when it fits as well.
  const whole = Math.round(best);
  if (Math.abs(whole - best) < 0.12 && score(whole) > top * 0.97) best = whole;
  const beat = 60 / best;
  // The finest subdivision the playing really sits on places the grid most exactly.
  const combs = [4, 2, 1].map((div) => ({ step: beat / div, div, ...comb(pulses, beat / div) }));
  const steady = Math.max(...combs.map((c) => c.pull));
  const fine = combs.find((c) => c.pull > 0.3 && c.pull > steady * 0.6) || combs[2];
  // Hats often play between the beats, so kicks and snares decide which step is "on": the one most of them land on.
  const on = (o) => pulses.reduce((s, p) => {
    const off = (((p.time - o) / beat + 0.5) % 1 + 1) % 1 - 0.5;
    return s + (p.anchor ?? p.weight) * Math.exp(-((off / 0.07) ** 2));
  }, 0);
  let offset = fine.offset;
  for (let k = 1; k < fine.div; k++) if (on(fine.offset + k * fine.step) > on(offset)) offset = fine.offset + k * fine.step;
  return { bpm: Math.round(best * 100) / 100, offset: offset % beat, steady };
}

/**
 * Which of the beats is the "one". `change[i]` says how much the music changes
 * at beat i (chords moving, parts entering); `kick` and `snare` are hit
 * strengths per beat. Harmony counts most, because drummers move around.
 */
export function findDownbeat(change, kick, snare, perBar = 4) {
  const norm = (list) => {
    const m = Array.from({ length: perBar }, (_, p) => { const own = Array.from(list).filter((_v, i) => i % perBar === p); return own.length ? own.reduce((s, v) => s + v, 0) / own.length : 0; });
    const top = Math.max(...m, 1e-9);
    return m.map((v) => v / top);
  };
  const [c, k, s] = [change, kick, snare].map(norm);
  let best = 0;
  let top = -Infinity;
  for (let p = 0; p < perBar; p++) {
    const backbeat = perBar === 4 ? Math.max(s[(p + 1) % 4] + s[(p + 3) % 4], 2 * s[(p + 2) % 4]) / 2 : 0;
    const score = 1.5 * c[p] + 0.8 * k[p] + 0.6 * backbeat - 0.6 * s[p];
    if (score > top + 1e-6) { top = score; best = p; }
  }
  return best;
}

/**
 * A rough tempo from onset strength: the beat period at which the onsets
 * repeat, preferring the range people tap along to. Null without a pulse.
 */
export function roughTempo(env, fps, { min = 62, max = 190, usual = 112 } = {}) {
  if (env.length < fps * 6) return null;
  const mean = env.reduce((s, v) => s + v, 0) / env.length;
  if (!(mean > 0)) return null;
  const y = env.map((v) => v - mean);
  const zero = y.reduce((s, v) => s + v * v, 0);
  const longest = Math.min(env.length - 2, Math.ceil((60 / min) * fps * 8) + 2);
  const ac = new Float64Array(longest + 1);
  for (let lag = 1; lag <= longest; lag++) { let s = 0; for (let i = lag; i < y.length; i++) s += y[i] * y[i - lag]; ac[lag] = s / zero; }
  const at = (lag) => { const i = Math.floor(lag); return i + 1 > longest ? 0 : ac[i] * (1 - lag + i) + ac[i + 1] * (lag - i); };
  let best = null;
  let top = 0;
  for (let bpm = min; bpm <= max; bpm += 0.2) {
    const lag = (60 / bpm) * fps;
    const raw = at(lag) + 0.5 * (at(2 * lag) + at(lag / 2)) + 0.5 * at(4 * lag);
    const score = raw * (0.6 + 0.4 * Math.exp(-0.5 * (Math.log2(bpm / usual) / 0.7) ** 2));
    if (score > top) { top = score; best = bpm; }
  }
  if (!best) return null;
  // A ballad may never play two beats in a row; its pulse then shows over two beats or a bar.
  const period = (60 / best) * fps;
  return Math.max(at(period), at(2 * period), at(4 * period)) > 0.05 ? best : null;
}
