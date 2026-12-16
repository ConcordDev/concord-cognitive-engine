/**
 * FIX-game-design-008 — the create leg. B9's filing (dossier line 4348):
 * on the live build, three methods (fill+click, type+Enter, repeated
 * clicks) produced NO network request, NO console error, and NO project
 * — creation was inert through the surface's own signposted path. The
 * page's prominent "+ New design" CTA only focuses the title input; the
 * section's real submit was a small type="button" labelled "Game", the
 * inputs sat in a plain div (so Enter submitted nothing), and addGame
 * awaited lensRun with no catch (so any rejection vanished silently).
 *
 * The cure pinned here: the create row is a real <form> whose submit
 * fires game-create (Enter works), the submit button is a labelled
 * type="submit" ("Create game"), and a rejected create surfaces the
 * error and keeps the form. The domain machinery behind it was never
 * broken (game-design-restart.test.js proves create→store→list).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const { lensRun } = vi.hoisted(() => ({ lensRun: vi.fn() }));
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRun(...args),
}));

import { GameDesignSection } from '@/components/game-design/GameDesignSection';

const createdGame = { id: 'gam_probe1', title: 'Probe Game', genre: 'platformer', platform: 'pc', pitch: null, createdAt: '', updatedAt: '' };

function mockHappyPath() {
  let listed: unknown[] = [];
  lensRun.mockImplementation(async (_d: string, action: string, params: Record<string, unknown>) => {
    if (action === 'game-list') return { data: { ok: true, result: { games: listed, count: listed.length } } };
    if (action === 'game-create') {
      listed = [createdGame];
      return { data: { ok: true, result: { game: { ...createdGame, title: String(params.title) } } } };
    }
    if (action === 'game-dashboard') return { data: { ok: true, result: null } };
    return { data: { ok: true, result: {} } };
  });
}

function createCalls() {
  return lensRun.mock.calls.filter((c) => c[1] === 'game-create');
}

beforeEach(() => {
  lensRun.mockReset();
  mockHappyPath();
});

describe('FIX-game-design-008 — project creation submits', () => {
  it('the create row is a form: submitting it (the Enter path) fires game-create and the project lists', async () => {
    render(<GameDesignSection />);
    const title = await screen.findByPlaceholderText('New game title');
    fireEvent.change(title, { target: { value: 'Probe Game' } });
    const form = title.closest('form');
    expect(form, 'the title input sits inside a <form>, so Enter submits').toBeTruthy();
    fireEvent.submit(form!);
    await waitFor(() => expect(createCalls().length).toBe(1));
    expect(createCalls()[0][2]).toMatchObject({ title: 'Probe Game' });
    await waitFor(() => expect(screen.getAllByText('Probe Game').length).toBeGreaterThan(0));
  });

  it('the submit control is a labelled type=submit button and clicking it creates', async () => {
    render(<GameDesignSection />);
    const title = await screen.findByPlaceholderText('New game title');
    fireEvent.change(title, { target: { value: 'Probe Game' } });
    const submit = screen.getByRole('button', { name: /create game/i });
    expect((submit as HTMLButtonElement).type).toBe('submit');
    fireEvent.click(submit);
    await waitFor(() => expect(createCalls().length).toBe(1));
    await waitFor(() => expect(screen.getAllByText('Probe Game').length).toBeGreaterThan(0));
  });

  it('a rejected create surfaces the error and keeps the typed title (no silent inert click)', async () => {
    lensRun.mockImplementation(async (_d: string, action: string) => {
      if (action === 'game-list') return { data: { ok: true, result: { games: [], count: 0 } } };
      if (action === 'game-create') throw new Error('GuestActionBlocked');
      return { data: { ok: true, result: {} } };
    });
    render(<GameDesignSection />);
    const title = await screen.findByPlaceholderText('New game title');
    fireEvent.change(title, { target: { value: 'Probe Game' } });
    fireEvent.click(screen.getByRole('button', { name: /create game/i }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByRole('alert').textContent).toContain('GuestActionBlocked');
    expect((title as HTMLInputElement).value).toBe('Probe Game');
  });
});
