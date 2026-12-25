import { describe, expect, it } from 'vitest';
import { createAudioClip, createProject, createTrack } from '@/lib/daw/project';
import { crossfadeOverlaps, followTempoStretch, nudgeClip, rippleDelete, sliceClipToGrid, slipClip, splitClip, trimClipStart, bakeClipPlayback } from '@/lib/daw/clip-edit';
import { beatsPerBar } from '@/lib/daw/tempo-map';
import { renderChannel, renderPlayback, resampleMono, stretchChannels, reverseMono, stretchMono, tempoFromHits, transientSamples } from '@/lib/daw/dsp/stretch';
import { yinDetect } from '@/lib/daw/dsp/pitch/core';
import { collectEvents } from '@/lib/daw/scheduler';

const SR = 48000;

function sine(hz: number, n: number): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.sin((2 * Math.PI * hz * i) / SR);
  return out;
}

function projectWith(clipPatch: Partial<ReturnType<typeof createAudioClip>> = {}) {
  const track = createTrack('audio', 0, { name: 'Vox' });
  const clip = { ...createAudioClip(track, 0, 8, 'buf', 'take'), ...clipPatch, trackId: track.id };
  const project = createProject('Song');
  project.tracks = [{ ...track, clips: [clip] }];
  return { project, clip, track };
}

describe('clip edits', () => {
  it('splits, trims, slips, and ripples without touching the asset id', () => {
    const { project, clip } = projectWith();
    const split = splitClip(project, clip.id, 2, 0.5);
    const parts = split.tracks[0].clips;
    expect(parts).toHaveLength(2);
    expect(parts[0].lengthBeats).toBeCloseTo(2);
    expect(parts[1].startBeat).toBeCloseTo(2);
    expect(parts[1].offset).toBeCloseTo(1);
    expect(parts[0].audioBufferId).toBe('buf');
    const trimmed = trimClipStart(split, parts[0].id, 1, 0.5);
    const left = trimmed.tracks[0].clips.find((c) => c.id === parts[0].id)!;
    expect(left.startBeat).toBeCloseTo(1);
    expect(left.lengthBeats).toBeCloseTo(1);
    expect(left.offset).toBeCloseTo(0.5);
    const slipped = slipClip(trimmed, left.id, 0.25);
    expect(slipped.tracks[0].clips.find((c) => c.id === left.id)!.offset).toBeCloseTo(0.75);
    const nudged = nudgeClip(slipped, parts[1].id, 1);
    const moved = nudged.tracks[0].clips.find((c) => c.id === parts[1].id)!;
    expect(moved.startBeat).toBeCloseTo(3);
    const ripped = rippleDelete(nudged, left.id);
    const rest = ripped.tracks[0].clips;
    expect(rest).toHaveLength(1);
    expect(rest[0].startBeat).toBeCloseTo(2);
  });

  it('writes equal-power fades over an overlap and leaves a gap alone', () => {
    const track = createTrack('audio', 0);
    const a = createAudioClip(track, 0, 4, 'a', 'A');
    const b = { ...createAudioClip(track, 3, 4, 'b', 'B'), id: 'b' };
    const c = { ...createAudioClip(track, 10, 2, 'c', 'C'), id: 'c' };
    const project = { ...createProject('Song'), tracks: [{ ...track, clips: [a, b, c] }] };
    const next = crossfadeOverlaps(project, track.id);
    const clips = next.tracks[0].clips;
    expect(clips.find((x) => x.id === a.id)!.fadeOut).toBeCloseTo(1);
    expect(clips.find((x) => x.id === 'b')!.fadeIn).toBeCloseTo(1);
    expect(clips.find((x) => x.id === 'b')!.fadeShape).toBe('equalPower');
    expect(clips.find((x) => x.id === 'c')!.fadeIn).toBe(0);
  });

  it('counts 6/8 as three timeline beats and keeps 4/4', () => {
    expect(beatsPerBar([4, 4])).toBe(4);
    expect(beatsPerBar([6, 8])).toBe(3);
    expect(beatsPerBar([3, 4])).toBe(3);
    expect(followTempoStretch(2, 4, 120)).toBeCloseTo(1);
    expect(followTempoStretch(2, 8, 120)).toBeCloseTo(2);
  });
});

