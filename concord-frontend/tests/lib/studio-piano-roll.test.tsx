// Piano roll: a bigger editor that keeps its grid, keyboard lengthen and
// duplicate, one controller lane that follows the scroll, and every drum row.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { createMidiClip, createTrack } from '@/lib/daw/project';
import type { DAWClip, MIDINote } from '@/lib/daw/types';
import { PianoRoll } from '@/components/studio/daw/PianoRoll';
import { EditorDock, DOCK_EXPANDED } from '@/components/studio/daw/EditorDock';
import {
  barBeats, defaultView, drumRowsFor, duplicateNotes, loadView, resizeNotes, sanitizeView, saveView,
  shiftNotes, shiftRows, transposeNotes,
} from '@/lib/daw/note-edit';
import { emptyPattern } from '@/lib/daw/drum-steps';

vi.mock('@/lib/daw/playback-engine', () => ({
  getStudioEngine: () => ({ getBeat: () => 0, subscribe: () => () => {}, transportState: 'stopped', launchedClips: {} }),
}));

const note = (id: string, pitch: number, startBeat: number, lengthBeats = 0.25): MIDINote => ({ id, pitch, startBeat, lengthBeats, velocity: 100, channel: 0 });

beforeEach(() => {
  window.localStorage.clear();
  cleanup();
});

describe('note edits', () => {
  const notes = [note('a', 60, 1, 1), note('b', 64, 2, 0.5), note('c', 67, 3)];

  it('moves a selection without squashing it at the clip start', () => {
    const out = shiftNotes(notes, ['a', 'b'], -2);
    expect(out.map((n) => n.startBeat)).toEqual([0, 1, 3]);
    expect(shiftNotes(notes, ['c'], 0.25).find((n) => n.id === 'c')?.startBeat).toBe(3.25);
  });

  it('lengthens and shortens, never below the minimum', () => {
    expect(resizeNotes(notes, ['a'], 0.25, 0.0625)[0].lengthBeats).toBe(1.25);
    expect(resizeNotes(notes, ['b'], -1, 0.0625)[1].lengthBeats).toBe(0.0625);
  });

  it('transposes within MIDI range and moves drum hits by row', () => {
    expect(transposeNotes([note('x', 125, 0)], ['x'], 12)[0].pitch).toBe(127);
    const rows = [36, 38, 42];
    expect(shiftRows([note('k', 36, 0)], ['k'], rows, 1)[0].pitch).toBe(38);
    expect(shiftRows([note('h', 42, 0)], ['h'], rows, 1)[0].pitch).toBe(42);
  });

  it('duplicates the selection right after itself, on the grid', () => {
    let n = 0;
    const r = duplicateNotes(notes, ['a', 'b'], 0.25, () => `copy${++n}`);
    // The selection runs from beat 1 to 2.5, so the copy starts 1.5 beats later.
    expect(r.ids).toEqual(['copy1', 'copy2']);
    expect(r.notes.slice(3).map((x) => [x.pitch, x.startBeat])).toEqual([[60, 2.5], [64, 3.5]]);
  });

  it('counts beats in a bar from the time signature', () => {
    expect(barBeats([4, 4])).toBe(4);
    expect(barBeats([3, 4])).toBe(3);
    expect(barBeats([6, 8])).toBe(3);
    expect(barBeats(undefined)).toBe(4);
  });

  it('shows pattern rows, kit lanes and any pitch a note uses', () => {
    const pattern = emptyPattern('p1', 16);
    const rows = drumRowsFor(pattern, [note('z', 70, 0)]);
    const pitches = rows.map((r) => r.pitch);
    expect(pitches).toContain(36);
    expect(pitches).toContain(70);
    expect(new Set(pitches).size).toBe(pitches.length);
    expect(rows.find((r) => r.pitch === 70)?.label).toBe('Note 70');
  });
});

describe('remembered view', () => {
  it('fills bad values from the defaults and keeps drums on velocity', () => {
    expect(sanitizeView({ grid: 0.3, bw: 999, rowH: 2, lane: 'bend' }, false)).toEqual({ grid: 0.25, bw: 160, rowH: 8, lane: 'bend' });
    expect(sanitizeView({ lane: 'bend' }, true).lane).toBe('velocity');
    expect(sanitizeView(null, true)).toEqual(defaultView(true));
  });

  it('stores drum and melodic views separately', () => {
    saveView(false, { grid: 0.5, bw: 60, rowH: 18, lane: 'cc1' });
    expect(loadView(false)).toEqual({ grid: 0.5, bw: 60, rowH: 18, lane: 'cc1' });
    expect(loadView(true)).toEqual(defaultView(true));
  });
});

function setup(opts: { notes?: MIDINote[]; drums?: boolean; clipPatch?: Partial<DAWClip> } = {}) {
  const track = createTrack(opts.drums ? 'drums' : 'instrument', 0);
  const clip = { ...createMidiClip(track, 0, 16, opts.notes || []), ...opts.clipPatch };
  const onChange = vi.fn();
  const onClipChange = vi.fn();
  const utils = render(
    <PianoRoll track={track} clip={clip} songKey="C" songScale="major" onChange={onChange} onClipChange={onClipChange} onAudition={() => {}} />,
  );
  return { ...utils, track, clip, onChange, onClipChange };
}

const selectNote = (i = 0) => fireEvent.keyDown(screen.getAllByTestId('studio-note')[i], { key: 'Enter' });

