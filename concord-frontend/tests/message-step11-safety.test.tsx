import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const post = vi.fn();
const get = vi.fn();
vi.mock('@/lib/api/client', () => ({ api: { post: (...a: unknown[]) => post(...a), get: (...a: unknown[]) => get(...a) } }));

import { SafetyBar, MESSAGES_PRIVACY_LINE } from '@/components/message/SafetyBar';
import { MessageRequests } from '@/components/message/MessageRequests';

beforeEach(() => { post.mockReset().mockResolvedValue({ data: { ok: true } }); get.mockReset(); });

describe('Messages safety', () => {
  it('blocking asks first, then blocks', async () => {
    const onBlocked = vi.fn();
    render(<SafetyBar userId="u2" name="Dana" onBlocked={onBlocked} />);
    fireEvent.click(screen.getByRole('button', { name: /^Block$/ }));
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Block Dana' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][0]).toBe('/api/social/people/u2/block');
    expect(onBlocked).toHaveBeenCalled();
  });
  it('reporting sends the chosen reason', async () => {
    render(<SafetyBar userId="u2" name="Dana" />);
    fireEvent.click(screen.getByRole('button', { name: /Report/ }));
    fireEvent.change(screen.getByLabelText(/Why are you reporting/), { target: { value: 'spam' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][0]).toBe('/api/social/people/u2/report');
    expect(post.mock.calls[0][1]).toEqual({ reason: 'spam' });
  });
  it('requests show the sender by name and can be accepted', async () => {
    get.mockResolvedValue({ data: { requests: [{ id: 'm1', fromUserId: 'u9', fromName: 'Ravi', fromHandle: 'ravi' }] } });
    render(<MessageRequests />);
    expect(await screen.findByText('Ravi')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/social/dm/requests/accept', { fromUserId: 'u9' }, { inlineError: true }));
  });
  it('the privacy line says plainly what Messages is not', () => {
    expect(MESSAGES_PRIVACY_LINE).toMatch(/not end-to-end encrypted/);
    expect(MESSAGES_PRIVACY_LINE).toMatch(/no SMS/);
  });
});
