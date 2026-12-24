/**
 * Turns a groove into notes that fit a song: same key, same scale, same tempo.
 *
 * A minor groove placed in a major song plays in that song's relative minor
 * (and the other way round), so every note stays in key and the part still
 * sounds the way it was written.
 */

import type { DAWClip, DAWProject, DAWTrack, DrumPattern, DrumStep, MIDINote } from '../types';
import { createMidiClip, createTrack, newId } from '../project';
import { OFF_STEP } from '../drum-steps';
import { keyRoot, scaleMaskFor } from '../dsp/pitch/core';
import { instrumentName, roleForInstrument, uniqueTrackName } from '../track-naming';
import { GROOVE_SETS, ROWS, type ChordKind, type GrooveSet } from './grooves';

export type PartKind = 'drums' | 'drums2' | 'bass' | 'keys' | 'lead';
export const PART_LABELS: Record<PartKind, string> = { drums: 'Beat', drums2: 'Percussion', bass: 'Bass', keys: 'Chords', lead: 'Melody' };

export interface GroovePart {
  /** "house:bass" */
  id: string;
  set: GrooveSet;
  kind: PartKind;
  name: string;
  instrumentId: string;
  bars: number;
}

export type SongKey = Pick<DAWProject, 'key' | 'scale' | 'scaleMask'>;

const MINOR = [0, 2, 3, 5, 7, 8, 10];
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const mod = (n: number, m: number) => ((n % m) + m) % m;
const clean = (row: string) => row.replace(/[|\s]/g, '');

/** Seven steps and a home note (0..11) for a groove in this song. */
export function grooveScale(song: SongKey, mode: 'minor' | 'major'): { root: number; steps: number[]; relative: boolean } {
  const root = keyRoot(song.key);
  const { mask } = scaleMaskFor(song.key, song.scale, song.scaleMask);
  const own = [...Array(12).keys()].filter((s) => mask & (1 << mod(root + s, 12)));
  const songMinor = own.length < 12 ? own.includes(3) && !own.includes(4) : /min/i.test(song.scale || '');
  const seven = own.length === 7 && own[0] === 0 ? own : songMinor ? MINOR : MAJOR;
  if (songMinor === (mode === 'minor')) return { root, steps: seven, relative: false };
  // Same notes, other home: up three steps from a minor key, down three from a major one.
  const shift = songMinor ? 3 : 9;
  const steps = seven.map((s) => mod(s - shift, 12)).sort((a, b) => a - b);
  return { root: mod(root + shift, 12), steps, relative: true };
}

type Scale = { root: number; steps: number[] };
/** MIDI-style semitone for a scale step counted from 1 (8 is the octave), above the home note's lowest octave. */
const stepSemis = (scale: Scale, step: number): number => {
  const i = step - 1;
  return scale.steps[mod(i, 7)] + 12 * Math.floor(i / 7);
};

const KIND_STEPS: Record<ChordKind, number[]> = {
  triad: [1, 3, 5], '7': [1, 3, 5, 7], '9': [1, 3, 5, 7, 9], add9: [1, 3, 5, 9], sus2: [1, 2, 5], sus4: [1, 4, 5], '5': [1, 5], dom: [1, 3, 5, 7],
};

/** Semitones above the scale's home note for a chord, lowest first. */
export function chordSemis(scale: Scale, degree: number, kind: ChordKind): number[] {
  const root = stepSemis(scale, degree);
  return KIND_STEPS[kind].map((s) => {
    const semis = stepSemis(scale, degree + s - 1);
    return kind === 'dom' && s === 3 ? root + 4 : semis;
  });
}

/** Put a chord's notes near `around`, moving as little as possible from the chord before. */
export function voiceChord(pitches: number[], around: number, before: number[] | null): number[] {
  // Five-note chords leave the root to the bass, the way a pianist would.
  const use = pitches.length > 4 ? pitches.slice(1) : pitches;
  const pcs = [...new Set(use.map((p) => mod(p, 12)))];
  let best: number[] = [];
  let bestCost = Infinity;
  for (let first = 0; first < pcs.length; first++) {
    for (const lift of [-24, -12, 0, 12]) {
      const order = [...pcs.slice(first), ...pcs.slice(0, first)];
      let at = Math.floor(around / 12) * 12 + lift + order[0];
      const v = order.map((pc) => { while (mod(at, 12) !== pc) at++; return at++; });
      const centre = v.reduce((a, b) => a + b, 0) / v.length;
      const move = before ? v.reduce((sum, p) => sum + Math.min(...before.map((b) => Math.abs(b - p))), 0) : 0;
      // A semitone rub at the bottom of a chord sounds like mud.
      const rub = v[1] - v[0] === 1 ? 6 : 0;
      const cost = Math.abs(centre - around) * 1.2 + move + rub;
      if (cost < bestCost) { bestCost = cost; best = v; }
    }
  }
  return best;
}

