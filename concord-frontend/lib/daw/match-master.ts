/**
 * Master to a song you love: read its tone, width and loudness, then set this
 * song's own mastering devices to land near it. Nothing of the reference is
 * kept or copied, only the settings, and every one of them can be moved after.
 */

import type { DAWProject } from './types';
import { defaultMasteringChain, effect, projectEndBeat } from './project';
import { projectTempoPoints, secondsBetween } from './tempo-map';
import { renderProject, type PcmAudio } from './render';
import { bandMagnitude, eq8Params, type EqBand } from './dsp/eq-bands';
import { runVocalJob, type RunVocalJob } from './vocal/jobs';
import { THIRDS, type Tone } from './vocal/tone';

/** Tone lines are compared from here to here; outside it, songs differ by genre and mic more than by mastering. */
const LOW_HZ = 40;
const HIGH_HZ = 14000;
/** The most one part of the tone may move. More than this is a mix problem, not a mastering one. */
export const MOST_EQ_DB = 6;
/** Louder than this, the limiter does more harm than good. */
export const LOUDEST = -7;
const QUIETEST = -20;
const CEILING_DB = -1;

export interface MatchResult {
  project: DAWProject;
  /** Third-octave centres and each song's tone, levelled so 0 is that song's average. */
  hz: number[];
  mixTone: number[];
  refTone: number[];
  resultTone: number[];
  /** Average distance between the two tones, in dB. */
  toneGapBefore: number;
  toneGapAfter: number;
  refLufs: number;
  beforeLufs: number;
  afterLufs: number;
  afterPeakDbtp: number;
  notes: string[];
  before: PcmAudio;
  after: PcmAudio;
}

const inRange = THIRDS.map((f) => f >= LOW_HZ && f <= HIGH_HZ);
export const MATCH_HZ = THIRDS.filter((_, i) => inRange[i]);

/** Smoothed over neighbouring bands and centred, so loudness plays no part. */
export function toneShape(tone: Tone): number[] {
  const b = tone.bands;
  const smooth = b.map((v, i) => 0.25 * (b[i - 1] ?? v) + 0.5 * v + 0.25 * (b[i + 1] ?? v)).filter((_, i) => inRange[i]);
  const mean = smooth.reduce((s, v) => s + v, 0) / smooth.length;
  return smooth.map((v) => v - mean);
}

export const toneGap = (a: number[], b: number[]) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;

const SHAPE: Array<Omit<EqBand, 'gain'>> = [
  { type: 'lowshelf', freq: 70, q: 0.707, slope: 12 },
  { type: 'peak', freq: 130, q: 0.9, slope: 12 },
  { type: 'peak', freq: 270, q: 0.9, slope: 12 },
  { type: 'peak', freq: 600, q: 0.9, slope: 12 },
  { type: 'peak', freq: 1300, q: 0.9, slope: 12 },
  { type: 'peak', freq: 2800, q: 0.9, slope: 12 },
  { type: 'peak', freq: 5600, q: 0.9, slope: 12 },
  { type: 'highshelf', freq: 10000, q: 0.707, slope: 12 },
];

/** Eight EQ bands whose combined curve comes closest to `want` (dB at each MATCH_HZ). */
export function fitEq(want: number[], sampleRate = 48000): EqBand[] {
  const gains = SHAPE.map(() => 0);
  const curve = () => MATCH_HZ.map((f) => SHAPE.reduce((s, b, i) => s + 20 * Math.log10(bandMagnitude({ ...b, gain: gains[i] }, f, sampleRate)), 0));
  // Each band's pull on each frequency, taken at a small gain, where the bands add up in dB.
  const pull = SHAPE.map((b) => MATCH_HZ.map((f) => 20 * Math.log10(bandMagnitude({ ...b, gain: 1 }, f, sampleRate))));
  for (let pass = 0; pass < 60; pass++) {
    const now = curve();
    const off = want.map((w, i) => w - now[i]);
    // Overall level is the loudness step's job, so only the shape counts.
    const mean = off.reduce((s, v) => s + v, 0) / off.length;
    for (let b = 0; b < SHAPE.length; b++) {
      const top = pull[b].reduce((s, p, i) => s + p * (off[i] - mean), 0);
      const under = pull[b].reduce((s, p) => s + p * p, 0);
      gains[b] = Math.max(-MOST_EQ_DB, Math.min(MOST_EQ_DB, gains[b] + (0.35 * top) / under));
    }
  }
  return SHAPE.map((b, i) => ({ ...b, gain: Math.round(gains[i] * 10) / 10 }));
}

