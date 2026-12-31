/** Playing a clip in from a MIDI keyboard, and taking it away as a MIDI file. */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/lib/daw/playback-engine', () => ({
  getStudioEngine: () => ({ getBeat: () => 0, isPlaying: true, subscribe: () => () => {}, transportState: 'playing', launchedClips: {} }),
}));

import { MidiClipPane } from '@/components/studio/daw/MidiClipPane';
import { addPlayableClip } from '@/components/studio/daw/ops';
import { createProject, createTrack } from '@/lib/daw/project';
import type { DAWProject } from '@/lib/daw/types';

type Input = { id: string; name: string; onmidimessage: ((e: { data: Uint8Array }) => void) | null };
afterEach(() => { vi.restoreAllMocks(); delete (navigator as { requestMIDIAccess?: unknown }).requestMIDIAccess; });

async function setup(kind: 'instrument' | 'drums', armed = true) {
  const inputs: Input[] = [{ id: 'a', name: 'Keys A', onmidimessage: null }, { id: 'b', name: 'Keys B', onmidimessage: null }];
  Object.defineProperty(navigator, 'requestMIDIAccess', { configurable: true, value: async () => ({ inputs: new Map(inputs.map((i) => [i.id, i])) }) });
  const track = { ...createTrack(kind, 0), armed };
  const project = addPlayableClip({ ...createProject('t'), tracks: [track] } as DAWProject, track.id, 4, 4).project;
  const state = { project, beat: 4 };
  const onAudition = vi.fn();
  function Host() {
    const [p, setP] = useState(project);
    state.project = p;
    return <MidiClipPane project={p} track={p.tracks[0]} clip={p.tracks[0].clips[0]} playing getBeat={() => state.beat} onEdit={(fn) => setP((cur) => fn(cur))} onAudition={onAudition} />;
  }
  const view = render(<Host />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'MIDI input' })); });
  const send = (beat: number, ...bytes: number[]) => act(() => { state.beat = beat; inputs.find((i) => i.onmidimessage)!.onmidimessage!({ data: new Uint8Array(bytes) }); });
  return { inputs, state, onAudition, send, view, notes: () => state.project.tracks[0].clips[0].midiNotes || [] };
}

describe('MIDI clip pane', () => {
  it('records what is played at the place in the clip it was played', async () => {
    const s = await setup('instrument');
    s.send(5, 0x90, 60, 90);
    s.send(6.5, 0x80, 60, 0);
    expect(s.onAudition).toHaveBeenCalledWith(60, 90);
    expect(s.notes()).toMatchObject([{ pitch: 60, velocity: 90, startBeat: 1, lengthBeats: 1.5 }]);
    s.send(20, 0x90, 62, 90); // past the end of the clip
    s.send(21, 0x80, 62, 0);
    expect(s.notes()).toHaveLength(1);
  });

  it('holds a note while the pedal is down', async () => {
    const s = await setup('instrument');
    s.send(4, 0xb0, 64, 127);
    s.send(4, 0x90, 67, 80);
    s.send(5, 0x80, 67, 0);
    expect(s.notes()).toHaveLength(0);
    s.send(7, 0xb0, 64, 0);
    expect(s.notes()).toMatchObject([{ pitch: 67, startBeat: 0, lengthBeats: 3 }]);
  });

  it('plays without recording when the track is not armed', async () => {
    const s = await setup('instrument', false);
    s.send(5, 0x90, 60, 90);
    s.send(6, 0x80, 60, 0);
    expect(s.onAudition).toHaveBeenCalled();
    expect(s.notes()).toHaveLength(0);
  });

  it('puts drum hits on the nearest pad step', async () => {
    const s = await setup('drums');
    s.send(5.02, 0x90, 36, 111);
    const pattern = Object.values(s.state.project.drumPatterns!)[0];
    expect(pattern.tracks[0].steps[4]).toMatchObject({ active: true, velocity: 111 });
    s.send(5, 0x90, 3, 111); // no pad has this note
    expect(Object.values(s.state.project.drumPatterns!)[0].tracks.flatMap((t) => t.steps.filter((x) => x.active))).toHaveLength(1);
  });

  it('listens to the chosen keyboard only, and lets go of it on close', async () => {
    const s = await setup('instrument');
    fireEvent.change(screen.getByLabelText('MIDI input'), { target: { value: 'b' } });
    expect(s.inputs[0].onmidimessage).toBeNull();
    expect(s.inputs[1].onmidimessage).not.toBeNull();
    s.view.unmount();
    expect(s.inputs[1].onmidimessage).toBeNull();
  });

  it('saves pads or notes as a real MIDI file, and shows the pads as notes', async () => {
    await setup('drums');
    let saved: Blob | null = null;
    const make = URL.createObjectURL, drop = URL.revokeObjectURL;
    URL.createObjectURL = ((b: Blob) => { saved = b; return 'blob:x'; }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = () => {};
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Download MIDI' }));
      expect(click).toHaveBeenCalledTimes(1);
      expect(saved!.type).toBe('audio/midi');
      expect(saved!.size).toBeGreaterThan(20);
    } finally { URL.createObjectURL = make; URL.revokeObjectURL = drop; }
    fireEvent.click(screen.getByRole('button', { name: 'Notes' }));
    expect(screen.getByTestId('piano-roll-grid')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Steps' }));
    expect(screen.getByTestId('studio-step-grid')).toBeTruthy();
  });
});
