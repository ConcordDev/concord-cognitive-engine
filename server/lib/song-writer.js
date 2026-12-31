/**
 * Writes a song from what someone asked for: their style, mood, tempo, key,
 * length, instruments and tune, on Concord's own grooves and recorded sounds.
 *
 * The grooves are the ones Studio's library plays (studio-grooves.json is
 * checked against it). The chords, bass and beat come from the groove; the
 * tune is written here to fit the chords, the mood and the instrument. The
 * same request and seed always give the same song.
 */
import { createRequire } from "node:module";

const load = createRequire(import.meta.url);
const DATA = load("./studio-grooves.json");
/** How loud each sound plays the same line, in dB, up where tunes sit and down where bass does. Measured from Studio's own render. */
const LOUD = load("./studio-sound-levels.json");
const GROOVES = new Map(DATA.sets.map((g) => [g.id, g]));

const KEYS = { C: 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4, F: 5, "F#": 6, Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11 };
/** Homes to pick from when nobody named a key. */
const HOMES = { minor: ["A", "C", "D", "E", "F", "G", "F#"], major: ["C", "D", "Eb", "F", "G", "A", "Bb"] };
const STEPS = { minor: [0, 2, 3, 5, 7, 8, 10], major: [0, 2, 4, 5, 7, 9, 11] };
const CHORD = { triad: [1, 3, 5], 7: [1, 3, 5, 7], 9: [1, 3, 5, 7, 9], add9: [1, 3, 5, 9], sus2: [1, 2, 5], sus4: [1, 4, 5], 5: [1, 5], dom: [1, 3, 5, 7] };

/** Four-chord loops by feel. The step that makes a diminished chord (2 in minor, 7 in major) is left out. */
const LOOPS = {
  minor: { dark: [[1, 1, 6, 5], [1, 6, 1, 5], [1, 4, 1, 6]], sad: [[1, 6, 3, 7], [6, 7, 1, 1], [1, 4, 6, 5], [4, 1, 6, 7]], any: [[1, 6, 3, 7], [1, 7, 6, 7], [1, 4, 6, 7], [1, 3, 6, 7]] },
  major: { happy: [[1, 5, 6, 4], [1, 4, 5, 4], [1, 4, 1, 5]], sad: [[6, 4, 1, 5], [4, 5, 3, 6], [1, 3, 4, 4]], any: [[1, 5, 6, 4], [1, 6, 4, 5], [4, 1, 5, 6], [1, 3, 4, 5]] },
};

/** Recorded stand-ins for the synths some grooves are written on. */
const RECORDED_FOR = { "saw-lead": "rec:crunch-guitar", "pad-warm": "rec:warm-strings", "keys-ep": "rec:fm-piano", organ: "rec:chapel-organ", "sub-bass": "rec:flat-bass", pluck: "rec:plucked-strings", strings: "rec:strings", "fm-bell": "rec:tubular-bells", "drums:808": "drums:kit-tight", "drums:acoustic": "drums:kit-rock" };
/** Styles whose own sound is a synth: they keep it unless recorded instruments are named. */
const SYNTH_STYLES = new Set(["synthwave", "techno"]);
/** A tune that suits the style better than the groove's synth. */
const TUNE_FOR = { house: "rec:vibraphone", pop: "rec:clean-guitar", techno: "saw-lead" };
/** What carries the tune for a mood, when the groove's own instrument would fight it. */
const TUNE_MOOD = { sad: "rec:felt-piano", tense: "rec:solo-violin", dreamy: "rec:bowed-vibes" };

const NAMES = { "bass-808": "808 bass", "sub-bass": "Sub bass", "saw-lead": "Synth lead", "pad-warm": "Warm pad", "drums:808": "Drum machine", "rec:fm-piano": "Electric piano", "rec:archtop": "Acoustic guitar", "rec:brass-stabs": "Brass" };
export function soundName(id) {
  return NAMES[id] || String(id).replace(/^rec:|^drums:kit-/, "").replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase()) + (String(id).startsWith("drums:kit-") ? " drums" : "");
}

const mod = (n, m) => ((n % m) + m) % m;
const pick = (rng, xs) => xs[Math.floor(rng() * xs.length) % xs.length];
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

