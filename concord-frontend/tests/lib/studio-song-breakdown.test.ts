/** Turning a split song's reading into tracks: everything has to land on the song's own beats. */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ answer: {} as unknown, saved: [] as Array<{ name: string; blob: Blob }>, calls: [] as unknown[][] }));
vi.mock('@/lib/api/client', () => ({ lensRun: async (...a: unknown[]) => { h.calls.push(a); return { data: h.answer }; } }));
vi.mock('@/lib/daw/export-share', () => ({ downloadBlob: (name: string, blob: Blob) => h.saved.push({ name, blob }), zipFiles: async (files: Array<{ name: string }>) => new Blob([files.map((f) => f.name).join('\n')]) }));
vi.mock('@/lib/daw/mp3-encode', () => ({ MP3_SAMPLE_RATES: [44100, 48000], encodeMp3OffThread: async ({ onProgress }: { onProgress?: (f: number) => void }) => { onProgress?.(0.5); onProgress?.(1); return [new Uint8Array(8)]; }, mp3Blob: () => new Blob(['mp3']) }));

import { barTime, bassTrack, beatAt, chopPads, chordKeys, chordTrack, countedAt, cut, drumPads, fetchBreakdown, fileName, linedUp, lineUp, loopChords, loopTrack, melodyTrack, musicTrack, onlyThisSong, otherCount, partFile, savePcm, songClip, soundingAt } from '@/lib/daw/song-breakdown';
import { hear, stopHearing } from '@/lib/daw/hear';
import { stemJobFraction, stemJobLabel, type StemJob } from '@/lib/daw/stem-split';
import { columnsOf, detailedPeaks } from '@/lib/daw/wave-detail';
import { noteForSlice } from '@/lib/daw/sampler';
import { createMidiClip, createTrack, note } from '@/lib/daw/project';
import { breakdown, splitSession } from './song-breakdown-fixture';
import { fakeContext } from './fake-audio';

const last = <T,>(l: T[]): T => l[l.length - 1];
beforeEach(() => { h.saved = []; h.calls = []; });

describe('fetching a breakdown', () => {
  it('asks for the song, and tells "none" apart from "could not ask"', async () => {
    h.answer = { ok: true, result: { breakdown: breakdown() } };
    expect((await fetchBreakdown('p1', 'song'))?.grid?.bpm).toBe(100);
    expect(h.calls[0]).toEqual(['studio', 'breakdown-get', { projectId: 'p1', assetId: 'song' }]);
    h.answer = { ok: false, reason: 'no_breakdown' };
    expect(await fetchBreakdown('p1', 'song')).toBeNull();
    h.answer = { ok: false, error: 'The server is busy.' };
    await expect(fetchBreakdown('p1', 'song')).rejects.toThrow('The server is busy.');
  });
});

describe('lining the song up', () => {
  it('takes the tempo and key and puts bar one on the first bar line', () => {
    const b = breakdown();
    const p = splitSession();
    expect(linedUp(p, b)).toBe(false);
    expect(onlyThisSong(p, b)).toBe(true);
    const q = lineUp(p, b);
    expect([q.bpm, q.key, q.scale]).toEqual([100, 'A', 'minor']);
    expect(linedUp(q, b)).toBe(true);
    expect(beatAt(q, b, barTime(b, 0))).toBeCloseTo(0, 6);
    expect(beatAt(q, b, barTime(b, 5))).toBeCloseTo(20, 6);
    // Only the sliver before bar one goes, from every part alike.
    expect(q.tracks.map((t) => t.clips[0].offset)).toEqual([0.1, 0.1, 0.1, 0.1, 0.1]);
    expect(q.tracks[0].clips[0].lengthBeats).toBeCloseTo((19.9 * 100) / 60, 4);
  });

  it('keeps a real pickup by starting it before bar two', () => {
    const b = breakdown({ grid: { bpm: 100, firstBar: 1.2, bars: 7, beatsPerBar: 4, steady: 0.8 } });
    const q = lineUp(splitSession(), b);
    expect(q.tracks[0].clips[0]).toMatchObject({ offset: 0, startBeat: 2 });
    expect(beatAt(q, b, 1.2)).toBeCloseTo(4, 6);
    const early = breakdown({ grid: { bpm: 100, firstBar: -0.03, bars: 8, beatsPerBar: 4, steady: 0.8 } });
    expect(beatAt(lineUp(splitSession(), early), early, -0.03)).toBeCloseTo(0, 6);
  });

  it('leaves other music alone', () => {
    const p = splitSession();
    const t = createTrack('instrument', 9);
    const mine = { ...p, tracks: [...p.tracks, { ...t, clips: [createMidiClip(t, 8, 4, [note(60, 0, 1)])] }] };
    expect(onlyThisSong(mine, breakdown())).toBe(false);
    expect(last(lineUp(mine, breakdown()).tracks).clips[0].startBeat).toBe(8);
    expect(songClip(mine, breakdown({ assetId: 'gone' }))?.audioBufferId).toBe('st_vocals');
  });

  it('sets only the key when there is no beat to count', () => {
    const q = lineUp(splitSession(), breakdown({ grid: null }));
    expect([q.bpm, q.key]).toEqual([120, 'A']);
    expect(linedUp(q, breakdown({ grid: null }))).toBe(true);
  });

  it('counts half-time songs at twice the tempo without moving anything', () => {
    const b = breakdown({ grid: { bpm: 71, firstBar: 0, bars: 4, beatsPerBar: 4, steady: 0.8 } });
    expect(otherCount(b)).toBe(2);
    const twice = countedAt(b, 2);
    expect(twice.grid).toMatchObject({ bpm: 142, bars: 8 });
    expect(barTime(twice, twice.sections[1].start)).toBeCloseTo(barTime(b, 2), 9);
    expect(barTime(twice, twice.chords[3].bar)).toBeCloseTo(barTime(b, 3), 9);
    expect(countedAt(b, 1)).toBe(b);
    expect(otherCount(breakdown())).toBeNull();
    expect(otherCount(breakdown({ grid: { ...b.grid!, bpm: 150 } }))).toBe(0.5);
  });
});

