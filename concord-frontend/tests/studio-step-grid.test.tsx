import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { StepGrid } from '@/components/studio/daw/StepGrid';
import { createMidiClip, createProject, createTrack } from '@/lib/daw/project';
import { emptyPattern, patternToNotes, rowPitch } from '@/lib/daw/drum-steps';
import { DRUM_LANES } from '@/lib/daw/presets';
import type { DAWProject } from '@/lib/daw/types';

function setup(withPattern = true) {
  const track = createTrack('drums', 0);
  const clip = createMidiClip(track, 0, 4);
  const base = createProject('t');
  let project: DAWProject = { ...base, tracks: [{ ...track, clips: [clip] }] };
  if (withPattern) {
    clip.patternId = 'p';
    project = { ...project, drumPatterns: { p: emptyPattern('p', 16) }, tracks: [{ ...track, clips: [{ ...clip }] }] };
  }
  const state = { project };
  const onAudition = vi.fn();
  function Host() {
    const [p, setP] = useState(project);
    state.project = p;
    const t = p.tracks[0];
    const c = t.clips[0];
    return <StepGrid project={p} track={t} clip={c} onEdit={(fn) => setP((cur) => fn(cur))} onAudition={onAudition} />;
  }
  render(<Host />);
  const pattern = () => {
    const id = state.project.tracks[0].clips[0].patternId;
    return id ? state.project.drumPatterns![id] : undefined;
  };
  return { state, pattern, onAudition };
}

