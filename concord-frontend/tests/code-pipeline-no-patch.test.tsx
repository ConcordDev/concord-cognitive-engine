import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { foldBoard, type TicketEvent } from '@/components/code/pipeline/board';
import { TicketBoard } from '@/components/code/pipeline/TicketBoard';
import { reopenTicket, type Send } from '@/components/code/pipeline/pipelineApi';

/**
 * A ticket the lanes could not fix. Events are shaped like lib/concord-code/lanes.js
 * writes them. What this pins: the reason and the number of tries are shown, a
 * person can send it back through the reopen route, and sending it back clears it.
 */
afterEach(cleanup);

const ev = (seq: number, kind: string, data: Record<string, unknown>): TicketEvent => ({ ticketId: 'T1', seq, kind, data });
const GAVE_UP = [
  ev(1, 'opened', { title: 'Total ignores qty', status: 'OPEN' }),
  ev(2, 'failure', { run_reason: 'done_without_patch', lane_said: 'no qty field' }),
  ev(3, 'failure', { run_reason: 'done_without_patch', lane_said: 'still no qty field' }),
  ev(4, 'status', { status: 'NEEDS_HUMAN', no_patch: { reason: 'still no qty field', tries: 2 } }),
];

describe('no patch on the board', () => {
  it('folds the reason and tries; a reopen clears them', () => {
    const [t] = foldBoard(GAVE_UP);
    expect(t.status).toBe('NEEDS_HUMAN');
    expect(t.noPatch).toEqual({ reason: 'still no qty field', tries: 2 });
    const [back] = foldBoard([...GAVE_UP, ev(5, 'status', { status: 'OPEN', to: 'OPEN', reopened_by: 'member' })]);
    expect(back.status).toBe('OPEN');
    expect(back.noPatch).toBeNull();
    expect(back.laneNoPatch).toBeNull();
  });

  it('says why and offers to send it back; the button calls the handler', async () => {
    const onReopen = vi.fn(async () => ({ ok: true as const }));
    render(<TicketBoard tickets={foldBoard(GAVE_UP)} onReopen={onReopen} />);
    expect(screen.getByTestId('pf-needs-person-T1').textContent).toContain('No patch after 2 tries: still no qty field');
    expect(screen.queryByTestId('pf-lane-nopatch-T1')).toBeNull();
    fireEvent.click(screen.getByText('Send back to the lanes'));
    expect((await screen.findByRole('status')).textContent).toBe('Sent back to the lanes.');
    expect(onReopen).toHaveBeenCalledWith('T1');
  });

  it('a refusal is said with what to do; without a handler there is no button, and the next step is said', async () => {
    const { unmount } = render(<TicketBoard tickets={foldBoard(GAVE_UP)} onReopen={async () => ({ ok: false as const, error: 'not_waiting_for_a_person' })} />);
    fireEvent.click(screen.getByText('Send back to the lanes'));
    expect((await screen.findByRole('status')).textContent).toBe('Not sent back. It is no longer waiting for you. Refresh the board to see where it is.');
    unmount();
    render(<TicketBoard tickets={foldBoard(GAVE_UP)} />);
    expect(screen.queryByText('Send back to the lanes')).toBeNull();
  });

  it('reopenTicket posts to the reopen route', async () => {
    const calls: unknown[] = [];
    const send: Send = async (method, url, body) => { calls.push({ method, url, body }); return { status: 200, body: { ok: true, ticket: { id: 'T1', status: 'OPEN' } } }; };
    expect(await reopenTicket('T1', send)).toEqual({ ok: true });
    expect(calls).toEqual([{ method: 'POST', url: '/api/concord-code/tickets/T1/reopen', body: {} }]);
    expect(await reopenTicket('T1', async () => ({ status: 409, body: { ok: false, error: 'not_waiting_for_a_person' } }))).toEqual({ ok: false, error: 'not_waiting_for_a_person' });
  });
});
