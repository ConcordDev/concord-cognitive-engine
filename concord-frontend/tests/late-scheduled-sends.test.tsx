// A post or message that came due while the timed jobs were off is kept for its author, not sent late.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { get, post, del, lensRun } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), del: vi.fn(), lensRun: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { get, post, delete: del }, lensRun }));

import { FeedSchedulerPanel } from '@/components/feed/FeedSchedulerPanel';
import { ScheduledList } from '@/components/message/SidePanels';

const LATE = { id: 'p1', content: 'Happy Halloween everyone', scheduled_at: '2026-10-31T16:00:00.000Z', status: 'missed' };
const panel = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><FeedSchedulerPanel /></QueryClientProvider>,
);

beforeEach(() => {
  get.mockResolvedValue({ data: { ok: true, scheduled: [LATE] } });
  post.mockResolvedValue({ data: { ok: true, id: 'p2' } });
  del.mockResolvedValue({ data: { ok: true, deleted: 1 } });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('a post that was never sent', () => {
  it('says so, and does not call it posted', async () => {
    panel();
    expect(await screen.findByText('One post was not sent')).toBeTruthy();
    expect(screen.queryByText('Recently posted')).toBeNull();
  });

  it('keeps the old copy until the new time is saved', async () => {
    panel();
    fireEvent.click(await screen.findByRole('button', { name: 'Schedule again' }));
    const box = document.querySelector('textarea') as HTMLTextAreaElement;
    expect(box.value).toBe(LATE.content);
    expect(del).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Schedule date'), { target: { value: '2031-01-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Schedule Post' }));
    await waitFor(() => expect(del).toHaveBeenCalledWith('/api/social/scheduled/p1'));
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('a new time that could not be saved leaves the old copy alone', async () => {
    post.mockResolvedValue({ data: { ok: false, error: 'scheduledAt must be in the future' } });
    panel();
    fireEvent.click(await screen.findByRole('button', { name: 'Schedule again' }));
    fireEvent.change(screen.getByLabelText('Schedule date'), { target: { value: '2031-01-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Schedule Post' }));
    expect(await screen.findByText('scheduledAt must be in the future')).toBeTruthy();
    expect(del).not.toHaveBeenCalled();
  });
});

describe('a message that was never sent', () => {
  const late = { id: 's1', number: 'S-0001', channelId: 'c1', body: 'See you at 5', sendAt: '2026-11-01T17:00:00.000Z', missed: true };
  const due = { ...late, id: 's2', body: 'Next week', sendAt: '2031-01-01T00:00:00.000Z', missed: undefined };

  it('is marked, and only it gets a Send now button', async () => {
    lensRun.mockImplementation(async ({ action }) => ({ data: { result: action === 'schedule-list' ? { scheduled: [late, due] } : { sentCount: 1 } } }));
    render(<ScheduledList />);
    expect(await screen.findByText(/Not sent. It was due/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Send now' }));
    await waitFor(() => expect(lensRun).toHaveBeenCalledWith({ domain: 'message', action: 'schedule-flush-due', input: { id: 's1' } }));
  });

  it('a send that did not go through is not shown as sent', async () => {
    lensRun.mockImplementation(async ({ action }) => ({ data: { result: action === 'schedule-list' ? { scheduled: [late] } : { sentCount: 0 } } }));
    render(<ScheduledList />);
    fireEvent.click(await screen.findByRole('button', { name: 'Send now' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not be sent. It is still here/);
    expect(screen.getByText('See you at 5')).toBeTruthy();
  });
});
