import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MasterPanel } from '@/components/studio/daw/Inspector';
import { DevicePanel } from '@/components/studio/daw/DevicePanel';
import { MASTER_SLOTS, masterOrder, moveItem, moveMasterSlot } from '@/lib/daw/master-chain';
import { bandSettings, crossovers, setBand, setCrossover, MIN_CROSS_RATIO } from '@/lib/daw/multiband';
import { masteringEffects } from '@/lib/daw/graph';
import { createDevice } from '@/lib/daw/dsp/devices';
import { createProject, createTrack, defaultMasteringChain, effect, normalizeProject, snapshotForSave } from '@/lib/daw/project';
import type { DAWProject, EffectInstance, MasteringChain } from '@/lib/daw/types';

vi.mock('@/lib/daw/playback-engine', async (orig) => ({
  ...(await orig<typeof import('@/lib/daw/playback-engine')>()),
  getStudioEngine: () => ({ getBeat: () => 0, isPlaying: false, subscribe: () => () => {}, transportState: 'stopped', launchedClips: {}, deviceReductionDb: () => 0 }),
}));

// A fake audio context that remembers every node it makes.
function recordingCtx() {
  const made: Array<Record<string, unknown>> = [];
  const ctx = new Proxy({ sampleRate: 48000, currentTime: 0 } as Record<string, unknown>, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (prop === 'made') return made;
      if (typeof prop === 'string' && prop.startsWith('create')) {
        return () => {
          const node: Record<string, unknown> = { kind: prop.slice(6) };
          for (const k of ['gain', 'frequency', 'Q', 'threshold', 'ratio', 'attack', 'release', 'knee']) node[k] = { value: k === 'gain' ? 1 : 0 };
          node.connect = (t: unknown) => t;
          node.disconnect = () => {};
          made.push(node);
          return node;
        };
      }
      return undefined;
    },
  });
  return { ctx: ctx as unknown as BaseAudioContext, made };
}

