import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun }));
import { ProposalsPanel } from '@/components/ops-telemetry/ProposalsPanel';

const P = { id: 'prop:1', summary: 'left-pad has no ADR', body: 'Why it matters', severity: 'high', status: 'open', suggested_action: null, created_at: '2026-10-03T10:00:00Z', expires_at: '2026-10-08T10:00:00Z', decision_note: null };
let queue: { open: number; proposals: unknown[] };
let answer: Record<string, unknown>;
beforeEach(() => {
  queue = { open: 1, proposals: [P] };
  answer = { ok: true, status: 'rejected' };
  lensRun.mockReset();
  lensRun.mockImplementation(async (_d: string, name: string) => ({ data: { ok: true, result: name === 'decide_proposal' ? answer : { ok: true, ...queue } } }));
});

describe('ProposalsPanel', () => {
  it('sends the answer with its reason, then shows the queue without it', async () => {
    render(<ProposalsPanel />);
    fireEvent.change(await screen.findByLabelText('Reason for left-pad has no ADR'), { target: { value: 'On purpose' } });
    queue = { open: 0, proposals: [{ ...P, status: 'rejected', decision_note: 'On purpose' }] };
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    expect(await screen.findByText('Nothing to decide.')).toBeInTheDocument();
    expect(lensRun).toHaveBeenCalledWith('reflex', 'decide_proposal', { id: 'prop:1', decision: 'rejected', note: 'On purpose' });
    expect(screen.getByText('Recorded as rejected.')).toBeInTheDocument();
    expect(screen.getByText(/rejected: left-pad has no ADR \(On purpose\)/)).toBeInTheDocument();
  });

  it('says so when it had already expired, and when loading fails', async () => {
    answer = { ok: false, reason: 'already_expired' };
    const first = render(<ProposalsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    expect(await screen.findByText(/expired before you answered/)).toBeInTheDocument();
    first.unmount();
    lensRun.mockResolvedValue({ data: { ok: false, result: null, error: 'offline' } });
    render(<ProposalsPanel />);
    expect(await screen.findByText("Couldn't load suggestions.")).toBeInTheDocument();
  });
});
