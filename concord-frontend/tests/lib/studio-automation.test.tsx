import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { useState } from 'react';
import { createBus, createProject, createTrack, effect } from '@/lib/daw/project';
import type { DAWProject, DAWTrack } from '@/lib/daw/types';
import {
  automationTargets, fxAutomationParams, latchHold, parseFxPath, recordKnobMoves, writeLanePoint,
} from '@/lib/daw/automation-targets';
import { createDevice, DeviceChain } from '@/lib/daw/dsp/devices';
import { ProjectGraph } from '@/lib/daw/graph';
import { AutomationLaneRow, formatLaneValue } from '@/components/studio/daw/AutomationLaneRow';
import { useAutomationWrite } from '@/components/studio/daw/useAutomationWrite';
import { MixerPanel } from '@/components/studio/daw/MixerPanel';

vi.mock('@/lib/daw/playback-engine', async (orig) => ({
  ...(await orig<typeof import('@/lib/daw/playback-engine')>()),
  getStudioEngine: () => ({ getBeat: () => 6, isPlaying: false, subscribe: () => () => {}, transportState: 'stopped', launchedClips: {} }),
}));

// ── A fake audio context that records what is scheduled on every parameter ──
type Ev = [string, ...number[]];
function param(v = 0) {
  const p = {
    value: v,
    events: [] as Ev[],
    cancelScheduledValues(t: number) { p.events.push(['cancel', t]); },
    setValueAtTime(x: number, t: number) { p.events.push(['set', x, t]); },
    linearRampToValueAtTime(x: number, t: number) { p.events.push(['ramp', x, t]); },
  };
  return p;
}
type FakeParam = ReturnType<typeof param>;
const PARAMS = new Set(['gain', 'pan', 'delayTime', 'frequency', 'Q', 'detune', 'threshold', 'ratio', 'attack', 'release', 'knee', 'playbackRate', 'offset']);
function fakeNode(kind: string) {
  const store: Record<string | symbol, unknown> = { kind, reduction: 0 };
  const node: Record<string | symbol, unknown> = new Proxy(store, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (prop === 'connect') return (t: unknown) => t;
      if (prop === 'disconnect' || prop === 'start' || prop === 'stop') return () => {};
      if (typeof prop === 'string' && PARAMS.has(prop)) { target[prop] = param(prop === 'gain' ? 1 : 0); return target[prop]; }
      return undefined;
    },
    set(target, prop, value) { target[prop] = value; return true; },
  });
  return node;
}
function fakeCtx() {
  const ctx = new Proxy({ sampleRate: 48000, currentTime: 0 } as Record<string, unknown>, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (prop === 'createBuffer') return (ch: number, len: number) => ({ numberOfChannels: ch, length: len, getChannelData: () => new Float32Array(len) });
      if (typeof prop === 'string' && prop.startsWith('create')) return () => fakeNode(prop.slice(6));
      return undefined;
    },
  });
  return ctx as unknown as BaseAudioContext;
}

function song(): { p: DAWProject; synth: DAWTrack; bus: DAWTrack } {
  const p = createProject('Automation');
  const bus = createBus(1, 'Reverb');
  const synth: DAWTrack = {
    ...createTrack('midi', 0, { name: 'Lead' }),
    sendLevels: { [bus.id]: -12 },
    effectChain: [
      effect('filter', 'Filter', { frequency: 2000, resonance: 0.7 }, 1, 'fx-filter'),
      effect('delay', 'Delay', { time: 0.375, feedback: 0.3, tone: 6000 }, 0.25, 'fx-delay'),
    ],
  };
  return { p: { ...p, tracks: [synth, bus] }, synth, bus };
}

