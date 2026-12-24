/**
 * Everything a producer would work out by ear from a split song: the tempo and
 * where the bars fall, the key, the sections, the chords, the drum pattern
 * with one clean hit of each drum, the bass line, the melody, and the loops
 * worth lifting. All measured from the four stems; anything that can't be
 * read is left out, never guessed.
 *
 * Bars are taken as four beats. Times are seconds from the start of the song.
 */
import { bandOnsets, bestShots, findHits } from "./drums.mjs";
import { findDownbeat, fitGrid, roughTempo } from "./grid.mjs";
import { chordName, findKey, keyMask, readChords, settleKey } from "./harmony.mjs";
import { listen, NOTE_RATE, oneVoice, readNotes } from "./notes.mjs";
import { barLevels, barPrints, findSections, playing } from "./sections.mjs";
import { cosine, db, level, toMono } from "./spectrum.mjs";
import { resample } from "../wav.mjs";

const PER_BAR = 4;
const round = (v, k = 1000) => Math.round(v * k) / k;
const audible = (x, rate) => db(level(x, rate, 0, x.length / rate)) > -55;

/** Pitch classes sounding between two times, weighted by how long and how hard. */
function notesChroma(notes, from, to) {
  const c = new Float32Array(12);
  for (const n of notes) {
    if (n.start >= to) break;
    const held = Math.min(n.end, to) - Math.max(n.start, from);
    if (held > 0) c[n.pitch % 12] += held * (n.velocity / 127);
  }
  return c;
}

/**
 * Average each step with the steps that sound like it, so a loop played ten
 * times is read ten times over. Steps a whole number of loops away count even
 * when a melody on top makes them look different.
 */
export function steadier(steps, loop = 0, alike = 0.86) {
  return steps.map((s, i) => {
    const out = Float32Array.from(s);
    if (!s.some((v) => v > 0)) return out;
    const own = Math.max(...s);
    steps.forEach((o, j) => {
      const like = i === j ? 0 : cosine(s, o);
      const need = loop && (i - j) % loop === 0 ? 0.6 : alike;
      const top = Math.max(...o);
      if (like > need) for (let k = 0; k < 12; k++) out[k] += (o[k] / top) * own * (like - need) * (need < alike ? 2.5 : 4);
    });
    const top = Math.max(...out);
    return out.map((v) => v / top);
  });
}

/** Notes read out of the faint leftovers of a stem that isn't playing aren't in the song. */
export function drop(notes, x, rate, under = 26) {
  const levels = notes.map((n) => db(level(x, rate, n.start, Math.min(n.end, n.start + 0.4))));
  const usual = [...levels].sort((a, b) => a - b)[Math.floor(levels.length * 0.75)] ?? 0;
  return notes.filter((_, i) => levels[i] > usual - under && levels[i] > -58);
}

/** A held low note that is struck again shows up as a jump in loudness; give each strike its own note. */
export function restrike(notes, x, rate, jump = 1.7) {
  const hop = Math.round(rate * 0.01);
  const env = new Float32Array(Math.floor(x.length / hop));
  for (let f = 0; f < env.length; f++) { let s = 0; for (let i = f * hop; i < (f + 1) * hop; i++) s += x[i] * x[i]; env[f] = Math.sqrt(s / hop); }
  // Smooth over a cycle of the lowest notes, or the wave itself looks like a pulse.
  const smooth = env.map((_, f) => { let s = 0; for (let k = -2; k <= 2; k++) s += env[Math.max(0, Math.min(env.length - 1, f + k))]; return s / 5; });
  return notes.flatMap((n) => {
    const cuts = [];
    const b = Math.min(smooth.length - 6, Math.round(n.end * 100) - 6);
    for (let f = Math.round(n.start * 100) + 12; f < b; f++) {
      if (smooth[f + 5] <= smooth[f] * jump || smooth[f + 5] <= 0.01) continue;
      // The strike itself is the steepest step nearby.
      let at = f;
      for (let g = f; g < f + 10 && g + 1 < b + 6; g++) if (env[g + 1] - env[g] > env[at + 1] - env[at]) at = g;
      cuts.push((at + 1) / 100);
      f = Math.max(f, at) + 12;
    }
    const edges = [n.start, ...cuts, n.end];
    return edges.slice(0, -1).map((start, i) => ({ ...n, start, end: edges[i + 1] }));
  });
}

function drumEnvelope(x, rate, hop) {
  const bands = bandOnsets(x, rate, hop);
  const top = (e) => Math.max(1e-9, e.reduce((m, v) => Math.max(m, v), 0));
  const tops = { kick: top(bands.kick), snare: top(bands.snare), hat: top(bands.hat) };
  return bands.kick.map((v, i) => v / tops.kick + bands.snare[i] / tops.snare + (0.5 * bands.hat[i]) / tops.hat);
}

