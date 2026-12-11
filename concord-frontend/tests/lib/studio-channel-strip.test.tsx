import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MixerPanel } from '@/components/studio/daw/MixerPanel';
import { ProjectGraph } from '@/lib/daw/graph';
import { TRIM_MAX, TRIM_MIN, inputGain, insertSlots, toggleInsert, trimLabel } from '@/lib/daw/channel-strip';
import { createProject, createTrack, effect, normalizeProject, snapshotForSave } from '@/lib/daw/project';
import type { DAWProject, DAWTrack } from '@/lib/daw/types';

vi.mock('@/lib/daw/playback-engine', async (orig) => ({
  ...(await orig<typeof import('@/lib/daw/playback-engine')>()),
  getStudioEngine: () => ({ getBeat: () => 0, isPlaying: false, subscribe: () => () => {}, transportState: 'stopped', launchedClips: {} }),
}));

// A fake audio context whose nodes keep plain values.
function fakeNode(kind: string) {
  const store: Record<string | symbol, unknown> = { kind, reduction: 0 };
  return new Proxy(store, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (prop === 'connect') return (t: unknown) => t;
      if (prop === 'disconnect' || prop === 'start' || prop === 'stop') return () => {};
      if (typeof prop === 'string' && ['gain', 'pan', 'delayTime', 'frequency', 'Q', 'detune', 'threshold', 'ratio', 'attack', 'release', 'knee', 'playbackRate', 'offset'].includes(prop)) {
        target[prop] = { value: prop === 'gain' ? 1 : 0, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} };
        return target[prop];
      }
      return undefined;
    },
    set(target, prop, value) { target[prop] = value; return true; },
  });
}
function fakeCtx() {
  return new Proxy({ sampleRate: 48000, currentTime: 0 } as Record<string, unknown>, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (prop === 'createBuffer') return (ch: number, len: number) => ({ numberOfChannels: ch, length: len, getChannelData: () => new Float32Array(len) });
      if (typeof prop === 'string' && prop.startsWith('create')) return () => fakeNode(prop.slice(6));
      return undefined;
    },
  }) as unknown as BaseAudioContext;
}

function song(patch: Partial<DAWTrack> = {}): { p: DAWProject; vox: DAWTrack } {
  const vox: DAWTrack = {
    ...createTrack('audio', 0, { name: 'Vox', role: 'vocal' }),
    effectChain: [
      effect('compressor', 'Compressor', { threshold: -18, ratio: 3 }, 1, 'fx-comp'),
      effect('reverb', 'Reverb', { decay: 2 }, 0.3, 'fx-verb'),
    ],
    ...patch,
  };
  return { p: { ...createProject('Strip'), tracks: [vox] }, vox };
}

describe('input trim and phase', () => {
  it('sets the channel input to the trim, negative when the phase is flipped', () => {
    expect(inputGain({})).toBe(1);
    expect(inputGain({ trimDb: 6 })).toBeCloseTo(Math.pow(10, 6 / 20), 6);
    expect(inputGain({ trimDb: -6, phaseInvert: true })).toBeCloseTo(-Math.pow(10, -6 / 20), 6);
    expect(inputGain({ trimDb: Number.NaN })).toBe(1);
  });

  it('the audio graph applies it to the channel input', () => {
    const { p, vox } = song({ trimDb: 6, phaseInvert: true });
    const graph = new ProjectGraph(fakeCtx(), { destination: fakeNode('dest') as unknown as AudioNode });
    graph.sync(p);
    expect(graph.channels.get(vox.id)!.input.gain.value).toBeCloseTo(-Math.pow(10, 6 / 20), 6);
    graph.sync({ ...p, tracks: [{ ...p.tracks[0], phaseInvert: false }] });
    expect(graph.channels.get(vox.id)!.input.gain.value).toBeCloseTo(Math.pow(10, 6 / 20), 6);
  });

  it('keeps the phase flip when the song is saved and reopened', () => {
    const { p, vox } = song({ phaseInvert: true });
    const reopened = normalizeProject(JSON.parse(JSON.stringify(snapshotForSave(p))));
    expect(reopened.tracks.find((t) => t.id === vox.id)!.phaseInvert).toBe(true);
  });

  it('labels the trim', () => {
    expect(trimLabel(undefined)).toBe('0 dB');
    expect(trimLabel(3)).toBe('+3.0 dB');
    expect(trimLabel(-4.5)).toBe('-4.5 dB');
  });
});

