/**
 * Dragging a clip onto another track: the target is the lane under the
 * pointer (lanes are taller when takes are open), and the lane says what a
 * drop will do before release.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/lib/daw/playback-engine', () => ({
  getStudioEngine: () => ({ getBeat: () => 0, isPlaying: false, trackPeakDb: () => -120, subscribe: () => () => {}, transportState: 'stopped', launchedClips: {} }),
}));

import { ArrangeView, type ArrangeViewProps } from '@/components/studio/daw/ArrangeView';
import { createAudioClip, createProject, createTrack } from '@/lib/daw/project';
import type { DAWProject } from '@/lib/daw/types';

function setup() {
  const vocal = createTrack('audio', 0, { name: 'Vocal' });
  const clip = createAudioClip(vocal, 0, 4, 'aud-1', 'Chop me');
  const keys = createTrack('instrument', 1, { name: 'Keys' });
  const sampler = createTrack('drums', 2, { name: 'Sampler', instrumentId: 'drums:sampler' });
  const other = createTrack('audio', 3, { name: 'Other' });
  const project: DAWProject = { ...createProject('t'), tracks: [{ ...vocal, clips: [clip] }, keys, sampler, other] };
  const onMoveClip = vi.fn();
  const fns = ['onSelectTrack', 'onSelectClip', 'onAddTrack', 'onCreateClip', 'onResizeClip', 'onPatchClip', 'onSeek', 'onSetLoop', 'onTrackChange', 'onDropFiles', 'onDropItem', 'onZoom', 'onTempo', 'onAuditionTake', 'onSwipeTake', 'onRenameTake', 'onDeleteTake', 'onStarTake', 'onCycleTake', 'onFlattenComp'];
  const props = { project, beatWidth: 20, selectedTrackId: null, selectedClipId: null, recordingTrackIds: [], audition: null, onMoveClip, ...Object.fromEntries(fns.map((f) => [f, vi.fn()])) } as unknown as ArrangeViewProps;
  render(<ArrangeView {...props} />);
  // Lane 1 is tall, as when its takes are open: 0-64, 64-200, 200-264, 264-328.
  const tops = [[0, 64], [64, 200], [200, 264], [264, 328]];
  screen.getAllByTestId('studio-lane').forEach((el, i) => {
    el.getBoundingClientRect = () => ({ top: tops[i][0], bottom: tops[i][1], height: tops[i][1] - tops[i][0], left: 0, right: 2000, width: 2000, x: 0, y: tops[i][0], toJSON: () => ({}) });
  });
  return { project, clip, sampler, keys, onMoveClip };
}

describe('dragging clips between tracks', () => {
  it('targets the lane under the pointer and offers to load the sampler', () => {
    const { clip, sampler, onMoveClip } = setup();
    fireEvent.pointerDown(screen.getByTestId('studio-clip'), { button: 0, clientX: 300, clientY: 10 });
    // A fixed 64px row guess would land on lane 3 here.
    fireEvent.pointerMove(window, { clientX: 300, clientY: 230 });
    expect(screen.getByTestId('studio-drop-hint').textContent).toBe('Load into this sampler');
    fireEvent.pointerUp(window);
    expect(onMoveClip).toHaveBeenCalledWith(clip.id, sampler.id, 0);
  });

  it('says why an audio clip cannot go on an instrument track', () => {
    const { keys, clip, onMoveClip } = setup();
    fireEvent.pointerDown(screen.getByTestId('studio-clip'), { button: 0, clientX: 300, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 300, clientY: 120 });
    expect(screen.getByTestId('studio-drop-hint').textContent).toMatch(/Audio clips go on audio tracks/);
    fireEvent.pointerUp(window);
    expect(onMoveClip).toHaveBeenCalledWith(clip.id, keys.id, 0);
  });

  it('shows no hint for a plain move to another audio track', () => {
    const { onMoveClip } = setup();
    fireEvent.pointerDown(screen.getByTestId('studio-clip'), { button: 0, clientX: 300, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 300, clientY: 300 });
    expect(screen.queryByTestId('studio-drop-hint')).toBeNull();
    fireEvent.pointerUp(window);
    expect(onMoveClip).toHaveBeenCalledWith(expect.any(String), expect.stringMatching(/^trk/), 0);
  });
});
