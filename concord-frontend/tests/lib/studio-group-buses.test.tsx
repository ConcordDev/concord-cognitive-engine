import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MixerPanel } from '@/components/studio/daw/MixerPanel';
import { NEW_GROUP, addGroupBus, groupMembers, groupNameFor, isGroupBus, isReturnBus, wouldLoop } from '@/lib/daw/groups';
import { audibleIds, buildRoutePlan } from '@/lib/daw/routing';
import { createBus, createProject, createTrack, normalizeProject, snapshotForSave } from '@/lib/daw/project';
import type { DAWProject, DAWTrack } from '@/lib/daw/types';

vi.mock('@/lib/daw/playback-engine', async (orig) => ({
  ...(await orig<typeof import('@/lib/daw/playback-engine')>()),
  getStudioEngine: () => ({ getBeat: () => 0, isPlaying: false, subscribe: () => () => {}, transportState: 'stopped', launchedClips: {} }),
}));

function song() {
  const kick = { ...createTrack('drums', 0, { name: 'Kick' }), role: 'kick' as const };
  const snare = createTrack('drums', 1, { name: 'Snare' });
  const vox = createTrack('audio', 2, { name: 'Lead vox', role: 'vocal' });
  const verb = createBus(3, 'Reverb');
  const base: DAWProject = { ...createProject('Song'), tracks: [kick, snare, vox, verb] };
  return { base, kick, snare, vox, verb };
}

const byName = (p: DAWProject, name: string) => p.tracks.find((t) => t.name === name) as DAWTrack;

describe('group buses', () => {
  it('names a group for the track it is made from and routes that track into it', () => {
    const { base, kick } = song();
    const { project, busId } = addGroupBus(base, kick.id);
    const bus = project.tracks.find((t) => t.id === busId)!;
    expect(bus.name).toBe('Drums bus');
    expect(bus.type).toBe('bus');
    expect(isGroupBus(bus)).toBe(true);
    expect(bus.role).toBe('drums');
    expect(bus.color).toBe(kick.color);
    expect(bus.outputTarget).toBe('master');
    expect(byName(project, 'Kick').outputTarget).toBe(busId);
    expect(groupMembers(project, busId).map((t) => t.name)).toEqual(['Kick']);
  });

  it('gives a second drums group its own name, and an empty group a plain one', () => {
    const { base, kick, snare } = song();
    const one = addGroupBus(base, kick.id).project;
    const two = addGroupBus(one, snare.id).project;
    expect(two.tracks.filter((t) => isGroupBus(t)).map((t) => t.name)).toEqual(['Drums bus', 'Drums bus 2']);
    const empty = addGroupBus(base);
    expect(empty.project.tracks.at(-1)!.name).toBe('Group');
    expect(groupMembers(empty.project, empty.busId)).toEqual([]);
    expect(groupNameFor('vocal')).toBe('Vocals bus');
  });

  it('nests: a group made from a track already in a group feeds that group', () => {
    const { base, kick } = song();
    const outer = addGroupBus(base, kick.id);
    const inner = addGroupBus(outer.project, kick.id);
    const innerBus = inner.project.tracks.find((t) => t.id === inner.busId)!;
    expect(innerBus.outputTarget).toBe(outer.busId);
    expect(byName(inner.project, 'Kick').outputTarget).toBe(inner.busId);
    expect(buildRoutePlan(inner.project.tracks).direct[kick.id].destId).toBe(inner.busId);
    expect(buildRoutePlan(inner.project.tracks).direct[inner.busId].destId).toBe(outer.busId);
  });

  it('treats an existing bus with no role as a return', () => {
    const { verb } = song();
    expect(isReturnBus(verb)).toBe(true);
    expect(isGroupBus(verb)).toBe(false);
  });

  it('spots a route that would feed a bus back into itself', () => {
    const { base, kick } = song();
    const outer = addGroupBus(base, kick.id);
    const inner = addGroupBus(outer.project, kick.id);
    expect(wouldLoop(inner.project, outer.busId, inner.busId)).toBe(true);
    expect(wouldLoop(inner.project, inner.busId, outer.busId)).toBe(false);
    expect(wouldLoop(inner.project, outer.busId, outer.busId)).toBe(true);
  });

  it('keeps the group role when the song is saved and reopened', () => {
    const { base, kick } = song();
    const { project, busId } = addGroupBus(base, kick.id);
    const reopened = normalizeProject(JSON.parse(JSON.stringify(snapshotForSave(project))));
    expect(isGroupBus(reopened.tracks.find((t) => t.id === busId))).toBe(true);
  });
});

