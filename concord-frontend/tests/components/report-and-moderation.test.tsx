/** Reporting something, and the moderator who decides about it. */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const get = vi.fn();
const post = vi.fn();
vi.mock('@/lib/api/client', () => ({ api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) } }));

import { ReportButton } from '@/components/common/ReportButton';
import { AdminModerationQueue } from '@/components/social/AdminModerationQueue';

beforeEach(() => { get.mockReset(); post.mockReset(); post.mockResolvedValue({ data: { ok: true } }); });

describe('ReportButton', () => {
  const openOn = () => { render(<ReportButton contentId="p1" contentType="post" />); fireEvent.click(screen.getAllByRole('button')[0]); };
  it('always sends the few words the server insists on, even when the box is left empty', async () => {
    openOn();
    fireEvent.click(screen.getAllByRole('button').find((b) => /spam/i.test(b.textContent || ''))!);
    fireEvent.click(screen.getByRole('button', { name: /submit|send/i }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    const [url, body] = post.mock.calls[0];
    expect(url).toBe('/api/moderation/report');
    expect(body).toMatchObject({ contentId: 'p1', contentType: 'post', category: 'spam' });
    expect(body.reason.length).toBeGreaterThanOrEqual(5);
  });
  it('says so when the report did not go through', async () => {
    post.mockRejectedValue(new Error('offline'));
    openOn();
    fireEvent.click(screen.getAllByRole('button').find((b) => /spam/i.test(b.textContent || ''))!);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'The same advert, five times' } });
    fireEvent.click(screen.getByRole('button', { name: /submit|send/i }));
    await waitFor(() => expect(post.mock.calls[0][1].reason).toBe('The same advert, five times'));
    expect(screen.queryByText(/thank/i)).toBeNull();
  });
});

describe('AdminModerationQueue', () => {
  const queue = [{ id: 'q1', reportId: 'r1', category: 'copyright', severity: 'high', status: 'pending', title: 'Blue mug', reason: 'It copies my photo', reportCount: 3 }];
  it('shows what was reported and why, and takes it down', async () => {
    get.mockResolvedValue({ data: { ok: true, queue } });
    render(<AdminModerationQueue />);
    expect(await screen.findByText('Blue mug: It copies my photo (3 reports)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Take it down' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/moderation/resolve/r1', { action: 'remove' }));
    expect(await screen.findByText('The queue is empty.')).toBeInTheDocument();
  });
  it('keeps the item when the decision fails, and can leave it up', async () => {
    get.mockResolvedValue({ data: { ok: true, queue } });
    post.mockResolvedValueOnce({ data: { ok: false, error: 'Report already resolved' } }).mockRejectedValueOnce(new Error('x'));
    render(<AdminModerationQueue />);
    fireEvent.click(await screen.findByRole('button', { name: 'Leave it up' }));
    expect(await screen.findByText('Report already resolved')).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith('/api/moderation/resolve/r1', { action: 'approve' });
    fireEvent.click(screen.getByRole('button', { name: 'Leave it up' }));
    expect(await screen.findByText('Could not resolve that report.')).toBeInTheDocument();
    expect(screen.getByText(/Blue mug/)).toBeInTheDocument();
  });
  it('says when the queue cannot be loaded', async () => {
    get.mockRejectedValue({ response: { status: 500 } });
    render(<AdminModerationQueue />);
    expect(await screen.findByText('Could not load the queue.')).toBeInTheDocument();
  });
});
