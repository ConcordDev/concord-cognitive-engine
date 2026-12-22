// MusicLibraryPanel — drives the panel against a small in-memory stand-in
// for the music domain (lensRun mocked) and pins what each control sends
// and what the panel then shows: load + load-error retry, add (with its
// title validation), like / play / queue / play-next / delete, Liked
// Songs (empty, list, error), playlists (create, open, add, reorder,
// delete) and the track-detail modal (Escape and Play close it).
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';

type Call = [string, string, Record<string, unknown>];
const calls: Call[] = [];
let failList: string | null = null;
let failLiked: string | null = null;
let failReorder: string | null = null;

interface T { id: string; title: string; artist: string; album: string | null; genre: string; durationSec: number; liked: boolean; playCount: number; addedAt?: string }
let tracks: T[] = [];
let playlists: Array<{ id: string; name: string; trackIds: string[] }> = [];

function plRow(p: { id: string; name: string; trackIds: string[] }) {
  const ts = p.trackIds.map((id) => tracks.find((t) => t.id === id)!).filter(Boolean);
  return { id: p.id, name: p.name, trackCount: ts.length, durationSec: ts.reduce((s, t) => s + t.durationSec, 0) };
}

const lensRun = vi.fn(async (domain: string, name: string, input: Record<string, unknown>) => {
  calls.push([domain, name, input]);
  const ok = (result: unknown) => ({ data: { ok: true, result } });
  const fail = (error: string) => ({ data: { ok: false, error } });
  switch (name) {
    case 'track-list': {
      if (failList) return fail(failList);
      const q = String(input.query || '').toLowerCase();
      return ok({ tracks: q ? tracks.filter((t) => t.title.toLowerCase().includes(q)) : tracks });
    }
    case 'playlist-list': return ok({ playlists: playlists.map(plRow) });
    case 'track-add': {
      const t: T = { id: `t${tracks.length + 1}`, title: String(input.title), artist: String(input.artist), album: (input.album as string) || null, genre: String(input.genre), durationSec: Number(input.durationSec), liked: false, playCount: 0 };
      tracks.push(t);
      return ok({ track: t });
    }
    case 'track-like': { const t = tracks.find((x) => x.id === input.id)!; t.liked = !t.liked; return ok({ track: t }); }
    case 'play-track': { const t = tracks.find((x) => x.id === input.id)!; t.playCount += 1; return ok({ track: t }); }
    case 'queue-add': return ok({ queued: input.trackId });
    case 'track-delete': tracks = tracks.filter((t) => t.id !== input.id); return ok({ deleted: true });
    case 'liked-songs': return failLiked ? fail(failLiked) : ok({ tracks: tracks.filter((t) => t.liked) });
    case 'track-detail': return ok({ track: tracks.find((t) => t.id === input.id) });
    case 'playlist-create': playlists.push({ id: `p${playlists.length + 1}`, name: String(input.name), trackIds: [] }); return ok({});
    case 'playlist-detail': {
      const p = playlists.find((x) => x.id === input.id)!;
      return ok({ tracks: p.trackIds.map((id) => tracks.find((t) => t.id === id)) });
    }
    case 'playlist-add-track': playlists.find((x) => x.id === input.playlistId)!.trackIds.push(String(input.trackId)); return ok({});
    case 'playlist-reorder': {
      if (failReorder) return fail(failReorder);
      const p = playlists.find((x) => x.id === input.id)!;
      const i = p.trackIds.indexOf(String(input.trackId));
      const j = input.direction === 'up' ? i - 1 : i + 1;
      [p.trackIds[i], p.trackIds[j]] = [p.trackIds[j], p.trackIds[i]];
      return ok({});
    }
    case 'playlist-delete': playlists = playlists.filter((p) => p.id !== input.id); return ok({});
    default: return fail(`unknown ${name}`);
  }
});
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...(a as Call)) }));