describe('making tracks from it', () => {
  const b = breakdown();
  const p = lineUp(splitSession(), b);

  it('plays the song\'s own drums on pads, in time', () => {
    const made = drumPads(p, b)!;
    const t = last(made.project.tracks);
    expect(t).toMatchObject({ id: made.trackId, instrumentId: 'drums:sampler', sampleId: 'st_drums', role: 'drums' });
    expect(t.slices!.map((s) => [s.start, s.end])).toEqual([[4.9, 5.2], [5.5, 5.9]]);
    const c = t.clips[0];
    expect(c.startBeat).toBe(8);
    // The hat has no clean hit of its own, so it stays out.
    expect(c.midiNotes!.map((n) => [n.pitch, Math.round(n.startBeat * 100) / 100])).toEqual([[noteForSlice(0), 0], [noteForSlice(1), 1], [noteForSlice(0), 2]]);
    expect(drumPads(p, breakdown({ shots: [] }))).toBeNull();
    expect(drumPads(p, breakdown({ hits: [] }))).toBeNull();
  });

  it('chops a loop into eight pads that play back in order', () => {
    const t = last(chopPads(p, b, 'other')!.project.tracks);
    expect(t.slices).toHaveLength(8);
    expect(t.slices![0].start).toBeCloseTo(0.1, 6);
    expect(t.slices![7].end).toBeCloseTo(0.1 + 9.6, 6);
    expect(t.clips[0].midiNotes!.map((n) => n.startBeat)).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);
    expect(chopPads(p, b, 'vocals')).toBeNull();
  });

  it('writes the bass, melody and chords as notes', () => {
    const bass = last(bassTrack(p, b)!.project.tracks);
    expect(bass.instrumentId).toBe('rec:finger-bass');
    expect(bass.clips[0].midiNotes!.map((n) => [n.pitch, Math.round(n.startBeat), Math.round(n.lengthBeats)])).toEqual([[33, 0, 4], [41, 4, 4]]);
    expect(last(melodyTrack(p, b)!.project.tracks).clips[0].startBeat).toBe(8);
    expect(musicTrack(p, b)).toBeNull();
    const chords = last(chordTrack(p, b)!.project.tracks).clips[0];
    expect(chords.lengthBeats).toBe(32);
    expect(chords.midiNotes!.filter((n) => n.startBeat === 0).map((n) => n.pitch)).toEqual(chordKeys({ root: 9, kind: 'm' }));
    expect(chordTrack(p, breakdown({ grid: null }))).toBeNull();
  });

  it('spells chords with the root below and the rest around middle C', () => {
    expect(chordKeys({ root: 9, kind: 'm' })).toEqual([45, 57, 60, 64]);
    expect(chordKeys({ root: 0, kind: '' })).toEqual([36, 60, 64, 55].sort((a, z) => a - z));
    expect(chordKeys({ root: 7, kind: 'unheard-of' })).toHaveLength(4);
  });

  it('repeats a loop from the playhead, stretched to the session\'s tempo', () => {
    const t = last(loopTrack(p, b, 'drums', 9.4)!.project.tracks);
    expect(t.clips.map((c) => [c.startBeat, c.lengthBeats, c.timeStretch])).toEqual([[8, 16, 1], [24, 16, 1]]);
    expect(t.clips[0].offset).toBeCloseTo(0.1 + 4 * 2.4, 6);
    const slow = last(loopTrack({ ...p, bpm: 80, arrangement: { ...p.arrangement, tempo: [] } } as typeof p, b, 'drums', 0)!.project.tracks);
    expect(slow.clips[0].timeStretch).toBeCloseTo(1.25, 6);
    expect(loopTrack(p, b, 'bass', 0)).toBeNull();
  });
});

