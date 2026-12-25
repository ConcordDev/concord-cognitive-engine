/**
 * Use what the server read out of a split song (engines/concord-stems,
 * studio.breakdown-get): line the song up with the bars, and turn its drums,
 * bass, chords, melody and loops into tracks that can be changed.
 *
 * Everything here points at audio that is already in the project (the song's
 * own stems), so making pads or loops copies nothing.
 */
import { lensRun } from '@/lib/api/client';
import { downloadBlob, zipFiles, type NamedBlob } from './export-share';
import { encodeMp3OffThread, mp3Blob, MP3_SAMPLE_RATES } from './mp3-encode';
import { createAudioClip, createMidiClip, createTrack, note, setTransportBpm } from './project';
import { DEFAULT_SLICE_ENV, noteForSlice, type SampleSlice } from './sampler';
import { projectTempoPoints } from './tempo-map';
import { uniqueTrackName } from './track-naming';
import type { DAWClip, DAWProject, DAWTrack, MIDINote, TrackRole } from './types';
import { encodeWavBlob } from './wav';

export type Part = 'vocals' | 'drums' | 'bass' | 'other';
export type Piece = 'kick' | 'snare' | 'hat';
export interface HeardNote { start: number; end: number; pitch: number; velocity: number }
export interface SongSection { name: string; kind: string; start: number; length: number; parts: Part[]; loudness: number }
export interface SongChord { name: string; root: number; kind: string; bar: number; bars: number; fit: number }

export interface SongBreakdown {
  version: number;
  assetId: string;
  seconds: number;
  /** Stem name to its audio in the project. */
  stems: Record<string, string>;
  key: { root: number; name: string; scale: 'major' | 'minor'; fit: number } | null;
  /** Null when the song has no steady beat to count. */
  grid: { bpm: number; firstBar: number; bars: number; beatsPerBar: number; steady: number } | null;
  /** Bars, counted from 0. */
  sections: SongSection[];
  chords: SongChord[];
  loops: Array<{ part: Part; bar: number; bars: number }>;
  hits: Array<{ time: number; piece: Piece; velocity: number }>;
  shots: Array<{ piece: Piece; start: number; end: number; velocity: number }>;
  notes: { vocals: HeardNote[]; bass: HeardNote[]; other: HeardNote[] };
}

export const PART_LABEL: Record<Part, string> = { vocals: 'Vocals', drums: 'Drums', bass: 'Bass', other: 'Music' };
export const PIECE_LABEL: Record<Piece, string> = { kick: 'Kick', snare: 'Snare', hat: 'Hat' };

/** The saved breakdown of a song, or null when it has none. Throws when the server can't be asked. */
export async function fetchBreakdown(projectId: string, assetId: string): Promise<SongBreakdown | null> {
  const r = await lensRun<{ breakdown: SongBreakdown }>('studio', 'breakdown-get', { projectId, assetId });
  if (r.data.ok && r.data.result?.breakdown) return r.data.result.breakdown;
  if (r.data.reason === 'no_breakdown' || r.data.reason === 'not_found') return null;
  throw new Error(r.data.error || 'The breakdown did not load.');
}

/** Half-time songs can be counted at twice the tempo and double-time ones at half: same music, different bars. */
export function otherCount(b: SongBreakdown): 2 | 0.5 | null {
  return !b.grid ? null : b.grid.bpm <= 95 ? 2 : b.grid.bpm >= 135 ? 0.5 : null;
}

export function countedAt(b: SongBreakdown, times: number): SongBreakdown {
  if (!b.grid || times === 1) return b;
  const k = (n: number) => n * times;
  return {
    ...b,
    grid: { ...b.grid, bpm: Math.round(k(b.grid.bpm) * 100) / 100, bars: Math.round(k(b.grid.bars)) },
    sections: b.sections.map((s) => ({ ...s, start: k(s.start), length: k(s.length) })),
    chords: b.chords.map((c) => ({ ...c, bar: k(c.bar), bars: k(c.bars) })),
    loops: b.loops.map((l) => ({ ...l, bar: k(l.bar), bars: k(l.bars) })),
  };
}

export const barSeconds = (b: SongBreakdown): number => (b.grid ? (b.grid.beatsPerBar * 60) / b.grid.bpm : 0);
/** Seconds into the song where a bar starts. */
export const barTime = (b: SongBreakdown, bar: number): number => (b.grid ? b.grid.firstBar + bar * barSeconds(b) : 0);

const belongs = (b: SongBreakdown) => { const ids = new Set([b.assetId, ...Object.values(b.stems)]); return (c: DAWClip) => !!c.audioBufferId && ids.has(c.audioBufferId); };