import { MusicLibraryPanel } from '@/components/music/MusicLibraryPanel';

const sent = (name: string) => calls.filter((c) => c[1] === name).map((c) => c[2]);

beforeEach(() => {
  calls.length = 0;
  lensRun.mockClear();
  failList = null;
  failLiked = null;
  failReorder = null;
  tracks = [
    { id: 't1', title: 'Blue Hour', artist: 'Ana', album: 'Dusk', genre: 'jazz', durationSec: 185, liked: false, playCount: 2, addedAt: '2026-12-01T00:00:00Z' },
    { id: 't2', title: 'Red Line', artist: 'Bo', album: null, genre: 'rock', durationSec: 200, liked: false, playCount: 0 },
  ];
  playlists = [];
});
afterEach(() => cleanup());

async function mount() {
  const onChange = vi.fn();
  render(<MusicLibraryPanel onChange={onChange} />);
  await screen.findByText('Blue Hour');
  return onChange;
}

describe('MusicLibraryPanel', () => {
  it('lists tracks with album, duration and play count', async () => {
    await mount();
    expect(screen.getByText('Ana · Dusk · 3:05 · 2 plays')).toBeTruthy();
    expect(screen.getByText('Bo · 3:20')).toBeTruthy();
  });

  it('a load error shows the error with a working Retry', async () => {
    failList = 'library index offline';
    render(<MusicLibraryPanel onChange={vi.fn()} />);
    await screen.findByText(/library index offline/);
    failList = null;
    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));
    await screen.findByText('Blue Hour');
  });

  it('empty library offers the add CTA, which opens the form', async () => {
    tracks = [];
    render(<MusicLibraryPanel onChange={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: /Add your first track/ }));
    expect(screen.getByPlaceholderText('Title')).toBeTruthy();
  });

  it('add: rejects an empty title, then adds with minutes converted to seconds', async () => {
    const onChange = await mount();
    fireEvent.click(screen.getByRole('button', { name: /^Add$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add to library' }));
    expect(screen.getByText('Track title is required.')).toBeTruthy();
    expect(sent('track-add')).toHaveLength(0);

    fireEvent.change(screen.getByPlaceholderText('Title'), { target: { value: '  Green Room ' } });
    fireEvent.change(screen.getByPlaceholderText('Artist'), { target: { value: 'Cy' } });
    fireEvent.change(screen.getByPlaceholderText('Mins'), { target: { value: '2.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to library' }));
    await screen.findByText('Green Room');
    expect(sent('track-add')[0]).toMatchObject({ title: 'Green Room', artist: 'Cy', genre: 'pop', durationSec: 150 });
    expect(onChange).toHaveBeenCalled();
    expect(screen.queryByText('Track title is required.')).toBeNull();
  });

  it('search sends the trimmed query and narrows the list', async () => {
    await mount();
    fireEvent.change(screen.getByPlaceholderText('Search tracks…'), { target: { value: ' red ' } });
    await waitFor(() => expect(screen.queryByText('Blue Hour')).toBeNull());
    expect(screen.getByText('Red Line')).toBeTruthy();
    expect(sent('track-list').at(-1)).toEqual({ query: 'red' });
  });

  it('like / play / queue / play-next / delete each send the right call', async () => {
    const onChange = await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Like Blue Hour' }));
    await screen.findByRole('button', { name: 'Unlike Blue Hour' });
    fireEvent.click(screen.getByRole('button', { name: 'Play Red Line' }));
    await screen.findByText('Bo · 3:20 · 1 plays');
    fireEvent.click(screen.getByRole('button', { name: 'Queue Red Line' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play Red Line next' }));
    await waitFor(() => expect(sent('queue-add')).toHaveLength(2));
    expect(sent('queue-add')).toEqual([{ trackId: 't2' }, { trackId: 't2', next: true }]);
    fireEvent.click(screen.getByRole('button', { name: 'Delete Red Line' }));
    await waitFor(() => expect(screen.queryByText('Red Line')).toBeNull());
    expect(onChange.mock.calls.length).toBeGreaterThanOrEqual(5);
  });

  it('Liked Songs: empty note, then the liked list (kept fresh on like), and its error', async () => {
    await mount();
    fireEvent.click(screen.getByRole('button', { name: /Liked Songs/ }));
    await screen.findByText(/No liked songs yet/);
    fireEvent.click(screen.getByRole('button', { name: 'Like Red Line' }));
    await waitFor(() => expect(screen.queryByText(/No liked songs yet/)).toBeNull());
    expect(screen.getAllByRole('button', { name: 'Play Red Line' })).toHaveLength(2);
    // collapse and re-open into an error
    fireEvent.click(screen.getByRole('button', { name: /Liked Songs/ }));
    failLiked = 'likes unavailable';
    fireEvent.click(screen.getByRole('button', { name: /Liked Songs/ }));
    await screen.findByText(/likes unavailable/);
  });

  it('playlists: create (name required, collaborative flag), open, add, reorder, delete', async () => {
    await mount();
    fireEvent.click(screen.getByRole('button', { name: /Create/ }));
    expect(screen.getByText('Playlist name is required.')).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText('New playlist name'), { target: { value: 'Night' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /Create/ }));
    await screen.findByText('Night');
    expect(sent('playlist-create')[0]).toEqual({ name: 'Night', collaborative: true });
    expect(screen.getByText('0 tracks · 0:00')).toBeTruthy();

    fireEvent.click(screen.getByText('Night'));
    fireEvent.click(await screen.findByRole('button', { name: '+ Blue Hour' }));
    await screen.findByText('Blue Hour — Ana');
    fireEvent.click(screen.getByRole('button', { name: '+ Red Line' }));
    await screen.findByText('Red Line — Bo');
    expect(screen.getByText('2 tracks · 6:25')).toBeTruthy();
    // the first row cannot move up, the last cannot move down
    const ups = screen.getAllByRole('button', { name: 'Move up' }) as HTMLButtonElement[];
    const downs = screen.getAllByRole('button', { name: 'Move down' }) as HTMLButtonElement[];
    expect(ups[0].disabled).toBe(true);
    expect(downs[1].disabled).toBe(true);
    fireEvent.click(ups[1]);
    await waitFor(() => expect(playlists[0].trackIds).toEqual(['t2', 't1']));
    await waitFor(() => {
      const rows = screen.getAllByText(/ — (Ana|Bo)$/).map((n) => n.textContent);
      expect(rows).toEqual(['Red Line — Bo', 'Blue Hour — Ana']);
    });

    failReorder = 'reorder locked';
    fireEvent.click(screen.getAllByRole('button', { name: 'Move down' })[0]);
    await screen.findByText(/reorder locked/);

    fireEvent.click(screen.getByRole('button', { name: 'Delete playlist Night' }));
    await waitFor(() => expect(screen.queryByText('Night')).toBeNull());
  });

  it('track detail opens, Escape closes it, and Play closes it after playing', async () => {
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Details for Blue Hour' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('jazz')).toBeTruthy();
    expect(within(dialog).getByText('3:05')).toBeTruthy();
    expect(within(dialog).getByText('No')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'Details for Blue Hour' }));
    const again = await screen.findByRole('dialog');
    fireEvent.click(within(again).getByRole('button', { name: /^Play$/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(sent('play-track')).toEqual([{ id: 't1' }]));

    fireEvent.click(screen.getByRole('button', { name: 'Details for Red Line' }));
    const third = await screen.findByRole('dialog');
    fireEvent.click(within(third).getByRole('button', { name: /Play next/ }));
    await waitFor(() => expect(sent('queue-add')).toEqual([{ trackId: 't2', next: true }]));
    fireEvent.click(screen.getByRole('button', { name: 'Details for Red Line' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Close details' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
