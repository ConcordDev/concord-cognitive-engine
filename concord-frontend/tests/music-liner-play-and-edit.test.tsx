// What listening reports to the server, and how an artist changes a draft.
// The real music store runs; only the server and the audio element are stood in for.
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Input = Record<string, unknown>;
const { lensRun, showToast, player } = vi.hoisted(() => ({
  lensRun: vi.fn(), showToast: vi.fn(),
  player: { primeAndPlay: vi.fn(), seek: vi.fn(), pause: vi.fn(), play: vi.fn(), getPlaybackState: vi.fn() },
}));
vi.mock('@/lib/api/client', () => ({ lensRun }));
vi.mock('@/components/common/Toasts', () => ({ showToast }));
vi.mock('@/lib/music/player', () => ({ getPlayer: () => player }));

import { useMusicStore } from '@/lib/music/store';
import { ForArtists } from '@/components/music/liner/ForArtists';
import { playRelease, togglePause, useListeningPosition, useNowPlaying, usePlayCounter } from '@/components/music/liner/play';
import { toPlayerTrack, type Release } from '@/components/music/liner/linerApi';

const ok = (result: unknown) => ({ data: { ok: true, result, error: null } });
const no = (error: string) => ({ data: { ok: false, result: null, error } });
let replies: Record<string, (input: Input) => unknown>;
const calls = (action: string) => lensRun.mock.calls.filter((c) => c[1] === action).map((c) => c[2]);

const track = (mediaId: string, title: string) => ({ mediaId, title, durationSec: 120, explicit: false, bpm: null, key: null, lufs: null, plays: 0, streamUrl: `/api/media/${mediaId}/stream`, fullStream: true });
const release = (over: Partial<Release> = {}): Release => ({
  id: 'rel_a', title: 'Paper Moons', type: 'ep', genre: 'indie', note: 'Hi.', credits: [{ role: 'Producer', name: 'June' }], coverDtuId: null, coverUrl: null,
  priceCC: 0, streaming: 'full', previewSec: 30, status: 'draft', releaseDate: '2026-11-19', publishedAt: null, dtuId: null, owned: true, remixOf: [], remixes: [],
  artist: { handle: 'june', key: 'a_1', name: 'june', isMe: true }, tracks: [track('m1', 'Side A'), track('m2', 'Side B')], durationSec: 240, ...over,
} as Release);

/** The player reports where a track is; one second at a time, as it does when listening. */
const at = (r: Release, index: number, currentTime: number, playbackState: 'playing' | 'paused' = 'playing') => act(() => {
  useMusicStore.setState((s) => ({ nowPlaying: { ...s.nowPlaying, track: toPlayerTrack(r, r.tracks[index], index), currentTime, playbackState } }));
});

beforeEach(() => {
  replies = {};
  lensRun.mockReset().mockImplementation(async (_d: string, action: string, input: Input) => replies[action]?.(input) ?? ok({}));
  showToast.mockReset();
  for (const f of Object.values(player)) f.mockReset();
  player.primeAndPlay.mockResolvedValue(undefined);
  player.play.mockResolvedValue(undefined);
  act(() => { useMusicStore.setState((s) => ({ nowPlaying: { ...s.nowPlaying, track: null, currentTime: 0, playbackState: 'stopped' as never } })); });
});

describe('starting and pausing', () => {
  it('starts the chosen song and moves to the saved place', async () => {
    playRelease(release(), 1, 42);
    expect(player.primeAndPlay.mock.calls[0][0]).toMatchObject({ id: 'rel_a:m2' });
    await waitFor(() => expect(player.seek).toHaveBeenCalledWith(42));
  });
  it('does nothing for a release with no playable song', () => {
    playRelease(release({ tracks: [{ ...track('m1', 'Side A'), streamUrl: '' }] }));
    expect(player.primeAndPlay).not.toHaveBeenCalled();
  });
  it('pauses what plays and plays what is paused', () => {
    player.getPlaybackState.mockReturnValueOnce('playing').mockReturnValueOnce('paused');
    togglePause();
    expect(player.pause).toHaveBeenCalledTimes(1);
    togglePause();
    expect(player.play).toHaveBeenCalledTimes(1);
  });
});

describe('what listening reports', () => {
  it('counts a listen once, after 30 seconds actually heard', () => {
    const r = release({ measureUse: true } as Partial<Release>);
    const { result } = renderHook(() => useListeningPosition(r));
    at(r, 0, 0);
    act(() => result.current(0));
    for (let s = 1; s < 30; s += 1) at(r, 0, s);
    expect(calls('qualified-listen')).toEqual([]);
    at(r, 0, 30); at(r, 0, 31); at(r, 0, 32);
    expect(calls('qualified-listen')).toEqual([{ id: 'rel_a', mediaId: 'm1', played: 30 }]);
  });
  it('does not count skipping ahead, or a song nobody pressed play on', () => {
    const r = release({ measureUse: true } as Partial<Release>);
    const { result } = renderHook(() => useListeningPosition(r));
    at(r, 0, 60);
    act(() => result.current(0));
    at(r, 0, 1); at(r, 0, 100); at(r, 0, 101);
    for (let s = 0; s < 40; s += 1) at(r, 1, s);
    expect(calls('qualified-listen')).toEqual([]);
  });
  it('a preview only counts once it runs past the preview', () => {
    const r = release({ measureUse: true, streaming: 'preview', priceCC: 5, previewSec: 40 } as Partial<Release>);
    const { result } = renderHook(() => useListeningPosition(r));
    at(r, 0, 0);
    act(() => result.current(0));
    for (let s = 1; s <= 40; s += 1) at(r, 0, s);
    expect(calls('qualified-listen')).toEqual([]);
    at(r, 0, 41);
    expect(calls('qualified-listen')).toEqual([{ id: 'rel_a', mediaId: 'm1', played: 41 }]);
  });
  it('saves the place in a bought release every ten seconds, and says when it could not', async () => {
    const r = release({ receipt: { id: 'c1' } } as Partial<Release>);
    replies['release-position'] = () => no('Not saved.');
    renderHook(() => useListeningPosition(r));
    at(r, 0, 5); at(r, 0, 12); at(r, 0, 15); at(r, 0, 21);
    expect(calls('release-position')).toEqual([{ id: 'rel_a', mediaId: 'm1', seconds: 10 }, { id: 'rel_a', mediaId: 'm1', seconds: 20 }]);
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('warning', 'Not saved.'));
  });
  it('counts each started song once and passes on the server’s number', async () => {
    replies['release-play'] = () => ok({ counted: true, plays: 7 });
    const counted = vi.fn(), r = release();
    const { result } = renderHook(() => { usePlayCounter(counted); return useNowPlaying(); });
    at(r, 0, 0); at(r, 0, 1, 'paused'); at(r, 0, 1);
    expect(result.current).toEqual({ trackId: 'rel_a:m1', playing: true });
    await waitFor(() => expect(counted).toHaveBeenCalledWith('rel_a', 'm1', 7));
    expect(calls('release-play')).toHaveLength(1);
  });
});