/** The clip that says where the song sits in the session: the song itself, or any stem of it. */
export function songClip(p: DAWProject, b: SongBreakdown): DAWClip | null {
  const mine = belongs(b);
  const all = p.tracks.flatMap((t) => t.clips.filter(mine));
  return all.find((c) => c.audioBufferId === b.assetId) || all[0] || null;
}

/** Whether the session holds nothing but this song, so its tempo and key can become the session's. */
export function onlyThisSong(p: DAWProject, b: SongBreakdown): boolean {
  const mine = belongs(b);
  return p.tracks.every((t) => t.clips.every(mine)) && p.tracks.some((t) => t.clips.length > 0);
}

/** Song seconds to session beats, following where the clip was put. */
export function beatAt(p: DAWProject, b: SongBreakdown, seconds: number): number {
  const c = songClip(p, b);
  if (!c) return 0;
  const bpm = projectTempoPoints(p)[0]?.bpm || p.bpm;
  return c.startBeat + ((seconds * (c.timeStretch || 1) - c.offset) * bpm) / 60;
}

/**
 * Give the session the song's exact tempo and key, and nudge the song so its
 * first "one" lands on a bar line. A song that starts just ahead of the beat
 * loses only that sliver of its start (drag the clip's edge to bring it back);
 * one with a longer pickup starts a bar in.
 */
export function lineUp(p: DAWProject, b: SongBreakdown): DAWProject {
  if (!b.grid) return withKey(p, b);
  const { bpm, firstBar, beatsPerBar } = b.grid;
  const q = setTransportBpm(withKey(p, b), bpm);
  const beat = 60 / bpm;
  const trim = firstBar > 0 && firstBar < 0.25 ? firstBar : 0;
  const start = firstBar <= 0 ? -firstBar / beat : trim ? 0 : beatsPerBar - firstBar / beat;
  const mine = belongs(b);
  return {
    ...q,
    tracks: q.tracks.map((t) => ({
      ...t,
      clips: t.clips.map((c) => {
        if (!mine(c)) return c;
        const seconds = p.audioAssets?.[c.audioBufferId!]?.duration ?? b.seconds;
        return { ...c, startBeat: Math.max(0, start), offset: trim, lengthBeats: (seconds - trim) / beat };
      }),
    })),
  };
}

/** Whether the session already runs at the song's tempo with its bars on the session's bars. */
export function linedUp(p: DAWProject, b: SongBreakdown): boolean {
  if (!b.grid) return true;
  const bpm = projectTempoPoints(p)[0]?.bpm || p.bpm;
  const at = beatAt(p, b, barTime(b, 0)) / b.grid.beatsPerBar;
  return Math.abs(bpm - b.grid.bpm) < 0.02 && Math.abs(at - Math.round(at)) < 0.02;
}

function withKey(p: DAWProject, b: SongBreakdown): DAWProject {
  return b.key ? { ...p, key: b.key.name, scale: b.key.scale } : p;
}

export interface Made { project: DAWProject; trackId: string; clipId: string }

function place(p: DAWProject, track: DAWTrack, clip: DAWClip): Made {
  return { project: { ...p, tracks: [...p.tracks, { ...track, clips: [clip] }] }, trackId: track.id, clipId: clip.id };
}

function newTrack(p: DAWProject, instrumentId: string, name: string, role: TrackRole): DAWTrack {
  return createTrack(instrumentId.startsWith('drums:') ? 'drums' : 'instrument', p.tracks.length, { instrumentId, name: uniqueTrackName(p, name), role });
}

/** The session bars a clip from `from` to `to` (beats) has to cover. */
function span(from: number, to: number, perBar: number) {
  const start = Math.max(0, Math.floor(from / perBar + 1e-6) * perBar);
  return { start, length: Math.max(perBar, Math.ceil((to - start) / perBar - 1e-6) * perBar) };
}

function noteTrack(p: DAWProject, b: SongBreakdown, notes: HeardNote[], instrumentId: string, name: string, role: TrackRole): Made | null {
  if (!notes.length) return null;
  const per = b.grid?.beatsPerBar || 4;
  const at = notes.map((n) => ({ ...n, from: beatAt(p, b, n.start), to: beatAt(p, b, n.end) })).filter((n) => n.to > 0);
  if (!at.length) return null;
  const { start, length } = span(Math.max(0, at[0].from), Math.max(...at.map((n) => n.to)), per);
  const t = newTrack(p, instrumentId, name, role);
  const midi: MIDINote[] = at.map((n) => note(n.pitch, Math.max(0, n.from - start), Math.max(0.05, n.to - Math.max(start, n.from)), n.velocity));
  return place(p, t, createMidiClip(t, start, length, midi));
}