describe('solo with groups', () => {
  it('soloing a group plays everything routed through it and mutes the rest', () => {
    const { base, kick, snare, vox, verb } = song();
    const { project, busId } = addGroupBus(base, kick.id);
    let proj = { ...project, tracks: project.tracks.map((t) => (t.id === snare.id ? { ...t, outputTarget: busId } : t)) };
    proj = { ...proj, tracks: proj.tracks.map((t) => (t.id === busId ? { ...t, solo: true } : t)) };
    const heard = audibleIds(proj.tracks);
    expect(heard.has(kick.id)).toBe(true);
    expect(heard.has(snare.id)).toBe(true);
    expect(heard.has(busId)).toBe(true);
    expect(heard.has(vox.id)).toBe(false);
    expect(heard.has(verb.id)).toBe(false);
  });

  it('soloing a track in a group keeps the group playing', () => {
    const { base, kick, snare } = song();
    const { project, busId } = addGroupBus(base, kick.id);
    const tracks = project.tracks.map((t) => (t.id === kick.id ? { ...t, solo: true } : t));
    const heard = audibleIds(tracks);
    expect([...heard].sort()).toEqual([busId, kick.id].sort());
    expect(heard.has(snare.id)).toBe(false);
  });

  it('soloing a return that nothing outputs into changes nothing, as before', () => {
    const { base, verb } = song();
    const tracks = base.tracks.map((t) => (t.id === verb.id ? { ...t, solo: true } : t));
    expect(audibleIds(tracks).size).toBe(4);
  });
});

function mixer(project: DAWProject, selected: string | null) {
  const onAddReturn = vi.fn();
  const onTrack = vi.fn();
  render(<MixerPanel project={project} selectedTrackId={selected} onSelectTrack={() => {}} onTrack={onTrack} onMasterVolume={() => {}} onToggleMastering={() => {}} onAddReturn={onAddReturn} onAutomation={() => {}} />);
  return { onAddReturn, onTrack };
}

describe('mixer routing', () => {
  it('adds an empty group bus from its button', () => {
    const { base } = song();
    const { onAddReturn } = mixer(base, null);
    fireEvent.click(screen.getByTestId('studio-add-group'));
    expect(onAddReturn).toHaveBeenCalledWith('group');
  });

  it('makes a new group from a track’s Output menu', () => {
    const { base, snare } = song();
    const { onAddReturn, onTrack } = mixer(base, snare.id);
    fireEvent.change(screen.getByLabelText('Snare output'), { target: { value: NEW_GROUP } });
    expect(onAddReturn).toHaveBeenCalledWith('group', snare.id);
    expect(onTrack).not.toHaveBeenCalled();
  });

  it('lists groups and returns apart in Output, and only returns in Send', () => {
    const { base, snare } = song();
    const { project } = addGroupBus(base);
    mixer(project, snare.id);
    const out = screen.getByLabelText('Snare output');
    expect(within(out).getByRole('group', { name: 'Groups' }).textContent).toBe('Group');
    expect(within(out).getByRole('group', { name: 'Returns' }).textContent).toBe('Reverb');
    const send = screen.getByLabelText('Snare add send');
    expect(within(send).getAllByRole('option').map((o) => o.textContent)).toEqual(['Add…', 'Reverb']);
  });

  it('shows how many tracks play through a group', () => {
    const { base, kick, snare } = song();
    const { project, busId } = addGroupBus(base, kick.id);
    const routed = { ...project, tracks: project.tracks.map((t) => (t.id === snare.id ? { ...t, outputTarget: busId } : t)) };
    mixer(routed, null);
    expect(screen.getByTestId('studio-group-tag').textContent).toBe('Group · 2 in');
  });

  it('leaves out buses that would loop back from a group’s Output', () => {
    const { base, kick } = song();
    const outer = addGroupBus(base, kick.id);
    const inner = addGroupBus(outer.project, kick.id);
    mixer(inner.project, outer.busId);
    const out = screen.getByLabelText('Drums bus output');
    const names = within(out).getAllByRole('option').map((o) => o.textContent);
    expect(names).not.toContain('Drums bus 2');
    expect(names).not.toContain('Drums bus');
  });
});
