/**
 * The studio inspector: the track and clip controls send the edits they
 * name, and the master panel adds, edits and removes master devices.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import React from 'react';

vi.mock('@/components/studio/daw/RecordPanel', () => ({ RecordPanel: () => <div data-testid="record-panel" /> }));

import { Inspector, MasterPanel } from '@/components/studio/daw/Inspector';
import { buildTemplate } from '@/lib/daw/templates';
import { createTrack, TRACK_COLORS } from '@/lib/daw/project';
import { newDevice } from '@/components/studio/daw/DevicePanel';
import * as ops from '@/components/studio/daw/ops';

function songProject() {
  const base = buildTemplate('empty');
  const song = createTrack('audio', base.tracks.length, { name: 'Song' });
  const keys = createTrack('instrument', base.tracks.length + 1, { name: 'Keys' });
  const r = ops.addAudioClip({ ...base, tracks: [...base.tracks, song, keys] }, song.id, 0, 16, 'aud_song', 'Song.mp3');
  const project = { ...r.project, bpm: 100, audioAssets: { ...(r.project.audioAssets || {}), aud_song: { ...(r.project.audioAssets?.aud_song || {}), name: 'Song.mp3', duration: 9.6 } } } as typeof r.project;
  return { project, song: project.tracks.find((t) => t.id === song.id)!, keys: project.tracks.find((t) => t.id === keys.id)!, clip: r.clip! };
}

function handlers() {
  return {
    recorder: { state: { prefs: { countInBars: 0 } } } as never,
    onTrack: vi.fn(),
    onClip: vi.fn(),
    onDeleteTrack: vi.fn(),
    onDuplicateTrack: vi.fn(),
    onTransport: vi.fn(),
    onProject: vi.fn(),
  };
}

const range = (label: string) => {
  const row = screen.getByText(label).closest('label')!;
  return row.querySelector('input[type="range"]') as HTMLInputElement;
};

describe('Inspector', () => {
  it('asks for a selection when nothing is picked', () => {
    const { project } = songProject();
    render(<Inspector project={project} track={null} clip={null} {...handlers()} />);
    expect(screen.getByText('Select a track or clip.')).toBeTruthy();
  });

  it('shows the recorder on an audio track', () => {
    const { project, song } = songProject();
    render(<Inspector project={project} track={song} clip={null} {...handlers()} />);
    expect(screen.getByTestId('record-panel')).toBeTruthy();
  });

  it('edits a track: name, color, role, trim, ducking, duplicate and delete', () => {
    const { project, keys, song } = songProject();
    const h = handlers();
    const { rerender } = render(<Inspector project={project} track={keys} clip={null} {...h} />);
    fireEvent.change(screen.getByDisplayValue('Keys'), { target: { value: 'Rhodes' } });
    expect(h.onTrack).toHaveBeenCalledWith({ name: 'Rhodes' }, `name-${keys.id}`);
    fireEvent.click(screen.getByLabelText(`Color ${TRACK_COLORS[3]}`));
    expect(h.onTrack).toHaveBeenCalledWith({ color: TRACK_COLORS[3] });
    const role = screen.getByText('Role').closest('label')!.querySelector('select')!;
    fireEvent.change(role, { target: { value: 'keys' } });
    expect(h.onTrack).toHaveBeenCalledWith({ role: 'keys' });
    fireEvent.change(role, { target: { value: '' } });
    expect(h.onTrack).toHaveBeenCalledWith({ role: undefined });
    fireEvent.change(range('Input trim'), { target: { value: '3' } });
    expect(h.onTrack).toHaveBeenCalledWith({ trimDb: 3 }, `trim-${keys.id}`);

    const duck = screen.getByText('Duck from').closest('label')!.querySelector('select')!;
    // Audio tracks can't feed a duck, and the track can't duck from itself.
    expect(within(duck).queryByText('Song')).toBeNull();
    expect(within(duck).queryByText('Keys')).toBeNull();
    const source = project.tracks.find((t) => t.id !== keys.id && t.id !== song.id && t.type !== 'master' && t.type !== 'audio');
    if (source) {
      fireEvent.change(duck, { target: { value: source.id } });
      expect(h.onTrack).toHaveBeenCalledWith({ duck: { sourceTrackId: source.id, depthDb: 6, releaseMs: 120 } });
    }
    fireEvent.change(duck, { target: { value: '' } });
    expect(h.onTrack).toHaveBeenCalledWith({ duck: undefined });

    rerender(<Inspector project={project} track={{ ...keys, duck: { sourceTrackId: 'x', depthDb: 4, releaseMs: 90 } }} clip={null} {...h} />);
    fireEvent.change(range('Duck depth'), { target: { value: '8' } });
    expect(h.onTrack).toHaveBeenCalledWith({ duck: { sourceTrackId: 'x', depthDb: 8, releaseMs: 90 } }, `duck-${keys.id}`);

    fireEvent.click(screen.getByText('Duplicate'));
    fireEvent.click(screen.getByText('Delete track'));
    expect(h.onDuplicateTrack).toHaveBeenCalledOnce();
    expect(h.onDeleteTrack).toHaveBeenCalledOnce();
  });

  it('edits an audio clip: name, gain, timing, fades, pitch, stretch, reverse and offset', () => {
    const { project, keys, clip } = songProject();
    const h = handlers();
    render(<Inspector project={project} track={keys} clip={clip} {...h} />);
    fireEvent.change(screen.getByDisplayValue(clip.name), { target: { value: 'Hook' } });
    expect(h.onClip).toHaveBeenCalledWith({ name: 'Hook' }, `cname-${clip.id}`);
    const cases: Array<[string, string, Record<string, unknown>, string]> = [
      ['Gain', '-3', { gain: -3 }, 'cgain'],
      ['Start', '4', { startBeat: 4 }, 'cstart'],
      ['Length', '8', { lengthBeats: 8 }, 'clen'],
      ['Fade in', '0.5', { fadeIn: 0.5 }, 'cfi'],
      ['Fade out', '1', { fadeOut: 1 }, 'cfo'],
      ['Pitch', '2', { pitch: 2 }, 'cpitch'],
      ['Stretch', '1.5', { timeStretch: 1.5 }, 'cstretch'],
      ['Offset', '0.25', { offset: 0.25 }, 'coff'],
    ];
    for (const [label, value, patch, key] of cases) {
      fireEvent.change(range(label), { target: { value } });
      expect(h.onClip).toHaveBeenCalledWith(patch, `${key}-${clip.id}`);
    }
    fireEvent.change(screen.getByLabelText('Fade shape'), { target: { value: 'equalPower' } });
    expect(h.onClip).toHaveBeenCalledWith({ fadeShape: 'equalPower' });
    fireEvent.change(screen.getByLabelText('Fade shape'), { target: { value: 'linear' } });
    expect(h.onClip).toHaveBeenCalledWith({ fadeShape: 'linear' });
    fireEvent.click(screen.getByLabelText('Reverse clip'));
    expect(h.onClip).toHaveBeenCalledWith({ reversed: true });

    fireEvent.click(screen.getByText('Follow tempo'));
    const follow = h.onClip.mock.calls.find((c) => c[1] === `cfollow-${clip.id}`);
    expect(follow && typeof follow[0].timeStretch).toBe('number');

    fireEvent.click(screen.getByText('Crossfade overlaps'));
    expect(h.onProject).toHaveBeenCalledOnce();
  });

  it('does not follow tempo when the clip has no known length in seconds', () => {
    const { project, keys, clip } = songProject();
    const h = handlers();
    render(<Inspector project={{ ...project, audioAssets: {} }} track={keys} clip={clip} {...h} />);
    fireEvent.click(screen.getByText('Follow tempo'));
    expect(h.onClip).not.toHaveBeenCalled();
  });

  it('keeps a session clip to length only and hides audio controls on a MIDI clip', () => {
    const { project, keys, clip } = songProject();
    const h = handlers();
    render(<Inspector project={project} track={keys} clip={{ ...clip, type: 'midi', slot: 0 } as typeof clip} {...h} />);
    expect(screen.queryByText('Start')).toBeNull();
    expect(screen.getByText('Length')).toBeTruthy();
    expect(screen.queryByText('Fade in')).toBeNull();
    expect(screen.queryByTestId('studio-split-stems')).toBeNull();
  });
});

describe('MasterPanel', () => {
  it('turns the mastering chain on and adds, edits, moves and removes master inserts', () => {
    const base = buildTemplate('empty');
    const project = { ...base, masterBus: { ...base.masterBus, inserts: [newDevice('eq3'), newDevice('compressor')] }, masteringChain: { ...base.masteringChain, enabled: false } };
    const onMastering = vi.fn();
    const onInserts = vi.fn();
    const { rerender } = render(<MasterPanel project={project} onMastering={onMastering} onInserts={onInserts} />);

    fireEvent.click(screen.getByLabelText(/Mastering chain/));
    expect(onMastering).toHaveBeenCalledWith(expect.objectContaining({ enabled: true }));
    expect(screen.queryByTestId('studio-mastering-chain')).toBeNull();

    fireEvent.click(screen.getByTestId('studio-master-add'));
    const menu = screen.getByRole('menu', { name: 'Add a device to the master' });
    fireEvent.click(within(menu).getAllByRole('menuitem')[0]);
    expect(onInserts.mock.calls.at(-1)![0]).toHaveLength(3);
    expect(screen.queryByRole('menu')).toBeNull();

    const inserts = screen.getByTestId('studio-master-inserts');
    fireEvent.click(within(inserts).getAllByTitle('Remove')[0]);
    expect(onInserts.mock.calls.at(-1)![0]).toHaveLength(1);
    fireEvent.click(within(inserts).getAllByTitle('Move later in the chain')[0]);
    expect(onInserts.mock.calls.at(-1)![0][1].type).toBe('eq3');
    const firstRange = inserts.querySelector('input[type="range"]') as HTMLInputElement;
    onInserts.mockClear();
    fireEvent.change(firstRange, { target: { value: String(Number(firstRange.min || 0) + Number(firstRange.step || 1)) } });
    expect(onInserts).toHaveBeenCalled();

    rerender(<MasterPanel project={{ ...project, masteringChain: { ...project.masteringChain, enabled: true } }} onMastering={onMastering} onInserts={onInserts} />);
    const chain = screen.getByTestId('studio-mastering-chain');
    expect(chain.children.length).toBeGreaterThan(0);
    const chainRange = chain.querySelector('input[type="range"]') as HTMLInputElement;
    onMastering.mockClear();
    fireEvent.change(chainRange, { target: { value: String(Number(chainRange.min || 0) + Number(chainRange.step || 1)) } });
    expect(onMastering).toHaveBeenCalled();
    onMastering.mockClear();
    fireEvent.click(within(chain).getAllByTitle('Move earlier in the chain').at(-1)!);
    expect(onMastering).toHaveBeenCalled();
  });
});
