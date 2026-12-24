/** Hearing a sound before it goes in the song. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { PreviewPlayer, previewKey, previewProject } from '@/lib/daw/sounds/preview';
import { createMidiClip, createProject, createTrack } from '@/lib/daw/project';
import type { DAWProject } from '@/lib/daw/types';
import type { StudioEngine } from '@/lib/daw/playback-engine';
import { STOCK_SOUNDS } from '@/lib/daw/stock-sounds';
import { resetEffects } from '@/lib/daw/sounds/effects';
import { fakeContext } from './fake-audio';

function engine(ctx = fakeContext(8000), song: DAWProject | null = null) {
  const e = {
    ctx, song, transportState: 'stopped', beat: 0, soundStatus: { loading: [], failed: [] as string[] },
    resume: vi.fn(async () => {}), ready: vi.fn(async () => {}), play: vi.fn(async () => 0), stop: vi.fn(), setProject: vi.fn(), setAudio: vi.fn(), dispose: vi.fn(),
    getBeat: () => e.beat, timeAtBeat: (b: number) => ctx.currentTime + (b - e.beat) * 0.5, masterRmsDb: () => -12,
  };
  return e;
}
type Fake = ReturnType<typeof engine>;
function player(song: DAWProject | null = null) {
  const main = engine(undefined, song);
  const own = engine();
  const p = new PreviewPlayer(() => main as unknown as StudioEngine, () => own as unknown as StudioEngine);
  return { p, main, own };
}
const withMusic = () => { const s = createProject('s', 90); const t = createTrack('instrument', 0, { instrumentId: 'rec:harp' }); return { ...s, tracks: [{ ...t, clips: [createMidiClip(t, 0, 4, [])] }] }; };
const projectOf = (e: Fake) => e.setProject.mock.calls.at(-1)![0 as never] as unknown as DAWProject;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); resetEffects(); });

describe('what a preview plays', () => {
  it('a part loops in the song\'s key; a set plays every part together', () => {
    const song = { ...createProject('s', 90), key: 'F', scale: 'minor' as const };
    const part = previewProject({ kind: 'part', id: 'trap:bass' }, song as DAWProject, 140);
    expect(part).toMatchObject({ loop: true, project: { bpm: 140, key: 'F' } });
    expect(part.project.transport).toMatchObject({ loopEnabled: true, loopEnd: part.beats });
    const set = previewProject({ kind: 'set', id: 'house' }, song as DAWProject, 124);
    expect(set.project.tracks.length).toBeGreaterThanOrEqual(4);
  });

  it('an instrument plays a phrase that suits it: chords for pads, low notes for basses, a beat for kits', () => {
    const song = createProject('s', 120);
    const notes = (id: string) => previewProject({ kind: 'instrument', id }, song, 120).project.tracks[0].clips[0].midiNotes!;
    expect(new Set(notes('drums:kit-rock').map((n) => n.pitch)).has(36)).toBe(true);
    expect(notes('drums:kit-hands').length).toBeGreaterThan(8);
    expect(notes('drums:kit-cinematic').length).toBeGreaterThan(5);
    expect(Math.max(...notes('rec:upright-bass').map((n) => n.pitch))).toBeLessThan(62);
    expect(notes('rec:grand-piano').length).toBe(8);
    expect(notes('pad-warm').every((n) => n.startBeat === 0)).toBe(true);
  });
});

describe('PreviewPlayer', () => {
  it('plays a phrase on its own engine, then stops by itself', async () => {
    const { p, main, own } = player();
    const seen = vi.fn();
    const off = p.subscribe(seen);
    const going = p.play({ kind: 'instrument', id: 'rec:harp' });
    expect(p.snapshot()).toEqual({ key: 'instrument:rec:harp', loading: true });
    expect(p.beat()).toBe(0);
    expect(p.levelDb()).toBe(-Infinity);
    await going;
    expect(p.snapshot()!.loading).toBe(false);
    expect(main.play).not.toHaveBeenCalled();
    expect(own.play).toHaveBeenCalledWith(0, { at: undefined });
    own.beat = 2;
    expect(p.beat()).toBe(2);
    expect(p.levelDb()).toBe(-12);
    vi.advanceTimersByTime(20_000);
    expect(p.snapshot()).toBeNull();
    expect(seen).toHaveBeenCalledTimes(3);
    off();
    p.dispose();
    expect(own.dispose).toHaveBeenCalled();
  });

  it('a part comes in on the next bar of a song that is playing, at its tempo', async () => {
    const { p, main, own } = player(withMusic());
    main.transportState = 'playing';
    main.beat = 5;
    await p.play({ kind: 'part', id: 'trap:drums' });
    expect(own.play).toHaveBeenCalledWith(0, { at: 1.5 }); // bar 3 is 3 beats away
    expect(projectOf(own).bpm).toBe(90);
    vi.advanceTimersByTime(60_000);
    expect(p.snapshot()).not.toBeNull(); // a groove keeps going until you stop it
    p.stop();
    expect(own.stop).toHaveBeenCalled();
  });

  it('starting another sound replaces the first, even while it is loading', async () => {
    const { p, own } = player();
    let arrive = () => {};
    own.ready.mockImplementationOnce(() => new Promise<void>((r) => { arrive = r; }));
    const first = p.play({ kind: 'instrument', id: 'rec:harp' });
    await vi.waitFor(() => expect(own.ready).toHaveBeenCalled());
    await p.play({ kind: 'instrument', id: 'rec:flute' });
    arrive();
    await first;
    expect(own.play).toHaveBeenCalledTimes(1);
    expect(p.snapshot()!.key).toBe('instrument:rec:flute');
  });

  it('plays a hit through the sound card and clears when it ends', async () => {
    const { p, main } = player();
    await p.play({ kind: 'stock', id: STOCK_SOUNDS[0].id });
    const [src] = main.ctx.played;
    expect(src.buffer.length).toBeGreaterThan(100);
    expect(p.snapshot()).toEqual({ key: previewKey({ kind: 'stock', id: STOCK_SOUNDS[0].id }), loading: false });
    src.onended();
    expect(p.snapshot()).toBeNull();
  });

  it('says why when a sound does not arrive', async () => {
    const { p, own } = player();
    own.soundStatus.failed = ['Harp'];
    await p.play({ kind: 'instrument', id: 'rec:harp' });
    expect(p.snapshot()!.error).toMatch(/Harp didn't load/);
    await p.play({ kind: 'stock', id: 'no-such-hit' });
    expect(p.snapshot()!.error).toBe('That sound could not be made.');
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 404 }));
    await p.play({ kind: 'effect', id: 'x' });
    expect(p.snapshot()!.error).toMatch(/404/);
    await p.play({ kind: 'session', id: 'demo' });
    expect(p.snapshot()!.error).toMatch(/could not be opened/);
  });

  it('plays a whole session from where it gets going, and stops at its end', async () => {
    const { p, own } = player();
    const project = { ...withMusic(), bpm: 120 };
    const pcm = { channels: [new Float32Array(4)], sampleRate: 8000 };
    await p.play({ kind: 'session', id: 'demo' }, async () => ({ project, audio: new Map([['a', pcm]]), fromBeat: 2 }));
    expect(own.setAudio).toHaveBeenCalledWith('a', pcm);
    expect(own.play).toHaveBeenCalledWith(2);
    expect(projectOf(own).transport.loopEnabled).toBe(false);
    vi.advanceTimersByTime(1100);
    expect(p.snapshot()).not.toBeNull();
    vi.advanceTimersByTime(1200);
    expect(p.snapshot()).toBeNull();
  });
});
