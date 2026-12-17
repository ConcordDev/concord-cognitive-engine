/**
 * Bringing a finished song in: the "Break down a song" start card hands the
 * chosen file to the studio, and an audio clip's inspector offers "Split into
 * stems" (or shows the split's progress while it runs).
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { username: 'dutch' } }) }));
vi.mock('@/lib/daw/studio-api', () => ({ studioTransport: { list: () => Promise.resolve([]) } }));

import { Opener } from '@/components/studio/daw/Opener';
import { Inspector } from '@/components/studio/daw/Inspector';
import { buildTemplate } from '@/lib/daw/templates';
import { createTrack } from '@/lib/daw/project';
import * as ops from '@/components/studio/daw/ops';

describe('Break down a song', () => {
  it('passes the picked song to the studio', async () => {
    const onBreakdown = vi.fn();
    render(<Opener onOpenProject={() => {}} onNew={() => {}} onBreakdown={onBreakdown} opening={null} />);
    expect(screen.getByTestId('studio-breakdown').textContent).toMatch(/Break down a song/);
    const file = new File([new Uint8Array(8)], 'Naz.mp3', { type: 'audio/mpeg' });
    fireEvent.change(screen.getByLabelText('Choose a song to break down'), { target: { files: [file] } });
    expect(onBreakdown).toHaveBeenCalledWith(file);
  });

  it('is not offered where the studio has no way to split', () => {
    render(<Opener onOpenProject={() => {}} onNew={() => {}} opening={null} />);
    expect(screen.queryByTestId('studio-breakdown')).toBeNull();
  });
});

describe('Split into stems in the clip inspector', () => {
  const setup = () => {
    const base = buildTemplate('empty');
    const t = createTrack('audio', base.tracks.length, { name: 'Song' });
    const r = ops.addAudioClip({ ...base, tracks: [...base.tracks, t] }, t.id, 0, 16, 'aud_song', 'Song.mp3');
    const clip = r.clip!;
    const track = r.project.tracks.find((x) => x.id === t.id)!;
    const noop = () => {};
    return { project: r.project, track, clip, props: { recorder: { state: { prefs: { countInBars: 0 } } } as never, onTrack: noop, onClip: noop, onDeleteTrack: noop, onDuplicateTrack: noop, onTransport: noop } };
  };

  it('offers the split on an audio clip', () => {
    const { project, track, clip, props } = setup();
    const onSplitStems = vi.fn();
    render(<Inspector project={project} track={{ ...track, type: 'midi' }} clip={clip} {...props} onSplitStems={onSplitStems} />);
    fireEvent.click(screen.getByTestId('studio-split-stems'));
    expect(onSplitStems).toHaveBeenCalledOnce();
  });

  it('shows progress instead of the button while splitting', () => {
    const { project, track, clip, props } = setup();
    render(<Inspector project={project} track={{ ...track, type: 'midi' }} clip={clip} {...props} splitting="Splitting into stems" />);
    expect(screen.queryByTestId('studio-split-stems')).toBeNull();
    expect(screen.getByRole('status').textContent).toMatch(/Splitting into stems/);
  });
});