describe('piano roll', () => {
  it('keeps the grid when the clip editor reopens', () => {
    const a = setup();
    fireEvent.change(screen.getByLabelText('Grid'), { target: { value: '0.5' } });
    a.unmount();
    setup();
    expect((screen.getByLabelText('Grid') as HTMLSelectElement).value).toBe('0.5');
  });

  it('lengthens with Shift+Right and takes a fine step with Alt', () => {
    const { onChange } = setup({ notes: [note('a', 60, 1, 1)] });
    selectNote();
    fireEvent.keyDown(window, { key: 'ArrowRight', shiftKey: true });
    expect(onChange.mock.calls[0][0][0].lengthBeats).toBe(1.25);
    expect(onChange.mock.calls[0][1]).toBe('resize');
    fireEvent.keyDown(window, { key: 'ArrowRight', altKey: true });
    expect(onChange.mock.calls[1][0][0].startBeat).toBe(1.0625);
  });

  it('duplicates with ⌘D and clears the selection with Esc', () => {
    const { onChange } = setup({ notes: [note('a', 60, 0, 1)] });
    selectNote();
    fireEvent.keyDown(window, { key: 'd', metaKey: true });
    const next = onChange.mock.calls[0][0] as MIDINote[];
    expect(next).toHaveLength(2);
    expect(next[1].startBeat).toBe(1);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getAllByTestId('studio-note').every((el) => el.getAttribute('aria-pressed') === 'false')).toBe(true);
  });

  it('adds to the selection with Shift-click instead of dragging', () => {
    const { onChange } = setup({ notes: [note('a', 60, 0), note('b', 62, 1)] });
    selectNote(0);
    fireEvent.pointerDown(screen.getAllByTestId('studio-note')[1], { button: 0, shiftKey: true });
    expect(screen.getAllByTestId('studio-note').map((el) => el.getAttribute('aria-pressed'))).toEqual(['true', 'true']);
    fireEvent.keyDown(window, { key: 'ArrowUp' });
    expect((onChange.mock.calls[0][0] as MIDINote[]).map((n) => n.pitch)).toEqual([61, 63]);
  });

  it('moves drum hits between rows with the up and down arrows', () => {
    const { onChange } = setup({ drums: true, notes: [note('k', 36, 0)] });
    selectNote();
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(onChange.mock.calls[0][0][0].pitch).toBe(38);
  });

  it('makes rows taller or shorter and remembers it', () => {
    const a = setup();
    const row = () => screen.getByRole('button', { name: 'C4' }) as HTMLElement;
    expect(row().style.height).toBe('14px');
    fireEvent.click(screen.getByTestId('rows-shorter'));
    expect(row().style.height).toBe('12px');
    a.unmount();
    setup();
    expect(row().style.height).toBe('12px');
  });

  it('has one controller lane that writes where you click, even when scrolled', () => {
    const { onClipChange } = setup();
    expect(screen.getByTestId('velocity-lane')).toBeTruthy();
    expect(screen.queryByTestId('cc-lane')).toBeNull();
    fireEvent.change(screen.getByLabelText('Controller lane'), { target: { value: 'cc1' } });
    const scroller = screen.getByTestId('piano-roll-scroll');
    scroller.scrollLeft = 96;
    fireEvent.scroll(scroller);
    fireEvent.pointerDown(screen.getByTestId('cc-lane'), { clientX: 0, clientY: 0 });
    // 96 px at 48 px per beat is beat 2.
    expect(onClipChange).toHaveBeenCalledWith({ ccLanes: [{ cc: 1, points: [{ beat: 2, value: 127 }] }] });
  });

  it('draws bend points offset by the scroll', () => {
    setup({ clipPatch: { pitchBend: [{ beat: 4, value: 0 }] } });
    fireEvent.change(screen.getByLabelText('Controller lane'), { target: { value: 'bend' } });
    const scroller = screen.getByTestId('piano-roll-scroll');
    scroller.scrollLeft = 48;
    fireEvent.scroll(scroller);
    expect((screen.getByTestId('bend-point') as HTMLElement).style.left).toBe('144px');
  });

  it('shows extra drum rows passed in, so no hit is hidden', () => {
    const track = createTrack('drums', 0);
    const clip = createMidiClip(track, 0, 4, [note('z', 70, 0)]);
    render(
      <PianoRoll track={track} clip={clip} drumRows={drumRowsFor(undefined, clip.midiNotes || [])} onChange={() => {}} onClipChange={() => {}} onAudition={() => {}} />,
    );
    expect(screen.getByRole('button', { name: 'Note 70' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Note 70, step 1' })).toBeTruthy();
  });
});

describe('editor dock', () => {
  it('expands, shrinks back and remembers its height', () => {
    const a = render(<EditorDock id="produce" defaultPct={40} testId="dock"><div /></EditorDock>);
    const dock = () => screen.getByTestId('dock');
    expect(dock().getAttribute('data-dock-pct')).toBe('40');
    fireEvent.click(screen.getByRole('button', { name: 'Expand editor' }));
    expect(dock().getAttribute('data-dock-pct')).toBe(String(DOCK_EXPANDED));
    fireEvent.click(screen.getByRole('button', { name: 'Shrink editor' }));
    expect(dock().getAttribute('data-dock-pct')).toBe('40');
    fireEvent.keyDown(screen.getByRole('separator', { name: 'Resize editor' }), { key: 'ArrowUp' });
    expect(dock().getAttribute('data-dock-pct')).toBe('45');
    a.unmount();
    render(<EditorDock id="produce" defaultPct={40} testId="dock"><div /></EditorDock>);
    expect(dock().getAttribute('data-dock-pct')).toBe('45');
  });
});
