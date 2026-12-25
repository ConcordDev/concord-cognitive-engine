/** Saving a song to the server, and putting a finished one in the marketplace. */
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Call = { action: string; input: Record<string, unknown>; background: boolean };
const net = vi.hoisted(() => ({
  calls: [] as Call[],
  posts: [] as Array<{ url: string; body: unknown }>,
  puts: [] as string[],
  answer: (() => ({ ok: true, result: {} })) as (c: Call) => unknown,
  post: ((_u: string) => ({})) as (url: string) => unknown,
  terms: {} as unknown,
  journal: new Map<string, unknown>(),
}));
vi.mock('@/lib/api/client', () => ({
  lensRun: async (a: string | { action: string; input: Record<string, unknown> }, action?: string, input?: Record<string, unknown>) => {
    const c: Call = typeof a === 'string' ? { action: action!, input: input!, background: false } : { action: a.action, input: a.input, background: true };
    net.calls.push(c);
    return { data: net.answer(c) };
  },
  api: {
    get: async (url: string) => { if (net.terms instanceof Error) throw net.terms; return { data: url.includes('studio-terms') ? net.terms : new ArrayBuffer(4) }; },
    post: async (url: string, body: unknown) => { net.posts.push({ url, body }); return { data: net.post(url) }; },
    put: async (url: string) => { net.puts.push(url); return {}; },
  },
}));
vi.mock('@/lib/daw/audio-store', () => ({
  putAudio: async () => {}, getAudio: async () => undefined,
  putJournal: async (e: { key: string }) => { net.journal.set(e.key, e); }, getJournal: async (k: string) => net.journal.get(k), deleteJournal: async (k: string) => { net.journal.delete(k); },
}));
vi.mock('@/lib/daw/playback-engine', () => ({ getStudioEngine: () => ({ setProject: () => {}, ctx: {} }) }));
vi.mock('@/lib/daw/render', () => ({
  exportProject: async () => ({ mix: { name: 'Song.wav', blob: new Blob(['x'], { type: 'audio/wav' }) }, stems: [] }),
  renderProject: async () => ({ channels: [new Float32Array(8)], sampleRate: 44100 }),
}));
vi.mock('@/lib/daw/mp3-encode', async (orig) => ({ ...(await orig<object>()), encodeMp3OffThread: async () => new Uint8Array(4), mp3Blob: () => new Blob(['m'], { type: 'audio/mpeg' }) }));
vi.mock('@/components/studio/daw/Dialogs', async (orig) => ({ ...(await orig<object>()), uploadMixToLibrary: async () => 'dtu_master' }));

import { PublishDialog } from '@/components/studio/daw/PublishDialog';
import { useStudioProject } from '@/components/studio/daw/useStudioProject';
import { setGuestMode } from '@/lib/guest-bridge';
import { assetMeta, createAudioClip, createMidiClip, createProject, createTrack, note } from '@/lib/daw/project';
import { studioTransport } from '@/lib/daw/studio-api';
import type { DAWProject } from '@/lib/daw/types';

const song = (id = 'proj_1'): DAWProject => {
  const p = createProject('Night drive');
  const t = createTrack('instrument', 0);
  return { ...p, id, tracks: [{ ...t, clips: [createMidiClip(t, 0, 16, [note(60, 0, 2, 100)])] }] };
};

beforeEach(() => {
  net.calls.length = 0; net.posts.length = 0; net.puts.length = 0; net.journal.clear();
  net.terms = { ok: true, paidSales: false, combinedRate: 0.06, marketplaceFeeRate: 0.04, universalFeeRate: 0.02, exampleAmount: 1, exampleFee: 0.06, exampleNet: 0.94, minPaidPrice: 1, note: '', paymentPath: '' };
  net.answer = (c) => ({ ok: true, result: { project: { id: c.action === 'project-create' ? 'proj_new' : 'proj_1', name: 'x', updatedAt: '', rev: 2 } } });
  net.post = () => ({});
});
afterEach(() => setGuestMode(false));

