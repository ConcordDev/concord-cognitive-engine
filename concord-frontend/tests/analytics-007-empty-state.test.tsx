/**
 * FIX-analytics-007 — the growth contract returns activeUsers/revenueUsd as
 * null (snapshots do not capture them). The panel must say "Not tracked yet"
 * for those two cells instead of a bare dash under the Live label.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const growthMock = vi.fn();
const marketplaceMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  apiHelpers: {
    analytics: {
      growth: (...args: unknown[]) => growthMock(...args),
      marketplace: (...args: unknown[]) => marketplaceMock(...args),
    },
  },
}));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: () => null }));

import { PlatformGrowth } from '@/components/analytics/PlatformGrowth';

describe('PlatformGrowth empty state (FIX-analytics-007)', () => {
  it('shows Not tracked yet for null Active/Revenue totals and no bare dash', async () => {
    growthMock.mockResolvedValue({
      data: { series: [], totals: { users: 19, dtus: 1238, activeUsers: null, revenueUsd: null } },
    });
    marketplaceMock.mockResolvedValue({ data: {} });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <PlatformGrowth />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByText('19')).toBeInTheDocument());
    expect(screen.getAllByText('Not tracked yet')).toHaveLength(2);
    expect(screen.queryByText('—')).not.toBeInTheDocument();
  });
});