describe('stretch and onsets', () => {
  it('reverses, stretches length, and shifts pitch while keeping length', () => {
    const n = SR;
    const src = sine(440, n);
    const rev = reverseMono(src);
    expect(rev[0]).toBeCloseTo(src[n - 1], 5);
    const longer = stretchMono(src, 2);
    expect(longer.length).toBeGreaterThan(src.length * 1.9);
    expect(longer.length).toBeLessThan(src.length * 2.1);
    const pitched = renderChannel(src, SR, { reverse: false, semitones: 12, stretch: 1 });
    expect(Math.abs(pitched.length - src.length) / src.length).toBeLessThan(0.05);
    const frame = pitched.subarray(SR / 4, SR / 4 + 4096);
    const hit = yinDetect(frame, SR, 80, 2000);
    expect(hit.confidence).toBeGreaterThan(0.5);
    expect(Math.abs(1200 * Math.log2(hit.hz / 880))).toBeLessThan(30);
  });

  it('finds synthetic clicks and their tempo', () => {
    const n = SR * 2;
    const buf = new Float32Array(n);
    const at = [0.2, 0.7, 1.2, 1.7].map((t) => Math.round(t * SR));
    for (const i of at) buf[i] = 1;
    const hits = transientSamples(buf, SR);
    expect(hits.length).toBe(at.length);
    hits.forEach((h, i) => expect(Math.abs(h - at[i])).toBeLessThan(SR * 0.02));
    expect(tempoFromHits(hits, SR)).toBeCloseTo(120, 0);
  });

  /** A drum loop: a low thump every half second, an octave of ring under it. */
  const thumps = (seconds: number) => {
    const x = new Float32Array(seconds * SR);
    for (let b = 0; b < seconds * 2; b++) for (let i = 0; i < SR * 0.2; i++) x[b * SR * 0.5 + 2400 + i] += Math.exp(-i / 1500) * Math.sin(i * 0.4) * 0.8;
    return x;
  };

  it('keeps every hit, once, in time and as sharp as it was', () => {
    const src = thumps(4);
    const before = transientSamples(src, SR);
    for (const ratio of [0.8, 1.1, 1.5]) {
      const out = stretchMono(src, ratio, SR);
      expect(out.length).toBe(Math.round(src.length * ratio));
      const after = transientSamples(out, SR);
      expect(after).toHaveLength(before.length);
      after.forEach((h, i) => expect(Math.abs(h - before[i] * ratio) / SR).toBeLessThan(0.008));
      const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      expect(peak(out)).toBeGreaterThan(peak(src) * 0.95);
    }
  });

  it('moves left and right together, so the stereo picture holds', () => {
    const l = sine(110, SR * 2).map((v, i) => v * 0.5 + Math.sin(i * 0.031) * 0.3);
    const [a, b] = stretchChannels([l, l.map((v) => v * 0.4)], 1.2, SR);
    let off = 0;
    for (let i = 0; i < a.length; i++) off = Math.max(off, Math.abs(b[i] - a[i] * 0.4));
    expect(off).toBeLessThan(1e-6);
  });

  it('holds a bass note steady', () => {
    const out = stretchMono(sine(55, SR * 2), 1.25, SR);
    const hit = yinDetect(out.subarray(SR, SR + 8192), SR, 30, 500);
    expect(Math.abs(1200 * Math.log2(hit.hz / 55))).toBeLessThan(5);
    let low = 1;
    for (let i = SR / 2; i < SR * 2; i += 900) { let m = 0; for (let j = 0; j < 900; j++) m = Math.max(m, Math.abs(out[i + j])); low = Math.min(low, m); }
    expect(low).toBeGreaterThan(0.9);
  });

  it('works out only the part a clip plays, in the right place', () => {
    const src = [thumps(20)];
    const spec = { reverse: false, semitones: 0, stretch: 1.25 };
    const [part] = renderPlayback(src, SR, spec, { from: 8, to: 12 });
    expect(part.length).toBe(25 * SR);
    expect(part.subarray(0, 7.9 * SR).some((v) => v !== 0)).toBe(false);
    const heard = transientSamples(part.subarray(8 * SR, 12 * SR), SR).map((h) => (h / SR + 8) / 1.25);
    heard.forEach((t) => expect(Math.abs(((t - 0.05) * 2) % 1 - Math.round(((t - 0.05) * 2) % 1))).toBeLessThan(0.03));
    expect(heard.length).toBeGreaterThanOrEqual(6);
  });

  it('pitching up does not fold the highs back down', () => {
    const out = resampleMono(sine(15000, SR), 2); // would land at 30 kHz: beyond what the file can hold
    expect(Math.max(...out.subarray(100, 20000))).toBeLessThan(0.02);
  });

  it('cuts the clip that is on screen, one piece per hit, back to back on the grid', () => {
    const src = thumps(8); // hits at 0.05 s, then every half second
    const { project, clip } = projectWith({ startBeat: 4, offset: 2, lengthBeats: 4 });
    const cut = sliceClipToGrid(project, clip.id, src, SR, 120, 0.25).tracks[0].clips;
    expect(cut.map((c) => c.startBeat)).toEqual([4, 5, 6, 7]);
    cut.forEach((c, i) => {
      expect(c.offset).toBeCloseTo(2.05 + i * 0.5, 2);
      expect(c.timeStretch).toBe(1);
      if (cut[i + 1]) expect(c.startBeat + c.lengthBeats).toBeLessThanOrEqual(cut[i + 1].startBeat + 1e-9);
    });
    // Stretched to half speed, the same window holds half as many hits.
    const slow = projectWith({ offset: 0, lengthBeats: 8, timeStretch: 2 });
    const wide = sliceClipToGrid(slow.project, slow.clip.id, src, SR, 120, 0.25).tracks[0].clips;
    expect(wide.map((c) => c.startBeat)).toEqual([0.25, 2.25, 4.25, 6.25]);
    expect(sliceClipToGrid(project, clip.id, new Float32Array(SR * 8), SR, 120, 0.25)).toBe(project);
    expect(sliceClipToGrid(project, 'gone', src, SR, 120, 0.25)).toBe(project);
  });

  it('bakes one version for clips that play the same part the same way', () => {
    const src = { channels: [thumps(20)], sampleRate: SR };
    const { project, clip } = projectWith({ timeStretch: 1.1, lengthBeats: 4 });
    project.tracks[0].clips.push({ ...clip, id: 'again', startBeat: 8 }, { ...clip, id: 'later', startBeat: 16, offset: 12 });
    const { produced, overrides } = bakeClipPlayback(project, new Map([['buf', src]]));
    expect(produced.size).toBe(2);
    expect(overrides[clip.id]).toBe(overrides.again);
    expect(overrides.later).not.toBe(overrides.again);
  });

  it('resample shortens by the step', () => {
    const out = resampleMono(sine(440, 1000), 2);
    expect(out.length).toBe(500);
  });
});

describe('fade shape reaches the scheduler', () => {
  it('copies equal-power onto the audio event', () => {
    const { project, clip } = projectWith({ fadeShape: 'equalPower', fadeIn: 0.5 });
    const events = collectEvents(0, 4, {
      tracks: project.tracks,
      beatsPerBar: 4,
      bpm: 120,
      metronome: false,
      mode: 'arrange',
    });
    const audio = events.find((e) => e.kind === 'audio' && e.clipId === clip.id);
    expect(audio && audio.kind === 'audio' && audio.fadeShape).toBe('equalPower');
  });
});