describe('what a lane can move', () => {
  it('lists volume, pan, each send and each device knob the engine can move', () => {
    const { p, synth, bus } = song();
    const paths = automationTargets(p, synth).map((t) => t.path);
    expect(paths).toEqual([
      'volume', 'pan', `send:${bus.id}`,
      'fx:fx-filter:frequency', 'fx:fx-filter:resonance',
      'fx:fx-delay:time', 'fx:fx-delay:feedback', 'fx:fx-delay:tone', 'fx:fx-delay:wet',
    ]);
    const cutoff = automationTargets(p, synth).find((t) => t.path === 'fx:fx-filter:frequency')!;
    expect(cutoff).toMatchObject({ name: 'Filter: Cutoff', unit: 'Hz', value: 2000 });
    expect(parseFxPath('fx:fx-filter:frequency')).toEqual({ effectId: 'fx-filter', key: 'frequency' });
    expect(parseFxPath('pan')).toBeNull();
  });

  it('offers nothing for a compressor keyed from another track, and nothing for EQ', () => {
    expect(fxAutomationParams(effect('compressor', 'Comp', { threshold: -18, sidechain: 'kick' }))).toEqual([]);
    expect(fxAutomationParams(effect('compressor', 'Comp', { threshold: -18 })).map((d) => d.key)).toEqual(['threshold', 'ratio', 'makeup']);
    expect(fxAutomationParams(effect('eq3', 'EQ', {}))).toEqual([]);
    expect(fxAutomationParams(effect('pingPongDelay', 'Ping', {})).map((d) => d.key)).toContain('feedback');
  });

  it('every knob offered is one the device really exposes to the engine', () => {
    const ctx = fakeCtx();
    for (const type of ['filter', 'compressor', 'limiter', 'delay', 'reverb', 'distortion', 'chorus', 'utility', 'stereoWidener'] as const) {
      const fx = effect(type, type, {}, 0.5, `fx-${type}`);
      const node = createDevice(ctx, fx)!;
      for (const def of fxAutomationParams(fx)) expect(node.automate?.[def.key], `${type}.${def.key}`).toBeTruthy();
    }
  });
});

describe('writing points', () => {
  it('makes the lane on the first point and replaces a point within 1/16 beat', () => {
    const { p, synth } = song();
    const pan = automationTargets(p, synth).find((t) => t.path === 'pan')!;
    let n = 0;
    const makeId = (prefix: string) => `${prefix}-${++n}`;
    const lanes = writeLanePoint(synth, pan, 4, 0.5, { makeId });
    expect(lanes).toHaveLength(1);
    expect(lanes[0]).toMatchObject({ parameterPath: 'pan', parameterName: 'Pan', min: -1, max: 1 });
    const again = writeLanePoint({ ...synth, automationLanes: lanes }, pan, 4.03, 3, { makeId });
    expect(again[0].points).toHaveLength(1);
    expect(again[0].points[0].value).toBe(1); // clamped to the knob's range
  });

  it('touch writes each moved knob at the playhead and ignores everything else', () => {
    const { p, synth } = song();
    const moved: DAWProject = {
      ...p,
      tracks: p.tracks.map((t) => (t.id === synth.id
        ? { ...t, volume: -6, effectChain: t.effectChain.map((fx) => (fx.id === 'fx-filter' ? { ...fx, params: { ...fx.params, frequency: 800 } } : fx)) }
        : t)),
    };
    const { project, written } = recordKnobMoves(p, moved, 8);
    expect(written.map((w) => w.path).sort()).toEqual(['fx:fx-filter:frequency', 'volume']);
    const lanes = project.tracks[0].automationLanes;
    expect(lanes.find((l) => l.parameterPath === 'volume')!.points[0]).toMatchObject({ beat: 8, value: -6 });
    expect(lanes.find((l) => l.parameterPath === 'fx:fx-filter:frequency')!.points[0]).toMatchObject({ beat: 8, value: 800 });
    const renamed = { ...p, tracks: p.tracks.map((t) => ({ ...t, name: `${t.name}!` })) };
    expect(recordKnobMoves(p, renamed, 8).written).toEqual([]);
  });

  it('latch holds the last value until the stop, replacing later points', () => {
    const { p, synth } = song();
    const vol = automationTargets(p, synth)[0];
    let lanes = writeLanePoint(synth, vol, 4, -3);
    lanes = writeLanePoint({ ...synth, automationLanes: lanes }, vol, 10, 0);
    const before = { ...p, tracks: [{ ...synth, automationLanes: lanes }, p.tracks[1]] };
    const after = latchHold(before, [{ trackId: synth.id, path: 'volume', value: -3, fromBeat: 4 }], 12);
    expect(after.tracks[0].automationLanes[0].points.map((pt) => [pt.beat, pt.value])).toEqual([[4, -3], [12, -3]]);
  });
});