export const bassTrack = (p: DAWProject, b: SongBreakdown) => noteTrack(p, b, b.notes.bass, 'rec:finger-bass', 'Bass notes', 'bass');
export const melodyTrack = (p: DAWProject, b: SongBreakdown) => noteTrack(p, b, b.notes.vocals, 'rec:grand-piano', 'Vocal melody', 'keys');
export const musicTrack = (p: DAWProject, b: SongBreakdown) => noteTrack(p, b, b.notes.other, 'rec:grand-piano', 'Music notes', 'keys');

const CHORD_STEPS: Record<string, number[]> = { '': [0, 4, 7], m: [0, 3, 7], '7': [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], sus4: [0, 5, 7], dim: [0, 3, 6], '5': [0, 7] };

/** A chord as keys to hold: root in the left hand, the rest around middle C. */
export function chordKeys(c: Pick<SongChord, 'root' | 'kind'>): number[] {
  const steps = CHORD_STEPS[c.kind] || CHORD_STEPS[''];
  return [36 + c.root, ...steps.map((s) => { const pc = (c.root + s) % 12; return pc < 7 ? 60 + pc : 48 + pc; })].sort((x, y) => x - y);
}

export function chordTrack(p: DAWProject, b: SongBreakdown): Made | null {
  if (!b.grid || !b.chords.length) return null;
  const per = b.grid.beatsPerBar;
  const zero = beatAt(p, b, barTime(b, 0));
  const start = Math.max(0, Math.round(zero));
  const last = b.chords[b.chords.length - 1];
  const t = newTrack(p, 'rec:grand-piano', 'Chords', 'keys');
  const notes = b.chords.flatMap((c) => chordKeys(c).map((k) => note(k, zero + c.bar * per - start, c.bars * per * 0.98, 84)).filter((n) => n.startBeat > -0.01).map((n) => ({ ...n, startBeat: Math.max(0, n.startBeat) })));
  return place(p, t, createMidiClip(t, start, Math.ceil((last.bar + last.bars) * per), notes));
}

const pad = (start: number, end: number, over: Partial<SampleSlice> = {}): SampleSlice => ({ start, end, pitch: 0, reverse: false, ...DEFAULT_SLICE_ENV, attack: 0.001, sustain: 1, release: 0.03, ...over });

/** The song's own kick, snare and hat on pads, with the pattern they play written out. */
export function drumPads(p: DAWProject, b: SongBreakdown): Made | null {
  if (!b.stems.drums || !b.shots.length) return null;
  const pads = new Map(b.shots.map((s, i) => [s.piece, noteForSlice(i)]));
  const hits = b.hits.filter((h) => pads.has(h.piece)).map((h) => ({ ...h, at: beatAt(p, b, h.time) })).filter((h) => h.at >= -0.05);
  if (!hits.length) return null;
  const { start, length } = span(Math.max(0, hits[0].at), hits[hits.length - 1].at + 0.25, b.grid?.beatsPerBar || 4);
  const t = { ...newTrack(p, 'drums:sampler', 'Drum pads', 'drums'), sampleId: b.stems.drums, slices: b.shots.map((s) => pad(s.start, s.end)) };
  return place(p, t, createMidiClip(t, start, length, hits.map((h) => note(pads.get(h.piece)!, Math.max(0, h.at - start), 0.25, h.velocity))));
}

/** A part's best loop cut into eight pads, with a clip that plays them in order: the starting point for a flip. */
export function chopPads(p: DAWProject, b: SongBreakdown, part: Part, pieces = 8): Made | null {
  const loop = b.loops.find((l) => l.part === part);
  const asset = b.stems[part];
  if (!loop || !asset || !b.grid) return null;
  const from = barTime(b, loop.bar);
  const each = (loop.bars * barSeconds(b)) / pieces;
  const beats = (loop.bars * b.grid.beatsPerBar) / pieces;
  const t = { ...newTrack(p, 'drums:sampler', `${PART_LABEL[part]} chops`, part === 'vocals' ? 'vocal' : part === 'other' ? 'other' : part), sampleId: asset, slices: Array.from({ length: pieces }, (_, i) => pad(Math.max(0, from + i * each), from + (i + 1) * each, { attack: 0.004, release: 0.01 })) };
  const start = Math.max(0, Math.round(beatAt(p, b, from) / b.grid.beatsPerBar) * b.grid.beatsPerBar);
  return place(p, t, createMidiClip(t, start, loop.bars * b.grid.beatsPerBar, Array.from({ length: pieces }, (_, i) => note(noteForSlice(i), i * beats, beats, 110))));
}