describe('insert slots', () => {
  it('turns one insert off and back on', () => {
    const { vox } = song();
    const off = toggleInsert(vox.effectChain, 'fx-verb');
    expect(off.find((f) => f.id === 'fx-verb')!.enabled).toBe(false);
    expect(off.find((f) => f.id === 'fx-comp')).toBe(vox.effectChain[0]);
    expect(toggleInsert(off, 'fx-verb').find((f) => f.id === 'fx-verb')!.enabled).toBe(true);
  });

  it('shows the first four and counts the rest', () => {
    const chain = Array.from({ length: 6 }, (_, i) => effect('eq3', `EQ ${i}`, {}, 1, `e${i}`));
    expect(insertSlots(chain).shown).toHaveLength(4);
    expect(insertSlots(chain).more).toBe(2);
    expect(insertSlots(undefined)).toEqual({ shown: [], more: 0 });
  });
});

function mixer(project: DAWProject) {
  const onTrack = vi.fn();
  const onSelectTrack = vi.fn();
  render(<MixerPanel project={project} selectedTrackId={null} onSelectTrack={onSelectTrack} onTrack={onTrack} onMasterVolume={() => {}} onToggleMastering={() => {}} onAddReturn={() => {}} onAutomation={() => {}} />);
  return { onTrack, onSelectTrack };
}

describe('mixer strip', () => {
  it('has an input trim on the strip', () => {
    const { p, vox } = song({ trimDb: 3 });
    const { onTrack } = mixer(p);
    const trim = screen.getByLabelText('Vox input trim') as HTMLInputElement;
    expect(trim.value).toBe('3');
    expect(Number(trim.min)).toBe(TRIM_MIN);
    expect(Number(trim.max)).toBe(TRIM_MAX);
    fireEvent.change(trim, { target: { value: '-6' } });
    expect(onTrack).toHaveBeenCalledWith(vox.id, { trimDb: -6 }, `trim-${vox.id}`);
  });

  it('flips the phase from the Ø button', () => {
    const { p, vox } = song();
    const { onTrack } = mixer(p);
    const btn = screen.getByLabelText('Vox phase invert');
    expect(btn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(btn);
    expect(onTrack).toHaveBeenCalledWith(vox.id, { phaseInvert: true });
  });

  it('shows each insert on the strip, with a bypass light', () => {
    const { p, vox } = song();
    const { onTrack, onSelectTrack } = mixer(p);
    const slots = within(screen.getByTestId('studio-strip-inserts')).getAllByTestId('studio-strip-insert');
    expect(slots.map((s) => s.textContent)).toEqual(['Compressor', 'Reverb']);
    fireEvent.click(screen.getByLabelText('Vox Reverb on'));
    const patch = onTrack.mock.calls.at(-1)![1] as Partial<DAWTrack>;
    expect(patch.effectChain!.find((f) => f.id === 'fx-verb')!.enabled).toBe(false);
    fireEvent.click(within(slots[0]).getByText('Compressor'));
    expect(onSelectTrack).toHaveBeenCalledWith(vox.id);
  });

  it('adds an insert from the strip and opens the track', () => {
    const { p, vox } = song({ effectChain: [] });
    const { onTrack, onSelectTrack } = mixer(p);
    fireEvent.change(screen.getByLabelText('Vox add insert'), { target: { value: 'compressor' } });
    const patch = onTrack.mock.calls.at(-1)![1] as Partial<DAWTrack>;
    expect(patch.effectChain).toHaveLength(1);
    expect(patch.effectChain![0].type).toBe('compressor');
    expect(onSelectTrack).toHaveBeenCalledWith(vox.id);
  });
});
