/** Drum-pattern expansion and row editing. Probability is a stable hash so live and export match. */

import type { DrumPattern, DrumPatternTrack, DrumStep, MIDINote } from './types';
import { DRUM_LANES } from './presets';

export const OFF_STEP: DrumStep = { active: false, velocity: 100, probability: 1, flam: false };

/** Step sizes offered in the grid, in beats. Triplet sizes fit 3 steps where straight ones fit 2. */
export const STEP_RESOLUTIONS: Array<{ beats: number; label: string }> = [
  { beats: 0.5, label: '1/8' },
  { beats: 1 / 3, label: '1/8 T' },
  { beats: 0.25, label: '1/16' },
  { beats: 1 / 6, label: '1/16 T' },
  { beats: 0.125, label: '1/32' },
];

export const STEP_COUNTS = [12, 16, 24, 32, 48, 64];

/** Hits per step offered for rolls. */
export const RATCHETS = [1, 2, 3, 4, 6, 8];

/** Extra rows get these notes first (GM percussion), then 60 upward. */
const SPARE_PITCHES = [37, 40, 41, 43, 47, 48, 51, 54, 56, 70, 75, 76, 35, 52, 55, 57];

function keeps(id: string, row: number, step: number, pass: number, probability: number): boolean {
  if (!(probability < 1)) return true;
  if (probability <= 0) return false;
  let h = 0x811c9dc5;
  const text = `${id}:${row}:${step}:${pass}`;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return ((h >>> 0) % 10000) / 10000 < probability;
}

/** The MIDI note a row fires. Rows saved before rows were editable follow the fixed lane order. */
export function rowPitch(row: DrumPatternTrack | undefined, index: number): number {
  if (row && typeof row.pitch === 'number' && Number.isFinite(row.pitch)) return Math.max(0, Math.min(127, Math.round(row.pitch)));
  return DRUM_LANES[index]?.pitch ?? 36 + index;
}

/** Default label for a row: its own name, else the lane name, else the note number. */
export function rowLabel(row: DrumPatternTrack | undefined, index: number): string {
  if (row?.name) return row.name;
  const pitch = rowPitch(row, index);
  return DRUM_LANES.find((l) => l.pitch === pitch)?.name || row?.padId || `Note ${pitch}`;
}

const clampRatchet = (n: number | undefined) => Math.max(1, Math.min(8, Math.round(n || 1)));
export const clampSwing = (n: number | undefined) => Math.max(0, Math.min(100, Number(n) || 0));

export function patternToNotes(pattern: DrumPattern, pass = 0): MIDINote[] {
  const stepBeats = pattern.resolution > 0 ? pattern.resolution : 0.25;
  // Pattern swing pushes every second step late; 100 lands it on the triplet (a third of a step pair).
  const swingShift = (clampSwing(pattern.swing) / 100) * (stepBeats / 3);
  const notes: MIDINote[] = [];
  pattern.tracks.forEach((row, rowIndex) => {
    if (row.mute) return;
    const pitch = rowPitch(row, rowIndex);
    row.steps.forEach((step, i) => {
      if (!step?.active || !keeps(pattern.id, rowIndex, i, pass, step.probability ?? 1)) return;
      const start = i * stepBeats + (i % 2 === 1 ? swingShift : 0);
      const velocity = Math.max(1, Math.min(127, Math.round(step.velocity || 100)));
      const hits = clampRatchet(step.ratchet);
      const sub = stepBeats / hits;
      for (let h = 0; h < hits; h++) {
        const suffix = h === 0 ? '' : `:r${h}`;
        notes.push({ id: `${pattern.id}:${rowIndex}:${i}:${pass}${suffix}`, pitch, startBeat: start + h * sub, lengthBeats: Math.max(0.03, sub * 0.8), velocity, channel: 0 });
      }
      if (step.flam) {
        notes.push({ id: `${pattern.id}:${rowIndex}:${i}:${pass}:flam`, pitch, startBeat: start + 0.03, lengthBeats: Math.max(0.05, stepBeats * 0.5), velocity: Math.max(1, Math.round(velocity * 0.7)), channel: 0 });
      }
    });
  });
  return notes;
}

