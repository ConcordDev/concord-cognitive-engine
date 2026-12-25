/** Which notes are sounding, and what chord they make. */
import { cosine } from "./spectrum.mjs";

export const CHORD_STEPS = { "": [0, 4, 7], m: [0, 3, 7], "7": [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], sus4: [0, 5, 7], dim: [0, 3, 6], "5": [0, 7] };

/** Extra notes have to earn their place, or everything turns into a seventh. */
const COST = { "": 0, m: 0, "7": 0.06, maj7: 0.045, m7: 0.035, sus4: 0.09, dim: 0.08, "5": 0.12 };

const NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
export const chordName = (c) => `${NAMES[c.root]}${c.kind}`;

const ALL = NAMES.flatMap((_, root) => Object.keys(CHORD_STEPS).map((kind) => ({
  root, kind, shape: Array.from({ length: 12 }, (_u, pc) => { const at = CHORD_STEPS[kind].indexOf((pc - root + 12) % 12); return at === 0 ? 1 : at === 2 ? 0.85 : at > 0 ? 0.8 : 0; }),
})));

/**
 * The likeliest chord for each step of the song. `bass` votes for the root,
 * notes outside the key cost a little, and changing chord costs a little, so
 * a passing note doesn't rename the bar.
 */
export function readChords(steps, bass, inKey = 0xfff, stay = 0.12) {
  if (!steps.length) return [];
  const loud = steps.map((s) => s.some((v) => v > 0));
  const fit = steps.map((s, i) => ALL.map((c) => {
    if (!loud[i]) return 0;
    const outside = CHORD_STEPS[c.kind].filter((st) => !(inKey & (1 << ((c.root + st) % 12)))).length;
    return cosine(s, c.shape) + 0.24 * (bass[i]?.[c.root] || 0) - COST[c.kind] - 0.06 * outside;
  }));
  // Best path through the song.
  const back = [];
  let score = fit[0].slice();
  for (let i = 1; i < steps.length; i++) {
    let top = 0;
    for (let c = 1; c < ALL.length; c++) if (score[c] > score[top]) top = c;
    const from = new Int16Array(ALL.length);
    const next = new Array(ALL.length);
    for (let c = 0; c < ALL.length; c++) {
      const keep = score[c] >= score[top] - stay;
      from[c] = keep ? c : top;
      next[c] = (keep ? score[c] : score[top] - stay) + fit[i][c];
    }
    back.push(from);
    score = next;
  }
  let at = score.indexOf(Math.max(...score));
  const path = new Array(steps.length);
  for (let i = steps.length - 1; i >= 0; i--) {
    path[i] = at;
    if (i > 0) at = back[i - 1][at];
  }
  const out = [];
  path.forEach((c, i) => {
    if (!loud[i]) return;
    const { root, kind } = ALL[c];
    const prev = out[out.length - 1];
    if (prev && prev.root === root && prev.kind === kind && prev.start + prev.length === i) {
      prev.fit = (prev.fit * prev.length + fit[i][c]) / (prev.length + 1);
      prev.length++;
      return;
    }
    out.push({ root, kind, start: i, length: 1, fit: fit[i][c] });
  });
  return out;
}

/** Krumhansl and Kessler's key profiles: how at home each note sounds in a major and a minor key. */
const HOME = {
  major: [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  minor: [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
};
const centred = (v) => { const m = v.reduce((s, x) => s + x, 0) / 12; return Array.from(v, (x) => x - m); };

/** The key, or null when two keys fit about as well as each other. */
export function findKey(chroma) {
  if (!chroma.some((v) => v > 0)) return null;
  const c = centred(chroma);
  const all = ["major", "minor"].flatMap((scale) => NAMES.map((name, root) => ({ root, name, scale, fit: cosine(c, centred(HOME[scale].map((_, pc) => HOME[scale][(pc - root + 12) % 12]))) })));
  all.sort((a, b) => b.fit - a.fit);
  if (all[0].fit < 0.5 || all[0].fit - all[1].fit < 0.015) return null;
  return { root: all[0].root, name: all[0].name, scale: all[0].scale, fit: Math.round(all[0].fit * 100) / 100 };
}

/** The seven notes of a key as a bit mask; minor can include the raised seventh its V chord uses. */
export const keyMask = ({ root, scale }, raised = true) => (scale === "major" ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10, ...(raised ? [11] : [])]).reduce((m, s) => m | (1 << ((root + s) % 12)), 0);

/** A major key and its relative minor share every note; the chord the song starts on and keeps returning to says which it is. */
export function settleKey(key, chords) {
  if (!key || !chords.length) return key;
  const other = key.scale === "major" ? { root: (key.root + 9) % 12, scale: "minor" } : { root: (key.root + 3) % 12, scale: "major" };
  const total = chords.reduce((s, c) => s + c.length, 0);
  const home = (k) => {
    const is = (c) => c.root === k.root && (c.kind === "5" || c.kind === "sus4" || (k.scale === "minor") === /^m(?!aj)/.test(c.kind));
    return chords.reduce((s, c) => s + (is(c) ? c.length : 0), 0) / total + (is(chords[0]) ? 0.3 : 0) + (is(chords[chords.length - 1]) ? 0.15 : 0);
  };
  return home(other) > home(key) + 0.2 ? { ...key, ...other, name: NAMES[other.root] } : key;
}