export function rngOf(seed) {
  let a = seed >>> 0;
  return () => {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function seedOf(text) {
  let h = 2166136261;
  for (const c of String(text)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return h >>> 0 || 1;
}

/** Semitones above home for a scale step counted from 1 (8 is the octave). */
const semis = (steps, step) => steps[mod(step - 1, 7)] + 12 * Math.floor((step - 1) / 7);
const fold = (pitch, lo) => lo + mod(pitch - lo, 12);
/** Move by octaves into an instrument's range, keeping the note itself. */
function into(pitch, range) {
  let p = pitch;
  while (p < range.lo && p + 12 <= range.hi) p += 12;
  while (p > range.hi && p - 12 >= range.lo) p -= 12;
  return p;
}
const rangeOf = (id) => DATA.ranges[String(id).replace(/^rec:/, "")] || { lo: 24, hi: 108 };

/** A chord near `around`, moving as little as possible from the last one. */
function voice(pitches, around, before) {
  const pcs = [...new Set((pitches.length > 4 ? pitches.slice(1) : pitches).map((p) => mod(p, 12)))];
  let best = [], cost = Infinity;
  for (let first = 0; first < pcs.length; first++) {
    for (const lift of [-24, -12, 0, 12]) {
      const order = [...pcs.slice(first), ...pcs.slice(0, first)];
      let at = Math.floor(around / 12) * 12 + lift + order[0];
      const v = order.map((pc) => { while (mod(at, 12) !== pc) at++; return at++; });
      const centre = v.reduce((a, b) => a + b, 0) / v.length;
      const move = before ? v.reduce((sum, p) => sum + Math.min(...before.map((b) => Math.abs(b - p))), 0) : 0;
      const c = Math.abs(centre - around) * 1.2 + move + (v[1] - v[0] === 1 ? 6 : 0);
      if (c < cost) { cost = c; best = v; }
    }
  }
  return best;
}

/** Where a written beat lands once the groove's swing is applied. */
function feel(groove, beat) {
  const whole = Math.floor(beat + 1e-6), frac = beat - whole;
  if (groove.shuffle) return Math.abs(frac - 0.5) < 1e-6 ? whole + 2 / 3 : beat;
  const s = Math.round(frac * 4);
  return Math.abs(frac * 4 - s) < 1e-6 && s % 2 === 1 ? beat + ((groove.swing || 0) / 100) * (0.25 / 3) : beat;
}

/** One bar of tune, as [beat, length]. Long notes for calm, short ones for lift. */
const RHYTHMS = {
  sparse: [[[0, 3]], [[0, 2], [2, 2]], [[0, 1.5], [2, 2]], [[1, 1], [2, 2]], [[0, 2.5], [3, 1]]],
  medium: [[[0, 1], [1, 0.5], [1.5, 1], [3, 1]], [[0, 1.5], [1.5, 0.5], [2, 1], [3, 1]], [[0.5, 0.5], [1, 1], [2, 0.5], [2.5, 1.5]], [[0, 0.5], [0.5, 0.5], [1, 1.5], [3, 0.5], [3.5, 0.5]], [[0, 1], [1.5, 0.5], [2, 1.5]]],
  busy: [[[0, 0.5], [0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 1], [3, 0.5], [3.5, 0.5]], [[0, 0.5], [0.75, 0.25], [1, 0.5], [1.5, 0.5], [2, 0.5], [2.75, 0.25], [3, 1]], [[0, 0.25], [0.25, 0.25], [0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 0.5], [2.5, 0.5], [3, 0.5], [3.5, 0.5]]],
};
const ENDS = { sparse: [[0, 4]], medium: [[0, 1], [1, 3]], busy: [[0, 0.5], [0.5, 0.5], [1, 3]] };

/** A four-bar tune in scale steps: a bar, its answer, the bar again, and an ending. */
function phrase(rng, { chords, density, contour, repeat, closes }) {
  const [a, b] = [pick(rng, RHYTHMS[density]), pick(rng, RHYTHMS[density])];
  const bars = [a, b, a, closes ? ENDS[density] : repeat ? b : pick(rng, RHYTHMS[density])];
  const out = [];
  let step = pick(rng, [1, 3, 5]);
  const first = [];
  bars.forEach((rhythm, bar) => {
    const tones = CHORD[chords[bar][1]].slice(0, 3).map((s) => mod(chords[bar][0] + s - 2, 7) + 1);
    rhythm.forEach(([at, length], i) => {
      const t = (bar * 4 + at) / 16;
      const aim = contour === "up" ? 1 + t * 8 : contour === "down" ? 9 - t * 8 : contour === "wave" ? 5 + 3 * Math.sin(t * Math.PI * 4) : 3 + 5 * Math.sin(t * Math.PI);
      const strong = Number.isInteger(at) && at % 2 === 0;
      if (bar === 2 && first[i] !== undefined) {
        // The third bar says the first again, moved the least it takes to sit on the new chord.
        const want = first[i];
        step = strong ? nearest(tones, want) : want;
      } else if (strong || length >= 1.5) step = nearest(tones, step + clamp(Math.round((aim - step) / 2), -3, 3));
      else step += rng() < 0.12 ? 0 : (aim >= step ? 1 : -1) * (rng() < 0.75 ? 1 : 2) * (rng() < 0.8 ? 1 : -1);
      step = clamp(step, -1, 11);
      if (bar === 0) first.push(step);
      out.push([bar * 4 + at, step, length, strong]);
    });
  });
  if (closes) out[out.length - 1][1] = nearest([1], out[out.length - 1][1]);
  return out;
}
/** The nearest of these scale steps, in any octave. */
function nearest(tones, step) {
  let best = step, far = Infinity;
  for (const t of tones) for (const o of [-7, 0, 7, 14]) if (Math.abs(t + o - step) < far) { far = Math.abs(t + o - step); best = t + o; }
  return best;
}

/** How singable a phrase is: steps over leaps, a clear shape, no drone, not two octaves wide. */
function score(notes, contour) {
  let s = 0, same = 0;
  const p = notes.map((n) => n[1]);
  for (let i = 1; i < p.length; i++) {
    const d = Math.abs(p[i] - p[i - 1]);
    s += d === 0 ? -0.5 : d <= 2 ? 1 : d <= 4 ? 0.2 : -1.5;
    same = d === 0 ? same + 1 : 0;
    if (same >= 2) s -= 2;
    if (d > 4 && i + 1 < p.length && Math.sign(p[i + 1] - p[i]) === Math.sign(p[i] - p[i - 1])) s -= 1;
  }
  s /= Math.max(1, p.length - 1);
  const span = Math.max(...p) - Math.min(...p);
  s -= span < 3 ? 2 : span > 10 ? 1 : 0;
  if (p.filter((x) => x === Math.max(...p)).length === 1) s += 0.4;
  const rise = p.slice(-3).reduce((a, b) => a + b, 0) / Math.min(3, p.length) - p.slice(0, 3).reduce((a, b) => a + b, 0) / Math.min(3, p.length);
  if (contour === "up") s += clamp(rise, -4, 4) / 2;
  if (contour === "down") s -= clamp(rise, -4, 4) / 2;
  return s;
}
function bestPhrase(rng, how) {
  let best = null, top = -Infinity;
  for (let i = 0; i < 24; i++) {
    const p = phrase(rng, how), s = score(p, how.contour);
    if (s > top) { top = s; best = p; }
  }
  return best;
}

/** The parts each stretch of the song plays. */
function layout(bars) {
  const all = ["drums", "bass", "chords", "melody"];
  if (bars <= 8) return [{ name: "Main", at: 0, bars, parts: all }];
  const long = bars >= 24;
  const intro = long ? 4 : 2;
  const rest = bars - intro;
  const verse = long ? 8 : 6;
  const gap = long ? 4 : 2;
  const out = [{ name: "Intro", at: 0, bars: intro, parts: ["chords", "melody"], soft: true }];
  let at = intro, left = rest, n = 0;
  while (left > 0) {
    const size = left - verse < 4 ? left : verse;
    n++;
    out.push({ name: n === 1 ? "Verse" : n % 2 ? "Verse 2" : "Hook", at, bars: size, parts: all, lift: n % 2 === 0 });
    at += size; left -= size;
    if (left >= gap + 4) { out.push({ name: "Break", at, bars: gap, parts: ["bass", "chords", "melody"], soft: true }); at += gap; left -= gap; }
  }
  return out;
}

/** The sound each part plays, and whether the person chose it. */
function choose(groove, brief) {
  const synths = brief.synths || Object.values(brief.sounds).some((s) => s === "saw-lead") || (SYNTH_STYLES.has(groove.id) && !Object.values(brief.sounds).some((s) => String(s).startsWith("rec:")));
  const real = (id) => (synths || id === "bass-808" || !id ? id : RECORDED_FOR[id] || id);
  const mood = brief.moods.map((m) => TUNE_MOOD[m]).find(Boolean);
  const own = groove.lead?.sound;
  const usual = {
    chords: real(groove.keys?.sound || "rec:grand-piano"),
    bass: real(groove.bass?.sound || "rec:contrabass"),
    melody: own?.startsWith("rec:") ? own : synths ? own || "saw-lead" : TUNE_FOR[groove.id] || "rec:grand-piano",
    drums: real(groove.drums?.kit || "drums:kit-hands"),
  };
  // A sad trap beat keeps its 808s; the tune is what turns sad.
  if (mood && ["trap", "drill", "lofi", "boom-bap", "house", "pop"].includes(groove.id)) usual.melody = mood;
  const spare = { chords: ["rec:grand-piano", "rec:strings", "rec:clean-guitar"], melody: ["rec:flute", "rec:clean-guitar", "rec:vibraphone"], bass: ["rec:finger-bass", "rec:upright-bass"], drums: [usual.drums] };
  const sounds = {};
  for (const part of Object.keys(usual)) {
    const want = brief.sounds[part] || usual[part];
    sounds[part] = brief.banned.includes(want) ? spare[part].find((s) => !brief.banned.includes(s)) || want : want;
  }
  // One instrument named for the tune shouldn't double itself on the chords by accident.
  if (!brief.sounds.chords && sounds.chords === sounds.melody && brief.sounds.melody) sounds.chords = spare.chords.find((s) => s !== sounds.melody && !brief.banned.includes(s)) || sounds.chords;
  return sounds;
}

/** Bars for the length asked: whole four-bar loops, up to two minutes. */
function barsFor(brief, bpm) {
  const sec = 240 / bpm;
  const most = Math.max(4, Math.floor(120 / sec));
  if (brief.bars) return clamp(Math.round(brief.bars), 4, brief.request ? Math.min(64, most) : 16);
  if (!brief.request) return 8;
  return clamp(Math.round((brief.seconds || 48) / sec / 4) * 4, 4, most);
}

/** Where each part should sit: the tune in front, chords behind it. */
const SIT = { drums: -32, bass: -34, chords: -37, melody: -31 };
/** The fader for a part, so a soft harmonica is still heard over a loud kit. */
function level(part, sound) {
  const [high, low = high] = LOUD[sound] || [-32, -32];
  return Math.round(clamp(SIT[part] - (part === "bass" ? low : high), -14, 6) * 10) / 10;
}

/**
 * @param {ReturnType<import("./song-brief.js").readSongBrief> & { request?: boolean }} brief
 * @param {{ title?: string, seed?: number, prompt?: string|null }} [o]
 */
export function writeSong(brief, o = {}) {
  const groove = GROOVES.get(brief.groove) || GROOVES.get("lofi");
  const seed = Number.isFinite(Number(o.seed)) && o.seed !== null && o.seed !== undefined ? Number(o.seed) >>> 0 || 1 : seedOf(`${o.title || ""}|${o.prompt || ""}|${groove.id}`);
  // Each part draws from its own numbers, so taking the drums out leaves the tune alone.
  const rng = rngOf(seed), drumRng = rngOf(seed ^ 0x51ed), tuneRng = rngOf((seed ^ 0x2f3a) + 7919 * (brief.tuneSeed || 0)), touch = rngOf(seed ^ 0x77);
  const notes = [...brief.notes];
  const heardIn = !brief.key && brief.tune?.notes ? keyOf(brief.tune.notes, brief.mode, groove.mode) : null;
  const mode = brief.mode || heardIn?.mode || groove.mode;
  const key = brief.key && brief.key in KEYS ? brief.key : heardIn ? heardIn.key : brief.request ? pick(rng, HOMES[mode]) : mode === "minor" ? "A" : "C";
  const home = KEYS[key];
  const steps = STEPS[mode];

  const moods = new Set(brief.moods);
  const nudge = brief.pace * 0.16 + (moods.has("chill") || moods.has("sad") ? -0.06 : 0) + (moods.has("hype") ? 0.05 : 0);
  // A tempo nobody said is a caller's guess; one far from the style would wreck it.
  const asked = brief.bpm && (brief.bpmSaid || Math.abs(brief.bpm / groove.bpm - 1) < 0.25) ? brief.bpm : null;
  const bpm = Math.round(clamp(asked || (groove.id === "lofi" && !brief.request ? 85 : groove.bpm) * (1 + nudge), 60, 180));
  if (asked && bpm !== Math.round(asked) && brief.request) notes.push(`${Math.round(brief.bpm)} BPM is outside what this can play, so it runs at ${bpm}.`);
  const bars = barsFor(brief, bpm);
  const got = Math.round((bars * 240) / bpm);
  if (brief.request && (brief.seconds > got + 10 || (brief.bars && brief.bars > bars))) notes.push(`This is ${got} seconds: two minutes is the longest it writes in one go. Loop or extend it in Studio.`);

  // Chords: the groove's own loop when it fits the mode asked for, else one that fits the feeling.
  const kinds = groove.chords.map(([, k]) => (k === "dom" ? "7" : k));
  const pool = LOOPS[mode];
  const loops = moods.has("sad") ? pool.sad : moods.has("dark") || moods.has("aggressive") || moods.has("tense") ? pool.dark || pool.any : moods.has("happy") ? pool.happy || pool.any : pool.any;
  const own = mode === groove.mode && (!brief.moods.length || groove.id === "techno" || rng() < 0.4) && (!brief.request || rng() < 0.5);
  const chords = own ? groove.chords.map(([d], i) => [d, kinds[i]]) : pick(rng, loops).map((d, i) => [d, kinds[i % kinds.length]]);
  const chordAt = (bar) => chords[bar % chords.length];

  const sounds = choose(groove, brief);
  const plays = ["drums", "bass", "chords", "melody"].filter((p) => !brief.without.includes(p) && (p !== "drums" || groove.drums || brief.sounds.drums));
  const sections = layout(bars).map((s) => {
    const parts = s.parts.filter((p) => plays.includes(p));
    // With most parts left out ("just piano"), nothing drops away: it would only leave holes.
    return { ...s, parts: parts.length ? parts : plays };
  });

  const written = { chords: [], bass: [], melody: [], drums: [] };
  const loud = moods.has("chill") || moods.has("sad") ? 0.88 : moods.has("aggressive") || moods.has("hype") ? 1.06 : 1;
  const add = (part, pitch, beat, length, strength, sec) => {
    const start = feel(groove, beat), end = Math.max(start + 0.05, feel(groove, beat + length));
    const v = strength * loud * (sec?.soft ? 0.86 : sec?.lift ? 1.05 : 1) + (touch() * 6 - 3);
    written[part].push({ id: `${part}_${written[part].length}`, pitch: clamp(Math.round(pitch), 0, 127), velocity: clamp(Math.round(v), 1, 127), startBeat: Math.round(start * 1000) / 1000, lengthBeats: Math.round((end - start) * 1000) / 1000, channel: 0 });
  };

  let before = null;
  const k = groove.keys || {};
  const keyRange = rangeOf(sounds.chords);
  const around = clamp(k.around ?? 62, keyRange.lo + 10, keyRange.hi - 10);
  // The groove's bass line sits where its own bass speaks; keep a new one there too.
  const bassRange = rangeOf(sounds.bass);
  const low = Math.max(groove.bass?.low ?? 30, bassRange.lo);
  const line = groove.bass?.bars || [[[0, 1, 2, 100], [2.5, 5, 1.2, 92]]];

  for (const sec of sections) {
    for (let bar = sec.at; bar < sec.at + sec.bars; bar++) {
      const [degree, kind] = chordAt(bar);
      const final = bar === bars - 1;
      if (sec.parts.includes("chords")) {
        const v = voice(CHORD[kind].map((s) => home + semis(steps, degree + s - 1)), around, before);
        before = v;
        if (k.arp && !sec.lift) {
          const { order, step, length } = k.arp;
          for (let i = 0; i < Math.round(4 / step); i++) {
            const at = order[i % order.length];
            add("chords", into(v[at % v.length] + 12 * Math.floor(at / v.length), keyRange), bar * 4 + i * step, length ?? step, i % Math.round(1 / step) === 0 ? 92 : 78, sec);
          }
        } else {
          for (const [beat, length, strength] of k.arp ? [[0, 3.9, 80]] : (k.hits || [[[0, 4]]])[bar % (k.hits?.length || 1)]) {
            v.forEach((p, i) => add("chords", into(p, keyRange), bar * 4 + beat + i * (k.strum || 0), Math.max(0.05, length - i * (k.strum || 0)), (strength ?? 88) - (i === v.length - 1 ? 0 : 4), sec));
          }
        }
      }
      if (sec.parts.includes("bass")) {
        const root = fold(home + semis(steps, degree), low);
        const played = sec.soft || final ? [[0, 1, 3.5, 92]] : line[bar % line.length];
        for (const [beat, step, length, strength] of played) add("bass", into(root + semis(steps, degree + step - 1) - semis(steps, degree), bassRange), bar * 4 + beat, length, strength ?? 96, sec);
      }
      if (sec.parts.includes("drums")) drumBar(bar, sec, final);
    }
  }

  function drumBar(bar, sec, final) {
    const lastOfSection = bar === sec.at + sec.bars - 1;
    for (const d of [groove.drums || GROOVES.get("folk").drums, groove.drums2]) {
      if (!d) continue;
      const grid = d.grid || 16, len = 4 / grid;
      for (const [letter, raw] of Object.entries(d.rows)) {
        const row = raw.replace(/[|\s]/g, "");
        for (let i = 0; i < grid; i++) {
          const ch = row[(bar * grid + i) % row.length];
          if (ch === "-" || (ch === "?" && drumRng() < 0.5)) continue;
          // The last beat of a section belongs to the fill.
          if (lastOfSection && !final && i >= grid * 0.75 && letter !== "K") continue;
          const strength = { X: 120, x: 102, o: 78, g: 48 }[ch] ?? 86;
          const rolls = /[2-8]/.test(ch) ? Number(ch) : 1;
          const straight = grid === 16 ? bar * 4 + i * len : null;
          for (let r = 0; r < rolls; r++) add("drums", DATA.rows[letter], (straight ?? bar * 4 + i * len) + (r * len) / rolls, len / rolls, strength - r * 4, sec);
        }
      }
    }
    if (lastOfSection && !final && sec.bars > 1) for (const [i, p] of pick(drumRng, [[38, 38, 45, 41], [38, null, 38, 38], [50, 50, 45, 41]]).entries()) if (p) add("drums", p, bar * 4 + 3 + i * 0.25, 0.25, 84 + i * 8, sec);
    if (bar === sec.at && bar > 0) add("drums", 49, bar * 4, 1, 92, sec);
  }

  if (plays.includes("melody")) {
    const range = rangeOf(sounds.melody);
    const base = fold(home, 55) + 12 * (groove.lead?.octave || 0);
    const tune = brief.tune || {};
    const density = tune.density || (moods.has("sad") || moods.has("chill") || moods.has("dreamy") || groove.id === "ambient" ? "sparse" : moods.has("hype") || moods.has("happy") ? "busy" : "medium");
    const how = { chords: [0, 1, 2, 3].map(chordAt), density: density === "sparse" && !tune.density && tuneRng() < 0.4 ? "medium" : density, contour: tune.contour || null, repeat: !!tune.repeat };
    // The person's own notes are the tune. Otherwise it is written: one idea, its answer, and a lift for the hook.
    const theirs = tune.notes?.length >= 3 ? spelled(tune.notes) : null;
    const idea = theirs || bestPhrase(tuneRng, how);
    const close = theirs || bestPhrase(tuneRng, { ...how, closes: true });
    const hook = theirs || bestPhrase(tuneRng, { ...how, density: { sparse: "medium", medium: "busy", busy: "busy" }[how.density] });
    // One octave for the whole tune, chosen so its middle suits the instrument.
    const pitchOf = (s) => (theirs ? s : base + semis(steps, s));
    const all = [...idea, ...close].map((n) => pitchOf(n[1]));
    const middle = all.reduce((a, b) => a + b, 0) / all.length;
    const target = clamp(70 + 9 * (tune.register || 0), range.lo + 9, Math.max(range.lo + 9, range.hi - 8));
    const shift = theirs && Math.min(...all) >= range.lo && Math.max(...all) <= range.hi ? 0 : 12 * Math.round((target - middle) / 12);
    const span = theirs ? Math.max(4, Math.ceil(theirs.at(-1)[0] + theirs.at(-1)[2])) : 16;
    for (const sec of sections) {
      if (!sec.parts.includes("melody")) continue;
      const from = sec.at * 4, to = (sec.at + sec.bars) * 4;
      for (let t = from - (theirs ? 0 : mod(from, 16)); t < to; t += span) {
        const last = t + span >= bars * 4;
        for (const [beat, step, length, strong] of last ? close : sec.lift ? hook : idea) {
          if (t + beat < from || t + beat >= to) continue;
          add("melody", into(pitchOf(step) + shift, range), t + beat, Math.min(length, to - t - beat) * 0.96, strong ? 100 : 88, sec);
        }
      }
    }
    // It ends at home, whatever the length cut off.
    const end = written.melody.at(-1);
    if (end && !theirs) {
      const root = [-12, 0, 12].map((o) => fold(home, end.pitch - 6) + o).filter((p) => p >= range.lo && p <= range.hi);
      if (root.length) end.pitch = root.reduce((a, b) => (Math.abs(b - end.pitch) < Math.abs(a - end.pitch) ? b : a));
      end.lengthBeats = Math.max(end.lengthBeats, Math.min(2, bars * 4 - end.startBeat));
    }
    if (theirs) notes.push("The melody uses the notes you gave.");
  }

  const PART = { chords: "Chords", bass: "Bass", melody: "Melody", drums: "Drums" };
  const tracks = ["chords", "bass", "melody", "drums"].filter((p) => written[p].length)
    .map((p) => ({ name: PART[p], role: p, preset: sounds[p], sound: soundName(sounds[p]), notes: written[p].sort((a, b) => a.startBeat - b.startBeat) }));

  return {
    title: o.title || nameFor(brief, rng), genre: brief.genre, groove: groove.id, moods: brief.moods,
    bpm, key, scale: mode, bars, durationSec: (bars * 240) / bpm, seed,
    tracks, sections: sections.map((s) => ({ name: s.name, startBar: s.at, bars: s.bars, parts: s.parts })),
    sounds: Object.fromEntries(tracks.map((t) => [t.role, t.preset])),
    prompt: o.prompt || null, notes,
    mixer: { eq: { lowGain: 0, midGain: 0, highGain: 0 }, saturation: { drive: 0, mix: 1 }, compressor: { threshold: -12, ratio: 2, attack: 0.01, release: 0.1 }, levels: { master: 0, ...Object.fromEntries(tracks.map((t) => [t.role, level(t.role, t.preset)])) } },
  };
}

/** The key a spelled-out tune is in: the one that holds its notes, leaning on the last and first. */
function keyOf(pitches, mode, usual) {
  let best = null, top = -Infinity;
  for (const [key, home] of Object.entries(KEYS)) {
    if (/^(?:C#|D#|Gb|G#|A#)$/.test(key)) continue;
    for (const m of mode ? [mode] : ["major", "minor"]) {
      const at = (p) => mod(p - home, 12);
      let s = (m === usual ? 1 : 0) + pitches.filter((p) => STEPS[m].includes(at(p))).length * 3;
      const chord = m === "minor" ? [0, 3, 7] : [0, 4, 7];
      for (const p of [pitches[0], pitches.at(-1)]) s += at(p) === 0 ? 2 : chord.includes(at(p)) ? 1.5 : 0;
      s += pitches.filter((p) => chord.includes(at(p))).length * 0.5;
      if (s > top) { top = s; best = { key, mode: m }; }
    }
  }
  return best;
}

/** Notes someone spelled out, given an even beat each, with the last one held. */
function spelled(pitches) {
  return pitches.map((p, i) => [i, p, i === pitches.length - 1 ? 1 + mod(-pitches.length, 4) : 1, i % 2 === 0]);
}

const NOUNS = { dark: ["Midnight", "Shadows", "Blackout"], sad: ["Empty Rooms", "Last Train", "Rainfall"], happy: ["Sunday Light", "Good News", "Open Windows"], chill: ["Slow Tide", "Soft Focus", "Porch Light"], hype: ["Full Speed", "Loud Room", "Ignition"], aggressive: ["Red Line", "Hammer", "Pressure"], epic: ["Horizon", "First Charge", "Summit"], dreamy: ["Drift", "Glass Sky", "Afterglow"], tense: ["The Hallway", "Closer", "Held Breath"], romantic: ["Two Chairs", "Stay", "Candlelight"], nostalgic: ["Old Tapes", "Summer '94", "Postcards"] };
function nameFor(brief, rng) {
  if (!brief.request) return `Untitled ${String(brief.genre || "song").replace(/^./, (c) => c.toUpperCase())}`;
  return pick(rng, brief.moods.flatMap((m) => NOUNS[m] || []).concat(brief.moods.length ? [] : ["First Take", "Back Room", "New Street", "Side Door", "Night Window"]));
}