/** Without drums, the moments notes begin are the pulse. */
function noteEnvelope(notes, seconds, fps) {
  const env = new Float32Array(Math.ceil(seconds * fps) + 1);
  for (const n of notes) {
    const at = n.start * fps;
    const w = (n.velocity / 127) * Math.sqrt(n.end - n.start);
    for (let i = Math.max(0, Math.round(at) - 6); i <= Math.min(env.length - 1, Math.round(at) + 6); i++) env[i] += w * Math.exp(-0.5 * ((i - at) / 2.5) ** 2);
  }
  return env;
}

/** How many bars the harmony takes to come round again. */
function loopBars(bars) {
  for (const lag of [1, 2, 4, 8]) {
    if (bars.length < lag * 3) break;
    const all = [];
    for (let i = lag; i < bars.length; i++) if (bars[i].some((v) => v > 0) && bars[i - lag].some((v) => v > 0)) all.push(cosine(bars[i], bars[i - lag]));
    if (all.length >= 4 && all.sort((a, b) => a - b)[all.length >> 1] > 0.9) return lag;
  }
  return 4;
}

/** The cleanest run of bars for each part: playing all the way through, close to its usual level. */
function pickLoops(levels, size, sections) {
  const out = [];
  for (const [part, list] of Object.entries(levels)) {
    const on = playing(list);
    let best = null;
    const first = sections.find((s) => s.kind !== "Intro")?.start || 0;
    for (let i = first % size; i + size <= list.length; i += size) {
      if (!on.slice(i, i + size).every(Boolean)) continue;
      const mine = list.slice(i, i + size);
      const mean = mine.reduce((s, v) => s + v, 0) / size;
      const others = Object.entries(levels).filter(([p]) => p !== part).reduce((s, [, l]) => s + l.slice(i, i + size).reduce((a, v) => a + Math.max(-60, v), 0) / size, 0);
      // Quieter company means less of the other parts leaking in.
      const score = mean - others * 0.08 - Math.max(...mine.map((v) => Math.abs(v - mean))) * 0.5;
      if (!best || score > best.score) best = { part, bar: i, bars: size, score };
    }
    if (best) out.push({ part, bar: best.bar, bars: size });
  }
  return out;
}

/**
 * @param {Record<string, Float32Array[]>} stems vocals, drums, bass and other (any may be missing)
 * @param {(x: Float32Array) => Promise<{note:Float32Array,onset:Float32Array}>} [model] Basic Pitch; without it there are no notes or chords
 */