describe('playing lanes', () => {
  it('ramps a device knob over the window and puts it back on stop', () => {
    const ctx = fakeCtx();
    const chain = new DeviceChain(ctx);
    const { synth } = song();
    chain.set(synth.effectChain);
    const cutoff = chain.autoParam('fx-filter', 'frequency')!;
    const fp = cutoff.targets[0].param as unknown as FakeParam;
    expect(fp.value).toBe(2000);
    fp.value = 500;
    chain.restoreAutomation();
    expect(fp.value).toBe(2000);
    const wet = chain.autoParam('fx-delay', 'wet')!;
    expect(wet.targets.map((t) => t.map(0.75))).toEqual([0.25, 0.75]);
  });

  it('the graph schedules pan, send and device-knob lanes, and resets them on stop', () => {
    const ctx = fakeCtx();
    const { p, synth, bus } = song();
    const targets = automationTargets(p, synth);
    let lanes = synth.automationLanes;
    for (const [path, a, b] of [['pan', -1, 1], [`send:${bus.id}`, -24, 0], ['fx:fx-filter:frequency', 200, 8000]] as const) {
      const t = targets.find((x) => x.path === path)!;
      lanes = writeLanePoint({ ...synth, automationLanes: lanes }, t, 0, a);
      lanes = writeLanePoint({ ...synth, automationLanes: lanes }, t, 4, b);
    }
    const project = { ...p, tracks: [{ ...synth, automationLanes: lanes }, bus] };
    const graph = new ProjectGraph(ctx, { destination: fakeNode('dest') as unknown as AudioNode });
    graph.sync(project);
    graph.applyAutomation(project, 0, 4, (beat) => beat * 0.5);
    const ch = graph.channels.get(synth.id)!;
    const panEvents = (ch.pan.pan as unknown as FakeParam).events;
    expect(panEvents.at(-1)).toEqual(['ramp', 1, 2]);
    const sendEvents = (ch.sends[0].gain.gain as unknown as FakeParam).events;
    expect(sendEvents.find((e) => e[0] === 'set')![1]).toBeCloseTo(Math.pow(10, -24 / 20), 6);
    const cut = ch.chain.autoParam('fx-filter', 'frequency')!.targets[0].param as unknown as FakeParam;
    expect(cut.events.at(-1)).toEqual(['ramp', 8000, 2]);

    (ch.pan.pan as unknown as FakeParam).value = 0.9;
    cut.value = 7000;
    graph.stopAll(0);
    expect((ch.pan.pan as unknown as FakeParam).value).toBe(0);
    expect(cut.value).toBe(2000);
  });

  it('off mode schedules nothing', () => {
    const ctx = fakeCtx();
    const { p, synth } = song();
    const pan = automationTargets(p, synth)[1];
    const project = { ...p, transport: { ...p.transport, automation: 'off' as const }, tracks: [{ ...synth, automationLanes: writeLanePoint(synth, pan, 0, 1) }, p.tracks[1]] };
    const graph = new ProjectGraph(ctx, { destination: fakeNode('dest') as unknown as AudioNode });
    graph.sync(project);
    graph.applyAutomation(project, 0, 4, (b) => b);
    expect((graph.channels.get(synth.id)!.pan.pan as unknown as FakeParam).events).toEqual([]);
  });
});

describe('touch and latch while the song plays', () => {
  function setup(mode: 'touch' | 'latch' | 'read') {
    const { p, synth } = song();
    const start = { ...p, transport: { ...p.transport, automation: mode } };
    const engine = { isPlaying: true, beat: 2, stoppedAtBeat: 0, getBeat() { return this.beat; } };
    const hook = renderHook(({ transport }) => {
      const [proj, setProj] = useState(start);
      const edit = useAutomationWrite((fn) => setProj((x) => fn(x)), engine, transport);
      return { proj, edit };
    }, { initialProps: { transport: 'playing' as 'playing' | 'stopped' } });
    const setVolume = (v: number) => act(() => hook.result.current.edit((x) => ({ ...x, tracks: x.tracks.map((t) => (t.id === synth.id ? { ...t, volume: v } : t)) })));
    return { hook, engine, synth, setVolume };
  }

  it('touch writes the fader at the playhead', () => {
    const { hook, engine, synth, setVolume } = setup('touch');
    setVolume(-4);
    engine.beat = 3;
    setVolume(-8);
    const lane = hook.result.current.proj.tracks.find((t) => t.id === synth.id)!.automationLanes.find((l) => l.parameterPath === 'volume')!;
    expect(lane.points.map((pt) => [pt.beat, pt.value])).toEqual([[2, -4], [3, -8]]);
  });

  it('read mode only moves the knob', () => {
    const { hook, synth, setVolume } = setup('read');
    setVolume(-4);
    const t = hook.result.current.proj.tracks.find((x) => x.id === synth.id)!;
    expect(t.volume).toBe(-4);
    expect(t.automationLanes).toEqual([]);
  });

  it('latch holds the value to where the song stopped', () => {
    const { hook, engine, synth, setVolume } = setup('latch');
    setVolume(-5);
    engine.isPlaying = false;
    engine.stoppedAtBeat = 9;
    hook.rerender({ transport: 'stopped' });
    const lane = hook.result.current.proj.tracks.find((t) => t.id === synth.id)!.automationLanes[0];
    expect(lane.points.map((pt) => [pt.beat, pt.value])).toEqual([[2, -5], [9, -5]]);
  });
});

