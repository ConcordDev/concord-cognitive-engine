import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const get = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ api: { get } }));
import { CouncilRecords } from '@/components/council/CouncilRecords';

const session = (over = {}) => ({
  id: 's1', question: 'Open on Sundays?', status: 'complete', consensus: 'approve', confidence: 0.8, votes: { utility: 'approve' },
  opinions: { utility: { brain: 'utility', opinion: 'It is cheap to try.', vote: 'approve', confidence: 0.8 } },
  startedAt: '2026-12-25T10:00:00Z', completedAt: '2026-12-25T10:00:05Z', ...over,
});
const show = (sessions: unknown[], actions: unknown[]) => {
  get.mockImplementation(async (url: string) => ({ data: url.includes('atlas') ? { actions } : { sessions } }));
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CouncilRecords /></QueryClientProvider>);
};

describe('CouncilRecords', () => {
  beforeEach(() => { get.mockReset(); });

  it('shows sessions and Atlas changes in the shape the server sends', async () => {
    show([session(), session({ id: 's2', question: 'Anyone there?', status: 'unanswered', consensus: null })],
      [{ eventId: 'e1', action: 'REQUEST_SOURCES', dtuId: 'dtu_9', reason: 'Needs a second source', actor: 'ana', timestamp: '2026-12-25T10:00:00Z' }]);
    expect(await screen.findByText('Open on Sundays?')).toBeInTheDocument();
    expect(screen.getByText('approve')).toBeInTheDocument();
    expect(screen.getByText('No answer')).toBeInTheDocument();
    expect(await screen.findByText('Needs a second source')).toBeInTheDocument();
  });

  it('tells empty from failed', async () => {
    const first = show([], []);
    expect(await screen.findByText(/You have no sessions yet/)).toBeInTheDocument();
    first.unmount();
    get.mockRejectedValue(new Error('offline'));
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CouncilRecords /></QueryClientProvider>);
    expect((await screen.findAllByText(/Couldn't load these/)).length).toBe(2);
  });
});
