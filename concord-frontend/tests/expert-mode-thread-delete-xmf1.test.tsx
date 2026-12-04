/**
 * XM-F1 (Pair 3 Draw 6, Review 5, 2026-12-03) — thread deletes in
 * Expert Mode fired on a single click with no confirmation and no
 * feedback, while Space deletes and Document deletes in the SAME
 * lens confirm inline in two steps. The thread delete now uses the
 * lens's own StickyDeleteConfirm: the first click arms with the
 * thread's title, only the confirm calls thread_delete, and Cancel
 * stands it down. On the pre-cure sidebar the first click deletes.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import React from 'react';

const { lensRunMock } = vi.hoisted(() => ({ lensRunMock: vi.fn() }));

vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import { ThreadSidebar } from '@/components/expert-mode/ThreadSidebar';

const THREAD = { id: 'th_1', title: 'Battery thread', focus: 'general', turnCount: 2, lastQuery: 'q', createdAt: 1, updatedAt: 2 };

beforeEach(() => {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation(async (_domain: string, action: string) => {
    if (action === 'thread_list') return { data: { ok: true, result: { threads: [THREAD] } } };
    if (action === 'thread_delete') return { data: { ok: true, result: { deleted: true } } };
    return { data: { ok: true, result: {} } };
  });
});
afterEach(() => { cleanup(); });

function deleteCalls() {
  return lensRunMock.mock.calls.filter((c) => c[1] === 'thread_delete');
}

describe('XM-F1 — the thread delete confirms in two steps', () => {
  it('arm does not delete; cancel stands down; confirm deletes', async () => {
    render(<ThreadSidebar activeThreadId={null} onOpen={vi.fn()} onNew={vi.fn()} reloadKey={0} />);
    const arm = await screen.findByLabelText('Delete thread');
    fireEvent.click(arm);
    expect(deleteCalls()).toHaveLength(0);
    expect(await screen.findByText('Delete thread "Battery thread"?')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Cancel delete'));
    expect(deleteCalls()).toHaveLength(0);
    fireEvent.click(screen.getByLabelText('Delete thread'));
    fireEvent.click(await screen.findByLabelText('Confirm delete thread Battery thread'));
    await waitFor(() => expect(deleteCalls()).toHaveLength(1));
    expect(deleteCalls()[0][2]).toEqual({ threadId: 'th_1' });
  });
});