describe('the lane under a track', () => {
  it('picks any knob, adds a point on double-click and deletes it with the Delete key', () => {
    const { p, synth } = song();
    const onLanes = vi.fn();
    const onPath = vi.fn();
    const props = { project: p, track: synth, headerWidth: 200, width: 800, beatWidth: 40, grid: 1, onPath, onLanes };
    const { rerender } = render(<AutomationLaneRow {...props} path="fx:fx-filter:frequency" />);
    const picker = screen.getByLabelText('Lead lane parameter') as HTMLSelectElement;
    expect([...picker.options].map((o) => o.textContent)).toContain('Delay: Feedback');
    fireEvent.change(picker, { target: { value: 'pan' } });
    expect(onPath).toHaveBeenCalledWith('pan');
    expect(screen.getByTestId('studio-automation-value').textContent).toBe('2.0 kHz');

    fireEvent.doubleClick(screen.getByTestId('studio-automation-body'), { clientX: 162, clientY: 6 });
    const lanes = onLanes.mock.calls[0][0];
    expect(lanes[0]).toMatchObject({ parameterPath: 'fx:fx-filter:frequency' });
    expect(lanes[0].points[0].beat).toBe(4); // 162 px / 40 px per beat, snapped to the beat
    expect(lanes[0].points[0].value).toBeCloseTo(18000, 0); // top of the lane

    rerender(<AutomationLaneRow {...props} track={{ ...synth, automationLanes: lanes }} path="fx:fx-filter:frequency" />);
    const point = screen.getByTestId('studio-automation-point');
    expect(point.getAttribute('aria-label')).toBe('Filter: Cutoff 18.0 kHz at beat 4');
    fireEvent.keyDown(point, { key: 'Delete' });
    expect(onLanes.mock.calls[1][0][0].points).toEqual([]);
  });

  it('formats pan, percent and time readouts', () => {
    const { p, synth } = song();
    const t = automationTargets(p, synth);
    expect(formatLaneValue(t[1], -0.5)).toBe('50L');
    expect(formatLaneValue(t[1], 0)).toBe('C');
    expect(formatLaneValue(t.find((x) => x.path.endsWith(':wet'))!, 0.4)).toBe('40%');
    expect(formatLaneValue(t.find((x) => x.path.endsWith(':time'))!, 0.25)).toBe('250 ms');
  });
});

describe('the mixer', () => {
  it('offers touch and latch, and adds a point on any knob lane', () => {
    const { p, synth } = song();
    const onAutomation = vi.fn();
    const onTrack = vi.fn();
    render(<MixerPanel project={p} selectedTrackId={synth.id} onSelectTrack={() => {}} onTrack={onTrack} onMasterVolume={() => {}} onToggleMastering={() => {}} onAddReturn={() => {}} onAutomation={onAutomation} />);
    const mode = screen.getByLabelText('Automation mode') as HTMLSelectElement;
    expect([...mode.options].map((o) => o.value)).toEqual(['read', 'touch', 'latch', 'off']);
    fireEvent.change(mode, { target: { value: 'latch' } });
    expect(onAutomation).toHaveBeenCalledWith('latch');
    fireEvent.change(screen.getByLabelText('Lead automation lane'), { target: { value: 'fx:fx-delay:feedback' } });
    fireEvent.click(screen.getByText('Add point'));
    const lanes = onTrack.mock.calls.at(-1)![1].automationLanes;
    expect(lanes[0]).toMatchObject({ parameterPath: 'fx:fx-delay:feedback', parameterName: 'Delay: Feedback' });
    expect(lanes[0].points[0]).toMatchObject({ beat: 6, value: 0.3 });
  });
});
