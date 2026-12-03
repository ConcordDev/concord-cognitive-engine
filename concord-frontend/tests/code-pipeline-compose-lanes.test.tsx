import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { RequestComposer, dropText, type PlanResult } from '@/components/code/pipeline/RequestComposer';
import { LaneView, foldLanes, beat, type ClaimEvent } from '@/components/code/pipeline/LaneView';

/** CC-UI-02 / CC-UI-04 pins, from fixture planner output and a fixture claim stream (no server). */
afterEach(cleanup);

const PLAN: PlanResult = {
  ok: true,
  tickets: [
    { id: 'CC-AAAA0001', key: 'cart', title: 'Fix cart total', tier: 'CHEAP', suspected_area: ['lib/cart.ts'] },
    { id: 'CC-AAAA0002', key: 'tax', title: 'Fix tax', tier: 'MID', suspected_area: ['lib/tax.ts'] },
  ],
  dropped: [{ key: 'ghost', reason: 'unknown_area', paths: ['lib/ghost.ts'] }, { key: 'x', reason: 'over_ticket_cap' }],
};

async function planned(onPlan = vi.fn(async () => PLAN), onStart = vi.fn()) {
  render(<RequestComposer onPlan={onPlan} onStart={onStart} />);
  expect((screen.getByText('Plan tickets') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('What should change?'), { target: { value: 'cart math is wrong' } });
  fireEvent.click(screen.getByText('Plan tickets'));
  await waitFor(() => expect(onPlan).toHaveBeenCalledWith('cart math is wrong'));
  return { onPlan, onStart };
}

describe('RequestComposer', () => {
  it('dropped premise tickets show their reason', async () => {
    await planned();
    const d = await screen.findByTestId('pf-plan-dropped');
    expect(d.textContent).toContain('ghost was dropped: names files that are not in the repo (lib/ghost.ts).');
    expect(d.textContent).toContain('x was dropped: over the ticket limit for one request.');
    expect(dropText({ key: null, reason: 'weird' })).toBe('A ticket was dropped: weird.');
  });
  it('Start is disabled until at least one ticket is left; edits and drops reach onStart', async () => {
    const { onStart } = await planned();
    fireEvent.change(await screen.findByLabelText('Title for cart'), { target: { value: '  Cart total off by one ' } });
    fireEvent.click(screen.getByLabelText('Drop tax'));
    fireEvent.click(screen.getByTestId('pf-start'));
    expect(onStart).toHaveBeenCalledWith([expect.objectContaining({ id: 'CC-AAAA0001', title: 'Cart total off by one' })]);
    fireEvent.click(screen.getByLabelText('Drop cart'));
    expect((screen.getByTestId('pf-start') as HTMLButtonElement).disabled).toBe(true);
  });
  it('a failed plan says why and offers no Start', async () => {
    await planned(vi.fn(async () => ({ ok: false, reason: 'no_valid_tickets', dropped: [{ key: 'a', reason: 'unknown_area', paths: [] }] }) as PlanResult));
    expect((await screen.findByTestId('pf-plan-failed')).textContent).toBe('No ticket passed the premise check.');
    expect(screen.queryByTestId('pf-start')).toBeNull();
    expect(screen.getByTestId('pf-plan-dropped').textContent).toContain('a was dropped');
  });
  it('an unreachable planner is reported, not shown as an empty plan', async () => {
    await planned(vi.fn(async () => { throw new Error('net'); }));
    expect((await screen.findByTestId('pf-plan-failed')).textContent).toBe('Could not reach the planner.');
  });
});

describe('LaneView', () => {
  const S = 1000;
  const STREAM: ClaimEvent[] = [
    { ticketId: 'T1', seq: 1, kind: 'claimed', at: 0, data: { worker: 'w1', title: 'Cart' } },
    { ticketId: 'T2', seq: 2, kind: 'claimed', at: 0, data: { worker: 'w2', title: 'Tax' } },
    { ticketId: 'T1', seq: 3, kind: 'heartbeat', at: 100 * S },
    { ticketId: 'T2', seq: 4, kind: 'claim_failed', at: 121 * S, data: { attempts: 1 } },
  ];
  it('a claim_failed event turns the lane red with "worker stopped; re-queued"', () => {
    render(<LaneView events={STREAM} now={125 * S} />);
    const lane = screen.getByTestId('pf-lane-T2');
    expect(lane.dataset.state).toBe('failed');
    expect(lane.className).toContain('red');
    expect(lane.textContent).toContain('worker stopped; re-queued (attempt 2)');
    expect(screen.getByTestId('pf-lane-T1').dataset.state).toBe('running');
  });
  it('heartbeat dots come from event times and the passed clock', () => {
    const [t1] = foldLanes(STREAM);
    expect(beat(t1, 110 * S)).toBe('fresh');
    expect(beat(t1, 160 * S)).toBe('late');
    expect(beat(t1, 221 * S)).toBe('stale');
    expect(beat({ ...t1, state: 'failed' }, 0)).toBeNull();
  });
  it('no claims says so', () => {
    render(<LaneView events={[]} now={0} />);
    expect(screen.getByTestId('pf-lanes-empty')).toBeTruthy();
  });
});