export function emptyPattern(id: string, steps = 16): DrumPattern {
  return {
    id,
    name: 'Pattern',
    steps,
    resolution: 0.25,
    tracks: DRUM_LANES.map((lane) => ({
      padId: lane.name,
      pitch: lane.pitch,
      steps: Array.from({ length: steps }, () => ({ ...OFF_STEP })),
    })),
  };
}

/**
 * Same rows, each padded or cut to `steps`, with every row's pitch written out
 * so later row edits cannot shift which note an old row fires.
 */
export function resizePattern(pattern: DrumPattern, steps: number): DrumPattern {
  const n = STEP_COUNTS.includes(steps) ? steps : 16;
  return {
    ...pattern,
    steps: n,
    resolution: pattern.resolution > 0 ? pattern.resolution : 0.25,
    tracks: pattern.tracks.map((row, i) => ({
      ...row,
      pitch: rowPitch(row, i),
      steps: Array.from({ length: n }, (_, s) => row.steps[s] ? { ...row.steps[s] } : { ...OFF_STEP }),
    })),
  };
}

/**
 * Every note a kit row can use, in the order new rows get them: the 8 standard
 * lanes, then spare GM percussion notes, then 60 upward. The sampler maps its
 * slices to notes in this same order, so slice 9 is the 9th row's note.
 */
export const PAD_PITCHES: number[] = (() => {
  const out: number[] = [];
  for (const p of [...DRUM_LANES.map((l) => l.pitch), ...SPARE_PITCHES]) if (!out.includes(p)) out.push(p);
  for (let p = 60; p < 128; p++) if (!out.includes(p)) out.push(p);
  return out;
})();

/** First note no row uses yet. */
export function nextFreePitch(pattern: DrumPattern): number {
  const used = new Set(pattern.tracks.map((r, i) => rowPitch(r, i)));
  for (const p of SPARE_PITCHES) if (!used.has(p)) return p;
  for (let p = 60; p < 128; p++) if (!used.has(p)) return p;
  return -1;
}

export function addRow(pattern: DrumPattern, name: string, pitch = nextFreePitch(pattern)): DrumPattern {
  if (pitch < 0) return pattern;
  const base = resizePattern(pattern, pattern.steps);
  return {
    ...base,
    tracks: [...base.tracks, { padId: name, name, pitch, steps: Array.from({ length: base.steps }, () => ({ ...OFF_STEP })) }],
  };
}

export function removeRow(pattern: DrumPattern, index: number): DrumPattern {
  const base = resizePattern(pattern, pattern.steps);
  if (base.tracks.length <= 1) return base;
  return { ...base, tracks: base.tracks.filter((_, i) => i !== index) };
}

export function patchRow(pattern: DrumPattern, index: number, patch: Partial<DrumPatternTrack>): DrumPattern {
  const base = resizePattern(pattern, pattern.steps);
  return { ...base, tracks: base.tracks.map((r, i) => (i === index ? { ...r, ...patch } : r)) };
}

export function patchStep(pattern: DrumPattern, row: number, step: number, patch: Partial<DrumStep>): DrumPattern {
  const base = resizePattern(pattern, pattern.steps);
  return {
    ...base,
    tracks: base.tracks.map((r, i) => i !== row ? r : {
      ...r,
      steps: r.steps.map((s, n) => (n === step ? { ...s, ...patch } : s)),
    }),
  };
}

/** Index of the row that fires `pitch`, or -1. */
export function rowForPitch(pattern: DrumPattern, pitch: number): number {
  return pattern.tracks.findIndex((r, i) => rowPitch(r, i) === pitch);
}
