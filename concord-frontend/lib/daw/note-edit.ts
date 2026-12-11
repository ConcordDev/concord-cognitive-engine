/**
 * Piano-roll note editing and view settings, kept out of the component so the
 * keyboard edits and the remembered view can be tested on their own.
 */
import type { DrumPattern, MIDINote, TimeSignature } from './types';
import { DRUM_LANES } from './presets';
import { rowLabel, rowPitch } from './drum-steps';

export const GRIDS: Array<{ beats: number; label: string }> = [
  { beats: 1, label: '1/4' },
  { beats: 0.5, label: '1/8' },
  { beats: 0.25, label: '1/16' },
  { beats: 0.125, label: '1/32' },
];

/** Which controller the single lane under the roll edits. */
export type ControllerLane = 'velocity' | 'cc1' | 'cc11' | 'bend';
export const CONTROLLER_LANES: Array<{ id: ControllerLane; label: string }> = [
  { id: 'velocity', label: 'Velocity' },
  { id: 'cc1', label: 'Mod' },
  { id: 'cc11', label: 'Expression' },
  { id: 'bend', label: 'Bend' },
];

export interface PianoRollView {
  grid: number;
  /** Pixels per beat. */
  bw: number;
  /** Pixels per row. */
  rowH: number;
  lane: ControllerLane;
}

export const BW_MIN = 16;
export const BW_MAX = 160;
export const ROW_H_MIN = 8;
export const ROW_H_MAX = 32;

const VIEW_KEY = 'concord.studio.pianoRoll.v1';

export function defaultView(drums: boolean): PianoRollView {
  return { grid: 0.25, bw: drums ? 56 : 48, rowH: drums ? 22 : 14, lane: 'velocity' };
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/** Check a stored view and fill anything missing or out of range from the defaults. */
export function sanitizeView(raw: unknown, drums: boolean): PianoRollView {
  const d = defaultView(drums);
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Partial<PianoRollView>;
  const grid = GRIDS.some((g) => g.beats === r.grid) ? (r.grid as number) : d.grid;
  const bw = Number.isFinite(r.bw) ? clamp(r.bw as number, BW_MIN, BW_MAX) : d.bw;
  const rowH = Number.isFinite(r.rowH) ? clamp(Math.round(r.rowH as number), ROW_H_MIN, ROW_H_MAX) : d.rowH;
  const lane = CONTROLLER_LANES.some((l) => l.id === r.lane) && (!drums || r.lane === 'velocity') ? (r.lane as ControllerLane) : d.lane;
  return { grid, bw, rowH, lane };
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const storage = (): Store | null => {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
};

/** The view last used for drum or melodic clips, so it survives switching clips and reloading. */
export function loadView(drums: boolean, store: Store | null = storage()): PianoRollView {
  try {
    const all = JSON.parse(store?.getItem(VIEW_KEY) || '{}');
    return sanitizeView(all?.[drums ? 'drums' : 'notes'], drums);
  } catch {
    return defaultView(drums);
  }
}

export function saveView(drums: boolean, view: PianoRollView, store: Store | null = storage()): void {
  if (!store) return;
  try {
    const all = JSON.parse(store.getItem(VIEW_KEY) || '{}') || {};
    all[drums ? 'drums' : 'notes'] = sanitizeView(view, drums);
    store.setItem(VIEW_KEY, JSON.stringify(all));
  } catch {
    /* storage full or blocked: the view just won't be remembered */
  }
}

/** Beats in one bar, counting quarter notes as beats. */
export function barBeats(ts: TimeSignature | undefined): number {
  const [num, den] = ts || [4, 4];
  const b = (Number(num) || 4) * (4 / (Number(den) || 4));
  return b > 0 ? b : 4;
}

const sel = (ids: Iterable<string>) => (ids instanceof Set ? ids : new Set(ids));

/** Move the selected notes in time, never before the clip start. */
export function shiftNotes(notes: MIDINote[], ids: Iterable<string>, dBeat: number): MIDINote[] {
  const s = sel(ids);
  const picked = notes.filter((n) => s.has(n.id));
  if (!picked.length) return notes;
  // Keep the selection's shape: stop at zero rather than squashing notes together.
  const earliest = Math.min(...picked.map((n) => n.startBeat));
  const d = Math.max(-earliest, dBeat);
  if (!d) return notes;
  return notes.map((n) => (s.has(n.id) ? { ...n, startBeat: n.startBeat + d } : n));
}

/** Lengthen (positive) or shorten (negative) the selected notes; a note never shrinks below `min`. */
export function resizeNotes(notes: MIDINote[], ids: Iterable<string>, dLen: number, min: number): MIDINote[] {
  const s = sel(ids);
  return notes.map((n) => (s.has(n.id) ? { ...n, lengthBeats: Math.max(min, Math.round((n.lengthBeats + dLen) * 1e6) / 1e6) } : n));
}

/** Move melodic notes by semitones, staying in MIDI range. */
export function transposeNotes(notes: MIDINote[], ids: Iterable<string>, semis: number): MIDINote[] {
  const s = sel(ids);
  return notes.map((n) => (s.has(n.id) ? { ...n, pitch: clamp(n.pitch + semis, 0, 127) } : n));
}

/** Move drum hits up or down the visible rows (row 0 is the top). */
export function shiftRows(notes: MIDINote[], ids: Iterable<string>, rows: number[], dRow: number): MIDINote[] {
  const s = sel(ids);
  return notes.map((n) => {
    if (!s.has(n.id)) return n;
    const at = rows.indexOf(n.pitch);
    if (at < 0) return n;
    return { ...n, pitch: rows[clamp(at + dRow, 0, rows.length - 1)] };
  });
}

/**
 * Copy the selected notes and place the copy right after the selection,
 * rounded up to the grid so the copy lands on a step. Returns the new ids so
 * the copy can become the selection, ready to duplicate again.
 */
export function duplicateNotes(notes: MIDINote[], ids: Iterable<string>, grid: number, makeId: () => string): { notes: MIDINote[]; ids: string[] } {
  const s = sel(ids);
  const picked = notes.filter((n) => s.has(n.id));
  if (!picked.length) return { notes, ids: [] };
  const start = Math.min(...picked.map((n) => n.startBeat));
  const end = Math.max(...picked.map((n) => n.startBeat + n.lengthBeats));
  const g = grid > 0 ? grid : 0.25;
  const span = Math.max(g, Math.ceil((end - start) / g - 1e-9) * g);
  const copies = picked.map((n) => ({ ...n, id: makeId(), startBeat: n.startBeat + span }));
  return { notes: [...notes, ...copies], ids: copies.map((n) => n.id) };
}

export interface DrumRow { pitch: number; label: string }

/**
 * Rows for drum notes: the clip's pattern rows first, then the standard kit
 * lanes, then any other pitch a note already uses, so no hit is hidden.
 */
export function drumRowsFor(pattern: DrumPattern | undefined, notes: MIDINote[]): DrumRow[] {
  const out: DrumRow[] = [];
  const seen = new Set<number>();
  const add = (pitch: number, label: string) => {
    if (seen.has(pitch) || pitch < 0 || pitch > 127) return;
    seen.add(pitch);
    out.push({ pitch, label });
  };
  pattern?.tracks.forEach((row, i) => add(rowPitch(row, i), rowLabel(row, i)));
  DRUM_LANES.forEach((l) => add(l.pitch, l.name));
  [...new Set(notes.map((n) => n.pitch))].sort((a, b) => b - a).forEach((p) => add(p, `Note ${p}`));
  return out;
}
