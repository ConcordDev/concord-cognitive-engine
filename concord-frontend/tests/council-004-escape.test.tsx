/**
 * FIX-council-004: Escape closes the New Proposal and Schedule Meeting
 * dialogs. Pin: opening either dialog then pressing Escape (document-level,
 * as a click leaves focus on the trigger outside the modal) closes it.
 * Fails on the pre-fix build, where neither dialog listens for Escape.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('framer-motion', () => ({ motion: { div: 'div' } }));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'tester', username: 'Tester' } }),
}));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/lens/SessionRail', () => ({ SessionRail: () => null }));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({
  CrossLensRecentsPanel: () => null,
}));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/components/council/CouncilVoices', () => ({ CouncilVoices: () => null }));
vi.mock('@/components/council/CouncilActionPanel', () => ({
  CouncilActionPanel: () => null,
}));
vi.mock('@/components/council/DecisionArchive', () => ({ DecisionArchive: () => null }));
vi.mock('@/components/panel-polish', () => ({
  PipingProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined, isError: false, error: null, refetch: vi.fn() }),
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({ items: [], create: vi.fn(), update: vi.fn(), remove: vi.fn() }),
}));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({
  useRunArtifact: () => vi.fn(),
}));
vi.mock('@/lib/council/council-audit', () => ({
  buildBudgetSimulationInput: () => ({}),
  computeProcessCompleteness: () => ({}),
}));
vi.mock('@/lib/api/client', () => ({
  api: { get: async () => ({ data: {} }) },
  apiHelpers: { council: { reviewGlobal: async () => ({ data: {} }) } },
  lensRun: async () => ({ data: { ok: true, result: {} } }),
}));
vi.mock('@/lib/dtu/list-pages', () => ({ loadCouncilDtus: async () => [] }));
vi.mock('@/components/chat/claudeCleanGreeting', () => ({
  titleCaseDisplayName: (s: string) => s || '',
}));
vi.mock('@/components/common/EmptyState', () => ({ ErrorState: () => null }));
vi.mock('@/hooks/useRealtimeLens', () => ({
  useRealtimeLens: () => ({
    latestData: null,
    alerts: [],
    insights: [],
    isLive: false,
    lastUpdated: null,
  }),
}));

import CouncilLensPage from '@/components/council/CouncilChamber';

describe('FIX-council-004: Escape closes the council dialogs', () => {
  it('Escape closes the New Proposal dialog', () => {
    render(<CouncilLensPage />);
    fireEvent.click(screen.getByRole('button', { name: /New Proposal/ }));
    expect(screen.getByRole('heading', { name: 'New Proposal' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('heading', { name: 'New Proposal' })).toBeNull();
  });

  it('Escape closes the Schedule Meeting dialog', async () => {
    render(<CouncilLensPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Meetings' }));
    // MeetingsWorkspace shows a loading state until its first load resolves.
    const schedule = await screen.findByRole('button', { name: /Schedule Meeting/ });
    fireEvent.click(schedule);
    expect(screen.getByRole('heading', { name: 'Schedule Meeting' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('heading', { name: 'Schedule Meeting' })).toBeNull();
  });

  it('Cancel still closes the New Proposal dialog', () => {
    render(<CouncilLensPage />);
    fireEvent.click(screen.getByRole('button', { name: /New Proposal/ }));
    expect(screen.getByRole('heading', { name: 'New Proposal' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('heading', { name: 'New Proposal' })).toBeNull();
  });
});
