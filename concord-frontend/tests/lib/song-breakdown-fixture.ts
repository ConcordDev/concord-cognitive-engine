import { assetMeta, createAudioClip, createProject, createTrack } from '@/lib/daw/project';
import type { SongBreakdown } from '@/lib/daw/song-breakdown';
import type { DAWProject } from '@/lib/daw/types';

/** Eight bars at 100 BPM whose bar one is 0.1 s in, with its four parts. */
export const breakdown = (over: Partial<SongBreakdown> = {}): SongBreakdown => ({
  version: 1, assetId: 'song', seconds: 20,
  stems: { vocals: 'st_vocals', drums: 'st_drums', bass: 'st_bass', other: 'st_other' },
  key: { root: 9, name: 'A', scale: 'minor', fit: 0.9 },
  grid: { bpm: 100, firstBar: 0.1, bars: 8, beatsPerBar: 4, steady: 0.8 },
  sections: [
    { name: 'Intro', kind: 'Intro', start: 0, length: 2, parts: ['other'], loudness: -20 },
    { name: 'Hook', kind: 'Hook', start: 2, length: 6, parts: ['vocals', 'drums', 'bass', 'other'], loudness: -12 },
  ],
  chords: [['Am', 9, 'm'], ['Fmaj7', 5, 'maj7'], ['C', 0, ''], ['G', 7, ''], ['Am7', 9, 'm7'], ['F', 5, ''], ['C', 0, ''], ['Gsus4', 7, 'sus4']].map(([name, root, kind], i) => ({ name: String(name), root: Number(root), kind: String(kind), bar: i, bars: 1, fit: 0.9 })),
  loops: [{ part: 'drums', bar: 4, bars: 4 }, { part: 'other', bar: 0, bars: 4 }],
  hits: [{ time: 4.9, piece: 'kick', velocity: 120 }, { time: 5.5, piece: 'snare', velocity: 110 }, { time: 6.1, piece: 'kick', velocity: 118 }, { time: 6.4, piece: 'hat', velocity: 60 }],
  shots: [{ piece: 'kick', start: 4.9, end: 5.2, velocity: 120 }, { piece: 'snare', start: 5.5, end: 5.9, velocity: 110 }],
  notes: { vocals: [{ start: 4.9, end: 5.5, pitch: 64, velocity: 90 }], bass: [{ start: 0.1, end: 2.5, pitch: 33, velocity: 100 }, { start: 2.5, end: 4.9, pitch: 41, velocity: 100 }], other: [] },
  ...over,
});

const meta = (id: string) => ({ ...assetMeta(id, id, [new Float32Array(200)], 10), duration: 20 });

/** A session with the song (muted) and its parts, all starting at the top. */
export function splitSession(): DAWProject {
  const p = { ...createProject('My song'), bpm: 120 };
  const ids = ['song', 'st_vocals', 'st_drums', 'st_bass', 'st_other'];
  const tracks = ids.map((id, i) => { const t = createTrack('audio', i, { name: id }); return { ...t, mute: id === 'song', clips: [createAudioClip(t, 0, 40, id, id)] }; });
  return { ...p, tracks, audioAssets: Object.fromEntries(ids.map((id) => [id, meta(id)])) };
}
