// 808 controls: kit-wide tune, length and drive on drum tracks, per-pad tune
// and length on the built-in voices, and tune, pitch envelope and drive on
// synths such as 808 Bass. Voices run against a recording fake AudioContext.
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { createProject, createTrack } from '@/lib/daw/project';
import { resolveTrackPreset } from '@/lib/daw/presets';
import { playDrum, playSynthNote } from '@/lib/daw/dsp/instruments';
import { driveCurve, synthPitchEnv, synthTune } from '@/lib/daw/dsp/shape';
import { kitShape, padDecay, playPadSample, setKit, voiceShape } from '@/lib/daw/drum-pads';
import { DevicePanel } from '@/components/studio/daw/DevicePanel';
import type { DAWTrack } from '@/lib/daw/types';

vi.mock('@/lib/daw/playback-engine', () => ({
  getStudioEngine: () => ({ getBeat: () => 0, subscribe: () => () => {}, deviceReductionDb: () => 0, transportState: 'stopped', launchedClips: {} }),
}));

type Ev = [string, number, number?];
class Param {
  value = 0;
  events: Ev[] = [];
  setValueAtTime(v: number, t: number) { this.events.push(['set', v, t]); this.value = v; return this; }
  linearRampToValueAtTime(v: number, t: number) { this.events.push(['lin', v, t]); return this; }
  exponentialRampToValueAtTime(v: number, t: number) { this.events.push(['exp', v, t]); return this; }
  setTargetAtTime(v: number, t: number) { this.events.push(['target', v, t]); return this; }
  cancelScheduledValues() { return this; }
}
class Node {
  kind: string;
  out: Node[] = [];
  gain = new Param(); frequency = new Param(); detune = new Param(); Q = new Param(); playbackRate = new Param(); pan = new Param();
  type = ''; curve: Float32Array | null = null; oversample = 'none'; buffer: unknown = null; loop = false;
  stops: number[] = [];
  constructor(kind: string) { this.kind = kind; }
  connect(n: Node) { this.out.push(n); return n; }
  start() {}
  stop(t: number) { this.stops.push(t); }
}
function fakeCtx() {
  const nodes: Node[] = [];
  const mk = (k: string) => { const n = new Node(k); nodes.push(n); return n; };
  const ctx = {
    sampleRate: 48000, currentTime: 0,
    createGain: () => mk('gain'), createOscillator: () => mk('osc'), createBiquadFilter: () => mk('filter'),
    createBufferSource: () => mk('src'), createWaveShaper: () => mk('shaper'), createStereoPanner: () => mk('pan'),
    createBuffer: (_c: number, len: number, sr: number) => ({ length: len, sampleRate: sr, duration: len / sr, getChannelData: () => new Float32Array(len) }),
  };
  return { ctx: ctx as unknown as BaseAudioContext, nodes };
}
const dest = () => new Node('dest') as unknown as AudioNode;
const firstFreq = (n: Node) => n.frequency.events[0]?.[1] ?? n.frequency.value;

