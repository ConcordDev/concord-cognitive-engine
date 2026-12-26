/// <reference types="@testing-library/jest-dom/vitest" />
/** Bio with no organism opens on a biology question, not Growth OS zeros. */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => ({ data: { ok: true, result: {} } })),
  api: { get: vi.fn(async () => ({})), post: vi.fn(async () => ({})) },
  apiHelpers: { status: { get: vi.fn(async () => ({ data: {} })) } },
}));
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/components/lens/DTUExportButton', () => ({ DTUExportButton: () => null }));
vi.mock('@/components/lens/RealtimeDataPanel', () => ({ RealtimeDataPanel: () => null }));
vi.mock('@/components/lens/LiveFeed', () => ({ default: () => null, adaptToLiveFeedArticles: () => [] }));
vi.mock('@/components/research/ArxivPanel', () => ({ ArxivPanel: () => null }));
vi.mock('@/components/research/PubMedPanel', () => ({ PubMedPanel: () => null }));
vi.mock('@/components/bio/BioWorkbench', () => ({ default: () => null }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useRealtimeLens', () => ({ useRealtimeLens: () => ({ latestData: null, isLive: false, lastUpdated: null, insights: [] }) }));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({ items: [], isLoading: false, isError: false, error: null, refetch: () => {} }),
}));
vi.mock('@tanstack/react-query', async (orig) => ({
  ...(await orig<typeof import('@tanstack/react-query')>()),
  useQuery: () => ({ data: { organs: [] }, isError: false, error: null, refetch: () => {} }),
}));

import BioLensPage from '@/app/lenses/bio/page';

describe('Bio first screen', () => {
  it('asks what you are studying instead of showing Bio Age 0.00', () => {
    render(<QueryClientProvider client={new QueryClient()}><BioLensPage /></QueryClientProvider>);
    expect(screen.getByTestId('bio-start')).toBeInTheDocument();
    expect(screen.queryByText('Bio Age')).toBeNull();
    expect(screen.queryByText('Active Organs')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Analyze a sequence' }));
    expect(screen.queryByTestId('bio-start')).toBeNull();
  });
});
