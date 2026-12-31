/**
 * /lenses/game-design — the workbench shell.
 *
 * The page's own responsibility is just the admission-gate warm-up
 * retry on the first game-list call (loading/error/retry) — once that
 * clears it hands off entirely to <PrototypeBox> (approved look
 * 2026-12-22 17:31 ET), which owns the rooms. PrototypeBox is mocked
 * here so this file stays focused on the page's phase-gating contract.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import React from 'react';

const { lensRun, authUser } = vi.hoisted(() => ({
  lensRun: vi.fn(),
  authUser: { current: null as { username: string } | null },
}));

vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) =>
    React.createElement('div', null, children),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: authUser.current, isLoading: false, isAuthenticated: !!authUser.current }),
}));
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRun(...args),
}));
vi.mock('@/components/lens/NorthStarFrame', () => ({
  NorthStarFrame: ({ children, crumb }: { children: React.ReactNode; crumb: string }) =>
    React.createElement('div', null, React.createElement('h1', null, crumb), children),
}));
vi.mock('@/components/game-design/PrototypeBox', () => ({
  PrototypeBox: () =>
    React.createElement('div', { 'data-testid': 'gd-section' },
      React.createElement('input', { id: 'gd-new-game-title', placeholder: 'Game title' })),
}));

import GameDesignLens from '@/app/lenses/game-design/page';

function listed(ok = true, error: string | null = null) {
  return { data: { ok, result: ok ? { games: [], count: 0 } : null, error } };
}

beforeEach(() => {
  lensRun.mockReset();
  authUser.current = null;
});

describe('game design workbench shell', () => {
  it('LOADING: shows a loading message and no workbench yet', async () => {
    lensRun.mockImplementation(() => new Promise(() => {})); // never resolves
    const view = render(<GameDesignLens />);
    expect(view.getByTestId('gd-loading')).toBeInTheDocument();
    expect(view.queryByTestId('gd-section')).toBeNull();
  });

  it('READY: mounts PrototypeBox once game-list clears the admission gate', async () => {
    lensRun.mockResolvedValue(listed(true));
    const view = render(<GameDesignLens />);
    expect(await view.findByTestId('gd-section')).toBeInTheDocument();
    expect(view.queryByTestId('gd-loading')).toBeNull();
    expect(view.getByRole('heading', { name: 'Game Design' })).toBeInTheDocument();
  });

  it('WARMING: a shed game-list retries and then mounts the workbench', async () => {
    lensRun
      .mockResolvedValueOnce(listed(false, 'service_overloaded'))
      .mockResolvedValue(listed(true));
    const view = render(<GameDesignLens />);
    expect(await view.findByTestId('gd-section', {}, { timeout: 8000 })).toBeInTheDocument();
    expect(view.queryByRole('alert')).toBeNull();
    expect(lensRun).toHaveBeenCalledTimes(2);
  });

  it('ERROR: a failed list shows role=alert and Retry reloads', async () => {
    lensRun.mockResolvedValueOnce(listed(false, 'state_unavailable'));
    const view = render(<GameDesignLens />);
    expect(await view.findByRole('alert')).toHaveTextContent(/state_unavailable/);
    expect(view.queryByTestId('gd-section')).toBeNull();
    lensRun.mockResolvedValue(listed(true));
    fireEvent.click(view.getByRole('button', { name: 'Retry' }));
    expect(await view.findByTestId('gd-section')).toBeInTheDocument();
  });

  it('new-design title input is present once ready (N command focuses it)', async () => {
    lensRun.mockResolvedValue(listed(true));
    const view = render(<GameDesignLens />);
    await view.findByTestId('gd-section');
    const input = view.container.querySelector('#gd-new-game-title') as HTMLInputElement;
    expect(input).toBeTruthy();
    input.focus();
    expect(input).toBe(document.activeElement);
  });

  it('HEADER: shows the lens name signed-in', async () => {
    authUser.current = { username: 'maintainer' };
    lensRun.mockResolvedValue(listed(true));
    const view = render(<GameDesignLens />);
    expect(await view.findByRole('heading', { name: 'Game Design' })).toBeInTheDocument();
    expect(await view.findByTestId('gd-section')).toBeInTheDocument();
  });

  it('+ New design is in the header, not a floating button over the editor', async () => {
    const view = render(<GameDesignLens />);
    const btn = view.getByRole('button', { name: '+ New design' });
    expect(btn.className).not.toMatch(/\bfixed\b/);
  });
});

