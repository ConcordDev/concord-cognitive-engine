/** Your music library: purchases, saved songs, playlists and history. */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({ run: vi.fn(), play: vi.fn(), toast: vi.fn(), replies: {} as Record<string, unknown> }));
vi.mock('@/lib/api/client', () => ({ lensRun: h.run }));
vi.mock('@/components/music/liner/play', () => ({ playQueue: h.play }));
vi.mock('@/components/common/Toasts', () => ({ showToast: h.toast }));
vi.mock('@/components/music/liner/Extras', () => ({ ReplayPanel: () => <p>your year</p>, SoundPanel: () => <p>equaliser</p> }));
vi.mock('@/components/music/MusicLibraryPanel', () => ({ MusicLibraryPanel: () => <p>every track</p> }));
import { LibraryView } from '@/components/music/liner/LibraryView';

const song = (id: string, extra = {}) => ({ id, title: `Song ${id}`, artist: 'Ada', album: null, genre: '', durationSec: 65, liked: true, playCount: 0, audioUrl: `/a/${id}.mp3`, ...extra });
const ok = (result: unknown) => ({ ok: true, result });
const props = () => ({ onTab: vi.fn(), onRelease: vi.fn(), onArtist: vi.fn() });
const show = (initialTab: React.ComponentProps<typeof LibraryView>['initialTab']) => { const p = props(); render(<LibraryView initialTab={initialTab} {...p} />); return p; };
const queued = () => (h.play.mock.calls.at(-1)![0] as { id: string }[]).map((t) => t.id);

beforeEach(() => {
  vi.clearAllMocks();
  h.replies = {
    'liked-songs': ok({ tracks: [song('1'), song('2', { audioUrl: null }), song('3')] }),
    'playlist-list': ok({ playlists: [{ id: 'p1', name: 'Slow', description: null, trackIds: ['1'] }] }),
  };
  h.run.mockImplementation(async (_d: string, action: string) => ({ data: h.replies[action] ?? { ok: false, error: `no ${action}` } }));
});

describe('LibraryView', () => {
  it('plays from the song you tap, skipping those with no audio', async () => {
    show('songs');
    fireEvent.click(await screen.findByLabelText('Play Song 3'));
    expect(queued()).toEqual(['1', '3']);
    expect(h.play.mock.calls[0][1]).toBe(1);
    expect((screen.getByLabelText('Play Song 2') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByText('1:05')).toHaveLength(3);
  });

  it('adds a song to a playlist, and says when it could not', async () => {
    h.replies['playlist-add-track'] = ok({ trackCount: 2 });
    show('songs');
    const picker = await screen.findByLabelText('Add Song 3 to a playlist');
    fireEvent.change(picker, { target: { value: 'p1' } });
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith('success', 'Added to Slow.'));
    expect(h.run).toHaveBeenCalledWith('music', 'playlist-add-track', { playlistId: 'p1', trackId: '3' });
    h.replies['playlist-add-track'] = { ok: false, error: 'Playlist is full' };
    fireEvent.change(picker, { target: { value: 'p1' } });
    await waitFor(() => expect(h.toast).toHaveBeenLastCalledWith('error', 'Playlist is full'));
  });

  it('starts a station from a song, or says why it can\'t', async () => {
    h.replies['radio-start'] = ok({ station: { label: 'Song 1 radio' }, tracks: [song('9')] });
    show('songs');
    fireEvent.click(await screen.findByLabelText('Start a station from Song 1'));
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith('success', 'Song 1 radio: 2 songs from your library.'));
    expect(queued()).toEqual(['1', '9']);
    h.replies['radio-start'] = ok({ station: null, tracks: [] });
    fireEvent.click(screen.getByLabelText('Start a station from Song 2'));
    await waitFor(() => expect(h.toast).toHaveBeenLastCalledWith('warning', 'Nothing in that station has audio to play yet.'));
    h.replies['radio-start'] = { ok: false, error: 'Not enough songs' };
    fireEvent.click(screen.getByLabelText('Start a station from Song 1'));
    await waitFor(() => expect(h.toast).toHaveBeenLastCalledWith('warning', 'Not enough songs'));
    expect(h.play).toHaveBeenCalledTimes(1);
  });

  it('makes a playlist and opens it', async () => {
    h.replies['playlist-create'] = ok({ playlist: { id: 'p2', name: 'Loud', description: null, trackIds: [] } });
    h.replies['playlist-detail'] = ok({ tracks: [] });
    show('playlists');
    await screen.findByText('Slow');
    fireEvent.change(screen.getByLabelText('New playlist name'), { target: { value: '  Loud ' } });
    fireEvent.click(screen.getByLabelText('Create playlist'));
    fireEvent.click(await screen.findByText('Loud'));
    expect(h.run).toHaveBeenCalledWith('music', 'playlist-create', { name: 'Loud' });
    expect(await screen.findByText('This playlist is empty')).toBeTruthy();
    h.replies['playlist-detail'] = ok({ tracks: [song('1')] });
    fireEvent.click(screen.getByText('Slow'));
    expect(await screen.findByLabelText('Play Song 1')).toBeTruthy();
    h.replies['playlist-create'] = { ok: false, error: 'Too many playlists' };
    fireEvent.change(screen.getByLabelText('New playlist name'), { target: { value: 'More' } });
    fireEvent.click(screen.getByLabelText('Create playlist'));
    await waitFor(() => expect(h.toast).toHaveBeenLastCalledWith('error', 'Too many playlists'));
    expect((screen.getByLabelText('New playlist name') as HTMLInputElement).value).toBe('More');
  });

  it('never calls a playlist empty because it failed to load', async () => {
    show('playlists');
    fireEvent.click(await screen.findByText('Slow'));
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith('error', 'no playlist-detail'));
    expect(screen.queryByText('This playlist is empty')).toBeNull();
    expect(screen.getByText('Pick a playlist')).toBeTruthy();
  });

  it('shows records you bought and opens them', async () => {
    h.replies['library-purchases'] = ok({ releases: [{ id: 'r1', title: 'Night Bus', type: 'ep', artist: { handle: 'ada', key: 'a', name: 'Ada', isMe: false }, coverUrl: null, owned: true, priceCC: 5, releaseDate: '2026-01-01', tracks: [] }] });
    const p = show('purchases');
    fireEvent.click(await screen.findByLabelText('Open Night Bus by Ada'));
    expect(p.onRelease).toHaveBeenCalledWith('r1');
    fireEvent.click(screen.getByText('Ada'));
    expect(p.onArtist).toHaveBeenCalledWith(expect.objectContaining({ handle: 'ada' }));
  });

  it('tells an empty shelf from a broken one, tab by tab', async () => {
    h.replies['library-purchases'] = ok({ releases: [] });
    h.replies['recently-played'] = ok({ tracks: [] });
    const p = show('purchases');
    expect(await screen.findByText('No purchases yet')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Recently played' }));
    expect(await screen.findByText('Nothing played yet')).toBeTruthy();
    expect(p.onTab).toHaveBeenLastCalledWith('recent');
    h.replies['liked-songs'] = { ok: false, error: 'The library is resting' };
    fireEvent.click(screen.getByRole('tab', { name: 'Saved songs' }));
    expect(await screen.findByText('The library is resting')).toBeTruthy();
    expect(screen.queryByText('No saved songs')).toBeNull();
    for (const [tab, text] of [['All tracks', 'every track'], ['Replay', 'your year'], ['Sound', 'equaliser']]) {
      fireEvent.click(screen.getByRole('tab', { name: tab }));
      expect(await screen.findByText(text)).toBeTruthy();
    }
  });
});
