/** CB-1451 FIX-poetry-001 — the lens page gains a search that re-queries
 * poem-list server-side (the CollectionPanel contract). The panel that
 * already had the search is not mounted on the page. */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, fireEvent, waitFor, within } from '@testing-library/react';
import React from 'react';

const { lensRun } = vi.hoisted(() => ({ lensRun: vi.fn() }));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
}));
vi.mock('@/components/lens/DTUExportButton', () => ({
  DTUExportButton: () => React.createElement('button', null, 'x'),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null, isLoading: false, isAuthenticated: false }) }));
vi.mock('@/lib/api/client', () => ({ lensRun: (...args: unknown[]) => lensRun(...args) }));

import PoetryLens from '@/app/lenses/poetry/page';

const ALL = [
  { id: 'p1', title: 'Opening Image' },
  { id: 'p2', title: 'Midpoint Twist' },
];
function route(_domain: string, macro: string, params: { query?: string; id?: string }) {
  if (macro === 'poem-list') {
    const q = (params?.query || '').toLowerCase();
    const poems = q ? ALL.filter((p) => p.title.toLowerCase().includes(q)) : ALL;
    return Promise.resolve({ data: { ok: true, result: { poems, count: poems.length }, error: null } });
  }
  if (macro === 'poem-detail') {
    const p = ALL.find((x) => x.id === params?.id);
    return Promise.resolve({ data: { ok: true, result: { poem: { id: p?.id, title: p?.title, body: 'a line', form: null, status: null, tags: [] } }, error: null } });
  }
  return Promise.resolve({ data: { ok: true, result: {}, error: null } });
}

beforeEach(() => {
  lensRun.mockReset();
  window.localStorage.clear();
  lensRun.mockImplementation(route);
});

describe('poetry-001 — page search', () => {
  it('typing re-queries poem-list with the query and narrows; nonsense shows the no-match note', async () => {
    const view = render(<PoetryLens />);
    await view.findByRole('heading', { name: 'Opening Image' });
    const search = view.getByLabelText('Search poems');
    fireEvent.change(search, { target: { value: 'midpoint' } });
    await waitFor(() => expect(within(view.getByTestId('po-poems')).queryByRole('heading', { name: 'Opening Image' })).toBeNull(), { timeout: 3000 });
    expect(within(view.getByTestId('po-poems')).getByRole('heading', { name: 'Midpoint Twist' })).toBeTruthy();
    const listCalls = lensRun.mock.calls.filter((c) => c[1] === 'poem-list');
    expect(listCalls.some((c) => (c[2] as { query?: string })?.query === 'midpoint')).toBe(true);
    fireEvent.change(search, { target: { value: 'zzzqqq' } });
    expect(await view.findByText(/No poems match/, undefined, { timeout: 3000 })).toBeTruthy();
  });
});