const WORDS: Array<[number, number, string]> = [[40, 90, 'deep bass'], [90, 220, 'bass'], [220, 500, 'low mids'], [500, 1800, 'middle'], [1800, 5000, 'presence'], [5000, 14000, 'treble']];

function describeEq(bands: EqBand[]): string {
  const said = WORDS.flatMap(([lo, hi, name]) => {
    const f = Math.sqrt(lo * hi);
    const g = bands.reduce((s, b) => s + 20 * Math.log10(bandMagnitude(b, f, 48000)), 0);
    return Math.abs(g) >= 0.75 ? [`${g > 0 ? 'more' : 'less'} ${name} (${g > 0 ? '+' : ''}${g.toFixed(1)} dB)`] : [];
  });
  return said.length ? `Tone: ${said.join(', ')}.` : 'Tone was already close, so it was left alone.';
}

const STRETCH_S = 24;

/** The loudest stretch of a long song, in beats. Null when the song is short enough to use whole. */
function loudStretch(p: DAWProject, mix: PcmAudio): { startBeat: number; endBeat: number; from: number; to: number } | null {
  const x = mix.channels[0];
  const sr = mix.sampleRate;
  if (x.length < sr * STRETCH_S * 2) return null;
  const map = projectTempoPoints(p);
  const last = Math.floor(projectEndBeat(p));
  let best: { energy: number; startBeat: number; endBeat: number; from: number; to: number } | null = null;
  for (let beat = 0; beat < last; beat += 16) {
    const from = Math.round(secondsBetween(map, 0, beat) * sr);
    let endBeat = beat + 16;
    while (endBeat < last && secondsBetween(map, beat, endBeat) < STRETCH_S) endBeat += 4;
    const to = Math.round(secondsBetween(map, 0, endBeat) * sr);
    if (to > x.length) break;
    let energy = 0;
    for (let i = from; i < to; i += 32) energy += x[i] * x[i];
    energy /= to - from;
    if (!best || energy > best.energy) best = { energy, startBeat: beat, endBeat, from, to };
  }
  return best;
}

const excerpt = (a: PcmAudio, part: { from: number; to: number }): PcmAudio => ({ sampleRate: a.sampleRate, channels: a.channels.map((c) => c.subarray(part.from, part.to)) });

