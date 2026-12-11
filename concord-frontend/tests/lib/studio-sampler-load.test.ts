/**
 * Getting audio into the sampler, chopping it, and which note plays which slice.
 */
import { describe, it, expect } from 'vitest';
import { chopSpans, chopSlices, noteForSlice, samplePeaks, samplerAssetId, sliceForNote, trackSampleChannel, MAX_SLICES } from '@/lib/daw/sampler';
import { PAD_PITCHES, addRow, emptyPattern, rowPitch } from '@/lib/daw/drum-steps';
import { DRUM_LANES } from '@/lib/daw/presets';
import { clipDropAction, clipFits, isSamplerTrack, loadSample, moveClip } from '@/components/studio/daw/ops';
import { createAudioClip, createBus, createMidiClip, createProject, createTrack } from '@/lib/daw/project';
import type { DAWProject } from '@/lib/daw/types';

const SR = 8000;

function hits(times: number[], seconds = 2, level = 0.8): Float32Array {
  const ch = new Float32Array(SR * seconds);
  const hop = Math.round(0.005 * SR);
  for (const t of times) ch.fill(level, Math.floor(t * SR), Math.floor(t * SR) + hop);
  return ch;
}

describe('chopping', () => {
  it('cuts equal slices and beat slices at the song tempo', () => {
    const ch = new Float32Array(SR * 2);
    const eight = chopSpans(ch, SR, { kind: 'equal', count: 8 });
    expect(eight).toHaveLength(8);
    expect(eight[1].start).toBeCloseTo(0.25);
    expect(eight.at(-1)!.end).toBeCloseTo(2);
    // At 90 BPM an eighth note is 1/3 s, so 2 s holds 6.
    const eighths = chopSpans(ch, SR, { kind: 'beats', beats: 0.5, bpm: 90 });
    expect(eighths).toHaveLength(6);
    expect(eighths[1].start).toBeCloseTo(1 / 3);
    expect(chopSpans(ch, SR, { kind: 'equal', count: 500 })).toHaveLength(MAX_SLICES);
    expect(chopSpans(new Float32Array(0), SR, { kind: 'equal', count: 4 })).toEqual([]);
  });

  it('finds hits, and higher sensitivity finds quieter ones', () => {
    const ch = hits([0, 0.5, 1.0]);
    const quiet = Math.round(0.005 * SR);
    ch.fill(0.006, Math.floor(1.5 * SR), Math.floor(1.5 * SR) + quiet);
    const normal = chopSpans(ch, SR, { kind: 'transient', sensitivity: 0.5 });
    const keen = chopSpans(ch, SR, { kind: 'transient', sensitivity: 1 });
    expect(normal.map((s) => Math.round(s.start * 10) / 10)).toEqual([0, 0.5, 1]);
    expect(keen.length).toBeGreaterThan(normal.length);
    expect(keen.some((s) => Math.abs(s.start - 1.5) < 0.01)).toBe(true);
  });

  it('merges the shortest slices when a busy loop has too many hits', () => {
    const times = Array.from({ length: 60 }, (_, i) => i * 0.1);
    const spans = chopSpans(hits(times, 6.2), SR, { kind: 'transient' });
    expect(spans).toHaveLength(MAX_SLICES);
    for (let i = 1; i < spans.length; i++) expect(spans[i].start).toBeCloseTo(spans[i - 1].end);
    const slices = chopSlices(hits([0, 1]), SR, { kind: 'transient' });
    expect(slices[0]).toMatchObject({ pitch: 0, reverse: false });
  });

  it('draws peaks', () => {
    const p = samplePeaks(hits([0], 1, 0.5), 10);
    expect(p).toHaveLength(10);
    expect(p[0]).toBeCloseTo(0.5);
    expect(p[5]).toBe(0);
  });
});

