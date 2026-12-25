import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/daw/playback-engine', () => ({ getStudioEngine: () => ({ setProject: () => {}, ctx: {} }) }));
vi.mock('@/lib/daw/worklets/load-pitch-worklet', () => ({ ensurePitchWorklet: async () => true }));
// The device's store copies what it is given, as the browser's does.
const { server, local } = vi.hoisted(() => {
  const kept = new Map<string, unknown>();
  return {
    server: { created: 0 },
    local: { putAudio: async () => 0, getAudio: async () => undefined, putJournal: async (e: { key: string }) => { kept.set(e.key, structuredClone(e)); }, getJournal: async (k: string) => structuredClone(kept.get(k)), deleteJournal: async (k: string) => { kept.delete(k); } } as never as import('@/lib/daw/persistence').LocalStore,
  };
});
vi.mock('@/lib/daw/studio-api', () => ({
  browserLocalStore: local,
  studioTransport: { create: async (p: { title?: string }) => ({ id: `proj_${++server.created}`, name: p.title, rev: 1, updatedAt: new Date().toISOString() }), save: async (p: { id: string }) => ({ id: p.id, name: 'Song', rev: 2, updatedAt: new Date().toISOString() }) },
}));

import { UndoKeys } from '@/components/studio/booth/UndoKeys';
import { useStudioProject } from '@/components/studio/daw/useStudioProject';
import { describeChange } from '@/lib/daw/describe-change';
import { createHistory, pushHistory, recallHistory, replaceAll, undo } from '@/lib/daw/history';
import { createMidiClip, createProject, createTrack, normalizeProject, snapshotForSave } from '@/lib/daw/project';
import { keepSteps, recallSteps } from '@/lib/daw/undo-memory';
import type { DAWProject, DAWTrack } from '@/lib/daw/types';

const song = (id = 'proj_9'): DAWProject => {
  const p = createProject('Night bus'), t = createTrack('midi', 0, { name: 'Drums' });
  return { ...p, id, tracks: [{ ...t, clips: [{ ...createMidiClip(t, 0, 4, []), name: 'Beat' }] }] };
};
const track = (p: DAWProject, patch: Partial<DAWTrack>): DAWProject => ({ ...p, tracks: p.tracks.map((t, i) => (i ? t : { ...t, ...patch })) });

describe('naming a step', () => {
  const a = song(), t = a.tracks[0], c = t.clips[0];
  it.each([
    [track(a, { mute: true }), 'Muted Drums'],
    [track(a, { solo: true }), 'Soloed Drums'],
    [track(a, { armed: !t.armed }), t.armed ? 'Disarmed Drums' : 'Armed Drums'],
    [track(a, { volume: -9 }), 'Changed the volume of Drums'],
    [track(a, { pan: 0.4 }), 'Changed the pan of Drums'],
    [track(a, { name: 'Kit' }), 'Renamed “Drums”'],
    [track(a, { instrumentId: 'x' }), 'Changed the sound of Drums'],
    [track(a, { clips: [] }), 'Removed a clip from Drums'],
    [track(a, { clips: [...t.clips, { ...c, id: 'n1' }, { ...c, id: 'n2' }] }), 'Added 2 clips to Drums'],
    [track(a, { clips: [{ ...c, startBeat: 8 }] }), 'Moved “Beat”'],
    [track(a, { clips: [{ ...c, lengthBeats: 8 }] }), 'Changed “Beat”'],
    [track(a, { clips: [{ ...c, id: 'other' }] }), 'Changed the clips on Drums'],
    [{ ...a, tracks: [] }, 'Removed Drums'],
    [{ ...a, tracks: [...a.tracks, createTrack('audio', 1, { name: 'Voice' })] }, 'Added Voice'],
    [{ ...a, bpm: 141 }, `Tempo ${a.bpm} to 141`],
    [{ ...a, title: 'Day bus' }, 'Renamed the song'],
    [{ ...a, lyrics: 'la' }, 'Changed the lyrics'],
    [{ ...a, key: 'F#' }, 'Changed the key'],
    [{ ...a, timeSignature: [3, 4] as [number, number] }, 'Changed the time signature'],
    [{ ...a, transport: { ...a.transport, loopEnabled: true } }, 'Turned the loop on'],
    [{ ...a, transport: { ...a.transport, loopEnd: 99 } }, 'Moved the loop'],
    [{ ...a, transport: { ...a.transport, swing: 33 } }, 'Changed the swing'],
    [{ ...a, masterBus: { ...a.masterBus, volume: -3 } }, 'Changed the master channel'],
    [{ ...a }, 'Changed the song'],
  ])('%#', (b, text) => { expect(describeChange(a, b as DAWProject)).toBe(text); });
  it('names the drum and the step', () => {
    const step = (active: boolean) => ({ active, velocity: 100, probability: 100 }), row = (name: string, on: number[], more = {}) => ({ id: name, name, steps: [0, 1, 2, 3].map((i) => step(on.includes(i))), ...more });
    const beat = (...tracks: unknown[]) => ({ ...a, drumPatterns: { p1: { id: 'p1', name: 'Four', steps: 4, resolution: 0.25, tracks } } }) as unknown as DAWProject;
    const was = beat(row('Kick', [0]), row('Clap', [2]));
    expect(describeChange(was, beat(row('Kick', [0, 1]), row('Clap', [2])))).toBe('Placed Kick on step 2');
    expect(describeChange(was, beat(row('Kick', []), row('Clap', [2])))).toBe('Cleared Kick on step 1');
    expect(describeChange(was, beat(row('Kick', [1, 2]), row('Clap', [2])))).toBe('Changed Kick in “Four”');
    expect(describeChange(was, beat(row('Kick', [0]), row('Clap', [2], { mute: true })))).toBe('Muted Clap in “Four”');
    expect(describeChange(was, beat(row('Kick', [1]), row('Clap', [0])))).toBe('Changed the beat “Four”');
    expect(describeChange(was, beat(row('Kick', [0])))).toBe('Removed a row in “Four”');
    expect(describeChange(a, was)).toBe('Added the beat “Four”');
  });
  it('sees no change in an equal copy of a track', () => {
    expect(describeChange(a, { ...a, tracks: JSON.parse(JSON.stringify(a.tracks)), bpm: 99 })).toMatch(/^Tempo/);
  });
});

