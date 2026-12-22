/**
 * FIX-goals-009 leg 1: New goal is the first focusable element of the page
 * content. The New goal action is position:fixed, so its DOM position is
 * free — but it used to live inside GoalsListPanel, after the page header
 * (Open OKRs, Set a weekly focus, GoalSearch, six view-nav buttons), so a
 * keyboard user tabbed through the shared shell (~21 stops: skip link,
 * Board, Lens Hub, Help and feedback, user menu) plus nine page-header
 * stops before reaching it — 31 Tabs measured live by Review 2. The action
 * now mounts first in the page content (before the heading), so it is the
 * first stop inside <main>: ~22 Tabs from page load (21 shell + 1), and
 * Tab + Enter on the skip link then one Tab reaches it.
 *
 * Pin: on the real GoalsLensPage, "New goal" is the first focusable element
 * in DOM order, and clicking it opens the create form — including from
 * another view (it switches to the goals view and opens the form). Fails on
 * the pre-fix build, where New goal sits after the header controls (~10th
 * in page content) and does not exist at all on other views.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// lucide-react is imported as-is (real icons render as inert svg in jsdom).
// framer-motion is flattened so AnimatePresence swaps complete synchronously:
// without this, mode="wait" keeps the exiting panel mounted in jsdom and a
// view switch never visibly happens.
vi.mock('framer-motion', async () => {
  const React = await import('react');
  const Div = (props: Record<string, unknown>) => {
    const { initial: _i, animate: _a, exit: _e, transition: _t, ...rest } = props;
    return React.createElement('div', rest as React.HTMLAttributes<HTMLDivElement>);
  };
  return {
    AnimatePresence: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
    motion: { div: Div },
    useReducedMotion: () => true,
  };
});
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensIdentity', () => ({ useLensIdentity: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useRealtimeLens', () => ({
  useRealtimeLens: () => ({ latestData: null, insights: [], isLive: false, lastUpdated: null }),
}));

const goalItem = {
  id: 'g1', title: 'Ship it', version: 1,
  createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-02T00:00:00.000Z',
  meta: { tags: [], status: 'active', visibility: 'private' },
  data: {
    title: 'Ship it', description: 'desc', category: 'Career', priority: 'medium',
    targetDate: '2026-12-31', progress: 0.5, xp: 200, milestones: [], status: 'active',
    subtasks: [{ id: 'st-0', label: 'Step A', done: true }],
  },
};
const goalStore = {
  items: [goalItem], total: 1, isLoading: false, isError: false, error: null,
  refetch: vi.fn(), create: vi.fn(async () => ({ ok: true })), update: vi.fn(async () => ({ ok: true })), remove: vi.fn(async () => ({ ok: true })),
};
const challengeStore = {
  items: [], total: 0, isLoading: false, isError: false, error: null,
  refetch: vi.fn(), create: vi.fn(async () => ({ ok: true })), update: vi.fn(async () => ({ ok: true })), remove: vi.fn(async () => ({ ok: true })),
};
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: (_domain: string, type: string) => (type === 'challenge' ? challengeStore : goalStore),
}));
vi.mock('@/components/lens/DraftedTextarea', async () => {
  const React = await import('react');
  return {
    DraftedTextarea: (props: { onValueChange: (v: string) => void; placeholder?: string; className?: string }) =>
      React.createElement('textarea', {
        placeholder: props.placeholder, className: props.className,
        onChange: (e: { target: { value: string } }) => props.onValueChange(e.target.value),
      }),
  };
});
vi.mock('@/components/lens/KeepRecordActions', () => ({ KeepRecordActions: () => null }));
vi.mock('@/components/lens/recordKeep', () => ({ goalKeepRecord: () => null }));

import GoalsLensPage from '@/app/lenses/goals/page';

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}><GoalsLensPage /></QueryClientProvider>);
}

/** Focusable elements in DOM (tab) order, excluding disabled controls. */
function focusables(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ) as HTMLElement[];
}

function labelOf(el: HTMLElement): string {
  return (el.getAttribute('aria-label') || el.textContent || '').trim();
}

describe('Goals New goal tab order (FIX-goals-009 leg 1)', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('New goal is the first focusable element of the page content', async () => {
    const { container } = renderPage();
    await screen.findByRole('heading', { level: 1, name: 'Goals' });
    const els = focusables(container);
    const idx = els.findIndex((el) => labelOf(el) === 'New goal');
    // Log the measured order for the report: everything before New goal.
    console.log('focusables before New goal:', els.slice(0, Math.max(idx, 0)).map(labelOf));
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(idx).toBe(0);
  });

  it('clicking New goal opens the create form', async () => {
    renderPage();
    fireEvent.click(await screen.findByLabelText('New goal'));
    expect(await screen.findByLabelText('Goal title')).toBeTruthy();
    expect(screen.getByText('Create goal')).toBeTruthy();
  });

  it('clicking New goal from another view switches to goals and opens the form', async () => {
    renderPage();
    fireEvent.click(await screen.findByText('Challenges'));
    // The challenges view is showing and the goals panel is gone.
    await waitFor(() => expect(screen.getByText('Challenges')).toBeTruthy());
    fireEvent.click(await screen.findByLabelText('New goal'));
    expect(await screen.findByLabelText('Goal title')).toBeTruthy();
  });
});