describe('slice notes', () => {
  it('plays slices in the same order the drum grid gives new rows', () => {
    const slices = chopSlices(new Float32Array(SR * 2), SR, { kind: 'equal', count: 16 });
    DRUM_LANES.forEach((l, i) => expect(sliceForNote(slices, l.pitch)?.start).toBeCloseTo(slices[i].start));
    // The 9th row the grid adds gets the 9th slice.
    let p = emptyPattern('p', 16);
    p = addRow(p, 'extra');
    const ninth = rowPitch(p.tracks[8], 8);
    expect(ninth).toBe(noteForSlice(8));
    expect(sliceForNote(slices, ninth)?.start).toBeCloseTo(slices[8].start);
    expect(new Set(PAD_PITCHES).size).toBe(PAD_PITCHES.length);
    expect(sliceForNote(slices, 2)).toBeUndefined();
  });
});

describe('loading the sampler', () => {
  function song() {
    const audio = createTrack('audio', 0);
    const clip = createAudioClip(audio, 4, 4, 'aud-1', 'Loop');
    const sampler = createTrack('drums', 1, { instrumentId: 'drums:sampler' });
    const kit = createTrack('drums', 2);
    const keys = createTrack('instrument', 3);
    const bus = createBus(4, 'Bus');
    const midi = createMidiClip(kit, 0, 4);
    const p: DAWProject = { ...createProject('t'), tracks: [{ ...audio, clips: [clip] }, sampler, { ...kit, clips: [midi] }, keys, bus] };
    return { p, audio, clip, sampler, kit, keys, bus, midi };
  }

  it('says what a drop will do', () => {
    const { audio, clip, sampler, kit, keys, bus, midi } = song();
    expect(isSamplerTrack(sampler)).toBe(true);
    expect(isSamplerTrack(kit)).toBe(false);
    expect(clipDropAction(sampler, clip)).toBe('sample');
    expect(clipDropAction(audio, clip)).toBe('move');
    expect(clipDropAction(kit, clip)).toBe('none');
    expect(clipDropAction(keys, midi)).toBe('move');
    expect(clipDropAction(bus, midi)).toBe('none');
    expect(clipDropAction(undefined, midi)).toBe('none');
    expect(clipFits(bus, clip)).toBe(false);
  });

  it('moves MIDI between instrument tracks but never onto a bus', () => {
    const { p, keys, bus, midi, kit } = song();
    const moved = moveClip(p, midi.id, keys.id, 8);
    expect(moved.tracks.find((t) => t.id === keys.id)!.clips[0]).toMatchObject({ id: midi.id, startBeat: 8, trackId: keys.id });
    const refused = moveClip(p, midi.id, bus.id, 8);
    expect(refused.tracks.find((t) => t.id === bus.id)!.clips).toHaveLength(0);
    expect(refused.tracks.find((t) => t.id === kit.id)!.clips[0]).toMatchObject({ startBeat: 8 });
  });

  it('loads a sample without moving the clip, and the sampler reads it', () => {
    const { p, sampler, clip, audio } = song();
    const slices = chopSlices(new Float32Array(SR), SR, { kind: 'equal', count: 4 });
    const next = loadSample(p, sampler.id, clip.audioBufferId!, slices);
    const s = next.tracks.find((t) => t.id === sampler.id)!;
    expect(s.sampleId).toBe('aud-1');
    expect(s.slices).toHaveLength(4);
    expect(next.tracks.find((t) => t.id === audio.id)!.clips).toHaveLength(1);
    expect(samplerAssetId(s)).toBe('aud-1');
    const map = new Map([['aud-1', { channels: [new Float32Array(10)], sampleRate: SR }]]);
    expect(trackSampleChannel(s, map)?.sampleRate).toBe(SR);
    // Only sampler tracks take a sample.
    expect(loadSample(p, audio.id, 'aud-1').tracks.find((t) => t.id === audio.id)!.sampleId).toBeUndefined();
  });

  it('older songs still use the first audio clip on the sampler track', () => {
    const t = { clips: [{}, { audioBufferId: 'old' }] };
    expect(samplerAssetId(t)).toBe('old');
    expect(samplerAssetId({ ...t, sampleId: 'new' })).toBe('new');
    expect(samplerAssetId(null)).toBeUndefined();
  });
});