describe('drum step grid', () => {
  it('makes a pattern from a clip without one', () => {
    const { pattern } = setup(false);
    fireEvent.click(screen.getByText('Make 16-step pattern'));
    expect(pattern()?.steps).toBe(16);
    expect(screen.getAllByTestId('studio-step-row')).toHaveLength(DRUM_LANES.length);
  });

  it('places a plain hit, then a roll with the roll tool', () => {
    const { pattern } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Kick step 1, off' }));
    expect(pattern()!.tracks[0].steps[0]).toMatchObject({ active: true });
    expect(pattern()!.tracks[0].steps[0].ratchet).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: 'Roll ×3' }));
    const hat = DRUM_LANES.findIndex((l) => l.pitch === 42);
    const hatName = DRUM_LANES[hat].name;
    fireEvent.click(screen.getByRole('button', { name: `${hatName} step 5, off` }));
    expect(pattern()!.tracks[hat].steps[4]).toMatchObject({ active: true, ratchet: 3 });
    expect(screen.getByRole('button', { name: `${hatName} step 5, on, roll of 3` })).toBeTruthy();
    expect(patternToNotes(pattern()!).filter((n) => n.pitch === 42)).toHaveLength(3);
    // Same tool on the same roll clears it.
    fireEvent.click(screen.getByRole('button', { name: `${hatName} step 5, on, roll of 3` }));
    expect(pattern()!.tracks[hat].steps[4].active).toBe(false);
  });

  it('sets swing, step size and step count on the pattern', () => {
    const { pattern } = setup();
    fireEvent.change(screen.getByLabelText('Pattern swing'), { target: { value: '60' } });
    expect(pattern()!.swing).toBe(60);
    fireEvent.change(screen.getByLabelText('Step size'), { target: { value: '1/16 T' } });
    expect(pattern()!.resolution).toBeCloseTo(1 / 6);
    fireEvent.change(screen.getByLabelText('Step count'), { target: { value: '24' } });
    expect(pattern()!.steps).toBe(24);
    expect(pattern()!.tracks[0].steps).toHaveLength(24);
  });

  it('adds a row with a stock sound, swaps a row sound, and removes a row', () => {
    const { pattern, state, onAudition } = setup();
    fireEvent.change(screen.getByLabelText('Add a row'), { target: { value: 'perc-cowbell' } });
    const rows = pattern()!.tracks;
    expect(rows).toHaveLength(DRUM_LANES.length + 1);
    const added = rowPitch(rows.at(-1), rows.length - 1);
    expect(state.project.tracks[0].drumPads?.[String(added)]?.sound).toBe('perc-cowbell');

    fireEvent.change(screen.getByLabelText('Sound for Kick'), { target: { value: 'kick-trap-punch' } });
    expect(state.project.tracks[0].drumPads?.['36']).toMatchObject({ sound: 'kick-trap-punch' });
    expect(onAudition).toHaveBeenLastCalledWith(36, 110);
    // Back to the kit's own voice clears the pad.
    const kickRow = screen.getAllByTestId('studio-step-row')[0];
    fireEvent.change(within(kickRow).getByRole('combobox'), { target: { value: '' } });
    expect(state.project.tracks[0].drumPads?.['36']).toBeUndefined();

    const before = pattern()!.tracks.length;
    fireEvent.click(screen.getAllByRole('button', { name: /^Remove .* row$/ })[1]);
    expect(pattern()!.tracks).toHaveLength(before - 1);
    expect(pattern()!.tracks.map((r, i) => rowPitch(r, i))).not.toContain(DRUM_LANES[1].pitch);
  });

  it('mutes a row without losing its steps', () => {
    const { pattern } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Kick step 1, off' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mute Kick' }));
    expect(pattern()!.tracks[0]).toMatchObject({ mute: true });
    expect(pattern()!.tracks[0].steps[0].active).toBe(true);
    expect(patternToNotes(pattern()!)).toHaveLength(0);
  });

  it('edits the selected row level, pan and tune on its pad', () => {
    const { state } = setup();
    fireEvent.change(screen.getByLabelText('Sound for Kick'), { target: { value: 'kick-trap-punch' } });
    fireEvent.change(screen.getByLabelText('Pad tune'), { target: { value: '-5' } });
    fireEvent.change(screen.getByLabelText('Pad level'), { target: { value: '-6' } });
    fireEvent.change(screen.getByLabelText('Pad pan'), { target: { value: '-40' } });
    expect(state.project.tracks[0].drumPads?.['36']).toMatchObject({ sound: 'kick-trap-punch', tune: -5, gain: -6, pan: -0.4 });
  });

  it('tunes and lengthens a built-in pad without a sound, and caps a sound at its own length', () => {
    const { state } = setup();
    fireEvent.change(screen.getByLabelText('Pad tune'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Pad length'), { target: { value: '1' } });
    expect(state.project.tracks[0].drumPads?.['36']).toMatchObject({ tune: 3, decay: 2 });
    expect(screen.getByTestId('studio-pad-length').textContent).toBe('2.00×');
    fireEvent.change(screen.getByLabelText('Sound for Kick'), { target: { value: 'kick-trap-punch' } });
    expect((screen.getByLabelText('Pad length') as HTMLInputElement).max).toBe('0');
    expect(state.project.tracks[0].drumPads?.['36']).toMatchObject({ sound: 'kick-trap-punch', tune: 3 });
    expect(state.project.tracks[0].drumPads?.['36']?.decay).toBeUndefined();
    fireEvent.change(screen.getByLabelText('Pad length'), { target: { value: '-1' } });
    expect(state.project.tracks[0].drumPads?.['36']?.decay).toBe(0.5);
  });

  it('draws velocities across steps in the lane', () => {
    const { pattern } = setup();
    const lane = screen.getByTestId('studio-velocity-lane');
    lane.getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 44, width: 400, height: 44, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.pointerDown(lane, { clientX: 1, clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(lane, { clientX: 23, clientY: 22, pointerId: 1 });
    fireEvent.pointerUp(lane, { pointerId: 1 });
    const steps = pattern()!.tracks[0].steps;
    expect(steps[0].velocity).toBe(127);
    expect(steps[1].velocity).toBe(64);
    expect(steps[2].velocity).toBe(100);
  });

  it('sets a roll and velocity on the picked step', () => {
    const { pattern } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Kick step 3, off' }));
    fireEvent.change(screen.getByLabelText('Step roll'), { target: { value: '6' } });
    fireEvent.change(screen.getByLabelText('Step velocity'), { target: { value: '30' } });
    expect(pattern()!.tracks[0].steps[2]).toMatchObject({ active: true, ratchet: 6, velocity: 30 });
  });
});
