/**
 * A loop render is the loop's full length, silent bars included, so the file
 * loops cleanly and the loudness report is measured over the whole loop
 * (an 8-second loop no longer reads "needs 3 s of audio").
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createMidiClip, createProject, createTrack } from '@/lib/daw/project';
import type { DAWProject } from '@/lib/daw/types';
import { exportProject, trimTail } from '@/lib/daw/render';
import { SHORT_TERM_SECONDS } from '@/lib/daw/dsp/loudness';

vi.mock('@/lib/daw/playback-engine', async (orig) => ({
  ...(await orig<typeof import('@/lib/daw/playback-engine')>()),
  getStudioEngine: () => ({ ctx: { sampleRate: 48000 }, getBeat: () => 0, isPlaying: false, subscribe: () => () => {} }),
}));

// A fake offline context whose render has sound only in its first second,
// like a one-bar beat inside a four-bar loop.
function param(v = 0) {
  return { value: v, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {}, exponentialRampToValueAtTime() {}, cancelAndHoldAtTime() {} };
}
const PARAMS = new Set(['gain', 'pan', 'delayTime', 'frequency', 'Q', 'detune', 'threshold', 'ratio', 'attack', 'release', 'knee', 'playbackRate', 'offset']);
function fakeNode() {
  const store: Record<string | symbol, unknown> = { reduction: 0 };
  return new Proxy(store, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (prop === 'connect') return (t: unknown) => t;
      if (prop === 'disconnect' || prop === 'start' || prop === 'stop' || prop === 'addEventListener' || prop === 'removeEventListener') return () => {};
      if (typeof prop === 'string' && PARAMS.has(prop)) { target[prop] = param(prop === 'gain' ? 1 : 0); return target[prop]; }
      return undefined;
    },
    set(target, prop, value) { target[prop] = value; return true; },
  });
}
class FakeOffline {
  constructor(readonly channels: number, readonly length: number, readonly sampleRate: number) {}
  currentTime = 0;
  destination = fakeNode();
  createBuffer(ch: number, len: number, rate: number) {
    const data = Array.from({ length: ch }, () => new Float32Array(len));
    return { numberOfChannels: ch, length: len, sampleRate: rate, duration: len / rate, getChannelData: (i: number) => data[i], copyToChannel: (src: Float32Array, i: number) => data[i].set(src.subarray(0, len)) };
  }
  async startRendering() {
    const sound = Math.min(this.length, this.sampleRate);
    const data = Array.from({ length: this.channels }, () => {
      const d = new Float32Array(this.length);
      for (let i = 0; i < sound; i++) d[i] = 0.2 * Math.sin((2 * Math.PI * 220 * i) / this.sampleRate);
      return d;
    });
    return { numberOfChannels: this.channels, length: this.length, sampleRate: this.sampleRate, getChannelData: (i: number) => data[i] };
  }
}
const ctxProxy = (C: typeof FakeOffline) => new Proxy(C, {
  construct(target, args: [number, number, number]) {
    const inst = new target(...args);
    return new Proxy(inst, {
      get(t, prop) {
        if (prop in t) return (t as unknown as Record<string | symbol, unknown>)[prop];
        if (typeof prop === 'string' && prop.startsWith('create')) return () => fakeNode();
        return undefined;
      },
    });
  },
});

function oneBarBeat(): DAWProject {
  const p = createProject('Loop Test', 120);
  const base = createTrack('midi', 0, { name: '808 Bass' });
  const bass = { ...base, clips: [createMidiClip(base, 0, 4, [{ id: 'n1', pitch: 36, startBeat: 0, duration: 1, velocity: 100 }] as never)] };
  return { ...p, tracks: [bass], transport: { ...p.transport, loopStart: 0, loopEnd: 16 } };
}

describe('loop render length', () => {
  const saved = (globalThis as Record<string, unknown>).OfflineAudioContext;
  beforeEach(() => { (globalThis as Record<string, unknown>).OfflineAudioContext = ctxProxy(FakeOffline); });
  afterEach(() => { (globalThis as Record<string, unknown>).OfflineAudioContext = saved; });

  it('keeps all four bars of an 8-second loop and measures them', async () => {
    const r = await exportProject(oneBarBeat(), new Map(), { format: 'wav', bitDepth: 24, sampleRate: 44100, target: null, stems: false, range: { startBeat: 0, endBeat: 16 } });
    expect(r.mix.report.seconds).toBeGreaterThanOrEqual(8);
    expect(r.mix.report.seconds! >= SHORT_TERM_SECONDS).toBe(true);
    expect(Number.isFinite(r.mix.report.shortTermMaxLufs)).toBe(true);
    const secs = (r.mix.blob.size - 44) / (44100 * 2 * 3);
    expect(secs).toBeCloseTo(8, 1);
  });

  it('still trims a whole-song render to where the sound ends', async () => {
    const r = await exportProject(oneBarBeat(), new Map(), { format: 'wav', bitDepth: 24, sampleRate: 44100, target: null, stems: false });
    expect(r.mix.report.seconds).toBeLessThan(2);
  });
});

describe('trimTail', () => {
  const ch = () => { const d = new Float32Array(10000); d[100] = 0.5; return [d]; };

  it('drops trailing silence after the last sound', () => {
    expect(trimTail(ch())[0].length).toBe(100 + 2048);
  });

  it('never cuts below the kept span', () => {
    expect(trimTail(ch(), 8000)[0].length).toBe(8000);
    expect(trimTail(ch(), 50000)[0].length).toBe(10000);
  });

  it('hands a long song over a few seconds at a time, and every note still arrives', async () => {
    const stops: Array<{ at: number; go: () => void }> = [];
    const started: number[] = [];
    let resumed = 0;
    class Pausing extends FakeOffline {
      suspend(at: number) { return new Promise<void>((go) => { stops.push({ at, go }); }); }
      async resume() { resumed++; }
      createOscillator() { const n = fakeNode() as Record<string, unknown>; n.start = (t: number) => started.push(t); return n; }
      async startRendering() {
        for (const s of stops) { const before = started.filter((t) => t >= s.at + 1.01).length; expect(before).toBe(0); s.go(); await new Promise((r) => setTimeout(r, 0)); }
        return super.startRendering();
      }
    }
    (globalThis as Record<string, unknown>).OfflineAudioContext = ctxProxy(Pausing as unknown as typeof FakeOffline);
    const base = createTrack('instrument', 0, { instrumentId: 'lead-saw' });
    const notes = Array.from({ length: 64 }, (_, i) => ({ id: `n${i}`, pitch: 60, startBeat: i, lengthBeats: 0.5, velocity: 100, channel: 0 }));
    const p = { ...createProject('Long', 120), tracks: [{ ...base, clips: [createMidiClip(base, 0, 64, notes)] }] };
    await exportProject(p as DAWProject, new Map(), { format: 'wav', bitDepth: 24, sampleRate: 44100, target: null, stems: false, range: { startBeat: 0, endBeat: 64 } });
    expect(stops.map((s) => s.at)).toEqual(stops.map((_, i) => (i + 1) * 4));
    expect(resumed).toBe(stops.length);
    expect(new Set(started.map((t) => Math.round(t * 10))).size).toBe(64);
  });
});
