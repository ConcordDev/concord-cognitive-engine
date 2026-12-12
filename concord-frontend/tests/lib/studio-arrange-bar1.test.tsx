/**
 * The arrange view opens at bar 1, right after the track headers, and the
 * playhead and clips never draw over the header column.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';

const engine = { beat: 0, isPlaying: false };
vi.mock('@/lib/daw/playback-engine', () => ({
  getStudioEngine: () => ({ getBeat: () => engine.beat, get isPlaying() { return engine.isPlaying; }, trackPeakDb: () => -120, subscribe: () => () => {}, transportState: 'stopped', launchedClips: {} }),
}));

import { ArrangeView, followScrollLeft, HEADER_W, type ArrangeViewProps } from '@/components/studio/daw/ArrangeView';
import { createMidiClip, createProject, createTrack } from '@/lib/daw/project';
import type { DAWProject } from '@/lib/daw/types';

let frames: FrameRequestCallback[] = [];
beforeEach(() => {
  engine.beat = 0; engine.isPlaying = false; frames = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
});
afterEach(() => { vi.unstubAllGlobals(); });

function tick() { const f = frames; frames = []; act(() => { f.forEach((cb) => cb(0)); }); }

function makeProject(id: string): DAWProject {
  const kit = createTrack('drums', 0, { name: '808 Kit' });
  const clip = { ...createMidiClip(kit, 0, 4), name: '808 Kit' };
  return { ...createProject(id), id, tracks: [{ ...kit, clips: [clip] }] };
}

function props(project: DAWProject): ArrangeViewProps {
  const fns = ['onSelectTrack', 'onSelectClip', 'onAddTrack', 'onCreateClip', 'onResizeClip', 'onPatchClip', 'onMoveClip', 'onSeek', 'onSetLoop', 'onTrackChange', 'onDropFiles', 'onDropItem', 'onZoom', 'onTempo', 'onAuditionTake', 'onSwipeTake', 'onRenameTake', 'onDeleteTake', 'onStarTake', 'onCycleTake', 'onFlattenComp'];
  return { project, beatWidth: 28, selectedTrackId: null, selectedClipId: null, recordingTrackIds: [], audition: null, ...Object.fromEntries(fns.map((f) => [f, vi.fn()])) } as unknown as ArrangeViewProps;
}

function sizeScroller(el: HTMLElement, clientWidth: number) {
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: clientWidth });
}

describe('followScrollLeft', () => {
  it('leaves the view alone while the playhead is visible', () => {
    expect(followScrollLeft(0, 0, 900)).toBeNull();
    expect(followScrollLeft(400, 0, 900)).toBeNull();
  });

  it('pages forward when the playhead nears the right edge', () => {
    const next = followScrollLeft(680, 0, 900); // lane view is 692 px wide
    expect(next).toBe(600);
  });

  it('brings bar 1 back when the playhead returns to the start', () => {
    expect(followScrollLeft(0, 224, 900)).toBe(0);
  });

  it('settles in a narrow column instead of paging every frame', () => {
    const cw = HEADER_W + 120; // only 120 px of lane is visible
    const first = followScrollLeft(110, 0, cw);
    expect(first).not.toBeNull();
    // Right after paging, the same playhead is in view.
    expect(followScrollLeft(110, first as number, cw)).toBeNull();
  });

  it('does nothing when no lane is visible', () => {
    expect(followScrollLeft(50, 0, HEADER_W - 10)).toBeNull();
  });
});

describe('arrange view opens at bar 1', () => {
  it('resets the scroll when another project opens', () => {
    const { rerender } = render(<ArrangeView {...props(makeProject('p1'))} />);
    const sc = screen.getByTestId('studio-arrange');
    sc.scrollLeft = 224;
    rerender(<ArrangeView {...props(makeProject('p2'))} />);
    expect(sc.scrollLeft).toBe(0);
  });

  it('scrolls back to bar 1 when Stop returns the playhead to the start', () => {
    render(<ArrangeView {...props(makeProject('p1'))} />);
    const sc = screen.getByTestId('studio-arrange');
    sizeScroller(sc, HEADER_W + 300);
    engine.isPlaying = true; engine.beat = 10; tick(); // x = 280, past the right edge
    expect(sc.scrollLeft).toBeGreaterThan(0);
    engine.isPlaying = false; engine.beat = 0; tick();
    expect(sc.scrollLeft).toBe(0);
  });

  it('hides the playhead rather than draw it over the track headers', () => {
    const { container } = render(<ArrangeView {...props(makeProject('p1'))} />);
    const sc = screen.getByTestId('studio-arrange');
    sizeScroller(sc, HEADER_W + 2000);
    sc.scrollLeft = 300;
    engine.beat = 2; tick(); // x = 56, left of the visible lane
    const playhead = container.querySelector('.bg-emerald-300') as HTMLElement;
    expect(playhead.style.visibility).toBe('hidden');
  });

  it('gives the header column a solid background so clips do not show through', () => {
    render(<ArrangeView {...props(makeProject('p1'))} />);
    expect(screen.getByTestId('studio-track-header-cell').className).toContain('bg-[var(--bo-panel)]');
  });
});