const PART_OF: Array<[PartKind, (s: GrooveSet) => string | undefined]> = [
  ['drums', (s) => s.drums?.kit], ['drums2', (s) => s.drums2?.kit], ['bass', (s) => s.bass?.sound], ['keys', (s) => s.keys?.sound], ['lead', (s) => s.lead?.sound],
];

/** The parts a groove has, beat first. */
export function partsOf(set: GrooveSet): GroovePart[] {
  return PART_OF.flatMap(([kind, sound]) => {
    const instrumentId = sound(set);
    if (!instrumentId) return [];
    const drumBars = kind === 'drums' || kind === 'drums2' ? barsOfRows(set[kind]!.rows, set[kind]!.grid || 16) : set.chords.length;
    return [{ id: `${set.id}:${kind}`, set, kind, name: `${set.name} ${kind === 'drums2' ? set.drums2!.name.toLowerCase() : PART_LABELS[kind].toLowerCase()}`, instrumentId, bars: drumBars }];
  });
}

export const GROOVE_PARTS: GroovePart[] = GROOVE_SETS.flatMap(partsOf);
export const groovePart = (id: string): GroovePart | undefined => GROOVE_PARTS.find((p) => p.id === id);
export const grooveSet = (id: string): GrooveSet | undefined => GROOVE_SETS.find((s) => s.id === id);

function barsOfRows(rows: Record<string, string>, grid: number): number {
  return Math.max(1, ...Object.values(rows).map((r) => Math.ceil(clean(r).length / grid)));
}

const LEVEL: Record<string, number> = { X: 120, x: 102, o: 78, g: 48 };
function stepFor(ch: string): DrumStep {
  if (LEVEL[ch]) return { active: true, velocity: LEVEL[ch], probability: 1, flam: false };
  if (ch === '?') return { active: true, velocity: 82, probability: 0.5, flam: false };
  if (/[2-8]/.test(ch)) return { active: true, velocity: 88, probability: 1, flam: false, ratchet: Number(ch) };
  return { ...OFF_STEP };
}

/** A drum part as an editable step pattern. */
export function drumPatternOf(part: GroovePart, id: string = newId('pat')): DrumPattern {
  const d = part.kind === 'drums2' ? part.set.drums2! : part.set.drums!;
  const grid = d.grid || 16;
  const steps = barsOfRows(d.rows, grid) * grid;
  return {
    id,
    name: part.name,
    steps,
    resolution: 4 / grid,
    swing: grid === 16 ? part.set.swing || 0 : 0,
    tracks: Object.entries(d.rows).map(([letter, row]) => {
      const text = clean(row);
      return { padId: ROWS[letter].name, name: ROWS[letter].name, pitch: ROWS[letter].pitch, steps: Array.from({ length: steps }, (_, i) => stepFor(text[i % text.length])) };
    }),
  };
}

/** Where a written beat really lands once the groove's swing is applied. */
export function feelBeat(set: Pick<GrooveSet, 'swing' | 'shuffle'>, beat: number): number {
  const whole = Math.floor(beat + 1e-6);
  const frac = beat - whole;
  if (set.shuffle) return Math.abs(frac - 0.5) < 1e-6 ? whole + 2 / 3 : beat;
  const sixteenth = Math.round(frac * 4);
  const onGrid = Math.abs(frac * 4 - sixteenth) < 1e-6;
  return onGrid && sixteenth % 2 === 1 ? beat + ((set.swing || 0) / 100) * (0.25 / 3) : beat;
}

const fold = (pitch: number, lo: number): number => lo + mod(pitch - lo, 12);

