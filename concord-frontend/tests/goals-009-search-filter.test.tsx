// FIX-goals-009 GoalSearch leg (F4) — a picked Goal suggestion filters
// the goals list to that goal instead of only navigating and clearing
// the query. Page-level: the defect spans GoalSearch + the goals page
// + GoalsListPanel, so the pin renders the page. Stores and lensRun
// mocked; the components' wiring is what is under test.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const stores = vi.hoisted(() => ({
  goal: null as unknown as Record<string, unknown>,
  challenge: null as unknown as Record<string, unknown>,
}));

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: (_domain: string, type: string) => (type === 'challenge' ? stores.challenge : stores.goal),
}));

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => ({ data: { ok: true, result: { flat: [{ id: 'o1', title: 'Ship the roadmap', level: 'company' }], tree: [], stats: null } } })),
}));

vi.mock('@/hooks/useRealtimeLens', () => ({
  useRealtimeLens: () => ({ latestData: null, insights: [], isLive: false, lastUpdated: null }),
}));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: vi.fn() }));
vi.mock('@/hooks/useLensIdentity', () => ({ useLensIdentity: vi.fn() }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: vi.fn() }));
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/components/lens/RealtimeDataPanel', () => ({ RealtimeDataPanel: () => null }));

import GoalsLensPage from '@/app/lenses/goals/page';

function store(items: unknown[]) {
  return {
    items, total: items.length, isLoading: false, isError: false, error: null,
    refetch: vi.fn(), create: vi.fn(async () => ({})), update: vi.fn(async () => ({})), remove: vi.fn(async () => ({})),
  };
}

const goal = (id: string, title: string) => ({
  id, title,
  data: { title, description: '', status: 'active', category: 'Personal', priority: 'medium', progress: 0 },
});

beforeEach(() => {
  stores.goal = store([goal('ga', 'B7 mobile probe A'), goal('gb', 'B7 mobile probe B')]);
  stores.challenge = store([]);
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><GoalsLensPage /></QueryClientProvider>);
}

async function pickSuggestion(query: string, title: string) {
  fireEvent.change(screen.getByLabelText('Search goals'), { target: { value: query } });
  // Scope to the search box's own dropdown: the goal title also appears
  // in the list card below, so an unscoped lookup matches twice.
  const searchRoot = screen.getByLabelText('Search goals').closest('div.relative') as HTMLElement;
  const pill = await within(searchRoot).findByText(title);
  fireEvent.click(pill.closest('button') as HTMLElement);
}

describe('FIX-goals-009 GoalSearch — a picked suggestion filters the list', () => {
  it('clicking the B suggestion shows only B, with the filter named', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('B7 mobile probe A')).toBeTruthy());
    await pickSuggestion('probe B', 'B7 mobile probe B');
    await waitFor(() => expect(screen.queryByText('B7 mobile probe A')).toBeNull());
    expect(screen.getByRole('heading', { name: 'B7 mobile probe B' })).toBeTruthy();
    expect(screen.getByText(/Showing only/)).toBeTruthy();
  });

  it('clearing the filter restores the full list', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('B7 mobile probe A')).toBeTruthy());
    await pickSuggestion('probe B', 'B7 mobile probe B');
    await waitFor(() => expect(screen.queryByText('B7 mobile probe A')).toBeNull());
    fireEvent.click(screen.getByLabelText('Clear search filter'));
    await waitFor(() => expect(screen.getByText('B7 mobile probe A')).toBeTruthy());
    expect(screen.getByRole('heading', { name: 'B7 mobile probe B' })).toBeTruthy();
    expect(screen.queryByText(/Showing only/)).toBeNull();
  });

  it('a suggestion for another kind navigates without filtering the goals list', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('B7 mobile probe A')).toBeTruthy());
    // 'Ship the roadmap' is an objective in the mocked alignment tree.
    await pickSuggestion('roadmap', 'Ship the roadmap');
    // Back to the Goals tab: no filter was applied by the objective pick.
    fireEvent.click(screen.getByRole('button', { name: 'Goals' }));
    await waitFor(() => expect(screen.getByText('B7 mobile probe A')).toBeTruthy());
    expect(screen.getByText('B7 mobile probe B')).toBeTruthy();
    expect(screen.queryByText(/Showing only/)).toBeNull();
  });
});
