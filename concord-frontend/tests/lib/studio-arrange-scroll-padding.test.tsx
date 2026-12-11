/**
 * Anything the browser scrolls into view in the arrange view (a lane, a
 * focused clip) lands beside the pinned track headers and ruler, so adding
 * the first clip never parks bar 1 under the headers.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/lib/daw/playback-engine', () => ({
  getStudioEngine: () => ({ getBeat: () => 0, isPlaying: false, trackPeakDb: () => -120, subscribe: () => () => {}, transportState: 'stopped', launchedClips: {} }),
}));

import { ArrangeView, HEADER_W, RULER_H, type ArrangeViewProps } from '@/components/studio/daw/ArrangeView';
import { createProject, createTrack } from '@/lib/daw/project';

function props(): ArrangeViewProps {
  const bass = createTrack('midi', 0, { name: '808 Bass' });
  const project = { ...createProject('p1'), id: 'p1', tracks: [bass] };
  const fns = ['onSelectTrack', 'onSelectClip', 'onAddTrack', 'onCreateClip', 'onResizeClip', 'onPatchClip', 'onMoveClip', 'onSeek', 'onSetLoop', 'onTrackChange', 'onDropFiles', 'onDropItem', 'onZoom', 'onTempo', 'onAuditionTake', 'onSwipeTake', 'onRenameTake', 'onDeleteTake', 'onStarTake', 'onCycleTake', 'onFlattenComp'];
  return { project, beatWidth: 28, selectedTrackId: null, selectedClipId: null, recordingTrackIds: [], audition: null, ...Object.fromEntries(fns.map((f) => [f, vi.fn()])) } as unknown as ArrangeViewProps;
}

describe('arrange view scroll padding', () => {
  it('keeps scrolled-to lanes and clips clear of the track headers', () => {
    render(<ArrangeView {...props()} />);
    const sc = screen.getByTestId('studio-arrange');
    expect(sc.style.scrollPaddingLeft).toBe(`${HEADER_W}px`);
  });

  it('keeps them clear of the ruler too', () => {
    render(<ArrangeView {...props()} />);
    expect(screen.getByTestId('studio-arrange').style.scrollPaddingTop).toBe(`${RULER_H}px`);
  });
});