export async function takeApart(stems, rate, model, onProgress = () => {}) {
  const mono = {};
  for (const [name, channels] of Object.entries(stems)) mono[name] = toMono(channels);
  const length = Math.max(...Object.values(mono).map((x) => x.length));
  const seconds = length / rate;
  const quiet = new Float32Array(length);
  const { vocals = quiet, drums = quiet, bass = quiet } = mono;
  const rest = mono.other || mono.accompaniment || quiet;
  const heard = Object.fromEntries(Object.entries({ vocals, drums, bass, other: rest }).filter(([, x]) => audible(x, rate)));
  onProgress(0.05);

  const hits = heard.drums ? findHits([drums], rate) : [];
  const shots = bestShots(hits, seconds);
  onProgress(0.2);

  const notes = { vocals: [], bass: [], other: [] };
  if (model) {
    const read = { vocals: { low: 40, high: 84 }, bass: { low: 23, high: 62, holdAt: 0.25, onsetAt: 0.4 }, other: {} };
    let done = 0;
    for (const part of Object.keys(read)) {
      if (heard[part]) {
        const got = drop(readNotes(await listen(resample(heard[part], rate, NOTE_RATE), model), read[part]), heard[part], rate);
        notes[part] = part === "other" ? got : oneVoice(got);
      }
      onProgress(0.2 + 0.2 * ++done);
    }
    notes.bass = restrike(notes.bass, bass, rate);
  }

  // The pulse: the drums when there are any, otherwise every other part's attacks.
  const hop = Math.round(rate * 0.0058);
  const steadyDrums = hits.filter((h) => h.piece !== "hat").length >= Math.max(8, seconds / 6);
  const pitched = [...notes.other, ...notes.bass].sort((a, b) => a.start - b.start);
  const env = steadyDrums ? drumEnvelope(drums, rate, hop) : noteEnvelope(pitched, seconds, rate / hop);
  const rough = roughTempo(env, rate / hop, { usual: steadyDrums ? 112 : 84 });
  const pulses = steadyDrums
    ? hits.map((h) => ({ time: h.time, weight: h.velocity * (h.piece === "hat" ? 0.4 : 1), anchor: h.piece === "snare" ? h.velocity * 1.5 : h.piece === "kick" ? h.velocity : 0 }))
    : pitched.map((n) => ({ time: n.start, weight: n.velocity * Math.sqrt(n.end - n.start) }));
  const fit = rough && pulses.length >= 12 ? fitGrid(pulses, rough) : null;
  const key = findKey(notesChroma(pitched.length > 24 ? pitched : [...pitched, ...notes.vocals].sort((a, b) => a.start - b.start), 0, seconds));
  const tidy = (list) => list.map((n) => ({ start: round(n.start), end: round(n.end), pitch: n.pitch, velocity: n.velocity }));
  const found = {
    version: 1, seconds: round(seconds), key,
    hits: hits.map((h) => ({ time: round(h.time), piece: h.piece, velocity: h.velocity })),
    shots: shots.map((s) => ({ ...s, start: round(s.start), end: round(s.end) })),
    notes: { vocals: tidy(notes.vocals), bass: tidy(notes.bass), other: tidy(notes.other) },
  };
  // Music that speeds up and slows down has no fixed bars; say so rather than draw wrong ones.
  if (!fit || fit.steady < 0.3) return { ...found, grid: null, sections: [], chords: [], loops: [] };

  const beat = 60 / fit.bpm;
  const beats = Math.floor((seconds - fit.offset) / beat);
  const at = (b) => fit.offset + b * beat;
  const strength = (piece) => Array.from({ length: beats }, (_, b) => hits.reduce((m, h) => (h.piece === piece && Math.abs(h.time - at(b)) < beat * 0.12 ? Math.max(m, h.velocity / 127) : m), 0));
  const first = hits.length ? Math.round((hits[0].time - fit.offset) / beat) : 0;
  const change = Array.from({ length: beats }, (_, b) => {
    const before = notesChroma(pitched, at(b) - 2 * beat, at(b));
    const after = notesChroma(pitched, at(b), at(b) + 2 * beat);
    if (!after.some((v) => v > 0)) return !pitched.length && b === first ? 1 : 0; // a bare beat starts on its one
    // Music starting out of silence is the clearest change there is.
    return before.some((v) => v > 0) ? 1 - cosine(before, after) : 1;
  });
  const one = findDownbeat(change, strength("kick"), strength("snare"));
  // Count bars from the first "one" at or just before the start.
  let firstBar = at(one);
  while (firstBar - PER_BAR * beat > -0.06) firstBar -= PER_BAR * beat;
  const bar = PER_BAR * beat;
  const bars = Math.max(1, Math.round((seconds - firstBar) / bar - 0.15));
  const starts = Array.from({ length: bars }, (_, i) => firstBar + i * bar);
  const levels = Object.fromEntries(Object.entries({ vocals, drums, bass, other: rest }).map(([p, x]) => [p, barLevels(x, rate, starts, bar)]));
  onProgress(0.9);
  const small = Math.max(1, Math.floor(rate / 16000));
  const voice = heard.vocals ? toMono([vocals], small) : null;
  const sections = findSections({ prints: voice ? barPrints(voice, rate / small, starts, bar) : starts.map(() => null), ...levels });

  const size = loopBars(starts.map((t) => notesChroma(notes.other, t, t + bar)));
  const half = Array.from({ length: bars * 2 }, (_, i) => firstBar + (i * bar) / 2);
  // A bass note from outside the key (an 808 tuned on its own, say) doesn't get to name the chord.
  const bassIn = key ? notes.bass.filter((n) => keyMask(key, false) & (1 << (n.pitch % 12))) : notes.bass;
  const harmony = [...notes.other, ...bassIn].sort((a, b) => a.start - b.start);
  const raw = half.map((t) => notesChroma(harmony, t, t + bar / 2));
  const low = half.map((t) => { const c = notesChroma(bassIn, t, t + bar / 2); const m = Math.max(...c); return m > 0 ? c.map((v) => v / m) : c; });
  const spans = readChords(steadier(raw, size * 2), low, key ? keyMask(key) : 0xfff);
  const chords = spans.map((c) => ({ name: chordName(c), root: c.root, kind: c.kind, bar: c.start / 2, bars: c.length / 2, fit: round(Math.min(1, c.fit), 100) }));
  const loops = pickLoops(Object.fromEntries(Object.entries(levels).filter(([p]) => heard[p])), Math.max(2, Math.min(4, size)), sections);
  onProgress(1);
  return { ...found, key: settleKey(key, spans), grid: { bpm: fit.bpm, firstBar: round(firstBar, 10000), bars, beatsPerBar: PER_BAR, steady: round(fit.steady, 100) }, sections, chords, loops, loopBars: size };
}
