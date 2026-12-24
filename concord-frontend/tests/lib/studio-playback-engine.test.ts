/** The engine that plays the song: what starts, when, through which channel, and what stops it. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { StudioEngine } from '@/lib/daw/playback-engine';
import { SoundStore, setSoundStore, soundStore } from '@/lib/daw/sounds/bank';
import { addTrackDevice } from './daw/device-helper';
import { createAudioClip, createBus, createMidiClip, createProject, createTrack, note } from '@/lib/daw/project';
import type { DAWProject, DAWTrack } from '@/lib/daw/types';
import { fakeContext, reaches, readBank, type FakeContext } from './fake-audio';

let ctx: FakeContext;
let engine: StudioEngine;
const real = soundStore();
const tone = (seconds: number, rate = 48000) => ({ channels: [new Float32Array(seconds * rate).fill(0.2)], sampleRate: rate });
const clipOn = (t: DAWTrack, over = {}) => ({ ...t, clips: [{ ...createAudioClip(t, 0, 8, 'take', 'Take'), ...over }] });

function song(): DAWProject {
  const vox = clipOn(createTrack('audio', 0, { name: 'Vocal' }));
  const keys = createTrack('instrument', 1, { name: 'Keys', instrumentId: 'warm-pad' });
  const drums = createTrack('drums', 2, { name: 'Drums', instrumentId: 'drums:808' });
  return {
    ...createProject('Song', 120),
    tracks: [
      vox,
      { ...keys, clips: [createMidiClip(keys, 0, 4, [note(60, 0, 1), note(64, 1, 1)])] },
      { ...drums, clips: [createMidiClip(drums, 0, 4, [note(36, 0, 0.25), note(42, 0.5, 0.25)])] },
    ],
  };
}
/** Move the clock on, letting the scheduler run as it goes. */
const run = async (seconds: number) => { for (let i = 0; i < seconds * 40; i++) { ctx.currentTime += 0.025; await vi.advanceTimersByTimeAsync(25); } };
const chan = (id: string) => engine.graph.channels.get(id)!;
const recordings = () => ctx.played.filter((n) => n.buffer?.duration === 8 || n.buffer?.duration === 4);

beforeEach(() => {
  vi.useFakeTimers();
  setSoundStore(new SoundStore(readBank));
  ctx = fakeContext();
  engine = new StudioEngine(ctx as unknown as AudioContext);
});
afterEach(() => { engine.dispose(); setSoundStore(real); vi.useRealTimers(); });

describe('playing', () => {
  it('starts recordings in time, through their own channel to the speakers', async () => {
    const p = song();
    engine.setProject(p);
    engine.setAudio('take', tone(8));
    expect(engine.hasAudio('take')).toBe(true);
    const at = await engine.play(0);
    expect(engine.isPlaying).toBe(true);
    await run(0.3);
    const [src] = recordings();
    expect(src.at).toBeCloseTo(at, 6);
    expect(src.offset).toBe(0);
    expect(src.dur).toBeCloseTo(4, 6);
    expect(reaches(src, chan(p.tracks[0].id).input)).toBe(true);
    expect(reaches(src, chan(p.tracks[1].id).input)).toBe(false);
    expect(reaches(src, ctx.destination)).toBe(true);
    expect(engine.getBeat()).toBeGreaterThan(0.2);
    engine.stop();
    expect(src.stopAt).toBeDefined();
    expect(engine.stoppedAtBeat).toBeGreaterThan(0.2);
    expect(engine.transportState).toBe('stopped');
  });

  it('starts part-way into a recording when played from the middle', async () => {
    engine.setProject(song());
    engine.setAudio('take', tone(8));
    await engine.play(2);
    await run(0.1);
    expect(recordings()[0].offset).toBeCloseTo(1, 6);
  });

  it('counts in before the song, and clicks only when asked', async () => {
    engine.setProject({ ...createProject('Empty', 120), tracks: [] });
    const heard: string[] = [];
    engine.subscribe(() => heard.push(engine.transportState));
    const at = await engine.play(0, { countInBars: 1 });
    expect(engine.transportState).toBe('counting-in');
    expect(at).toBeCloseTo(2.06, 2);
    const clicks = () => ctx.nodes.filter((n) => n.kind === 'osc').length;
    await run(1);
    expect(clicks()).toBeGreaterThanOrEqual(2);
    engine.stop();
    const before = clicks();
    engine.setMetronome(false);
    await engine.play(0);
    await run(1);
    expect(clicks()).toBe(before);
    expect(heard).toContain('counting-in');
  });

  it('loops, and jumps when asked to', async () => {
    const p = song();
    engine.setProject({ ...p, transport: { ...p.transport, loopEnabled: true, loopStart: 0, loopEnd: 1 } });
    engine.setAudio('take', tone(8));
    await engine.play(0);
    await run(1.2);
    expect(recordings().length).toBeGreaterThanOrEqual(2);
    expect(engine.getBeat()).toBeLessThan(1.01);
    engine.stop();
    engine.seek(3);
    expect(engine.getBeat()).toBe(3);
    engine.seek(-2);
    expect(engine.getBeat()).toBe(0);
  });

  it('stays stopped when Stop comes while a sound is still loading', async () => {
    let arrive = () => {};
    setSoundStore(new SoundStore((url) => new Promise((ok) => { arrive = () => void readBank(url).then(ok); })));
    const t = createTrack('instrument', 0, { instrumentId: 'rec:xylophone' });
    engine.setProject({ ...createProject('S', 120), tracks: [{ ...t, clips: [createMidiClip(t, 0, 4, [note(72, 0, 1)])] }] });
    expect(engine.soundStatus.loading).toEqual(['Xylophone']);
    const waiting = engine.play(0);
    await vi.advanceTimersByTimeAsync(10);
    engine.stop();
    arrive();
    await vi.advanceTimersByTimeAsync(7000);
    await waiting;
    expect(engine.isPlaying).toBe(false);
  });

  it('plays session clips on the next bar, and one scene at a time', async () => {
    const p = song();
    engine.setProject(p);
    engine.setAudio('take', tone(8));
    const [vox, keys] = p.tracks;
    await engine.launchClip(vox.id, vox.clips[0].id);
    expect(engine.launchedClips[vox.id]).toEqual({ clipId: vox.clips[0].id, launchBeat: 0 });
    await run(0.5);
    await engine.launchClip(keys.id, keys.clips[0].id);
    expect(engine.launchedClips[keys.id]?.launchBeat).toBe(4);
    engine.stopTrackClip(vox.id);
    expect(Object.keys(engine.launchedClips)).toEqual([keys.id]);
    await engine.launchScene({ [vox.id]: vox.clips[0].id });
    expect(Object.keys(engine.launchedClips)).toEqual([vox.id]);
    engine.setMode('arrange');
    expect([engine.isPlaying, engine.launchedClips]).toEqual([false, {}]);
    await engine.launchScene({ [keys.id]: keys.clips[0].id });
    expect(engine.isPlaying).toBe(true);
  });

  it('previews one note on its own track', () => {
    const p = song();
    engine.setProject(p);
    const before = ctx.nodes.length;
    engine.previewNote('nobody', 60);
    expect(ctx.nodes.length).toBe(before);
    engine.previewNote(p.tracks[1].id, 60);
    const osc = ctx.nodes.slice(before).find((n) => n.kind === 'osc');
    expect(reaches(osc, chan(p.tracks[1].id).input)).toBe(true);
  });
});

