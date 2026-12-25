/** Loading, choosing and playing recorded sounds, against the shipped bank files. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SoundStore, decoderPadding, parseBank, setSoundStore, smoothLoop, soundStore } from '@/lib/daw/sounds/bank';
import { nearestReady, pickNote, strengthFor, takeFor } from '@/lib/daw/sounds/pick';
import { recordedInstrument, recordedKit, type RecordedInstrument } from '@/lib/daw/sounds/recorded';
import { cutsOf, kitPiece, playRecordedHit, playRecordedNote } from '@/lib/daw/sounds/voice';
import { plannedNotes, prepareNotes, preparePads, prepareToPlay, padEffects, recordedNames } from '@/lib/daw/sounds/prepare';
import { LiveSounds } from '@/lib/daw/sounds/live';
import { effectAudio, effectNow, effectStockId, resetEffects, shapeEffect } from '@/lib/daw/sounds/effects';
import { addParts, clipForPart, drumPatternOf, feelBeat, groovePart, tempoFor, grooveSet } from '@/lib/daw/sounds/parts';
import { createMidiClip, createProject, createTrack } from '@/lib/daw/project';
import type { DAWProject, DAWTrack } from '@/lib/daw/types';
import { buffer, fakeContext, readBank, type FakeContext } from './fake-audio';

const asCtx = (c: FakeContext) => c as unknown as BaseAudioContext;
const note = (pitch: number, startBeat = 0, velocity = 100, lengthBeats = 1) => ({ id: `n${pitch}-${startBeat}-${velocity}`, pitch, startBeat, lengthBeats, velocity, channel: 0 });
function song(instrumentId: string, notes: ReturnType<typeof note>[], extra: Partial<DAWTrack> = {}): DAWProject {
  const p = createProject('t', 120);
  const t = createTrack(instrumentId.startsWith('drums') ? 'drums' : 'instrument', 0, { instrumentId });
  return { ...p, tracks: [{ ...t, clips: [createMidiClip(t, 0, 4, notes)], ...extra } as DAWTrack] };
}
const inst = (id: string) => recordedInstrument(`rec:${id}`) as RecordedInstrument;
async function ready(id: string) {
  const ctx = fakeContext();
  const store = new SoundStore(readBank);
  await prepareToPlay(asCtx(ctx), store, id);
  return { ctx, store, out: ctx.createGain() as unknown as AudioNode };
}

describe('sound banks', () => {
  it('refuses a file that is not a bank, or is cut short', async () => {
    const good = await readBank('/sounds/banks/xylophone.bank');
    expect(parseBank(good).header.id).toBe('xylophone');
    expect(() => parseBank(new ArrayBuffer(4))).toThrow(/not a sound bank/);
    expect(() => parseBank(good.slice(1))).toThrow(/not a sound bank/);
    expect(() => parseBank(good.slice(0, good.byteLength - 9))).toThrow(/cut short/);
    expect(() => parseBank(good.slice(0, 40))).toThrow(/cut short/);
  });

  it('fetches a bank once, and tries again after a failure', async () => {
    let calls = 0;
    const store = new SoundStore(async (url) => { calls++; if (calls === 1) throw new Error('offline'); return readBank(url); });
    await expect(store.load('xylophone')).rejects.toThrow('offline');
    const [a, b] = await Promise.all([store.load('xylophone'), store.load('xylophone')]);
    expect(a).toBe(b);
    expect(calls).toBe(2);
    expect(store.peek('xylophone')).toBe(a);
    expect(store.peek('harp')).toBeUndefined();
  });

  it('decodes a note once and drops the ones no song needs when memory fills', async () => {
    const ctx = fakeContext(48000);
    const one = 48000 * 4 * 4; // the bytes of one decoded note here
    const store = new SoundStore(readBank, one * 3.5);
    const bank = await store.load('xylophone');
    const [x, y] = await Promise.all([store.decode(asCtx(ctx), bank, 0), store.decode(asCtx(ctx), bank, 0)]);
    expect(x).toBe(y);
    expect(await store.decode(asCtx(ctx), bank, 0)).toBe(x);
    store.pin([{ bank: 'xylophone', index: 0 }], 48000);
    for (let i = 1; i < 6; i++) await store.decode(asCtx(ctx), bank, i);
    expect(store.decodedBytes).toBeLessThanOrEqual(one * 3.5);
    expect(store.get('xylophone', 0, 48000)).toBe(x); // the open song's note stays
    expect(store.get('xylophone', 1, 48000)).toBeUndefined();
    expect(store.get('xylophone', 5, 48000)).toBeTruthy();
  });

  it('shares one store across the page', () => {
    setSoundStore(null);
    const s = soundStore();
    expect(soundStore()).toBe(s);
    setSoundStore(null);
  });

  it('measures the silence a browser adds in front of an MP3', async () => {
    const click = (at: number) => fakeContext(44100, () => { const b = buffer(1, 4000, 44100); b.getChannelData(0)[at] = 1; b.getChannelData(0)[at + 1] = -1; return b; });
    expect(await decoderPadding(asCtx(click(1220 + 1105)))).toBeCloseTo(1105.5 / 44100, 5);
    expect(await decoderPadding(asCtx(click(300)))).toBe(0); // nonsense reading: assume none
  });

  it('joins a loop without a step', () => {
    const c = Float32Array.from({ length: 1000 }, (_, i) => Math.sin(i / 7));
    smoothLoop([c], 300, 900, 60);
    expect(Math.abs(c[899] - c[299])).toBeLessThan(1e-6);
    expect(c[900]).toBeCloseTo(c[300], 6);
    const short = new Float32Array(4).fill(1);
    smoothLoop([short], 1, 3, 60);
    expect([...short]).toEqual([1, 1, 1, 1]);
  });
});

describe('choosing the recording', () => {
  it('goes by how hard the note is played', () => {
    expect([20, 60, 100, 127].map((v) => strengthFor(v, 4))).toEqual([0, 1, 2, 3]);
    expect(strengthFor(127, 1)).toBe(0);
    expect([1, 127].map((v) => strengthFor(v, 7))).toEqual([0, 6]);
  });

  it('alternates takes on neighbouring hits but repeats exactly on a second listen', () => {
    expect([0, 0.25, 0.5, 0.75].map((b) => takeFor(b, 38, 2))).toEqual([0, 1, 0, 1]);
    expect(takeFor(3, 38, 1)).toBe(0);
  });

  it('uses the nearest recorded note, and a ready neighbour while that one decodes', async () => {
    const bank = parseBank(await readBank('/sounds/banks/steinway.bank'));
    const i = pickNote(bank, 60, 127, 0);
    const z = bank.header.zones[i];
    expect(Math.abs((z.n || 0) - 60)).toBeLessThanOrEqual(2);
    expect(z.v).toBe((bank.header.layers || 1) - 1);
    expect((bank.header.zones[pickNote(bank, 60, 127, 0, 0)].v || 0)).toBe(0); // felt piano pins the softest
    const other = pickNote(bank, 64, 127, 0);
    expect(nearestReady(bank, z, (k) => k === other)).toBe(other);
    expect(nearestReady(bank, z, () => false)).toBe(-1);
  });
});

describe('playing a note', () => {
  it('plays the recording at the right pitch and stops it after the note', async () => {
    const { ctx, store, out } = await ready('rec:grand-piano');
    const v = playRecordedNote(asCtx(ctx), out, store, inst('grand-piano'), { pitch: 61, velocity: 100, time: 2, dur: 0.5, beat: 0 })!;
    const [src] = ctx.played;
    const bank = store.peek('steinway')!;
    const z = bank.header.zones[pickNote(bank, 61, 100, 0)];
    expect(src.playbackRate.value).toBeCloseTo(2 ** ((61 - z.n! + (z.c || 0) / 100) / 12), 6);
    expect(src.at).toBe(2);
    expect(src.stopAt).toBeGreaterThan(2.5);
    v.bend!(2, 2.1);
    expect(src.playbackRate.calls.at(-1)![1]).toBeCloseTo(src.playbackRate.value * 2 ** (2 / 12), 6);
    v.modulate!(1, 2.1);
    expect(ctx.nodes.filter((n) => n.kind === 'osc')).toHaveLength(1); // vibrato
    v.level!(0.5, 2.1);
    v.stop(2.2);
    expect(src.stopAt).toBeCloseTo(2.28, 5);
  });

  it('holds a bowed note for as long as it is written, by looping', async () => {
    const { ctx, store, out } = await ready('rec:solo-violin');
    playRecordedNote(asCtx(ctx), out, store, inst('solo-violin'), { pitch: 69, velocity: 90, time: 0, dur: 30, beat: 0 });
    const src = ctx.played[0];
    expect(src.loop).toBe(true);
    expect(src.loopEnd).toBeGreaterThan(src.loopStart);
    expect(src.stopAt).toBeGreaterThan(30);
  });

  it('slides from the last note, and applies the track\'s own shaping', async () => {
    const { ctx, store, out } = await ready('rec:solo-violin');
    playRecordedNote(asCtx(ctx), out, store, inst('solo-violin'), { pitch: 72, velocity: 90, time: 1, dur: 1, beat: 0, glideFrom: 60, glideSec: 0.2, shape: { tune: 12, tone: 900, drive: 0.5, attack: 0.3, release: 1 } });
    const { calls } = ctx.played[0].playbackRate;
    expect(calls[1][1] / calls[0][1]).toBeCloseTo(2, 6); // an octave up, over 0.2 s
    expect(calls[1][2]).toBeCloseTo(1.2, 6);
    expect(ctx.nodes.some((n) => n.kind === 'filter' && n.frequency.value <= 900)).toBe(true);
    expect(ctx.nodes.some((n) => n.kind === 'shape')).toBe(true);
  });

  it('is silent, not broken, until its sound arrives', async () => {
    const ctx = fakeContext();
    const store = new SoundStore(readBank);
    const play = () => playRecordedNote(asCtx(ctx), ctx.createGain() as never, store, inst('harp'), { pitch: 60, velocity: 90, time: 0, dur: 1, beat: 0 });
    expect(play()).toBeNull();
    await store.load('harp');
    expect(play()).toBeNull();
    await vi.waitFor(() => expect(play()).not.toBeNull());
  });
});

describe('playing drums', () => {
  it('borrows claps and congas a kit was not recorded with', async () => {
    const { store } = await ready('drums:kit-rock');
    await store.load('kit-hands');
    const kit = recordedKit('drums:kit-rock')!;
    expect(kitPiece(store, kit, 36)!.bank.header.id).toBe('kit-rock');
    expect(kitPiece(store, kit, 63)!.bank.header.id).toBe('kit-hands');
    expect(kitPiece(store, kit, 3)).toBeNull();
    expect(cutsOf(store, kit, 42)).toContain(46); // closed hat stops the open one
    expect(cutsOf(store, kit, 3)).toEqual([]);
  });

  it('plays louder for harder hits, and Length only ever shortens', async () => {
    const { ctx, store, out } = await ready('drums:kit-rock');
    const kit = recordedKit('drums:kit-rock')!;
    const hit = (velocity: number, more = {}) => { ctx.played.length = 0; const v = playRecordedHit(asCtx(ctx), out, store, kit, { pitch: 38, velocity, time: 1, beat: 0, ...more })!; return { v, src: ctx.played[0] }; };
    const level = (src: Record<string, any>) => src.to[0].gain.value;
    expect(level(hit(127).src)).toBeGreaterThan(level(hit(126).src));
    const full = hit(110).src.stopAt;
    const short = hit(110, { decay: 0.2 });
    expect(short.src.stopAt).toBeLessThan(full);
    expect(hit(110, { decay: 3 }).src.stopAt).toBe(full);
    expect(hit(110, { tune: 12 }).src.playbackRate.value).toBeCloseTo(2, 6);
    short.v.stop(1.1);
    expect(short.src.stopAt).toBeCloseTo(1.22, 5);
    expect(playRecordedHit(asCtx(ctx), out, store, kit, { pitch: 3, velocity: 90, time: 0, beat: 0 })).toBeNull();
  });
});

describe('getting a song ready', () => {
  beforeEach(() => { resetEffects(); });
  afterEach(() => { vi.unstubAllGlobals(); resetEffects(); });

  it('lists each different note once however often a loop repeats', () => {
    const p = song('rec:harp', [note(60), note(64, 2)]);
    p.tracks[0].clips = [{ ...p.tracks[0].clips[0], lengthBeats: 32, looped: true, loopLength: 4 }];
    const notes = plannedNotes(p);
    expect(new Set(notes.map((n) => n.pitch))).toEqual(new Set([60, 64]));
    expect(notes.length).toBeLessThanOrEqual(6);
    expect(plannedNotes(song('synth-lead', [note(60)]))).toEqual([]);
  });

  it('decodes only the notes the song plays', async () => {
    const ctx = fakeContext();
    const store = new SoundStore(readBank);
    const p = song('rec:grand-piano', [note(60), note(67, 1)]);
    const seen: number[] = [];
    const zones = await prepareNotes(asCtx(ctx), store, p, plannedNotes(p), { onProgress: (d) => seen.push(d) });
    expect(zones).toHaveLength(2);
    expect(seen).toEqual([1, 2]);
    expect(await prepareNotes(asCtx(ctx), store, p, [])).toEqual([]);
    expect(recordedNames(p)).toEqual(['Grand Piano']);
  });

  it('brings the spare percussion when a kit needs it', async () => {
    const store = new SoundStore(readBank);
    const p = song('drums:kit-jazz', [note(36), note(39, 1)]);
    const zones = await prepareNotes(asCtx(fakeContext()), store, p, plannedNotes(p), { everyTake: true });
    expect(new Set(zones.map((z) => z.bank))).toEqual(new Set(['kit-jazz', 'kit-hands']));
  });

  it('fetches the library effects given to drum pads, trimmed to length', async () => {
    const e = { id: 'glass-1', name: 'Glass', group: 'foley', n: 44100, tags: '', peaks: '', rev: 'r1', bytes: 1, clip: 1, by: 'x' };
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (u: string) => { urls.push(u); return u.endsWith('.json') ? { ok: true, json: async () => ({ effects: [e] }) } : { ok: true, arrayBuffer: async () => new ArrayBuffer(8) }; });
    const p = song('drums:kit-rock', [note(36)], { drumPads: { 36: { sound: effectStockId('glass-1') } } } as never);
    expect(padEffects(p)).toEqual(['glass-1']);
    const ctx = fakeContext(48000);
    expect(effectNow('glass-1', 48000)).toBeNull();
    await preparePads(asCtx(ctx), p);
    expect(effectNow('glass-1', 48000)!.channels[0].length).toBe(48000);
    expect(urls).toContain('/sounds/effects/glass-1.mp3?v=r1');
    await expect(effectAudio(asCtx(ctx), 'gone')).rejects.toThrow(/not in the library/);
  });

  it('widens a one-channel background and closes its seam', () => {
    const ramp = Float32Array.from({ length: 1000 }, (_, i) => i / 1000);
    const { channels } = shapeEffect({ n: 44100, loop: 1 }, { channels: [ramp], sampleRate: 1000 }, 0);
    expect(channels).toHaveLength(2);
    expect(channels[0][999]).toBeCloseTo(channels[0][0], 5);
    expect(channels[1][0]).toBe(channels[0][500]);
  });
});

describe('keeping the open song loaded', () => {
  it('reports what is on its way, then what failed, and tries again when asked', async () => {
    let online = false;
    const store = new SoundStore(async (u) => { if (!online) throw new Error('offline'); return readBank(u); });
    const seen: string[] = [];
    const live = new LiveSounds(() => asCtx(fakeContext()), () => seen.push(JSON.stringify(live.status)), () => store);
    live.watch(song('rec:harp', [note(60)]));
    expect(live.status.loading).toEqual([inst('harp').name]);
    await live.settle();
    expect(live.status).toEqual({ loading: [], failed: [inst('harp').name] });
    online = true;
    live.watch(song('rec:harp', [note(60)]), true);
    await live.settle();
    expect(live.status).toEqual({ loading: [], failed: [] });
    expect(seen).toHaveLength(4);
    live.watch(createProject('empty'));
    expect(live.status).toEqual({ loading: [], failed: [] });
    await live.settle(1); // nothing on its way: returns straight away
  });
});

describe('putting parts in a song', () => {
  it('lines parts up and keeps drum patterns editable', () => {
    const { project, trackIds } = addParts(createProject('t'), [groovePart('house:drums')!, groovePart('house:bass')!], 8, 8);
    expect(trackIds).toHaveLength(2);
    for (const t of project.tracks) expect(t.clips[0]).toMatchObject({ startBeat: 8, lengthBeats: 32, looped: true });
    expect(Object.keys(project.drumPatterns || {})).toEqual([project.tracks[0].clips[0].patternId]);
    const { clip } = clipForPart(groovePart('house:bass')!, project, project.tracks[1], 0);
    expect(clip.lengthBeats).toBe(clip.loopLength);
  });

  it('writes the groove\'s swing into the notes, and into the pattern for drums', () => {
    const swung = grooveSet('boom-bap')!;
    expect(feelBeat(swung, 0.25)).toBeGreaterThan(0.25);
    expect(feelBeat(swung, 0.5)).toBe(0.5);
    expect(feelBeat({ shuffle: true } as never, 1.5)).toBeCloseTo(1 + 2 / 3);
    expect(drumPatternOf(groovePart('boom-bap:drums')!).swing).toBe(swung.swing);
  });

  it('an empty song takes the style\'s tempo; one with music keeps its own', () => {
    expect(tempoFor({ tracks: [] }, 120, grooveSet('trap'))).toBe(grooveSet('trap')!.bpm);
    expect(tempoFor(song('rec:harp', [note(60)]), 97, grooveSet('trap'))).toBe(97);
  });
});