/** A clean loop of one part on its own track, repeated from `atBeat`. */
export function loopTrack(p: DAWProject, b: SongBreakdown, part: Part, atBeat: number, times = 2): Made | null {
  const loop = b.loops.find((l) => l.part === part);
  const asset = b.stems[part];
  if (!loop || !asset || !b.grid) return null;
  const beats = loop.bars * b.grid.beatsPerBar;
  const bpm = projectTempoPoints(p)[0]?.bpm || p.bpm;
  const stretch = Math.abs(b.grid.bpm / bpm - 1) < 0.001 ? 1 : b.grid.bpm / bpm;
  const t0 = createTrack('audio', p.tracks.length, { name: uniqueTrackName(p, `${PART_LABEL[part]} loop`), role: part === 'vocals' ? 'vocal' : part === 'other' ? 'other' : part });
  const start = Math.max(0, Math.round(atBeat / b.grid.beatsPerBar) * b.grid.beatsPerBar);
  const clips = Array.from({ length: times }, (_, i) => ({
    ...createAudioClip(t0, start + i * beats, beats, asset, `${PART_LABEL[part]} loop`),
    offset: Math.max(0, barTime(b, loop.bar)) * stretch, timeStretch: stretch, fadeIn: 0.01, fadeOut: 0.01,
  }));
  return { project: { ...p, tracks: [...p.tracks, { ...t0, clips }] }, trackId: t0.id, clipId: clips[0].id };
}

export interface Pcm { channels: Float32Array[]; sampleRate: number }
export type FileKind = 'wav' | 'mp3';

/** The samples of one part between two moments. */
export function cut(pcm: Pcm, from: number, to: number): Pcm {
  const a = Math.max(0, Math.round(from * pcm.sampleRate));
  const z = Math.max(a, Math.round(to * pcm.sampleRate));
  return { sampleRate: pcm.sampleRate, channels: pcm.channels.map((c) => c.slice(a, z)) };
}

export const canMp3 = (pcm: Pcm): boolean => (MP3_SAMPLE_RATES as readonly number[]).includes(pcm.sampleRate);
/** A file name people can read, without the characters file systems refuse. */
export const fileName = (s: string): string => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) || 'Song';

/** One part as a file: 24-bit WAV or 320 kb/s MP3. */
export async function partFile(pcm: Pcm, name: string, kind: FileKind, onProgress?: (f: number) => void): Promise<NamedBlob> {
  if (kind === 'mp3') return { name: `${fileName(name)}.mp3`, blob: mp3Blob(await encodeMp3OffThread({ channels: pcm.channels, sampleRate: pcm.sampleRate, bitrate: 320, onProgress })) };
  return { name: `${fileName(name)}.wav`, blob: encodeWavBlob(pcm.channels, pcm.sampleRate, { bitDepth: 24, dither: true }) };
}

/** Save parts: one file on its own, several in one zip. */
export async function savePcm(list: Array<{ pcm: Pcm; name: string }>, kind: FileKind, zipName: string, onProgress?: (f: number) => void): Promise<void> {
  // Each MP3 is made on its own worker, so several take about as long as one.
  const done = list.map(() => 0);
  const files = await Promise.all(list.map(({ pcm, name }, i) => partFile(pcm, name, kind, (f) => { done[i] = f; onProgress?.(done.reduce((a, v) => a + v, 0) / done.length); })));
  if (files.length === 1) downloadBlob(files[0].name, files[0].blob);
  else if (files.length) downloadBlob(`${fileName(zipName)}.zip`, await zipFiles(files));
}

/** The section and chord sounding at a moment in the song. */
export function soundingAt(b: SongBreakdown, seconds: number): { section: SongSection | null; chord: SongChord | null } {
  if (!b.grid) return { section: null, chord: null };
  const bar = (seconds - b.grid.firstBar) / barSeconds(b);
  return {
    section: b.sections.find((s) => bar >= s.start && bar < s.start + s.length) || null,
    chord: b.chords.find((c) => bar >= c.bar && bar < c.bar + c.bars) || null,
  };
}

/** A chord's name without its colour tones: Emaj7 is an E, C#m7 a C#m. */
export const plainChord = (name: string): string => name.replace(/(maj7|sus4|m7|7|5)$/, (m) => (m === 'm7' ? 'm' : ''));

/** The chords of one pass through the loop, as the song mostly plays it. */
export function loopChords(b: SongBreakdown): string[] {
  const out: string[] = [];
  const from = b.sections.find((s) => s.kind === 'Hook' || s.kind === 'Verse')?.start ?? 0;
  for (const c of b.chords.filter((x) => x.bar >= from)) {
    const plain = plainChord(c.name);
    if (out[out.length - 1] !== plain) out.push(plain);
    if (out.length >= 8) break;
  }
  // Stop where the pattern starts over.
  for (let n = 1; n <= out.length / 2; n++) if (out.every((v, i) => v === out[i % n])) return out.slice(0, n);
  return out.slice(0, 6);
}