describe('history', () => {
  it('cannot undo a fact from the server, only an edit', () => {
    let h = pushHistory(createHistory({ id: 'local_1', n: 1 }), { id: 'local_1', n: 2 });
    h = replaceAll(h, (p) => ({ ...p, id: 'proj_1' }));
    expect(undo(h).present).toEqual({ id: 'proj_1', n: 1 });
  });
  it('puts earlier steps underneath, and drops a redo that no longer follows', () => {
    const fresh = createHistory(5);
    expect(recallHistory(fresh, [3, 4], [6])).toMatchObject({ past: [3, 4], future: [6] });
    expect(recallHistory(pushHistory(fresh, 7), [3, 4], [6])).toMatchObject({ past: [3, 4, 5], present: 7, future: [] });
  });
});

describe('steps that outlive the page', () => {
  it('come back for the same song, and not for one changed elsewhere', async () => {
    const a = song('proj_mem'), b = track(a, { mute: true });
    await keepSteps(local, b, { past: [a], future: [] });
    expect((await recallSteps(local, JSON.parse(JSON.stringify(b))))?.past[0].tracks[0].mute).toBe(false);
    expect(await recallSteps(local, { ...b, bpm: 77 })).toBeNull();
    expect(await recallSteps(local, song('proj_other'))).toBeNull();
  });
});

describe('the song in the editor', () => {
  beforeEach(() => { server.created = 0; });
  it('undoes after leaving and opening it again', async () => {
    const start = song('proj_again'), one = renderHook(() => useStudioProject(start, 1));
    await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
    act(() => one.result.current.edit((p) => track(p, { mute: true })));
    act(() => one.result.current.edit((p) => ({ ...p, bpm: 155 })));
    const left = normalizeProject(snapshotForSave(one.result.current.project), 'x'); one.unmount();
    const two = renderHook(() => useStudioProject(left, 1));
    await waitFor(() => expect(two.result.current.canUndo).toBe(true));
    expect(two.result.current.steps().map((s) => s.text)).toEqual([`Tempo ${start.bpm} to 155`, 'Muted Drums']);
    act(() => two.result.current.undoTo(2));
    expect([two.result.current.project.tracks[0].mute, two.result.current.project.bpm, two.result.current.canUndo]).toEqual([false, start.bpm, false]);
    act(() => two.result.current.redo());
    expect(two.result.current.project.tracks[0].mute).toBe(true);
    two.unmount();
  });
  it('keeps one song when a step from before its first save is undone', async () => {
    const h = renderHook(() => useStudioProject(song('local_new'), 0));
    act(() => h.result.current.edit((p) => track(p, { solo: true })));
    await act(async () => { await h.result.current.saveNow(); });
    expect(h.result.current.project.id).toBe('proj_1');
    act(() => h.result.current.undo());
    expect(h.result.current.project.id).toBe('proj_1');
    await act(async () => { await h.result.current.saveNow(); });
    expect(server.created).toBe(1);
    h.unmount();
  });
  it('can undo bringing back an old version', () => {
    const h = renderHook(() => useStudioProject(song('proj_v'), 3));
    act(() => h.result.current.load({ ...song('proj_v'), title: 'Older' }, 4));
    expect(h.result.current.project.title).toBe('Older');
    act(() => h.result.current.undo());
    expect(h.result.current.project.title).toBe('Night bus');
    h.unmount();
  });
});

describe('the Undo key', () => {
  const steps = [{ at: 1, text: 'Changed the beat “Kick”' }, { at: 0, text: 'Muted Drums' }];
  it('names what it takes back, says so, and goes back further', () => {
    const on = { onUndo: vi.fn(), onUndoTo: vi.fn(), onRedo: vi.fn() };
    render(<UndoKeys canUndo canRedo steps={(n = 30) => steps.slice(0, n)} {...on} />);
    fireEvent.click(screen.getByRole('button', { name: 'Undo: changed the beat “Kick”' }));
    expect(on.onUndo).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status').textContent).toBe('Took back: changed the beat “Kick”');
    fireEvent.click(screen.getByRole('button', { name: 'Earlier steps' }));
    fireEvent.click(screen.getByRole('button', { name: /Muted Drums/ }));
    expect(on.onUndoTo).toHaveBeenCalledWith(2);
    expect(screen.queryByText(/Pick a step/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Earlier steps' }));
    fireEvent.keyDown(screen.getByText(/Pick a step/), { key: 'Escape' });
    expect(screen.queryByText(/Pick a step/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Earlier steps' }));
    fireEvent.pointerDown(document.body);
    expect(screen.queryByText(/Pick a step/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
    expect(on.onRedo).toHaveBeenCalled();
  });
  it('rests when there is nothing to take back', () => {
    render(<UndoKeys canUndo={false} canRedo={false} steps={() => []} onUndo={vi.fn()} onUndoTo={vi.fn()} onRedo={vi.fn()} />);
    expect((screen.getByRole('button', { name: 'Undo' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
