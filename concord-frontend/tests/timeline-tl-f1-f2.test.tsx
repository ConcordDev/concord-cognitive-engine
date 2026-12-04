/// <reference types="@testing-library/jest-dom/vitest" />
// Pins for the Pair 3 timeline findings (Review 5):
//  TL-F1 — the Post history axis labels collided into illegibility:
//    TimelineView rendered every event's full label centered on its
//    dot, so time-clustered posts painted over each other. Labels
//    now pass a per-side collision pass; hidden labels stay
//    reachable — the dot still selects and the detail line shows
//    the full label.
//  TL-F2 — the Alerts notification was inert to clicks: its only
//    effect was mark-read-when-unread. The click now also opens
//    the post the notification is about (postId → onOpenPost).
//
// Run: ./node_modules/.bin/vitest run tests/timeline-tl-f1-f2.test.tsx

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRunMock(...a) }));

import { TimelineView, type TimelineEvent } from '@/components/viz/TimelineView';
import { NotificationsPanel } from '@/components/timeline/NotificationsPanel';

beforeEach(() => { lensRunMock.mockReset(); });
afterEach(() => { cleanup(); });

describe('TL-F1 — clustered axis labels thin out instead of colliding', () => {
  it('renders fewer labels than events, keeps the first, and a hidden label still opens its detail', () => {
    const base = Date.parse('2026-12-01T10:00:00Z');
    const events: TimelineEvent[] = Array.from({ length: 30 }, (_, i) => ({
      id: `e${i}`,
      label: `Post number ${i} with a long opening line of text`,
      time: base + i * 60_000, // one minute apart — a tight cluster
      tone: 'info',
    }));
    const { container } = render(<TimelineView events={events} height={360} />);
    const labelSpans = [...container.querySelectorAll('span')].filter((s) => s.textContent?.startsWith('Post number'));
    expect(labelSpans.length).toBeGreaterThan(0);
    expect(labelSpans.length).toBeLessThan(events.length);
    expect(screen.getByText(/Post number 0 with/)).toBeInTheDocument();

    // A middle event whose label was thinned: its dot still selects,
    // and the detail line carries the full label.
    const dots = container.querySelectorAll('button');
    fireEvent.click(dots[15]);
    const detail = container.querySelector('p');
    expect(detail?.textContent).toContain('Post number 15 with a long opening line of text');
  });
});

describe('TL-F2 — clicking a notification opens its post', () => {
  it('a READ notification with a postId fires onOpenPost; an UNREAD one also marks read', async () => {
    lensRunMock.mockImplementation(async (_d: string, action: string) => {
      if (action === 'notifications-list') {
        return { data: { ok: true, result: { total: 2, unread: 1, notifications: [
          { id: 'n1', type: 'reaction', actorId: 'u2', actorDisplayName: 'Mara', postId: 'post-9', read: true, at: '2026-12-01T10:00:00Z' },
          { id: 'n2', type: 'comment', actorId: 'u3', actorDisplayName: 'Theo', postId: 'post-7', preview: 'Nice work', read: false, at: '2026-12-01T11:00:00Z' },
        ] } } };
      }
      return { data: { ok: true, result: { marked: 1, unread: 0 } } };
    });
    const onOpenPost = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <NotificationsPanel onOpenPost={onOpenPost} />
      </QueryClientProvider>,
    );
    const readRow = await screen.findByText('Mara');
    fireEvent.click(readRow.closest('button')!);
    expect(onOpenPost).toHaveBeenCalledWith('post-9');

    const unreadRow = screen.getByText('Theo');
    fireEvent.click(unreadRow.closest('button')!);
    expect(onOpenPost).toHaveBeenCalledWith('post-7');
    await vi.waitFor(() => {
      expect(lensRunMock.mock.calls.some((c) => c[1] === 'notifications-mark-read')).toBe(true);
    });
  });
});
