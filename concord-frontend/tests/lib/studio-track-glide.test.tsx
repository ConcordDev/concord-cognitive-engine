// Glide per track: a track's glide no longer changes every other track on the
// same preset, and a track can take its own copy of the sound.
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { createProject, createTrack } from '@/lib/daw/project';
import { resolveTrackPreset, trackSynthPreset, GLIDE_MAX_SEC } from '@/lib/daw/presets';
import { forkTrackPreset } from '@/components/studio/daw/ops';
import { DevicePanel } from '@/components/studio/daw/DevicePanel';
import type { DAWProject, DAWTrack } from '@/lib/daw/types';

vi.mock('@/lib/daw/playback-engine', () => ({
  getStudioEngine: () => ({ getBeat: () => 0, subscribe: () => () => {}, deviceReductionDb: () => 0, transportState: 'stopped', launchedClips: {} }),
}));

function twoBassTracks(): DAWProject {
  const p = createProject('Glide test');
  const a: DAWTrack = { ...createTrack('instrument', 0, { name: 'Bass A', instrumentId: 'bass-808' }) };
  const b: DAWTrack = { ...createTrack('instrument', 1, { name: 'Bass B', instrumentId: 'bass-808' }) };
  return { ...p, tracks: [a, b] };
}

describe('per-track glide', () => {
  it('uses the preset glide until the track sets its own', () => {
    const base = resolveTrackPreset('bass-808');
    expect(trackSynthPreset({ instrumentId: 'bass-808' }).portamento).toBe(base.portamento);
    expect(trackSynthPreset({ instrumentId: 'bass-808', glide: 0.12 }).portamento).toBe(0.12);
    expect(trackSynthPreset({ instrumentId: 'bass-808', glide: 9 }).portamento).toBe(GLIDE_MAX_SEC);
    expect(trackSynthPreset({ instrumentId: 'bass-808', glide: Number.NaN }).portamento).toBe(base.portamento);
    // The shared preset itself is never changed.
    expect(resolveTrackPreset('bass-808').portamento).toBe(base.portamento);
  });

  it('copies the sound to one track and leaves the other on the original', () => {
    const p = twoBassTracks();
    p.tracks[0] = { ...p.tracks[0], glide: 0.2 };
    const next = forkTrackPreset(p, p.tracks[0].id, () => 'preset_copy');
    expect(next.tracks[0].instrumentId).toBe('preset_copy');
    expect(next.tracks[0].glide).toBeUndefined();
    expect(next.tracks[1].instrumentId).toBe('bass-808');
    const copy = next.synthPresets.preset_copy;
    expect(copy.name).toBe('808 Bass (Bass A)');
    expect(copy.portamento).toBe(0.2);
    expect(copy.filter).toEqual(resolveTrackPreset('bass-808').filter);
    expect(copy.filter).not.toBe(resolveTrackPreset('bass-808').filter);
    // What plays is the same before and after the copy.
    expect(trackSynthPreset(next.tracks[0], next.synthPresets).portamento).toBe(0.2);
  });

  it('leaves drum and audio tracks alone', () => {
    const p = createProject();
    const kit = createTrack('drums', 0);
    const audio = createTrack('audio', 1);
    const q = { ...p, tracks: [kit, audio] };
    expect(forkTrackPreset(q, kit.id)).toBe(q);
    expect(forkTrackPreset(q, audio.id)).toBe(q);
  });
});

describe('instrument card', () => {
  function setup(trackPatch: Partial<DAWTrack> = {}) {
    const p = twoBassTracks();
    const track = { ...p.tracks[0], ...trackPatch };
    p.tracks[0] = track;
    const onTrack = vi.fn();
    const onPreset = vi.fn();
    const onForkPreset = vi.fn();
    render(<DevicePanel project={p} track={track} onTrack={onTrack} onEffects={() => {}} onPreset={onPreset} onForkPreset={onForkPreset} />);
    return { onTrack, onPreset, onForkPreset };
  }

  it('sets glide on this track only', () => {
    const { onTrack, onPreset } = setup();
    fireEvent.change(screen.getByLabelText('Glide'), { target: { value: '120' } });
    expect(onTrack).toHaveBeenCalledWith({ glide: 0.12 }, expect.stringContaining('glide'));
    expect(onPreset).not.toHaveBeenCalled();
    expect(screen.getByTestId('studio-preset-scope').textContent).toContain('on 2 tracks');
  });

  it('shows the track glide and can go back to the sound’s glide', () => {
    const { onTrack } = setup({ glide: 0.25 });
    expect(screen.getByTestId('studio-glide-ms').textContent).toBe('250 ms');
    fireEvent.click(screen.getByTestId('studio-glide-reset'));
    expect(onTrack).toHaveBeenCalledWith({ glide: undefined });
  });

  it('offers a copy of the sound when other tracks share it', () => {
    const { onForkPreset } = setup();
    fireEvent.click(screen.getByTestId('studio-fork-preset'));
    expect(onForkPreset).toHaveBeenCalledTimes(1);
  });
});
