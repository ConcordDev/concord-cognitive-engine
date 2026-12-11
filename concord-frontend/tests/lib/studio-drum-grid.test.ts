/**
 * Drum grid rows, rolls, pattern swing and kit pads. The pattern helpers are
 * pure; the pad audio test uses a small recording stand-in for the Web Audio graph.
 */
import { describe, it, expect } from 'vitest';
import {
  emptyPattern, patternToNotes, resizePattern, addRow, removeRow, patchRow, patchStep,
  rowPitch, rowLabel, rowForPitch, nextFreePitch, clampSwing,
} from '@/lib/daw/drum-steps';
import { padFor, padGainDb, padIsNeutral, padPan, padTune, playPadSample, setPad } from '@/lib/daw/drum-pads';
import { DRUM_LANES } from '@/lib/daw/presets';
import type { DrumPattern } from '@/lib/daw/types';

const on = (velocity = 100, extra: Record<string, unknown> = {}) => ({ active: true, velocity, probability: 1, flam: false, ...extra });

describe('drum rows', () => {
  it('reads old patterns without row pitches in the fixed lane order', () => {
    const legacy: DrumPattern = {
      id: 'old', name: 'Old', steps: 16, resolution: 0.25,
      tracks: DRUM_LANES.map((l) => ({ padId: l.name, steps: Array.from({ length: 16 }, () => ({ ...on(), active: false })) })),
    };
    legacy.tracks[3].steps[0] = on();
    expect(rowPitch(legacy.tracks[3], 3)).toBe(DRUM_LANES[3].pitch);
    expect(patternToNotes(legacy).map((n) => n.pitch)).toEqual([DRUM_LANES[3].pitch]);
    // Resizing writes the pitches out so removing a row above can't shift what this row fires.
    const sized = resizePattern(legacy, 32);
    expect(sized.tracks.every((r) => typeof r.pitch === 'number')).toBe(true);
    const removed = removeRow(sized, 0);
    expect(rowPitch(removed.tracks[2], 2)).toBe(DRUM_LANES[3].pitch);
    expect(removed.tracks[2].steps[0].active).toBe(true);
  });

  it('adds rows on unused notes, keeps one row, and finds rows by note', () => {
    let p = emptyPattern('p', 16);
    const used = new Set(p.tracks.map((r, i) => rowPitch(r, i)));
    const pitch = nextFreePitch(p);
    expect(used.has(pitch)).toBe(false);
    p = addRow(p, 'Rim');
    expect(p.tracks).toHaveLength(DRUM_LANES.length + 1);
    expect(p.tracks.at(-1)).toMatchObject({ name: 'Rim', pitch });
    expect(p.tracks.at(-1)!.steps).toHaveLength(16);
    expect(rowForPitch(p, pitch)).toBe(p.tracks.length - 1);
    expect(rowForPitch(p, 127)).toBe(-1);
    expect(rowLabel(p.tracks.at(-1), p.tracks.length - 1)).toBe('Rim');

    let one = p;
    while (one.tracks.length > 1) one = removeRow(one, 0);
    expect(removeRow(one, 0).tracks).toHaveLength(1);

    // Adding more rows than there are spare GM notes still gives unique notes.
    let many = emptyPattern('m', 16);
    for (let i = 0; i < 30; i++) many = addRow(many, `R${i}`);
    const pitches = many.tracks.map((r, i) => rowPitch(r, i));
    expect(new Set(pitches).size).toBe(pitches.length);
  });

  it('muted rows keep their steps but play nothing', () => {
    let p = patchStep(emptyPattern('p', 16), 0, 0, { active: true });
    p = patchStep(p, 1, 4, { active: true });
    p = patchRow(p, 0, { mute: true });
    expect(p.tracks[0].steps[0].active).toBe(true);
    expect(patternToNotes(p).map((n) => n.pitch)).toEqual([38]);
  });

  it('pads or cuts steps and only accepts offered counts', () => {
    const p = patchStep(emptyPattern('p', 16), 0, 15, { active: true });
    expect(resizePattern(p, 12).tracks[0].steps).toHaveLength(12);
    expect(resizePattern(p, 64).tracks[0].steps[15].active).toBe(true);
    expect(resizePattern(p, 64).tracks[0].steps[63].active).toBe(false);
    expect(resizePattern(p, 13).steps).toBe(16);
  });
});