describe('master chain order', () => {
  it('defaults to EQ, multiband, width, limiter', () => {
    expect(masterOrder(undefined)).toEqual([...MASTER_SLOTS]);
    expect(masterOrder({ order: [] })).toEqual([...MASTER_SLOTS]);
  });

  it('drops repeats and unknown slots, and puts back missing ones', () => {
    const order = masterOrder({ order: ['limiter', 'limiter', 'nope' as never, 'eq'] });
    expect(order).toEqual(['multibandCompressor', 'stereoWidener', 'limiter', 'eq']);
    expect(new Set(order).size).toBe(4);
  });

  it('moves a device one place and stops at the ends', () => {
    const m = defaultMasteringChain(true);
    const moved = moveMasterSlot(m, 'stereoWidener', -1);
    expect(moved.order).toEqual(['eq', 'stereoWidener', 'multibandCompressor', 'limiter']);
    expect(moveMasterSlot(m, 'limiter', 1).order).toEqual([...MASTER_SLOTS]);
    expect(moveItem(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c']);
    expect(moveItem(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
  });

  it('plays the devices in the chosen order and skips ones turned off', () => {
    const base = defaultMasteringChain(true);
    const m: MasteringChain = { ...base, order: ['limiter', 'eq', 'stereoWidener', 'multibandCompressor'], stereoWidener: { ...base.stereoWidener, enabled: false } };
    const p = { ...createProject('M'), masteringChain: m };
    expect(masteringEffects(p).map((e) => e.id)).toEqual(['mc-lim', 'mc-eq', 'mc-mb']);
    expect(masteringEffects({ ...p, masteringChain: { ...m, enabled: false } })).toEqual([]);
  });

  it('keeps the order when the song is saved and reopened', () => {
    const p: DAWProject = { ...createProject('M'), masteringChain: moveMasterSlot(defaultMasteringChain(true), 'limiter', -1) };
    const back = normalizeProject(JSON.parse(JSON.stringify(snapshotForSave(p))));
    expect(masterOrder(back.masteringChain)).toEqual(['eq', 'multibandCompressor', 'limiter', 'stereoWidener']);
  });
});

describe('multiband bands', () => {
  it('keeps crossovers in range and in order', () => {
    expect(crossovers({})).toEqual({ low: 200, high: 3000 });
    expect(crossovers({ lowCross: 5, highCross: 99999 })).toEqual({ low: 40, high: 12000 });
    const x = crossovers({ lowCross: 900, highCross: 800 });
    expect(x.high).toBeGreaterThanOrEqual(x.low * MIN_CROSS_RATIO);
  });

  it('pushes the other crossover along instead of letting them cross', () => {
    const up = setCrossover({ lowCross: 200, highCross: 1000 }, 'low', 900);
    expect(up.lowCross).toBe(900);
    expect(up.highCross).toBe(1350);
    const down = setCrossover({ lowCross: 600, highCross: 3000 }, 'high', 800);
    expect(down.highCross).toBe(800);
    expect(down.lowCross).toBeCloseTo(800 / MIN_CROSS_RATIO, 6);
  });

  it('falls back to the shared threshold and ratio, so older songs sound the same', () => {
    const p = { threshold: -16, ratio: 1.6 };
    expect(bandSettings(p, 'mid')).toEqual({ threshold: -16, ratio: 1.6, gain: 0 });
    const q = setBand(setBand(p, 'low', 'threshold', -24), 'high', 'gain', 3);
    expect(bandSettings(q, 'low').threshold).toBe(-24);
    expect(bandSettings(q, 'mid').threshold).toBe(-16);
    expect(bandSettings(q, 'high').gain).toBe(3);
  });

  it('builds each band with its own compressor settings, gain and crossovers', () => {
    const { ctx, made } = recordingCtx();
    const fx = effect('multibandCompressor', 'Multiband', { threshold: -16, ratio: 2, lowCross: 150, highCross: 4000, lowThreshold: -28, highRatio: 4, midGain: 6 }, 1, 'mb');
    expect(createDevice(ctx, fx)).not.toBeNull();
    const comps = made.filter((n) => n.kind === 'DynamicsCompressor');
    expect(comps.map((c) => (c.threshold as { value: number }).value)).toEqual([-28, -16, -16]);
    expect(comps.map((c) => (c.ratio as { value: number }).value)).toEqual([2, 2, 4]);
    const freqs = made.filter((n) => n.kind === 'BiquadFilter').map((b) => (b.frequency as { value: number }).value);
    expect(new Set(freqs)).toEqual(new Set([150, 4000]));
    const gains = made.filter((n) => n.kind === 'Gain').map((g) => (g.gain as { value: number }).value);
    expect(gains.some((g) => Math.abs(g - Math.pow(10, 6 / 20)) < 1e-6)).toBe(true);
  });
});

function master(project: DAWProject) {
  const onMastering = vi.fn();
  const onInserts = vi.fn();
  render(<MasterPanel project={project} onMastering={onMastering} onInserts={onInserts} />);
  return { onMastering, onInserts };
}

describe('master panel', () => {
  it('adds a device to the master', () => {
    const p = { ...createProject('M'), masteringChain: defaultMasteringChain(true) };
    const { onInserts } = master(p);
    fireEvent.click(screen.getByTestId('studio-master-add'));
    fireEvent.click(within(screen.getByRole('menu', { name: 'Add a device to the master' })).getByText('Compressor'));
    const list = onInserts.mock.calls[0][0] as EffectInstance[];
    expect(list).toHaveLength(1);
    expect(list[0].type).toBe('compressor');
  });

  it('reorders master inserts', () => {
    const a = effect('eq3', 'EQ', {}, 1, 'a');
    const b = effect('compressor', 'Compressor', {}, 1, 'b');
    const p = { ...createProject('M'), masterBus: { ...createProject('M').masterBus, inserts: [a, b] } };
    const { onInserts } = master(p);
    const inserts = screen.getByTestId('studio-master-inserts');
    fireEvent.click(within(inserts).getAllByTitle('Move later in the chain')[0]);
    expect((onInserts.mock.calls[0][0] as EffectInstance[]).map((x) => x.id)).toEqual(['b', 'a']);
  });

  it('shows the mastering chain in its order and moves a device', () => {
    const m = { ...defaultMasteringChain(true), order: ['eq', 'stereoWidener', 'multibandCompressor', 'limiter'] as MasteringChain['order'] };
    const { onMastering } = master({ ...createProject('M'), masteringChain: m });
    const chain = screen.getByTestId('studio-mastering-chain');
    expect(within(chain).getByTestId('studio-multiband')).toBeInTheDocument();
    fireEvent.click(within(chain).getByLabelText('Move Multiband later'));
    expect((onMastering.mock.calls[0][0] as MasteringChain).order).toEqual(['eq', 'stereoWidener', 'limiter', 'multibandCompressor']);
  });

  it('sets a band and a crossover on the master multiband', () => {
    const { onMastering } = master({ ...createProject('M'), masteringChain: defaultMasteringChain(true) });
    fireEvent.change(screen.getByLabelText('Low band threshold'), { target: { value: '-30' } });
    expect((onMastering.mock.calls.at(-1)![0] as MasteringChain).multibandCompressor.params.lowThreshold).toBe(-30);
    fireEvent.change(screen.getByLabelText('Mid to high crossover'), { target: { value: '5000' } });
    expect((onMastering.mock.calls.at(-1)![0] as MasteringChain).multibandCompressor.params.highCross).toBe(5000);
  });
});

describe('multiband on a track', () => {
  it('uses the band card in a track’s devices too', () => {
    const track = { ...createTrack('audio', 0, { name: 'Bus' }), effectChain: [effect('multibandCompressor', 'Multiband', { threshold: -16, ratio: 1.6 }, 1, 'mb')] };
    const project = { ...createProject('M'), tracks: [track] };
    const onEffects = vi.fn();
    render(<DevicePanel project={project} track={track} sample={null} onTrack={() => {}} onEffects={onEffects} onPreset={() => {}} onForkPreset={() => {}} onLoadSample={() => {}} onAudition={() => {}} onDropItem={() => {}} />);
    fireEvent.change(screen.getByLabelText('High band gain'), { target: { value: '2' } });
    expect((onEffects.mock.calls[0][0] as EffectInstance[])[0].params.highGain).toBe(2);
  });
});
