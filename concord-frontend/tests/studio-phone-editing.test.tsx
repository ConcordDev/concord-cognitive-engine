/**
 * Editing a song with a finger. A scroll must never place, move or change
 * anything; a tap does; and Undo, Delete and Clear are on screen beside it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useState } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';

vi.mock('@/components/studio/daw/useCompact', () => ({ useCompact: () => true }));
vi.mock('@/lib/daw/playback-engine', () => ({
  getStudioEngine: () => ({ getBeat: () => 5, isPlaying: false, trackPeakDb: () => -120, subscribe: () => () => {}, transportState: 'stopped', launchedClips: {} }),
}));

import { ArrangeView, HOLD_MS, type ArrangeViewProps } from '@/components/studio/daw/ArrangeView';
import { MidiClipPane } from '@/components/studio/daw/MidiClipPane';
import { addPlayableClip } from '@/components/studio/daw/ops';
import { createMidiClip, createProject, createTrack } from '@/lib/daw/project';
import type { DAWProject, MIDINote } from '@/lib/daw/types';

const finger = (clientX: number, clientY: number) => ({ button: 0, pointerType: 'touch', clientX, clientY });
/** The browser sends no click after a scroll, and cancels the pointer it took over. */
const swipe = (el: Element, dx: number, dy: number) => {
  fireEvent.pointerDown(el, finger(100, 100));
  fireEvent.pointerMove(el, finger(100 + dx, 100 + dy));
  fireEvent.pointerCancel(el, finger(100 + dx, 100 + dy));
};
const tap = (el: Element, x = 100, y = 100) => {
  fireEvent.pointerDown(el, finger(x, y));
  fireEvent.pointerUp(el, finger(x, y));
  fireEvent.click(el, { clientX: x, clientY: y });
};

beforeEach(() => window.localStorage.clear());
afterEach(() => vi.useRealTimers());

function pane(kind: 'drums' | 'instrument', notes: MIDINote[] = []) {
  const track = createTrack(kind, 0);
  let project: DAWProject = { ...createProject('t'), tracks: [track] };
  if (kind === 'drums') project = addPlayableClip(project, track.id, 0, 4).project;
  else project = { ...project, tracks: [{ ...track, clips: [{ ...createMidiClip(track, 0, 8), midiNotes: notes }] }] };
  const state = { project };
  const history = { canUndo: true, canRedo: false, undo: vi.fn(), redo: vi.fn() };
  const onInstrument = vi.fn();
  const onAudition = vi.fn();
  function Host() {
    const [p, setP] = useState(project);
    state.project = p;
    return <MidiClipPane project={p} track={p.tracks[0]} clip={p.tracks[0].clips[0]} playing={false} getBeat={() => 0} onEdit={(fn) => setP((cur) => fn(cur))} onAudition={onAudition} onInstrument={onInstrument} history={history} />;
  }
  render(<Host />);
  return {
    history, onInstrument, onAudition,
    notes: () => state.project.tracks[0].clips[0].midiNotes || [],
    hits: () => Object.values(state.project.drumPatterns || {})[0].tracks.flatMap((t) => t.steps.filter((s) => s.active)).length,
    rows: () => Object.values(state.project.drumPatterns || {})[0].tracks,
  };
}
const n = (id: string, pitch: number, startBeat: number): MIDINote => ({ id, pitch, startBeat, lengthBeats: 1, velocity: 100, channel: 0 });

describe('drum pads', () => {
  it('open ready to tap, with undo, clear and the row controls in reach', () => {
    const p = pane('drums');
    const kick = screen.getByRole('button', { name: 'Kick step 1, off' });
    swipe(kick, -80, 0);
    expect(p.hits()).toBe(0);
    fireEvent.click(kick);
    fireEvent.click(screen.getByRole('button', { name: 'Snare step 5, off' }));
    expect(p.hits()).toBe(2);
    fireEvent.click(screen.getByTestId('edit-undo'));
    expect(p.history.undo).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Redo' })).toHaveProperty('disabled', true);

    const row = within(screen.getByTestId('studio-row-keys')); // the row last touched: the snare
    fireEvent.click(row.getByRole('button', { name: 'Clear row' }));
    expect(p.hits()).toBe(1);
    fireEvent.click(row.getByRole('button', { name: 'Mute' }));
    expect(p.rows().some((r) => r.mute)).toBe(true);
    const before = p.rows().length;
    fireEvent.click(row.getByRole('button', { name: 'Remove row' }));
    expect(p.rows().length).toBe(before - 1);
    fireEvent.click(screen.getByTestId('edit-clear'));
    expect(p.hits()).toBe(0);
  });

  it('keep the finer controls behind Tools, where a sideways swipe leaves the velocities alone', () => {
    const p = pane('drums');
    fireEvent.click(screen.getByRole('button', { name: 'Kick step 1, off' }));
    expect(screen.queryByLabelText('Step count')).toBeNull();
    fireEvent.click(screen.getByTestId('edit-tools'));
    expect(screen.getByLabelText('Step count')).toBeTruthy();
    const lane = screen.getByTestId('studio-velocity-lane');
    lane.getBoundingClientRect = () => ({ left: 90, right: 700, top: 60, bottom: 160, width: 610, height: 100, x: 90, y: 60, toJSON: () => ({}) });
    const vel = () => p.rows()[0].steps[0].velocity;
    const was = vel();
    fireEvent.pointerDown(lane, finger(100, 100));
    fireEvent.pointerMove(lane, finger(125, 103));
    fireEvent.pointerUp(lane, finger(125, 103));
    expect(vel()).toBe(was);
    fireEvent.pointerDown(lane, finger(100, 100));
    fireEvent.pointerMove(lane, finger(102, 140));
    fireEvent.pointerUp(lane, finger(102, 140));
    expect(vel()).toBeLessThan(40);
  });
});

