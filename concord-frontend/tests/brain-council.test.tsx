import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { get, post } }));
import { BrainCouncil } from '@/components/council/BrainCouncil';

const session = (over = {}) => ({
  id: 's1', question: 'Open on Sundays?', status: 'complete', consensus: 'approve', confidence: 0.8, votes: { utility: 'approve' },
  opinions: { utility: { brain: 'utility', opinion: 'It is cheap to try.', vote: 'approve', confidence: 0.7 } },
  startedAt: '2026-12-25T10:00:00Z', completedAt: '2026-12-25T10:00:05Z', ...over,
});
const show = (sessions: unknown[]) => {
  get.mockResolvedValue({ data: { sessions, total: sessions.length } });
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><BrainCouncil /></QueryClientProvider>);
};

describe('BrainCouncil', () => {
  beforeEach(() => { get.mockReset(); post.mockReset(); });

  it('shows the latest answer with who voted what', async () => {
    show([session()]);
    expect(await screen.findByText('Open on Sundays?')).toBeInTheDocument();
    expect(screen.getByText('It is cheap to try.')).toBeInTheDocument();
    expect(screen.getByText('Council Approved')).toBeInTheDocument();
    expect(screen.getByText('1 deliberations held')).toBeInTheDocument();
  });

  it('never calls a session with no decision a split vote', async () => {
    show([session({ status: 'unanswered', consensus: null, opinions: {} })]);
    expect(await screen.findByText('No answer')).toBeInTheDocument();
    expect(screen.queryByText(/^Council /)).not.toBeInTheDocument();
  });

  it('opens earlier sessions, including one cut off by a restart', async () => {
    const { container } = show([session(), session({ id: 's2', question: 'Hire a baker?', status: 'interrupted', consensus: null, completedAt: null })]);
    await screen.findByText('Open on Sundays?');
    expect(screen.queryByText('Hire a baker?')).not.toBeInTheDocument();
    fireEvent.click(container.querySelector('button')!);
    expect(await screen.findByText('Hire a baker?')).toBeInTheDocument();
    expect(screen.getByText('Cut off')).toBeInTheDocument();
  });

  it('sends a question once and clears the box', async () => {
    post.mockResolvedValue({ data: { ok: true } });
    show([]);
    const box = await screen.findByLabelText('Ask the council');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(post).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: '  Paint it red? ' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(box).toHaveValue(''));
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/api/council/deliberate', { question: 'Paint it red?' });
  });
});