describe('changing a draft', () => {
  const show = async (draft: Release) => {
    replies['release-list-mine'] = () => ok({ releases: [draft], artist: draft.artist, salesGrossCC: 0, creatorPoolCC: 0 });
    replies['artist-profile-get'] = () => ok({ profile: { bio: 'Old bio', links: [{ label: 'Site', url: 'ftp://x' }] } });
    const go = { onRelease: vi.fn(), onArtist: vi.fn(), onFocus: vi.fn() };
    render(<ForArtists {...go} focusId={draft.id} />);
    await screen.findByTestId('ln-publish');
    return go;
  };

  it('starts a new release of the chosen kind', async () => {
    const go = await show(release());
    replies['release-create'] = (i) => ok({ release: release({ id: 'rel_new', title: String(i.title), type: i.type as Release['type'] }) });
    fireEvent.change(screen.getByTestId('ln-new-title'), { target: { value: '  Night Bus ' } });
    fireEvent.click(screen.getByRole('button', { name: /album/i }));
    fireEvent.submit(screen.getByTestId('ln-new-title').closest('form')!);
    await waitFor(() => expect(go.onFocus).toHaveBeenCalledWith('rel_new'));
    expect(calls('release-create')).toEqual([{ title: 'Night Bus', type: 'album' }]);
  });

  it('saves unsaved changes before publishing, and does not publish when saving is refused', async () => {
    const draft = release(), go = await show(draft);
    replies['release-update'] = () => no('Price is too high.');
    fireEvent.change(screen.getByTestId('ln-edit-price'), { target: { value: '9' } });
    fireEvent.click(screen.getByTestId('ln-publish'));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('error', 'Price is too high.'));
    expect(calls('release-publish')).toEqual([]);
    replies['release-update'] = (i) => ok({ release: { ...draft, priceCC: i.priceCC } });
    replies['release-publish'] = () => ok({ release: { ...draft, priceCC: 9, status: 'published' } });
    fireEvent.click(screen.getByTestId('ln-publish'));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('success', expect.stringContaining('Paper Moons is out.')));
    expect(calls('release-update').at(-1)).toMatchObject({ id: 'rel_a', priceCC: 9, credits: draft.credits });
    expect(go).toBeTruthy();
  });

  it('reorders and removes songs by what the server saved', async () => {
    const draft = release();
    await show(draft);
    replies['release-reorder'] = () => ok({ release: { ...draft, tracks: [draft.tracks[1], draft.tracks[0]] } });
    fireEvent.click(screen.getByRole('button', { name: 'Move Side B up' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Move Side B up' })).toHaveProperty('disabled', true));
    expect(calls('release-reorder')).toEqual([{ id: 'rel_a', order: ['m2', 'm1'] }]);
    replies['release-remove-track'] = () => no('That song is locked.');
    fireEvent.click(screen.getByRole('button', { name: 'Remove Side A' }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('error', 'That song is locked.'));
    expect(screen.getByRole('button', { name: 'Remove Side A' })).toBeTruthy();
  });

  it('asks before deleting a draft', async () => {
    const go = await show(release());
    fireEvent.click(screen.getByRole('button', { name: 'Delete this draft' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(calls('release-delete')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Delete this draft' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete draft' }));
    await waitFor(() => expect(go.onFocus).toHaveBeenCalledWith(null));
    expect(calls('release-delete')).toEqual([{ id: 'rel_a' }]);
  });

  it('refuses a cover that is not a picture without sending it', async () => {
    await show(release());
    fireEvent.change(screen.getByTestId('ln-cover-file'), { target: { files: [new File(['x'], 'a.txt', { type: 'text/plain' })] } });
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('error', 'Covers must be PNG, JPEG or WebP.'));
    expect(calls('release-update')).toEqual([]);
  });

  it('saves a profile only with web links', async () => {
    await show(release());
    fireEvent.click(await screen.findByRole('button', { name: 'Save profile' }));
    expect(showToast).toHaveBeenCalledWith('warning', 'Links must start with https:// (Site).');
    expect(calls('artist-profile-set')).toEqual([]);
    fireEvent.change(screen.getByLabelText('Link 1 address'), { target: { value: 'https://june.example' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    await waitFor(() => expect(calls('artist-profile-set')).toEqual([{ bio: 'Old bio', links: [{ label: 'Site', url: 'https://june.example' }] }]));
  });
});