describe('rolls and swing', () => {
  it('splits a rolled step into evenly spaced hits with stable ids', () => {
    const p = patchStep(emptyPattern('p', 16), 3, 2, { active: true, ratchet: 4 });
    const notes = patternToNotes(p);
    expect(notes).toHaveLength(4);
    expect(notes.map((n) => n.startBeat)).toEqual([0.5, 0.5625, 0.625, 0.6875]);
    expect(notes.every((n) => n.lengthBeats < 0.0625)).toBe(true);
    expect(notes[0].id).toBe('p:3:2:0');
    expect(notes[3].id).toBe('p:3:2:0:r3');
    expect(new Set(notes.map((n) => n.id)).size).toBe(4);
    // Triplet rolls fit the step exactly.
    const t = patternToNotes(patchStep(emptyPattern('t', 16), 3, 0, { active: true, ratchet: 3 }));
    expect(t.at(-1)!.startBeat).toBeCloseTo(0.25 * 2 / 3);
  });

  it('swing pushes odd steps late, up to a triplet feel, and is clamped', () => {
    let p = patchStep(emptyPattern('p', 16), 0, 0, { active: true });
    p = patchStep(p, 0, 1, { active: true });
    expect(patternToNotes({ ...p, swing: 0 }).map((n) => n.startBeat)).toEqual([0, 0.25]);
    expect(patternToNotes({ ...p, swing: 100 })[1].startBeat).toBeCloseTo(0.25 + 0.25 / 3);
    expect(patternToNotes({ ...p, swing: 50 })[1].startBeat).toBeCloseTo(0.25 + 0.25 / 6);
    expect(patternToNotes({ ...p, swing: 100 })[0].startBeat).toBe(0);
    expect(clampSwing(250)).toBe(100);
    expect(clampSwing(-3)).toBe(0);
    expect(clampSwing(undefined)).toBe(0);
  });

  it('keeps per-step velocity on every hit of a roll', () => {
    const p = patchStep(emptyPattern('p', 16), 3, 0, { active: true, velocity: 42, ratchet: 2 });
    expect(patternToNotes(p).map((n) => n.velocity)).toEqual([42, 42]);
  });
});

describe('kit pads', () => {
  it('patches one note and drops empty pads', () => {
    let pads = setPad(undefined, 36, { sound: 'kick-trap-punch', name: 'Trap punch' });
    pads = setPad(pads, 38, { gain: -6, pan: 0.5 });
    expect(padFor({ drumPads: pads }, 36)).toEqual({ sound: 'kick-trap-punch', name: 'Trap punch' });
    expect(padGainDb(pads['38'])).toBe(-6);
    expect(padPan(pads['38'])).toBe(0.5);
    expect(padIsNeutral(pads['38'])).toBe(false);
    pads = setPad(pads, 38, { gain: undefined, pan: undefined });
    expect(pads['38']).toBeUndefined();
    expect(padIsNeutral(undefined)).toBe(true);
    expect(padTune({ tune: 99 })).toBe(24);
    expect(padGainDb({ gain: -400 })).toBe(-48);
  });

  it('plays a stock one-shot pitched by tune, through level and pan', () => {
    const made: Array<Record<string, unknown>> = [];
    const param = () => { const p = { value: 0, setValueAtTime: (v: number) => { p.value = v; return p; } }; return p; };
    const node = (kind: string, extra: Record<string, unknown> = {}) => {
      const n: Record<string, unknown> = { kind, connect: (x: unknown) => x, ...extra };
      made.push(n);
      return n;
    };
    const ctx = {
      currentTime: 0,
      createGain: () => node('gain', { gain: param() }),
      createStereoPanner: () => node('pan', { pan: param() }),
      createBufferSource: () => node('src', { playbackRate: param(), start: (t: number) => { made.push({ kind: 'start', t }); }, stop: () => {} }),
    } as unknown as BaseAudioContext;
    const buffer = {} as AudioBuffer;
    playPadSample(ctx, {} as AudioNode, buffer, { sound: 'x', tune: 12, gain: -6, pan: -1 }, 127, 1.5);
    const src = made.find((n) => n.kind === 'src') as { playbackRate: { value: number }; buffer: unknown };
    expect(src.playbackRate.value).toBeCloseTo(2);
    expect(src.buffer).toBe(buffer);
    const gain = made.find((n) => n.kind === 'gain') as { gain: { value: number } };
    expect(gain.gain.value).toBeCloseTo(10 ** (-6 / 20), 3);
    const pan = made.find((n) => n.kind === 'pan') as { pan: { value: number } };
    expect(pan.pan.value).toBe(-1);
    expect(made.find((n) => n.kind === 'start')).toMatchObject({ t: 1.5 });
  });
});
