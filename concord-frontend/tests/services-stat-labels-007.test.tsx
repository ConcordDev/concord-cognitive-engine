// §6-flagged fixer-authored gate for FIX-services-007 (B6).
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: [],
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  }),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => ({ data: { ok: true, result: {} } })),
}));

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ServicesDeskPanel } from '@/components/services/ServicesDeskPanel';

describe('FIX-services-007 quick stats use business labels', () => {
  it('shows business labels and no infra labels', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ServicesDeskPanel />
      </QueryClientProvider>,
    );
    expect(screen.getByText('Active bookings')).toBeTruthy();
    expect(screen.getByText('Show-up rate')).toBeTruthy();
    expect(screen.getAllByText('Staff').length).toBeGreaterThan(1); // the tab and the stat
    expect(screen.queryByText('Appointments + staff')).toBeNull();
    expect(screen.queryByText('Healthy')).toBeNull();
    expect(screen.queryByText('Avg Uptime')).toBeNull();
    expect(screen.queryByText('Endpoints')).toBeNull();
  });
});