describe('saving', () => {
  it('creates a new song on the server, then saves edits to it', async () => {
    const h = renderHook(() => useStudioProject(song('local_1'), 0));
    let ok: boolean | undefined;
    await act(async () => { ok = await h.result.current.saved(); });
    expect(ok).toBe(true);
    expect(h.result.current.project.id).toBe('proj_new');
    act(() => h.result.current.edit((p) => ({ ...p, bpm: 101 })));
    await act(async () => { await h.result.current.saveNow(); });
    expect(net.calls.map((c) => c.action)).toEqual(['project-create', 'project-save']);
    expect(net.calls[1].input).toMatchObject({ id: 'proj_new', bpm: 101, baseRev: 2 });
    act(() => h.result.current.undo());
    expect(h.result.current.project.bpm).toBe(120);
    act(() => h.result.current.redo());
    expect(h.result.current.project.bpm).toBe(101);
    act(() => h.result.current.load(song('proj_new'), 7));
    expect(h.result.current.rev()).toBe(7);
    h.unmount();
  });

  it('is not "saved" when the server refuses, or when nobody is signed in', async () => {
    net.answer = () => ({ ok: false, error: 'No room left', status: 400 });
    const h = renderHook(() => useStudioProject(song('local_1'), 0));
    await act(async () => { expect(await h.result.current.saved()).toBe(false); });
    expect(h.result.current.save).toMatchObject({ status: 'error', error: 'No room left' });
    h.unmount();

    setGuestMode(true);
    net.calls.length = 0;
    const g = renderHook(() => useStudioProject(song('local_2'), 0));
    await act(async () => { expect(await g.result.current.saved()).toBe(false); });
    expect(g.result.current.save.status).toBe('device');
    expect(net.calls).toHaveLength(0);
    expect(net.journal.has('project:local_2')).toBe(true);
    g.unmount();
  });

  it('asks for projects, versions and files, and reads the answers', async () => {
    net.answer = (c) => {
      if (c.action === 'project-list') return { ok: true, result: { projects: [{ id: 'proj_1' }] } };
      if (c.action === 'project-get') return { ok: false, error: 'project not found' };
      if (c.action === 'project-versions') return { ok: true, result: { versions: [{ id: 'v1' }] } };
      if (c.action === 'project-snapshot') return { ok: true, result: { version: { id: 'v2' } } };
      return { ok: true, result: {} };
    };
    expect(await studioTransport.list()).toHaveLength(1);
    expect(await studioTransport.get('gone')).toBeNull();
    expect(await studioTransport.versions('proj_1')).toEqual([{ id: 'v1' }]);
    expect(await studioTransport.snapshot('proj_1', 'mix 1')).toEqual({ id: 'v2' });
    await studioTransport.delete('proj_1');
    const seen: number[] = [];
    await studioTransport.uploadAudio('proj_1', 'a 1', new Uint8Array(10), (f) => seen.push(f));
    expect(net.puts).toEqual(['/api/studio/audio/proj_1/a%201']);
    expect(seen.at(-1)).toBe(1);
    expect((await studioTransport.downloadAudio('proj_1', 'a1'))!.byteLength).toBe(4);
    await expect(studioTransport.create({ ...song(), title: ' ' })).rejects.toThrow(/title/);
    await expect(studioTransport.create({ ...song(), bpm: 5 })).rejects.toThrow(/Tempo/);
  });
});

describe('publishing', () => {
  const open = async (p: DAWProject) => {
    render(<PublishDialog project={p} getAudio={() => new Map()} onClose={() => {}} />);
    const go = screen.getByTestId('studio-publish-run');
    await waitFor(() => expect((go as HTMLButtonElement).disabled).toBe(false));
    return go;
  };
  const artist = () => screen.getAllByRole('textbox').find((e) => /artist/i.test(e.closest('label')?.textContent || ''))!;

  it('lists a finished song with its master and preview, and can take it down', async () => {
    net.post = (u) => (u.includes('artifact/upload') ? { ok: true, dtuId: 'dtu_preview' } : u.includes('studio-publish') ? { ok: true, path: '/m/1', listing: { id: 'L1' } } : { ok: true });
    const go = await open(song());
    fireEvent.click(go);
    expect(screen.getByText('Title and artist are required.')).toBeTruthy();
    fireEvent.change(artist(), { target: { value: 'Naz' } });
    fireEvent.click(go);
    await screen.findByTestId('studio-publish-done');
    expect(net.posts.find((x) => x.url.includes('studio-publish'))!.body).toMatchObject({ title: 'Night drive', artist: 'Naz', price: 0, masterArtifactId: 'dtu_master', previewArtifactId: 'dtu_preview' });
    fireEvent.click(screen.getByTestId('studio-publish-unlist'));
    await screen.findByText(/no longer public/);
  });

  it('will not publish the demo song as somebody else’s', async () => {
    const p = song();
    const t = createTrack('audio', 1);
    const meta = { ...assetMeta('song_demons_drums', 'Drums', [new Float32Array(8)], 44100), stockId: 'demo-song:drums' };
    const go = await open({ ...p, audioAssets: { [meta.id]: meta }, tracks: [...p.tracks, { ...t, clips: [createAudioClip(t, 0, 4, meta.id, 'Drums')] }] });
    fireEvent.click(go);
    expect(screen.getByText(/belongs to Naz x Dutchy/)).toBeTruthy();
    expect(net.posts).toHaveLength(0);
  });

  it('says why when there is nothing to publish', async () => {
    const p = { ...song(), tracks: [] };
    const go = await open(p);
    fireEvent.change(artist(), { target: { value: 'Naz' } });
    fireEvent.click(go);
    expect(screen.getByText(/arrangement is empty/)).toBeTruthy();
  });

  it('shows the server’s own reason when an upload is refused', async () => {
    net.post = () => ({ ok: false, error: 'Library is full' });
    const go = await open(song());
    fireEvent.change(artist(), { target: { value: 'Naz' } });
    fireEvent.click(go);
    expect(await screen.findByText('Library is full')).toBeTruthy();
  });

  it('stays off until the fee terms load', async () => {
    net.terms = new Error('offline');
    render(<PublishDialog project={song()} getAudio={() => new Map()} onClose={() => {}} />);
    expect(await screen.findByTestId('studio-publish-terms-error')).toBeTruthy();
    expect((screen.getByTestId('studio-publish-run') as HTMLButtonElement).disabled).toBe(true);
  });
});