export async function matchMaster(
  p: DAWProject,
  audio: Map<string, PcmAudio>,
  ref: { name: string; pcm: PcmAudio },
  opts: { /** 0..1: how far to go toward the reference's tone. */ amount?: number; signal?: AbortSignal; onProgress?: (label: string, f: number) => void; render?: typeof renderProject; run?: RunVocalJob } = {},
): Promise<MatchResult> {
  const render = opts.render ?? renderProject;
  const amount = Math.max(0, Math.min(1, opts.amount ?? 0.8));
  const run = opts.run ?? runVocalJob;
  const measure = (a: PcmAudio, peak = false) => run({ kind: 'measure', channels: a.channels, sampleRate: a.sampleRate, peak }, { signal: opts.signal });
  const { tone: refTone, lufs: refLufs } = await measure(ref.pcm);
  if (!refTone || !Number.isFinite(refLufs)) throw new Error('That reference is silent or too short to match. Pick a full song.');

  opts.onProgress?.('Listening to your mix', 0.05);
  const bounce = (q: DAWProject, part?: { startBeat: number; endBeat: number } | null) => render(q, audio, { sampleRate: 44100, tailSec: 1, signal: opts.signal, ...(part ? { ...part, tailSec: 0.05, keepSpan: true } : {}) });
  const current = await bounce(p);
  const flat = p.masteringChain?.enabled ? await bounce({ ...p, masteringChain: { ...p.masteringChain, enabled: false } }) : current;
  const now = await measure(current);
  const plain = flat === current ? now : await measure(flat);
  const mixTone = plain.tone;
  const beforeLufs = now.lufs;
  if (!mixTone || !Number.isFinite(beforeLufs)) throw new Error('Your song is silent or too short to master yet.');

  opts.onProgress?.('Matching the tone', 0.35);
  const mix = toneShape(mixTone);
  const goal = toneShape(refTone);
  /** Where the song should end up: this far from where it is toward the reference. */
  const aim = mix.map((m, i) => m + (goal[i] - m) * amount);
  const chain = defaultMasteringChain(true);
  // Width goes part of the way, and never on a mono mix, where there is nothing to widen.
  const wider = Number.isFinite(mixTone.sideDb) && Number.isFinite(refTone.sideDb) ? Math.pow(10, ((refTone.sideDb - mixTone.sideDb) * 0.5 * amount) / 20) : 1;
  const width = Math.round(Math.max(0.75, Math.min(1.35, wider)) * 100) / 100;
  chain.stereoWidener = { ...chain.stereoWidener, params: { ...chain.stereoWidener.params, width } };
  const target = Math.round(Math.max(QUIETEST, Math.min(LOUDEST, refLufs)) * 10) / 10;
  chain.loudnessTarget = target;
  chain.matchedTo = ref.name.replace(/\.[a-z0-9]{2,5}$/i, '').slice(0, 80);
  const withSettings = (bands: EqBand[], gain: number): DAWProject => ({
    ...p,
    masteringChain: {
      ...chain,
      eq: effect('eq8', 'Match EQ', eq8Params(bands), 1, 'mc-eq'),
      limiter: { ...chain.limiter, params: { ...chain.limiter.params, ceiling: CEILING_DB, gain: Math.round(Math.max(-18, Math.min(18, gain)) * 10) / 10 } },
    },
    updatedAt: Date.now(),
  });

  // The compressor and limiter push back on every change, so set it, listen to what
  // comes out, and correct. A loud stretch stands in for the song to keep this quick;
  // how that stretch differs from the whole is measured first and allowed for.
  const part = loudStretch(p, flat);
  const flatPart = part ? excerpt(flat, part) : flat;
  const { tone: partTone, lufs: partLufs } = part ? await measure(flatPart) : plain;
  const lean = partTone ? toneShape(partTone).map((v, i) => v - mix[i]) : mix.map(() => 0);
  const louder = partLufs - plain.lufs;
  const partAim = { lufs: target + (Number.isFinite(louder) ? louder : 0), tone: aim.map((v, i) => v + lean[i]) };
  let want = aim.map((v, i) => v - mix[i]);
  let gain = Math.min(12, target - plain.lufs);
  let bands = fitEq(want);
  for (let pass = 0; pass < 4; pass++) {
    opts.onProgress?.('Matching the tone and loudness', 0.4 + pass * 0.1);
    const heard = await bounce(withSettings(bands, gain), part);
    const { lufs, tone } = await measure(heard);
    if (!Number.isFinite(lufs) || !tone) break;
    const shape = toneShape(tone);
    if (Math.abs(partAim.lufs - lufs) < 0.3 && toneGap(shape, partAim.tone) < 0.4) break;
    gain += partAim.lufs - lufs;
    if (amount > 0) {
      want = want.map((w, i) => Math.max(-MOST_EQ_DB * 1.5, Math.min(MOST_EQ_DB * 1.5, w + 0.8 * (partAim.tone[i] - shape[i]))));
      bands = fitEq(want);
    }
  }
  opts.onProgress?.('Listening to the result', 0.8);
  let project = withSettings(bands, gain);
  let after = await bounce(project);
  let landed = await measure(after, true);
  const off = target - landed.lufs;
  if (Number.isFinite(off) && Math.abs(off) >= 0.5) {
    gain += off;
    project = withSettings(bands, gain);
    after = await bounce(project);
    landed = await measure(after, true);
  }
  opts.onProgress?.('Done', 1);
  const afterLufs = landed.lufs;
  const result = toneShape(landed.tone ?? mixTone);
  const starting = toneShape(now.tone ?? mixTone);
  const notes = [describeEq(bands)];
  if (Math.abs(width - 1) >= 0.03) notes.push(`${width > 1 ? 'Wider' : 'Narrower'} by ${Math.round(Math.abs(width - 1) * 100)}%, with the bass kept in the middle.`);
  if (refLufs > LOUDEST) notes.push(`The reference is very loud (${refLufs.toFixed(1)} LUFS). Yours stops at ${LOUDEST}, where it still sounds clean.`);
  if (target - afterLufs > 1) notes.push('Your mix can’t get that loud without breaking up. Turning down the loudest drums or bass will leave room for more.');
  if (bands.some((b) => Math.abs(b.gain) >= MOST_EQ_DB)) notes.push('Part of the tone is further off than mastering should fix. Try changing it on the tracks.');
  return {
    project, hz: MATCH_HZ, mixTone: starting, refTone: goal, resultTone: result,
    toneGapBefore: toneGap(starting, goal), toneGapAfter: toneGap(result, goal),
    refLufs, beforeLufs, afterLufs, afterPeakDbtp: landed.peakDb ?? 0,
    notes, before: current, after,
  };
}