/** A bass, chord or melody part as notes, in the song's key. */
export function notesOf(part: GroovePart, song: SongKey): MIDINote[] {
  const { set } = part;
  const scale = grooveScale(song, set.mode);
  const out: MIDINote[] = [];
  const add = (pitch: number, written: number, length: number, strength = 92) => {
    const start = feelBeat(set, written);
    const end = Math.max(start + 0.05, feelBeat(set, written + length));
    out.push({ id: `${part.id}:${out.length}`, pitch: Math.max(0, Math.min(127, Math.round(pitch))), startBeat: start, lengthBeats: end - start, velocity: Math.max(1, Math.min(127, Math.round(strength))), channel: 0 });
  };
  if (part.kind === 'bass' && set.bass) {
    const low = set.bass.low ?? 30;
    set.chords.forEach(([degree, kind], bar) => {
      const root = fold(scale.root + stepSemis(scale, degree), low);
      for (const [beat, step, length, strength] of set.bass!.bars[bar % set.bass!.bars.length]) {
        const up = stepSemis(scale, degree + step - 1) - stepSemis(scale, degree);
        add(root + (kind === 'dom' && step === 3 ? 4 : up), bar * 4 + beat, length, strength);
      }
    });
  } else if (part.kind === 'keys' && set.keys) {
    const k = set.keys;
    let before: number[] | null = null;
    set.chords.forEach(([degree, kind], bar) => {
      const v = voiceChord(chordSemis(scale, degree, kind).map((s) => scale.root + s), k.around ?? 62, before);
      before = v;
      if (k.arp) {
        const { order, step, length } = k.arp;
        const n = Math.round(4 / step);
        for (let i = 0; i < n; i++) {
          const at = order[i % order.length];
          add(v[at % v.length] + 12 * Math.floor(at / v.length), bar * 4 + i * step, length ?? step, i % Math.round(1 / step) === 0 ? 92 : 78);
        }
      } else {
        for (const [beat, length, strength] of (k.hits || [[[0, 4]]])[bar % (k.hits?.length || 1)]) {
          v.forEach((p, i) => add(p, bar * 4 + beat, length, (strength ?? 88) - (i === v.length - 1 ? 0 : 4)));
          if (k.strum) for (let i = 1; i < v.length; i++) { const n = out[out.length - v.length + i]; n.startBeat += i * k.strum; n.lengthBeats = Math.max(0.05, n.lengthBeats - i * k.strum); }
        }
      }
    });
  } else if (part.kind === 'lead' && set.lead) {
    // Melodies sit from about middle C to two octaves up.
    const base = fold(scale.root, 55) + 12 * (set.lead.octave || 0);
    for (const [beat, step, length, strength] of set.lead.notes) add(base + stepSemis(scale, step), beat, length, strength);
  }
  return out;
}

export interface MadePart {
  track: DAWTrack;
  pattern?: DrumPattern;
}

/** A track holding the part, ready to go in a song. */
export function trackForPart(part: GroovePart, song: DAWProject, startBeat: number, lengthBeats = part.bars * 4): MadePart {
  const drums = part.kind === 'drums' || part.kind === 'drums2';
  const name = drums && part.kind === 'drums2' ? part.set.drums2!.name : instrumentName(part.instrumentId, song.synthPresets) || PART_LABELS[part.kind];
  const base = createTrack(drums ? 'drums' : 'instrument', song.tracks.length, { instrumentId: part.instrumentId, name: uniqueTrackName(song, name), role: roleForInstrument(part.instrumentId, song.synthPresets) });
  const { clip, pattern } = clipForPart(part, song, base, startBeat, lengthBeats);
  return { track: { ...base, clips: [clip] }, pattern };
}

/** The part as a clip for a track that already exists. */
export function clipForPart(part: GroovePart, song: SongKey, track: DAWTrack, startBeat: number, lengthBeats = part.bars * 4): { clip: DAWClip; pattern?: DrumPattern } {
  const own = part.bars * 4;
  const drums = part.kind === 'drums' || part.kind === 'drums2';
  const pattern = drums ? drumPatternOf(part) : undefined;
  const clip = createMidiClip(track, startBeat, lengthBeats, drums ? [] : notesOf(part, song));
  return { clip: { ...clip, name: part.name, loopLength: own, looped: true, ...(pattern ? { patternId: pattern.id } : {}) }, pattern };
}

/** Put parts in a song as new tracks, all the same length. */
export function addParts(song: DAWProject, parts: GroovePart[], startBeat: number, bars = Math.max(...parts.map((p) => p.bars))): { project: DAWProject; trackIds: string[] } {
  let project = song;
  const trackIds: string[] = [];
  for (const part of parts) {
    const { track, pattern } = trackForPart(part, project, startBeat, bars * 4);
    trackIds.push(track.id);
    project = { ...project, tracks: [...project.tracks, track], drumPatterns: pattern ? { ...(project.drumPatterns || {}), [pattern.id]: pattern } : project.drumPatterns };
  }
  return { project, trackIds };
}

/** The tempo a part plays at: the song's, or the style's own while the song is still empty. */
export function tempoFor(song: Pick<DAWProject, 'tracks'>, songBpm: number, set: GrooveSet | undefined): number {
  return set && !song.tracks.some((t) => t.clips.length) ? set.bpm : songBpm;
}