describe('drum voices', () => {
  it('tunes and lengthens the 808 kick', () => {
    const plain = fakeCtx();
    playDrum(plain.ctx, dest(), 'drums:808', 36, 127, 0);
    const shaped = fakeCtx();
    playDrum(shaped.ctx, dest(), 'drums:808', 36, 127, 0, { tune: 12, decay: 2 });
    const [o0] = plain.nodes.filter((n) => n.kind === 'osc');
    const [o1] = shaped.nodes.filter((n) => n.kind === 'osc');
    expect(firstFreq(o1)).toBeCloseTo(firstFreq(o0) * 2, 5);
    expect(o1.stops[0]).toBeCloseTo(0.6 * 2 + 0.05, 5);
    expect(o0.stops[0]).toBeCloseTo(0.6 + 0.05, 5);
  });

  it('adds a drive stage only when drive is on', () => {
    const a = fakeCtx();
    playDrum(a.ctx, dest(), 'drums:808', 38, 100, 0);
    expect(a.nodes.some((n) => n.kind === 'shaper')).toBe(false);
    const b = fakeCtx();
    playDrum(b.ctx, dest(), 'drums:808', 38, 100, 0, { drive: 0.5 });
    const ws = b.nodes.find((n) => n.kind === 'shaper')!;
    expect(ws.curve).toBe(driveCurve(0.5));
  });

  it('combines kit and pad settings, with every value kept in range', () => {
    const t = { kit: { tune: -3, decay: 2, drive: 0.4 } } as Pick<DAWTrack, 'kit'>;
    expect(voiceShape(t, { tune: 5, decay: 0.5 })).toEqual({ tune: 2, decay: 1, drive: 0.4 });
    expect(kitShape({ kit: { tune: 99, decay: 50, drive: 7 } })).toEqual({ tune: 24, decay: 4, drive: 1 });
    expect(kitShape({})).toEqual({ tune: 0, decay: 1, drive: 0 });
    expect(padDecay({ decay: 0.01 })).toBe(0.25);
    expect(padDecay(undefined)).toBe(1);
  });

  it('keeps saved songs small: default kit settings are dropped', () => {
    expect(setKit(undefined, { tune: 0 })).toBeUndefined();
    expect(setKit({ tune: 2 }, { decay: 1 })).toEqual({ tune: 2 });
    expect(setKit({ tune: 2, drive: 0.3 }, { tune: 0 })).toEqual({ drive: 0.3 });
  });

  it('shortens a stock sound with a fade when its length is under 1', () => {
    const { ctx, nodes } = fakeCtx();
    const buf = ctx.createBuffer(1, 48000, 48000) as unknown as AudioBuffer; // 1 s
    playPadSample(ctx, dest(), buf, { decay: 0.5 }, 127, 2);
    const src = nodes.find((n) => n.kind === 'src')!;
    expect(src.stops[0]).toBeCloseTo(2.51, 5);
    const env = nodes.filter((n) => n.kind === 'gain').find((g) => g.gain.events.some((e) => e[0] === 'lin' && e[1] === 0))!;
    expect(env.gain.events.at(-1)).toEqual(['lin', 0, 2.5]);
  });
});

describe('synth tune, pitch envelope and drive', () => {
  const bass = resolveTrackPreset('bass-808');

  it('tunes the note', () => {
    const { ctx, nodes } = fakeCtx();
    playSynthNote(ctx, dest(), { ...bass, portamento: 0, tune: -12 }, 69, 100, 0, 0.5);
    const osc = nodes.find((n) => n.kind === 'osc')!;
    expect(osc.frequency.value).toBeCloseTo(220 * 2 ** (bass.oscillators[0].octave || 0), 5);
  });

  it('falls from above into the note with a pitch envelope', () => {
    const { ctx, nodes } = fakeCtx();
    playSynthNote(ctx, dest(), { ...bass, portamento: 0, pitchEnv: { amount: 12, time: 0.08 } }, 69, 100, 1, 0.5);
    const osc = nodes.find((n) => n.kind === 'osc')!;
    const target = 440 * 2 ** (bass.oscillators[0].octave || 0);
    expect(osc.frequency.events[0]).toEqual(['set', target * 2, 1]);
    expect(osc.frequency.events[1][0]).toBe('exp');
    expect(osc.frequency.events[1][1]).toBeCloseTo(target, 5);
    expect(osc.frequency.events[1][2]).toBeCloseTo(1.08, 5);
  });

  it('lets glide win over the pitch envelope on a slide', () => {
    const { ctx, nodes } = fakeCtx();
    playSynthNote(ctx, dest(), { ...bass, portamento: 0.1, pitchEnv: { amount: 12, time: 0.08 } }, 69, 100, 0, 0.5, 220);
    const osc = nodes.find((n) => n.kind === 'osc')!;
    expect(osc.frequency.events[0][1]).toBeCloseTo(220 * 2 ** (bass.oscillators[0].octave || 0), 5);
  });

  it('puts drive after the filter', () => {
    const { ctx, nodes } = fakeCtx();
    playSynthNote(ctx, dest(), { ...bass, drive: 0.6 }, 40, 100, 0, 0.5);
    const filter = nodes.find((n) => n.kind === 'filter')!;
    expect(filter.out[0].kind).toBe('shaper');
  });

  it('clamps hand-edited values', () => {
    expect(synthTune({ tune: 80 })).toBe(24);
    expect(synthPitchEnv({ pitchEnv: { amount: -500, time: 9 } })).toEqual({ amount: -48, time: 1 });
    expect(synthPitchEnv({})).toEqual({ amount: 0, time: 0.05 });
  });
});

