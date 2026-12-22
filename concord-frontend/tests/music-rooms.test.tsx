// The track library and the radio live inside Liner Notes (Library > All
// tracks, and Radio), not as loose dark boxes under it.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

const h = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('@/lib/api/client', () => ({
  api: { get: vi.fn(async () => ({ data: {} })), post: vi.fn(async () => ({ data: {} })) },
  lensRun: vi.fn(async (_d: string, action: string) => {
    h.calls.push(action);
    if (action === 'smart-shuffle') return { data: { ok: true, result: { tracks: [], dj: 'A mix for you' } } };
    return { data: { ok: true, result: {} } };
  }),
}));
vi.mock('@/lib/music/player', () => ({ getPlayer: () => ({ applyAudioSettings: vi.fn(), setKaraoke: vi.fn(), pause: vi.fn(), play: vi.fn() }) }));
vi.mock('@/components/lens/LensAgentFab', () => ({ default: () => null }));

import { MusicLensEntry } from '@/components/music/MusicLensEntry';

beforeEach(() => { h.calls.length = 0; window.history.replaceState(null, '', '/lenses/music'); });
afterEach(cleanup);

describe('Music rooms', () => {
  it('opens on Listen Now with neither panel on the page', () => {
    render(<MusicLensEntry />);
    expect(screen.queryByTestId('music-library')).toBeNull();
    expect(screen.queryByTestId('music-radio')).toBeNull();
  });

  it('Library > All tracks is the track library, and the address remembers it', async () => {
    render(<MusicLensEntry />);
    fireEvent.click(screen.getByTestId('ln-nav-library'));
    fireEvent.click(await screen.findByRole('tab', { name: 'All tracks' }));
    expect(screen.getByTestId('music-library')).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Playlists' })).toBeTruthy();
    expect(window.location.search).toBe('?v=library&t=tracks');
    cleanup();
    render(<MusicLensEntry />);
    expect(screen.getByTestId('music-library')).toBeTruthy();
  });

  it('Radio starts a DJ session', async () => {
    render(<MusicLensEntry />);
    fireEvent.click(screen.getByTestId('ln-nav-radio'));
    expect(await screen.findByRole('heading', { name: 'AI DJ — Smart Shuffle' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Start a DJ session' }));
    await waitFor(() => expect(h.calls).toContain('smart-shuffle'));
    expect(await screen.findByText(/A mix for you/)).toBeTruthy();
  });
});
