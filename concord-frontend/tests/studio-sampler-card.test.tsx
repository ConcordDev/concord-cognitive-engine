import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { SamplerCard } from '@/components/studio/daw/SamplerCard';
import { StepGrid } from '@/components/studio/daw/StepGrid';
import { createMidiClip, createProject, createTrack } from '@/lib/daw/project';
import { EFFECT_GROUPS, resetEffects } from '@/lib/daw/sounds/effects';
import { chopSlices, noteForSlice } from '@/lib/daw/sampler';
import { emptyPattern, rowPitch, PAD_PITCHES } from '@/lib/daw/drum-steps';
import type { AudioAssetMeta, DAWProject, DAWTrack } from '@/lib/daw/types';

const SR = 8000;
const asset = (id: string, name: string) => ({ id, name, duration: 2, sampleRate: SR, channels: 1, waveformPeaks: [] } satisfies AudioAssetMeta);

function setup(opts: { loaded?: boolean; slices?: number } = {}) {
  const base = createTrack('drums', 0, { instrumentId: 'drums:sampler' });
  const channel = new Float32Array(SR * 2);
  const track: DAWTrack = {
    ...base,
    sampleId: opts.loaded ? 'a1' : undefined,
    slices: opts.slices ? chopSlices(channel, SR, { kind: 'equal', count: opts.slices }) : [],
  };
  const project: DAWProject = { ...createProject('t'), bpm: 120, audioAssets: { a1: asset('a1', 'Break.wav'), a2: asset('a2', 'Vox.wav') }, tracks: [track] };
  const state = { track };
  const onLoadSample = vi.fn();
  const onAudition = vi.fn();
  const onDropItem = vi.fn();
  function Host() {
    const [t, setT] = useState(track);
    state.track = t;
    return (
      <SamplerCard
        project={project}
        track={t}
        sample={opts.loaded ? { channel, sampleRate: SR } : null}
        onTrack={(patch) => setT((cur) => ({ ...cur, ...patch }))}
        onLoadSample={onLoadSample}
        onAudition={onAudition}
        onDropItem={onDropItem}
      />
    );
  }
  render(<Host />);
  return { state, onLoadSample, onAudition, onDropItem };
}

describe('sampler card', () => {
  it('offers the recorded effects, and hands the chosen one over to be loaded', async () => {
    const rain = { id: 'rain-steady', name: 'Steady rain', group: EFFECT_GROUPS[0].id, tags: 'rain', n: 1 };
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ effects: [rain] }) })));
    resetEffects();
    const { onDropItem } = setup();
    const pick = screen.getByLabelText('Sampler sample');
    fireEvent.focus(pick);
    await screen.findByText('Steady rain');
    fireEvent.change(pick, { target: { value: 'fx:rain-steady' } });
    expect(onDropItem).toHaveBeenCalledWith(JSON.stringify({ type: 'effect', effectId: 'rain-steady' }));
    vi.unstubAllGlobals();
    resetEffects();
  });

  it('explains how to load when empty and loads a song file from the list', () => {
    const { onLoadSample } = setup();
    expect(screen.getByText(/Pick a sound above, import a file/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Sampler sample'), { target: { value: 'a2' } });
    expect(onLoadSample).toHaveBeenCalledWith('a2');
  });

  it('takes a sound dropped from the browser', () => {
    const { onDropItem } = setup();
    const payload = JSON.stringify({ type: 'stock', stockId: 'kick-trap-punch' });
    fireEvent.drop(screen.getByTestId('studio-sampler'), { dataTransfer: { getData: () => payload } });
    expect(onDropItem).toHaveBeenCalledWith(payload);
  });

  it('chops on the song tempo and keeps slice tuning when re-chopping', () => {
    const { state } = setup({ loaded: true, slices: 4 });
    expect(screen.getByTitle('Break.wav')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Slice pitch'), { target: { value: '5' } });
    expect(state.track.slices![0].pitch).toBe(5);
    fireEvent.change(screen.getByLabelText('Chop by'), { target: { value: 'e' } });
    fireEvent.click(screen.getByText('Chop'));
    // 2 s at 120 BPM is 8 eighth notes.
    expect(state.track.slices).toHaveLength(8);
    expect(state.track.slices![0].pitch).toBe(5);
    expect(state.track.slices![1].start).toBeCloseTo(0.25);
    fireEvent.change(screen.getByLabelText('Chop by'), { target: { value: '16' } });
    fireEvent.click(screen.getByText('Chop'));
    expect(state.track.slices).toHaveLength(16);
  });

  it('clicking a slice selects it and plays its note', () => {
    const { onAudition } = setup({ loaded: true, slices: 8 });
    fireEvent.click(screen.getByRole('button', { name: 'Slice 3' }));
    expect(onAudition).toHaveBeenCalledWith(noteForSlice(2));
    expect((screen.getByLabelText('Slice') as HTMLSelectElement).value).toBe('2');
  });

  it('tunes every slice at once, within two octaves', () => {
    const { state } = setup({ loaded: true, slices: 4 });
    fireEvent.click(screen.getByRole('button', { name: 'Tune all slices up 12' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tune all slices up 12' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tune all slices up 12' }));
    expect(state.track.slices!.map((s) => s.pitch)).toEqual([24, 24, 24, 24]);
    fireEvent.click(screen.getByRole('button', { name: 'Tune all slices down 1' }));
    expect(state.track.slices![0].pitch).toBe(23);
  });
});

describe('drum grid on a sampler', () => {
  it('names rows by slice and adds rows for slices past the first 8', () => {
    const base = createTrack('drums', 0, { instrumentId: 'drums:sampler' });
    const clip = { ...createMidiClip(base, 0, 4), patternId: 'p' };
    const track: DAWTrack = { ...base, clips: [clip], slices: chopSlices(new Float32Array(SR * 2), SR, { kind: 'equal', count: 12 }) };
    const project: DAWProject = { ...createProject('t'), tracks: [track], drumPatterns: { p: emptyPattern('p', 16) } };
    const state = { project };
    function Host() {
      const [p, setP] = useState(project);
      state.project = p;
      return <StepGrid project={p} track={p.tracks[0]} clip={p.tracks[0].clips[0]} onEdit={(fn) => setP((cur) => fn(cur))} />;
    }
    render(<Host />);
    expect(screen.getByRole('button', { name: 'Slice 1 step 1, off' })).toBeTruthy();
    fireEvent.click(screen.getByText('Add rows for 4 more slices'));
    const rows = state.project.drumPatterns!.p.tracks;
    expect(rows).toHaveLength(12);
    expect(rows.map((r, i) => rowPitch(r, i))).toEqual(PAD_PITCHES.slice(0, 12));
    expect(screen.queryByText(/Add rows for/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Slice 12 step 1, off' })).toBeTruthy();
  });
});