describe('device panel', () => {
  it('shows kit controls on an 808 Kit and saves them on the track', () => {
    const p = createProject('k');
    const kit = createTrack('drums', 0, { instrumentId: 'drums:808' });
    const onTrack = vi.fn();
    render(<DevicePanel project={{ ...p, tracks: [kit] }} track={kit} onTrack={onTrack} onEffects={() => {}} onPreset={() => {}} />);
    expect(screen.getByTestId('studio-kit-controls')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Kit tune'), { target: { value: '-5' } });
    expect(onTrack).toHaveBeenLastCalledWith({ kit: { tune: -5 } }, expect.stringContaining('kit-tune'));
    fireEvent.change(screen.getByLabelText('Kit drive'), { target: { value: '0.35' } });
    expect(onTrack).toHaveBeenLastCalledWith({ kit: { drive: 0.35 } }, expect.stringContaining('kit-drive'));
    fireEvent.change(screen.getByLabelText('Kit length'), { target: { value: '1' } });
    expect(onTrack).toHaveBeenLastCalledWith({ kit: { decay: 2 } }, expect.stringContaining('kit-decay'));
  });

  it('shows the kit settings and can reset them', () => {
    const p = createProject('k');
    const kit = { ...createTrack('drums', 0), kit: { tune: 3, decay: 1.5, drive: 0.2 } };
    const onTrack = vi.fn();
    render(<DevicePanel project={{ ...p, tracks: [kit] }} track={kit} onTrack={onTrack} onEffects={() => {}} onPreset={() => {}} />);
    expect(screen.getByTestId('studio-kit-tune').textContent).toBe('+3 st');
    expect(screen.getByTestId('studio-kit-length').textContent).toBe('1.50×');
    expect(screen.getByTestId('studio-kit-drive').textContent).toBe('20%');
    fireEvent.click(screen.getByTestId('studio-kit-reset'));
    expect(onTrack).toHaveBeenLastCalledWith({ kit: undefined });
  });

  it('gives 808 Bass tune, pitch envelope and drive', () => {
    const p = createProject('b');
    const t = createTrack('instrument', 0, { instrumentId: 'bass-808' });
    const onPreset = vi.fn();
    render(<DevicePanel project={{ ...p, tracks: [t] }} track={t} onTrack={() => {}} onEffects={() => {}} onPreset={onPreset} />);
    expect((screen.getByLabelText('Env time') as HTMLInputElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Tune'), { target: { value: '-2' } });
    expect(onPreset.mock.calls.at(-1)![0].tune).toBe(-2);
    fireEvent.change(screen.getByLabelText('Pitch env'), { target: { value: '24' } });
    expect(onPreset.mock.calls.at(-1)![0].pitchEnv).toEqual({ amount: 24, time: 0.05 });
    fireEvent.change(screen.getByLabelText('Drive'), { target: { value: '0.5' } });
    expect(onPreset.mock.calls.at(-1)![0].drive).toBe(0.5);
    expect(screen.getByTestId('studio-synth-drive').textContent).toBe('0%');
  });
});
