/// <reference types="@testing-library/jest-dom/vitest" />
/** A new creator's Analytics Overview opens on one true line, not zero counters. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

// ── backend channels ────────────────────────────────────────────────────────
const myDtus = vi.fn();
const apiGet = vi.fn();

// The live creator view's shape (getCreatorAnalyticsView): engagement rate
// and follower count live under `overview`; totalPosts is flat.
const CREATOR_VIEW = {
  ok: true,
  overview: { engagementRate: 7.42, totalReach: 900, followerCount: 123, followerTrend: 1.5 },
  topPosts: [],
  bestPostingHours: [],
  contentBreakdown: [],
  followerGrowth: [],
  totalPosts: 9,
};

vi.mock('@/lib/api/client', () => ({
  api: { get: (...a: unknown[]) => apiGet(...a) },
  apiHelpers: { dtus: { myDtus: (...a: unknown[]) => myDtus(...a) } },
}));

vi.mock('@/components/analytics/AnalyticsActionPanel', () => ({
  AnalyticsActionPanel: () => null,
}));
vi.mock('@/components/panel-polish', () => ({
  PipingProvider: ({ children }: { children?: React.ReactNode }) => children,
}));
vi.mock('framer-motion', () => ({
  useReducedMotion: () => false,
  MotionConfig: ({ children }: { children?: React.ReactNode }) => children,
  motion: new Proxy({}, {
    get: () => (props: Record<string, unknown>) =>
      React.createElement('div', props, props.children as React.ReactNode),
  }),
  AnimatePresence: ({ children }: { children: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children),
}));

import { AnalyticsDeskPanel } from '@/components/analytics/AnalyticsDeskPanel';

function wrap(node: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{node}</QueryClientProvider>);
}


beforeEach(() => {
  vi.clearAllMocks();
  myDtus.mockResolvedValue({ data: { dtus: [{ id: 'd1' }, { id: 'd2' }, { id: 'd3' }], total: 3 } });
  apiGet.mockImplementation((path: string) => {
    if (path === '/api/social/profile') {
      return Promise.resolve({ data: { profile: { userId: 'u1', displayName: 'Dizzy', stats: {} } } });
    }
    if (path === '/api/social/analytics/creator') {
      return Promise.resolve({ data: { ok: true, overview: { engagementRate: 0, totalReach: 0, followerCount: 0 }, totalPosts: 0 } });
    }
    if (path === '/api/economy/transactions') {
      return Promise.resolve({ data: { transactions: [], summary: { total: 0, count: 0, volume: 0 } } });
    }
    if (path.startsWith('/api/social/followers/')) return Promise.resolve({ data: { followers: [], total: 0 } });
    return Promise.resolve({ data: {} });
  });
});

describe('Analytics Overview for a new creator', () => {
  it('says what is true in one line instead of nine zero counters', async () => {
    wrap(<AnalyticsDeskPanel mode="overview" />);
    const card = await screen.findByTestId('analytics-quiet-creator');
    expect(card).toHaveTextContent(/made 3 things/);
    expect(screen.queryByText('Total CC')).toBeNull();
    expect(screen.queryByText('0.0%')).toBeNull();
    expect(screen.getByRole('link', { name: 'Share something on Social' })).toHaveAttribute('href', '/lenses/social');
  });
});
