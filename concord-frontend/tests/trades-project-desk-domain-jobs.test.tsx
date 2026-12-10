// FIX-trades-002 pin: a Workbench domain job appears in Project Desk Jobs.
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: [], isLoading: false, isError: false, error: null,
    refetch: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(),
  }),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: vi.fn() }));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({ useRunArtifact: () => vi.fn() }));
vi.mock('@/lib/api/client', () => ({
  apiHelpers: {},
  lensRun: vi.fn(async () => ({
    data: { result: { jobs: [{ id: 'job-1', number: 'JOB-00001', customerName: 'Acme', description: 'Fix sink', status: 'on-site', scheduledFor: null }] } },
  })),
}));

import ProjectDeskPanel from '@/components/trades/ProjectDeskPanel';

describe('FIX-trades-002 domain jobs in Project Desk', () => {
  it('renders the Workbench job in the Jobs tab', async () => {
    render(<ProjectDeskPanel />);
    expect(await screen.findByText(/JOB-00001/)).toBeTruthy();
  });
});
