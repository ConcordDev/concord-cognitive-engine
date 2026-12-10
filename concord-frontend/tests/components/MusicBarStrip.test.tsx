import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react';
import { setLensBarSlot } from '@/lib/shell/lens-bar-slot';
import { useMusicStore } from '@/lib/music/store';
import type { MusicTrack } from '@/lib/music/types';

const player = vi.hoisted(() => ({ play: vi.fn(() => Promise.resolve()), pause: vi.fn() }));
vi.mock('@/lib/music/player', () => ({ getPlayer: () => player }));

import { MusicBarStrip } from '@/components/music/MusicBarStrip';

let host: HTMLDivElement;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); act(() => setLensBarSlot(host)); });
afterEach(() => { cleanup(); act(() => setLensBarSlot(null)); host.remove(); vi.clearAllMocks(); });

describe('MusicBarStrip', () => {
  it('shows nothing when no track is loaded', () => {
    act(() => { useMusicStore.setState((s) => ({ nowPlaying: { ...s.nowPlaying, track: null } })); });
    render(<MusicBarStrip />);
    expect(screen.queryByTestId('music-bar-strip')).toBeNull();
  });
  it('shows the loaded track and drives the real player', () => {
    const track = { id: 't1', title: 'Glass Orchard', artistName: 'Mira Vale' } as MusicTrack;
    act(() => { useMusicStore.setState((s) => ({ nowPlaying: { ...s.nowPlaying, track, playbackState: 'paused' } })); });
    render(<MusicBarStrip />);
    const strip = screen.getByTestId('music-bar-strip');
    expect(host.contains(strip)).toBe(true);
    expect(strip.textContent).toContain('Glass Orchard');
    expect(strip.textContent).toContain('Mira Vale');
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(player.play).toHaveBeenCalled();
    act(() => { useMusicStore.setState((s) => ({ nowPlaying: { ...s.nowPlaying, playbackState: 'playing' } })); });
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(player.pause).toHaveBeenCalled();
  });
});
