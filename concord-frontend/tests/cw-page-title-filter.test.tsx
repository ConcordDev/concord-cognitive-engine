/**
 * CB-1451 FIX-creative-writing-002 — the lens page's flat page list gains
 * a title filter. (The sweep fix put a filter in CwBinderPanel, but the
 * lens page never mounts the binder; this pins the surface members get.)
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import React from 'react';

const { lensRun } = vi.hoisted(() => ({ lensRun: vi.fn() }));

vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) =>
    React.createElement('div', null, children),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: null, isLoading: false, isAuthenticated: false }),
}));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRun(...args),
}));

vi.mock('@/components/creative-writing/CreativeWritingSection', () => ({ CreativeWritingSection: () => null }));
import CreativeWritingPage from '@/app/lenses/creative-writing/page';

function listed(projects: { id: string; title: string; body?: string }[]) {
  return { data: { ok: true, result: { projects, count: projects.length }, error: null } };
}

beforeEach(() => { lensRun.mockReset(); });

describe('creative-writing-002 — page title filter', () => {
  const projects = [
    { id: 'p1', title: 'Opening Image', body: 'first' },
    { id: 'p2', title: 'Midpoint Twist', body: 'second' },
  ];
  it('a title term narrows the list; nonsense shows the no-match note; clearing restores', async () => {
    lensRun.mockResolvedValue(listed(projects));
    const view = render(<CreativeWritingPage />);
    fireEvent.click(view.getByRole('tab', { name: 'Quick pages' }));
    await view.findByText('Opening Image');
    const filter = view.getByLabelText('Filter pages by title');
    fireEvent.change(filter, { target: { value: 'midpoint' } });
    expect(view.queryByText('Opening Image')).toBeNull();
    expect(view.getByText('Midpoint Twist')).toBeTruthy();
    fireEvent.change(filter, { target: { value: 'zzzqqq' } });
    expect(await view.findByText(/No pages match/)).toBeTruthy();
    expect(view.queryByText('Midpoint Twist')).toBeNull();
    fireEvent.change(filter, { target: { value: '' } });
    expect(view.getByText('Opening Image')).toBeTruthy();
    expect(view.getByText('Midpoint Twist')).toBeTruthy();
  });
});