describe('reading and saving', () => {
  it('knows what is sounding at a moment', () => {
    const b = breakdown();
    expect(soundingAt(b, 5)).toMatchObject({ section: { name: 'Hook' }, chord: { name: 'C' } });
    expect(soundingAt(b, 0.01)).toEqual({ section: null, chord: null });
    expect(soundingAt(breakdown({ grid: null }), 5)).toEqual({ section: null, chord: null });
  });

  it('shows one pass of the chords, without their colour tones', () => {
    expect(loopChords(breakdown({ sections: [] }))).toEqual(['Am', 'F', 'C', 'G']);
    expect(loopChords(breakdown({ chords: [] }))).toEqual([]);
  });

  it('cuts and saves one part, or several in a zip', async () => {
    const pcm = { channels: [Float32Array.from({ length: 44100 }, (_, i) => i)], sampleRate: 44100 };
    expect(cut(pcm, 0.5, 0.75).channels[0]).toHaveLength(11025);
    expect(cut(pcm, 0.5, 0.75).channels[0][0]).toBe(22050);
    expect(fileName('A/B: "live"?')).toBe('A B live');
    expect(fileName('///')).toBe('Song');
    expect((await partFile(pcm, 'Song - Bass', 'wav')).name).toBe('Song - Bass.wav');
    await savePcm([{ pcm, name: 'Song - Bass' }], 'mp3', 'Song - parts');
    expect(h.saved[0].name).toBe('Song - Bass.mp3');
    const seen: number[] = [];
    await savePcm([{ pcm, name: 'Song - Bass' }, { pcm, name: 'Song - Drums' }], 'mp3', 'Song - parts', (f) => seen.push(f));
    expect(h.saved[1].name).toBe('Song - parts.zip');
    expect(await h.saved[1].blob.text()).toBe('Song - Bass.mp3\nSong - Drums.mp3');
    expect(last(seen)).toBe(1);
    await savePcm([], 'wav', 'Song');
    expect(h.saved).toHaveLength(2);
  });

  it('plays one stretch at a time and says when it ends', () => {
    const ctx = fakeContext(100);
    const pcm = { channels: [new Float32Array(100), new Float32Array(100)], sampleRate: 100 };
    const ended: string[] = [];
    hear(ctx as unknown as BaseAudioContext, pcm, () => ended.push('a'));
    hear(ctx as unknown as BaseAudioContext, pcm, () => ended.push('b'));
    expect(ended).toEqual(['a']);
    expect(ctx.played).toHaveLength(2);
    ctx.played[1].onended();
    stopHearing();
    expect(ended).toEqual(['a', 'b']);
    hear(ctx as unknown as BaseAudioContext, { channels: [], sampleRate: 100 }, () => ended.push('empty')).stop();
    expect(ended).toEqual(['a', 'b', 'empty']);
  });

  it('describes the split as it goes', () => {
    const j = (over: Partial<StemJob>): StemJob => ({ jobId: 'j', state: 'running', ...over });
    expect(stemJobLabel(j({ state: 'queued', queuePosition: 2 }))).toBe('Waiting for 2 other songs');
    expect(stemJobLabel(j({ state: 'queued' }))).toBe('Starting the split');
    expect(stemJobLabel(j({ stage: 'splitting', progress: 0.42 }))).toBe('Pulling the parts apart 42%');
    expect(stemJobLabel(j({ stage: 'reading' }))).toBe('Reading beat, key and chords');
    expect(stemJobFraction(j({ state: 'queued' }))).toBe(0);
    expect(stemJobFraction(j({ stage: 'reading', progress: 0 }))).toBeGreaterThanOrEqual(stemJobFraction(j({ stage: 'splitting', progress: 1 })));
  });
});

describe('drawing waveforms', () => {
  it('reads a recording once, and shows the loudest moment in each column', () => {
    const ch = new Float32Array(1000); ch[505] = 0.9;
    const pcm = { channels: [ch], sampleRate: 100 };
    const peaks = detailedPeaks(pcm);
    expect(peaks).toHaveLength(1000);
    expect(detailedPeaks({ channels: [ch], sampleRate: 100 })).toBe(peaks);
    expect(columnsOf(peaks, 0, 1, 10)).toEqual([0, 0, 0, 0, 0, 0.9, 0, 0, 0, 0]);
    expect(columnsOf(peaks, 0.5, 1.5, 2, true)).toEqual([0.9, 0]);
    expect(columnsOf(peaks, 1, 2, 2)).toEqual([0, 0]);
    expect(detailedPeaks({ channels: [], sampleRate: 100 })).toEqual([]);
  });
});
