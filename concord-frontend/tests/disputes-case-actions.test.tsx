/** Opening a case and acting on it: each side sees only its own controls, and each sends what was typed. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), role: 'member' }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', username: 'u', email: 'u@example.com', role: mock.role }, isLoading: false }) }));
vi.mock('@/lib/api/client', () => ({ api: { get: mock.get, post: mock.post, put: mock.put } }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/lib/hooks/use-lens-data', () => ({ useLensData: () => ({ items: [], isLoading: false }) }));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({ useRunArtifact: () => ({ mutateAsync: vi.fn(), isPending: false }) }));

import { CasesPanel } from '@/components/disputes/CasesPanel';

const base = { id: 'dsp-1', dispute_type: 'not_as_described', reporter_id: 'u1', reported_user_id: 'u2', reported_content_id: 'tx-1', description: 'The bowl arrived cracked', evidence: ['https://example.com/a.png'], status: 'open', resolution: null, opened_at: '2026-10-01T12:00:00.000Z', resolved_at: null, userRole: 'buyer', canRespond: false };

function show(d: Record<string, unknown>) {
  const dispute = { ...base, ...d };
  mock.get.mockImplementation(async (url: string) => ({ data: url.endsWith(`/${dispute.id}`) ? { dispute } : url.endsWith('/queue') ? { queue: [dispute] } : { disputes: [dispute] } }));
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><CasesPanel /></QueryClientProvider>);
}
const open = async () => fireEvent.click((await screen.findByText('dsp-1')).closest('button')!);

beforeEach(() => { mock.role = 'member'; mock.get.mockReset(); mock.post.mockReset().mockResolvedValue({ data: { ok: true } }); mock.put.mockReset().mockResolvedValue({ data: { ok: true } }); });

describe('acting on a case', () => {
  it('the buyer sees the evidence and withdraws only after confirming', async () => {
    show({}); await open();
    expect(await screen.findByText('The bowl arrived cracked')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'https://example.com/a.png' })).toHaveAttribute('rel', 'noopener noreferrer');
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw case dsp-1' }));
    expect(mock.put).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep the case' }));
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw case dsp-1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm withdraw' }));
    await waitFor(() => expect(mock.put).toHaveBeenCalledWith('/api/disputes/dsp-1/withdraw'));
  });

  it('says the case is unchanged when a withdrawal is refused', async () => {
    mock.put.mockRejectedValue(new Error('closed'));
    show({}); await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Withdraw case dsp-1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm withdraw' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('the case is unchanged');
  });

  it('the seller answers in their own words, one evidence link per line', async () => {
    show({ userRole: 'seller', canRespond: true }); await open();
    const send = await screen.findByRole('button', { name: 'Submit Response' });
    expect(send).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Withdraw case/ })).toBeNull();
    fireEvent.change(screen.getByPlaceholderText('Explain your side of the situation...'), { target: { value: 'It left whole' } });
    fireEvent.change(screen.getByPlaceholderText('Evidence URLs (one per line, optional)'), { target: { value: 'https://a.test/1\n\nhttps://a.test/2' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(send);
    await waitFor(() => expect(mock.put).toHaveBeenCalledWith('/api/disputes/dsp-1/seller-respond', { statement: 'It left whole', evidence: ['https://a.test/1', 'https://a.test/2'], offerRefund: true }));
  });

  it('a moderator decides with a reason, and a share only for a partial refund', async () => {
    mock.role = 'admin';
    show({ userRole: undefined, status: 'escalated' });
    fireEvent.click(await screen.findByRole('button', { name: /Queue/ }));
    await open();
    fireEvent.change(await screen.findByDisplayValue('Full Refund to Buyer'), { target: { value: 'partial_refund' } });
    fireEvent.change(screen.getByRole('slider'), { target: { value: '30' } });
    fireEvent.change(screen.getByPlaceholderText('Reason for this decision...'), { target: { value: 'Shared fault' } });
    fireEvent.click(screen.getByRole('button', { name: 'Issue Resolution' }));
    await waitFor(() => expect(mock.put).toHaveBeenCalledWith('/api/disputes/dsp-1/resolve', { resolution: 'partial_refund', notes: 'Shared fault', partialPercent: 30 }));
  });

  it('a closed case shows how it ended and offers nothing to press', async () => {
    show({ status: 'resolved', resolved_at: '2026-10-05T12:00:00.000Z', resolution: JSON.stringify({ type: 'partial_refund', partialPercent: 30, sellerStatement: 'It left whole', notes: 'Shared fault', refundAmount: 3 }) });
    await open();
    expect(await screen.findByText('Admin issued a 30% partial refund.')).toBeInTheDocument();
    expect(screen.getByText('Shared fault')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Withdraw/ })).toBeNull();
  });
});