describe('changed clips', () => {
  it('plays a re-timed clip from a new version, and forgets versions nobody uses', async () => {
    const p = song();
    const with_ = (over: object) => ({ ...p, tracks: [clipOn(p.tracks[0], over)] });
    engine.setAudio('take', tone(8));
    engine.setProject(with_({ timeStretch: 1.25 }));
    const versions = () => [...engine.audioMap().keys()].filter((id) => id !== 'take');
    const [first] = versions();
    expect(versions()).toHaveLength(1);
    expect(engine.audioMap().get(first)!.channels[0]).toHaveLength(8 * 1.25 * 48000);
    engine.setProject(with_({ timeStretch: 1.5 }));
    expect(versions()).toHaveLength(1);
    expect(versions()[0]).not.toBe(first);
    expect(engine.graph.hasBuffer(first)).toBe(false);
    engine.setProject(with_({}));
    expect(versions()).toEqual([]);
    expect(engine.hasAudio('take')).toBe(true);
  });
});

describe('the mixer', () => {
  it('follows mute, solo, volume, pan and trim', () => {
    const p = song();
    const [vox, keys, drums] = p.tracks;
    const set = (over: Partial<DAWTrack>) => engine.setProject({ ...p, tracks: [{ ...vox, ...over }, keys, drums] });
    set({ volume: -6, pan: -0.5, trimDb: 6, phaseInvert: true });
    const c = chan(vox.id);
    expect(c.fader.gain.value).toBeCloseTo(0.501, 3);
    expect(c.pan.pan.value).toBe(-0.5);
    expect(c.input.gain.value).toBeCloseTo(-1.995, 3);
    set({ mute: true });
    expect(c.mute.gain.value).toBe(0);
    set({ solo: true });
    expect([c.mute.gain.value, chan(keys.id).mute.gain.value]).toEqual([1, 0]);
    set({ volume: -Infinity });
    expect(c.fader.gain.value).toBe(0);
    engine.setProject({ ...p, tracks: [keys] });
    expect(engine.graph.channels.has(vox.id)).toBe(false);
  });

  it('sends to a return, through a group, and lets a VCA ride several faders', () => {
    const p = song();
    const [vox, keys, drums] = p.tracks;
    const verb = createBus(3, 'Reverb');
    const group = createBus(4, 'Group');
    const vca = { ...createBus(5, 'VCA'), vca: true, volume: -6 };
    engine.setProject({ ...p, tracks: [{ ...vox, sendLevels: { [verb.id]: -12 }, sendPre: { [verb.id]: true } }, { ...keys, outputTarget: group.id }, { ...drums, vcaId: vca.id }, verb, group, vca] });
    expect(chan(vox.id).sends[0].gain.gain.value).toBeCloseTo(0.251, 3);
    expect(reaches(chan(vox.id).duck, chan(verb.id).input)).toBe(true);
    expect(reaches(chan(keys.id).mute, chan(group.id).input)).toBe(true);
    expect(chan(drums.id).vca.gain.value).toBeCloseTo(0.501, 3);
  });

  it('plays volume, pan, send and device lanes, then puts every knob back', async () => {
    const p = song();
    const verb = createBus(3, 'Reverb');
    const { chain, path, rest, read } = addTrackDevice(() => chan(p.tracks[0].id));
    const lane = (parameterPath: string, a: number, b: number) => ({ id: parameterPath, name: parameterPath, parameterPath, visible: true, points: [{ id: 'a', beat: 0, value: a, curve: 'linear' as const }, { id: 'b', beat: 4, value: b, curve: 'linear' as const }] });
    const vox = { ...p.tracks[0], volume: 0, effectChain: chain, sendLevels: { [verb.id]: 0 }, automationLanes: [lane('volume', 0, -60), lane('pan', -1, 1), lane(`send:${verb.id}`, -20, 0), lane(path, 200, 8000)] } as DAWTrack;
    engine.setProject({ ...p, tracks: [vox, verb] });
    const c = chan(vox.id);
    const moves = (x: AudioParam) => (x as unknown as { calls: unknown[] }).calls.length;
    await engine.play(0);
    await run(1);
    expect(moves(c.fader.gain)).toBeGreaterThan(4);
    expect(moves(c.pan.pan)).toBeGreaterThan(4);
    expect(moves(c.sends[0].gain.gain)).toBeGreaterThan(4);
    expect(read()).not.toBe(rest);
    engine.stop();
    expect([c.fader.gain.value, c.pan.pan.value, c.sends[0].gain.gain.value]).toEqual([1, 0, 1]);
    expect(read()).toBe(rest);
  });

  it('ducks one track under another\'s kick', async () => {
    const p = song();
    const [vox, , drums] = p.tracks;
    engine.setProject({ ...p, tracks: [{ ...vox, duck: { sourceTrackId: drums.id, pitches: [36], depthDb: 12, releaseMs: 150 } } as DAWTrack, drums] });
    await engine.play(0);
    await run(0.6);
    const calls = (chan(vox.id).duck.gain as unknown as { calls: Array<[string, number, number]> }).calls;
    expect(calls.map((c) => c[1])).toEqual([expect.closeTo(0.251, 3), 1]);
  });

  it('hears the microphone on its track until told otherwise', () => {
    const p = song();
    engine.setProject(p);
    const mic = ctx.createGain();
    expect(engine.graph.setMonitorSource(mic as unknown as AudioNode, p.tracks[0].id)).toBe(true);
    expect(reaches(mic, chan(p.tracks[0].id).input)).toBe(true);
    expect(engine.graph.setMonitorSource(mic as unknown as AudioNode, 'nobody')).toBe(false);
    expect(reaches(mic, ctx.destination)).toBe(false);
  });

  it('reads levels off the meters', () => {
    const p = song();
    engine.setProject(p);
    expect([engine.trackPeakDb('nobody'), engine.masterPeakDb(), engine.masterRmsDb()]).toEqual([-120, -120, -120]);
    ctx.nodes.filter((n) => n.kind === 'analyser').forEach((n) => { n.level = 0.5; });
    expect(engine.masterPeakDb()).toBeCloseTo(-6.02, 2);
    expect(engine.masterRmsDb()).toBeCloseTo(-6.02, 2);
    const m = engine.trackMeter(p.tracks[0].id);
    expect([m.peak, m.rms]).toEqual([expect.closeTo(-6.02, 2), expect.closeTo(-6.02, 2)]);
    expect(engine.masterSpectrum()).toMatchObject({ sampleRate: 48000, fftSize: 8192 });
    expect(engine.masterStereo()!.left[0]).toBe(0.5);
    expect(engine.masterLoudness().integratedLufs).toBe(-Infinity);
    expect(engine.deviceReductionDb(p.tracks[0].id, 'none')).toBe(0);
  });

  it('switches between the mix and a reference', async () => {
    engine.setProject(song());
    const ref = engine.referenceControl;
    await expect(ref.load('big.wav', { byteLength: 300 * 1024 * 1024 } as ArrayBuffer)).rejects.toThrow(/too large/);
    await ref.load('ref.wav', new ArrayBuffer(8));
    expect(ref.info()?.name).toBe('ref.wav');
    ref.setActive(true);
    ref.setMatch(true);
    ref.setOffset(1.5);
    expect([ref.isActive(), ref.isMatch(), ref.offset()]).toEqual([true, true, 1.5]);
    await engine.play(0);
    await run(0.4);
    ref.clear();
    expect(ref.info()).toBeNull();
  });
});
