// The recording path, end to end without a real microphone: opening the
// input (and the errors a person sees), capture with latency compensation,
// cutting the count-in, and what a finished capture becomes (a clip, one
// take per loop pass, or a punch take with pre-roll).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/daw/worklets/load-capture-worklet', () => ({ ensureCaptureWorklet: async () => false }));

import { InputRecorder } from '@/lib/daw/input-recorder';
import { alignCapture, planRecording, recordingStartBeat } from '@/lib/daw/record-plan';
import { createProject } from '@/lib/daw/project';
import { SCRIPT_TAP_FRAMES } from '@/lib/daw/dsp/capture-blocks';
import type { TransportConfig } from '@/lib/daw/types';
import type { TempoPoint } from '@/lib/daw/tempo-map';

const SR = 48000;
const points: TempoPoint[] = [{ beat: 0, bpm: 120 }] as TempoPoint[]; // 0.5 s per beat
const ramp = (n: number, from = 0) => Float32Array.from({ length: n }, (_, i) => from + i);

// ── a fake browser audio stack ──
class FakeNode {
  channelCount = 1; channelCountMode = 'max';
  gain = { value: 1, setTargetAtTime() {} };
  fftSize = 2048;
  onaudioprocess: ((e: unknown) => void) | null = null;
  connect(n: FakeNode) { return n; }
  disconnect() {}
  getFloatTimeDomainData(buf: Float32Array) { buf.fill(0.5); }
}
function fakeCtx(over: Partial<{ baseLatency: number; outputLatency: number }> = {}) {
  const made: FakeNode[] = [];
  const mk = () => { const n = new FakeNode(); made.push(n); return n; };
  const ctx = {
    sampleRate: SR, currentTime: 10, state: 'running', baseLatency: over.baseLatency ?? 0.01, outputLatency: over.outputLatency ?? 0.02,
    destination: new FakeNode(),
    resume: async () => {},
    createMediaStreamSource: mk, createGain: mk, createChannelSplitter: mk, createAnalyser: mk, createScriptProcessor: mk,
  };
  return { ctx: ctx as unknown as AudioContext, made };
}
function fakeStream(settings: MediaTrackSettings = { channelCount: 1 }) {
  const listeners: Record<string, () => void> = {};
  const track = {
    readyState: 'live', label: 'USB Interface',
    getSettings: () => settings,
    addEventListener: (ev: string, cb: () => void) => { listeners[ev] = cb; },
    stop() { this.readyState = 'ended'; },
  };
  return { stream: { getAudioTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream, track, listeners };
}

let getUserMedia: ReturnType<typeof vi.fn>;
beforeEach(() => {
  getUserMedia = vi.fn();
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
});
afterEach(() => { vi.restoreAllMocks(); });

/** Feed one ScriptProcessor block that plays out at `playbackTime`. */
function feed(made: FakeNode[], playbackTime: number, start: number) {
  const tap = made.find((n) => n.onaudioprocess)!;
  const data = ramp(SCRIPT_TAP_FRAMES, start);
  tap.onaudioprocess!({ playbackTime, inputBuffer: { numberOfChannels: 1, getChannelData: () => data } });
}

describe('opening the input', () => {
  it('opens the mic, reports the device, and reads a level', async () => {
    const { ctx } = fakeCtx();
    getUserMedia.mockResolvedValue(fakeStream({ channelCount: 2, latency: 0.005 } as MediaTrackSettings).stream);
    const rec = new InputRecorder(ctx);
    const res = await rec.open({ channelMode: 'mono1' });
    expect(res).toMatchObject({ ok: true, deviceChannels: 2, label: 'USB Interface' });
    expect(rec.isOpen).toBe(true);
    expect(rec.captureMode).toBe('script'); // worklet unavailable here, so the fallback runs
    expect(rec.getLevel().peakDb).toBeCloseTo(-6.02, 1);
  });

  it('explains a blocked microphone', async () => {
    const { ctx } = fakeCtx();
    getUserMedia.mockRejectedValue(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    const res = await new InputRecorder(ctx).open();
    expect(res.ok).toBe(false);
    expect(res.error?.kind).toBe('permission-denied');
    expect(res.error?.steps.length).toBeGreaterThan(0);
  });

  it('retries with relaxed settings when the device can’t meet them', async () => {
    const { ctx } = fakeCtx();
    getUserMedia
      .mockRejectedValueOnce(Object.assign(new Error('over'), { name: 'OverconstrainedError' }))
      .mockResolvedValueOnce(fakeStream().stream);
    expect((await new InputRecorder(ctx).open()).ok).toBe(true);
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });

  it('refuses on an insecure page before asking for the mic', async () => {
    Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true });
    const { ctx } = fakeCtx();
    const res = await new InputRecorder(ctx).open();
    expect(res.error?.kind).toBe('insecure-context');
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('tells the studio when the device is unplugged', async () => {
    const { ctx } = fakeCtx();
    const s = fakeStream();
    getUserMedia.mockResolvedValue(s.stream);
    const rec = new InputRecorder(ctx);
    const lost = vi.fn();
    rec.onDeviceLost(lost);
    await rec.open();
    s.listeners.ended();
    expect(lost).toHaveBeenCalledTimes(1);
  });
});

describe('capture', () => {
  it('records only between start and stop, and takes the latency off the start time', async () => {
    const { ctx, made } = fakeCtx({ baseLatency: 0.01, outputLatency: 0.02 });
    getUserMedia.mockResolvedValue(fakeStream().stream);
    const rec = new InputRecorder(ctx);
    await rec.open();
    feed(made, 11, 0); // before start: dropped
    expect(rec.start()).toBe(true);
    const block = SCRIPT_TAP_FRAMES / SR;
    feed(made, 12, 100);
    feed(made, 12 + block, 100 + SCRIPT_TAP_FRAMES);
    const take = rec.stop()!;
    expect(take.channels[0].length).toBe(SCRIPT_TAP_FRAMES * 2);
    expect(take.channels[0][0]).toBe(100);
    // Block captured one buffer before it plays out, minus 30 ms of reported latency.
    expect(take.startTime).toBeCloseTo(12 - block - 0.03, 9);
    expect(rec.stop()).toBeNull();
  });

  it('uses a measured loopback offset over the reported latency', async () => {
    const { ctx, made } = fakeCtx();
    getUserMedia.mockResolvedValue(fakeStream().stream);
    const rec = new InputRecorder(ctx);
    await rec.open();
    rec.setMeasuredOffset(0.012);
    rec.start();
    feed(made, 12, 0);
    expect(rec.stop()!.startTime).toBeCloseTo(12 - SCRIPT_TAP_FRAMES / SR - 0.012, 9);
  });

  it('keeps what was captured before the device went away', async () => {
    const { ctx, made } = fakeCtx();
    const s = fakeStream();
    getUserMedia.mockResolvedValue(s.stream);
    const rec = new InputRecorder(ctx);
    await rec.open();
    rec.start();
    feed(made, 12, 0);
    s.listeners.ended();
    expect(rec.isRecording).toBe(true);
    expect(rec.stop()!.channels[0].length).toBe(SCRIPT_TAP_FRAMES);
  });
});

describe('lining the take up with the song', () => {
  it('cuts the count-in and the latency', () => {
    // Capture started at t=10; one bar of count-in at 120 bpm puts beat 8 at t=12.
    const channels = [ramp(SR * 5)];
    const r = alignCapture({ channels, sampleRate: SR, startTime: 10, beat0Time: 12, startBeat: 8, points });
    if ('error' in r) throw new Error('unexpected');
    expect(r.startBeat).toBe(8);
    expect(r.channels[0][0]).toBe(SR * 2);
    expect(r.channels[0].length).toBe(SR * 3);
  });

  it('starts the take later in the song when capture began late', () => {
    const r = alignCapture({ channels: [ramp(SR)], sampleRate: SR, startTime: 12.25, beat0Time: 12, startBeat: 8, points });
    if ('error' in r) throw new Error('unexpected');
    expect(r.startBeat).toBeCloseTo(8.5, 9);
    expect(r.channels[0][0]).toBe(0);
  });

  it('treats a stop during the count-in as no take', () => {
    expect(alignCapture({ channels: [ramp(SR * 2)], sampleRate: SR, startTime: 10, beat0Time: 12, startBeat: 0, points })).toEqual({ error: 'count-in' });
    expect(alignCapture({ channels: [ramp(SR * 2 + 100)], sampleRate: SR, startTime: 10, beat0Time: 12, startBeat: 0, points })).toEqual({ error: 'count-in' });
  });
});

describe('what a capture becomes', () => {
  const transport = (over: Partial<TransportConfig> = {}): TransportConfig => ({ ...createProject('t').transport, ...over });

  it('a plain take is one clip from the playhead', () => {
    const t = transport();
    expect(recordingStartBeat(6, t, 4)).toEqual({ startBeat: 6, noLoop: true });
    const plan = planRecording({ channels: [ramp(SR * 2)], sampleRate: SR, startBeat: 6, transport: t, points });
    expect(plan.pieces).toHaveLength(1);
    expect(plan.pieces[0]).toMatchObject({ startBeat: 6, asTake: false });
    expect(plan.pieces[0].lengthBeats).toBeCloseTo(4, 9);
  });

  it('loop recording makes one take per pass', () => {
    const t = transport({ loopEnabled: true, loopRecord: true, loopStart: 0, loopEnd: 4 });
    expect(recordingStartBeat(10, t, 4)).toEqual({ startBeat: 0, noLoop: false });
    // Three passes of 4 beats at 0.5 s per beat = 6 s.
    const plan = planRecording({ channels: [ramp(SR * 6)], sampleRate: SR, startBeat: 0, transport: t, points });
    expect(plan.pieces.map((p) => p.nameSuffix)).toEqual(['pass 1', 'pass 2', 'pass 3']);
    expect(plan.pieces.every((p) => p.asTake && p.startBeat === 0)).toBe(true);
    expect(plan.pieces[1].channels[0][0]).toBe(SR * 2);
  });

  it('punch starts a bar early and keeps only the punch range', () => {
    const t = transport({ punchEnabled: true, punchIn: 8, punchOut: 12, punchPreRollBars: 1 });
    expect(recordingStartBeat(0, t, 4)).toEqual({ startBeat: 4, noLoop: true });
    const plan = planRecording({ channels: [ramp(SR * 6)], sampleRate: SR, startBeat: 4, transport: t, points });
    expect(plan.pieces).toHaveLength(1);
    expect(plan.pieces[0]).toMatchObject({ startBeat: 8, asTake: true, nameSuffix: 'punch' });
    expect(plan.pieces[0].lengthBeats).toBeCloseTo(4, 6);
  });

  it('says what is wrong with a backwards punch range', () => {
    const t = transport({ punchEnabled: true, punchIn: 12, punchOut: 8 });
    expect(recordingStartBeat(0, t, 4).error).toMatch(/punch out after punch in/);
  });
});