describe('notes', () => {
  it('scrolling adds nothing; a tap adds one; tapping it offers to delete it', () => {
    const p = pane('instrument');
    const grid = screen.getByTestId('piano-roll-grid');
    swipe(grid, 0, -120);
    swipe(grid, -120, 0);
    expect(p.notes()).toHaveLength(0);
    tap(grid);
    expect(p.notes()).toHaveLength(1);
    tap(grid, 300, 160);
    expect(p.notes()).toHaveLength(2);
    expect(screen.queryByTestId('edit-delete')).toBeNull();
    tap(screen.getAllByTestId('studio-note')[0]);
    fireEvent.click(screen.getByTestId('edit-delete'));
    expect(p.notes()).toHaveLength(1);
    fireEvent.click(screen.getByTestId('edit-clear'));
    expect(p.notes()).toHaveLength(0);
  });

  it('a swipe that starts on a note leaves it; a picked note drags; a taken-over drag puts it back', () => {
    const p = pane('instrument', [n('a', 60, 0), n('b', 64, 2)]);
    const first = () => screen.getAllByTestId('studio-note')[0];
    fireEvent.pointerDown(first(), finger(100, 100));
    fireEvent.pointerMove(window, finger(300, 100));
    fireEvent.pointerUp(window, finger(300, 100));
    expect(p.notes()[0].startBeat).toBe(0);
    tap(first());
    fireEvent.pointerDown(first(), finger(100, 100));
    fireEvent.pointerMove(window, finger(103, 101)); // a finger is never quite still
    fireEvent.pointerUp(window, finger(103, 101));
    expect(p.notes()[0].startBeat).toBe(0);
    fireEvent.pointerDown(first(), finger(100, 100));
    fireEvent.pointerMove(window, finger(188, 100));
    fireEvent.pointerCancel(window, finger(188, 100));
    expect(p.notes()[0].startBeat).toBe(0);
    fireEvent.pointerDown(first(), finger(100, 100));
    fireEvent.pointerMove(window, finger(188, 100));
    fireEvent.pointerUp(window, finger(188, 100));
    expect(p.notes()[0].startBeat).toBe(1);
    // Tapping the empty grid lets go of it instead of adding another.
    tap(screen.getByTestId('piano-roll-grid'));
    expect(p.notes()).toHaveLength(2);
    expect(screen.queryByTestId('edit-delete')).toBeNull();
  });

  it('a drawn lane ignores a sideways swipe and follows an upward one', () => {
    const p = pane('instrument', [n('a', 60, 0)]);
    fireEvent.click(screen.getByTestId('edit-tools'));
    const lane = screen.getByTestId('velocity-lane');
    lane.getBoundingClientRect = () => ({ left: 0, right: 400, top: 0, bottom: 64, width: 400, height: 64, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.pointerDown(lane, finger(2, 40));
    fireEvent.pointerMove(lane, finger(40, 42));
    expect(p.notes()[0].velocity).toBe(100);
    fireEvent.pointerDown(lane, finger(2, 40));
    fireEvent.pointerMove(lane, finger(2, 60));
    expect(p.notes()[0].velocity).toBeLessThan(30);
  });

  it('a key sounds on a tap, not on a scroll past it', () => {
    const p = pane('instrument');
    const key = screen.getByRole('button', { name: 'C4' });
    swipe(key, 0, 60);
    expect(p.onAudition).not.toHaveBeenCalled();
    tap(key);
    expect(p.onAudition).toHaveBeenCalledWith(60, 100);
  });

  it('the sound can be changed right above the notes, kits for drums and instruments for the rest', () => {
    const p = pane('instrument');
    const pick = screen.getByTestId('studio-clip-sound') as HTMLSelectElement;
    const ids = [...pick.options].map((o) => o.value);
    expect(ids).toContain('rec:grand-piano');
    expect(ids.some((id) => id.startsWith('drums:'))).toBe(false);
    fireEvent.change(pick, { target: { value: 'rec:flute' } });
    expect(p.onInstrument).toHaveBeenCalledWith('rec:flute');
  });
});

describe('timeline', () => {
  function timeline(picked: 'clip' | 'track' | null) {
    const keys = createTrack('instrument', 0, { name: 'Keys' });
    const clip = createMidiClip(keys, 0, 4);
    const project: DAWProject = { ...createProject('t'), tracks: [{ ...keys, clips: [clip] }] };
    const fns = ['onSelectTrack', 'onSelectClip', 'onAddTrack', 'onCreateClip', 'onMoveClip', 'onResizeClip', 'onPatchClip', 'onSeek', 'onSetLoop', 'onTrackChange', 'onDropFiles', 'onDropItem', 'onZoom', 'onTempo', 'onAuditionTake', 'onSwipeTake', 'onRenameTake', 'onDeleteTake', 'onStarTake', 'onCycleTake', 'onFlattenComp', 'onDuplicateClip', 'onDeleteClip', 'onOpen'];
    const f = Object.fromEntries(fns.map((x) => [x, vi.fn()])) as Record<string, ReturnType<typeof vi.fn>>;
    render(<ArrangeView {...({ project, beatWidth: 20, selectedTrackId: picked ? keys.id : null, selectedClipId: picked === 'clip' ? clip.id : null, recordingTrackIds: [], audition: null, ...f } as unknown as ArrangeViewProps)} />);
    return { ...f, clip, keys, el: screen.getByTestId('studio-clip'), lane: screen.getByTestId('studio-lane') };
  }

  it('a swipe across a clip or a lane changes nothing; a tap picks', () => {
    const t = timeline(null);
    swipe(t.el, 90, 0);
    swipe(t.lane, -90, 0);
    expect(t.onMoveClip).not.toHaveBeenCalled();
    expect(t.onSelectClip).not.toHaveBeenCalled();
    tap(t.el);
    expect(t.onSelectClip).toHaveBeenCalledWith(t.clip.id);
    tap(t.lane);
    expect(t.onSelectClip).toHaveBeenLastCalledWith(null);
  });

  it('a picked clip lifts when held, and only then', () => {
    vi.useFakeTimers();
    const t = timeline('clip');
    fireEvent.pointerDown(t.el, finger(100, 10));
    fireEvent.pointerMove(window, finger(160, 10));
    act(() => { vi.advanceTimersByTime(HOLD_MS + 50); });
    fireEvent.pointerUp(window, finger(160, 10));
    expect(t.onMoveClip).not.toHaveBeenCalled();

    fireEvent.pointerDown(t.el, finger(100, 10));
    act(() => { vi.advanceTimersByTime(HOLD_MS + 50); });
    const held = new Event('touchmove', { bubbles: true, cancelable: true });
    t.el.dispatchEvent(held);
    expect(held.defaultPrevented).toBe(true); // the page stays still under a lifted clip
    fireEvent.pointerMove(window, finger(180, 10));
    fireEvent.pointerUp(window, finger(180, 10));
    expect(t.onMoveClip).toHaveBeenCalledWith(t.clip.id, t.keys.id, 4);
    const free = new Event('touchmove', { bubbles: true, cancelable: true });
    t.el.dispatchEvent(free);
    expect(free.defaultPrevented).toBe(false);
  });

  it('edits, copies and deletes the picked clip from the bottom of the screen', () => {
    const t = timeline('clip');
    fireEvent.click(screen.getByTestId('studio-clip-edit'));
    expect(t.onOpen).toHaveBeenCalledWith('editor');
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }));
    expect(t.onDuplicateClip).toHaveBeenCalledWith(t.clip.id);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(t.onDeleteClip).toHaveBeenCalledWith(t.clip.id);
  });

  it('a picked track offers notes at the playhead and its sound', () => {
    const t = timeline('track');
    fireEvent.click(screen.getByRole('button', { name: 'Add notes to Keys' }));
    expect(t.onCreateClip).toHaveBeenCalledWith(t.keys.id, 4);
    fireEvent.click(screen.getByRole('button', { name: 'Sound' }));
    expect(t.onOpen).toHaveBeenCalledWith('devices');
  });
});
