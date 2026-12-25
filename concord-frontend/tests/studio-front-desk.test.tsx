/** The Studio's front desk: hear a session on the tape machine before opening it. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

const h = vi.hoisted(() => {
  const params: unknown[] = [];
  return {
    params, missing: [] as string[], fail: '', toast: vi.fn(), guest: false, stop: vi.fn(),
    state: null as null | { key: string; loading: boolean; error?: string }, listeners: new Set<() => void>(), sessions: [] as unknown[],
  };
});
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/lib/guest', () => ({ useGuest: () => h.guest }));
vi.mock('@/components/common/Toasts', () => ({ showToast: (...a: unknown[]) => h.toast(...a) }));
vi.mock('@/lib/daw/studio-api', () => ({ studioTransport: { list: vi.fn(async () => []), delete: vi.fn(async () => {}) } }));
vi.mock('@/lib/daw/playback-engine', () => ({ getStudioEngine: () => ({ ctx: { sampleRate: 100 }, setAudio: vi.fn() }) }));
vi.mock('@/lib/daw/sounds/effects', async (orig) => ({ ...(await orig<object>()), effectAudio: async (_c: unknown, id: string) => { if (h.missing.includes(id)) throw new Error('offline'); return { channels: [new Float32Array(400)], sampleRate: 100 }; }, loadEffects: async () => ['rain-light', 'vinyl-2', 'rain-window', 'car-pass-1', 'vinyl-1', 'reverse-cymbal', 'chimes-down', 'swell-cymbal-mid'].map((id) => ({ id, name: `The ${id}`, n: 176400, loop: 1 })) }));
vi.mock('@/lib/daw/sounds/preview', () => ({
  previewKey: (i: { kind: string; id: string }) => `${i.kind}:${i.id}`,
  PreviewPlayer: class {
    subscribe = (fn: () => void) => { h.listeners.add(fn); return () => h.listeners.delete(fn); };
    snapshot = () => h.state;
    set(s: typeof h.state) { h.state = s; h.listeners.forEach((l) => l()); }
    async play(item: { kind: string; id: string }, load: () => Promise<unknown>) { this.set({ key: `${item.kind}:${item.id}`, loading: true }); h.sessions.push(await load()); this.set({ key: `${item.kind}:${item.id}`, loading: false }); }
    stop() { h.stop(); this.set(null); }
    beat() { return 8; }
    levelDb() { return -18; }
    dispose() {}
  },
}));

import { Opener } from '@/components/studio/daw/Opener';
import { studioTransport } from '@/lib/daw/studio-api';

beforeEach(() => { h.missing = []; h.state = null; h.sessions = []; h.guest = false; h.toast.mockClear(); h.stop.mockClear(); h.listeners.clear(); });
const show = () => { const onNew = vi.fn(); const onOpenProject = vi.fn(); render(<Opener onNew={onNew} onOpenProject={onOpenProject} onBreakdown={vi.fn()} opening={null} />); return { onNew, onOpenProject }; };

describe('Studio front desk', () => {
  it('puts the session you listen to on the tape machine, and stops it again', async () => {
    show();
    const deck = screen.getByTestId('studio-deck');
    expect(deck.dataset.playing).toBe('false');
    expect(screen.getByTestId('studio-deck-name').textContent).toMatch(/Night Drive/);
    await act(async () => { fireEvent.click(screen.getByTestId('studio-listen-lofi')); });
    expect(screen.getByTestId('studio-deck-name').textContent).toBe('Lo-fi loop');
    expect(deck.dataset.playing).toBe('true');
    expect(h.sessions[0]).toMatchObject({ fromBeat: 0 });
    expect((h.sessions[0] as { audio: Map<string, unknown> }).audio.size).toBe(2);
    fireEvent.click(screen.getByRole('button', { name: 'Stop Lo-fi loop' }));
    expect(deck.dataset.playing).toBe('false');
    // Listening again plays the same loaded session.
    await act(async () => { fireEvent.click(screen.getByTestId('studio-deck-play')); });
    expect((h.sessions[1] as { project: unknown }).project).toBe((h.sessions[0] as { project: unknown }).project);
  });

  it('starts a long song at the part worth hearing', async () => {
    show();
    await act(async () => { fireEvent.click(screen.getByTestId('studio-deck-play')); });
    expect(h.sessions[0]).toMatchObject({ fromBeat: 32 });
  });

  it('opens a session with its sounds, and stops the music first', async () => {
    const { onNew } = show();
    await act(async () => { fireEvent.click(screen.getByTestId('studio-listen-lofi')); });
    fireEvent.click(screen.getByTestId('studio-template-lofi'));
    expect(h.stop).toHaveBeenCalled();
    await waitFor(() => expect(onNew).toHaveBeenCalledTimes(1));
    const [project, audio] = onNew.mock.calls[0];
    expect(project.tracks.map((t: { name: string }) => t.name)).toEqual(expect.arrayContaining(['Drums', 'Vinyl', 'Rain']));
    expect(audio.size).toBe(2);
    expect(h.toast).not.toHaveBeenCalled();
  });

  it('still opens when a sound does not load, and says which', async () => {
    h.missing = ['vinyl-2'];
    const { onNew } = show();
    fireEvent.click(screen.getByTestId('studio-template-lofi'));
    await waitFor(() => expect(onNew).toHaveBeenCalled());
    expect(h.toast).toHaveBeenCalledWith('warning', expect.stringMatching(/1 sound didn't load: The vinyl-2/));
  });

  it('shows one kind of work at a time', () => {
    show();
    fireEvent.click(screen.getByTestId('studio-shelf-voice'));
    expect(screen.getByTestId('studio-card-podcast')).toBeTruthy();
    expect(screen.queryByTestId('studio-card-beat')).toBeNull();
    expect(screen.getByTestId('studio-template-empty')).toBeTruthy(); // always one tap away
  });

  it('keeps the newest sessions on top, shows the rest on request, and deletes one', async () => {
    vi.mocked(studioTransport.list).mockResolvedValueOnce(Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, name: `Song ${i}`, updatedAt: `2026-01-0${i + 1}T00:00:00Z` })) as never);
    const { onOpenProject } = show();
    const rows = await screen.findAllByTestId('studio-recent');
    expect(rows).toHaveLength(6);
    expect(rows[0].textContent).toMatch(/Song 7/);
    fireEvent.click(rows[0]);
    expect(onOpenProject).toHaveBeenCalledWith('p7');
    fireEvent.click(screen.getByTestId('studio-recent-more'));
    expect(screen.getAllByTestId('studio-recent')).toHaveLength(8);
    fireEvent.click(screen.getByRole('button', { name: 'Delete Song 7' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete Song 7' }));
    await waitFor(() => expect(screen.getAllByTestId('studio-recent')).toHaveLength(7));
  });

  it('tells a visitor without an account that everything here works', async () => {
    h.guest = true;
    show();
    expect(await screen.findByText(/works without an account/)).toBeTruthy();
  });
});
