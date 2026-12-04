import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { foldBoard, type TicketEvent } from '@/components/code/pipeline/board';
import { TicketBoard } from '@/components/code/pipeline/TicketBoard';
import { takeLaneFix, type Send } from '@/components/code/pipeline/pipelineApi';

/**
 * A lane's fix on the board. Events are shaped like routes/concord-code.js and
 * lib/concord-code/lane-tools.js write them. What this pins: the proposed fix is
 * shown and held (nothing written) until the member takes it; taking it says it
 * is still unverified; a refusal is said plainly; a lane with no patch says why.
 */
afterEach(cleanup);

const FIXED = 'export const total = (xs) => xs.reduce((s, x) => s + x.price * x.qty, 0);\n';
const ev = (seq: number, kind: string, data: Record<string, unknown>): TicketEvent => ({ ticketId: 'T1', seq, kind, data });
const base = [ev(1, 'opened', { title: 'Multiply by qty', status: 'OPEN' })];
const patched = [
  ...base,
  ev(2, 'lane_patch', { lane_patch: { run_id: 'run1', path: 'src/total.js', content: FIXED, base_sha: 'a', after_sha: 'b', reason: 'multiply by qty' } }),
  ev(3, 'status', { status: 'FIXED_PENDING_VERIFY', run_id: 'run1' }),
];

describe('foldBoard lane events', () => {
  it('holds the latest run\'s fix, marks it taken, and drops an older run', () => {
    const [t] = foldBoard(patched);
    expect(t.status).toBe('FIXED_PENDING_VERIFY');
    expect(t.laneFix).toEqual({ runId: 'run1', files: [{ path: 'src/total.js', reason: 'multiply by qty', content: FIXED }], taken: false });
    const [taken] = foldBoard([...patched, ev(4, 'lane_fix_taken', { lane_fix_taken: { run_id: 'run1', paths: ['src/total.js'] } })]);
    expect(taken.laneFix?.taken).toBe(true);
    const [other] = foldBoard([...patched, ev(4, 'lane_fix_taken', { lane_fix_taken: { run_id: 'old', paths: [] } })]);
    expect(other.laneFix?.taken).toBe(false);
    const [newer] = foldBoard([...patched, ev(5, 'lane_patch', { lane_patch: { run_id: 'run2', path: 'src/b.js', content: 'x', reason: null } })]);
    expect(newer.laneFix?.runId).toBe('run2');
    expect(newer.laneFix?.files.map((f) => f.path)).toEqual(['src/b.js']);
  });
  it('a run that ended without a patch carries the lane\'s own words', () => {
    const [t] = foldBoard([...base, ev(2, 'failure', { run_id: 'r', run_status: 'done', run_reason: 'done_without_patch', lane_said: 'no_patch: the bug is in a file I was not shown' })]);
    expect(t.laneNoPatch).toBe('no_patch: the bug is in a file I was not shown');
    const [plain] = foldBoard([...base, ev(2, 'failure', { run_id: 'r', run_status: 'failed', run_reason: 'brain_down' })]);
    expect(plain.laneNoPatch ?? null).toBeNull();
  });
});

describe('TicketBoard lane fix', () => {
  it('shows the proposed fix and writes nothing until taken; then says it is not verified', async () => {
    const onTake = vi.fn(async () => ({ ok: true as const, taken: ['src/total.js'] }));
    render(<TicketBoard tickets={foldBoard(patched)} onTakeLaneFix={onTake} />);
    expect(screen.getByTestId('pf-lane-fix-T1').textContent).toContain('A lane proposed a fix to src/total.js: multiply by qty');
    expect(onTake).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Put the lane's fix in my project"));
    expect((await screen.findByRole('status')).textContent).toContain('Written to src/total.js. Run the pin on the fix to verify it.');
    expect(onTake).toHaveBeenCalledWith('T1');
    expect(screen.getByText(/Not verified until the pin holds on your device/)).toBeTruthy();
    expect(screen.queryByText("Put the lane's fix in my project")).toBeNull();
  });
  it('a refusal is said plainly and the button stays', async () => {
    const onTake = vi.fn(async () => ({ ok: false as const, error: 'changed_since_lane_read' }));
    render(<TicketBoard tickets={foldBoard(patched)} onTakeLaneFix={onTake} />);
    fireEvent.click(screen.getByText("Put the lane's fix in my project"));
    expect((await screen.findByRole('status')).textContent).toBe('The file changed after the lane read it. Your work was kept; nothing was written.');
    expect(screen.getByText("Put the lane's fix in my project")).toBeTruthy();
  });
  it('without a take handler (GitHub tickets) there is no button', () => {
    render(<TicketBoard tickets={foldBoard(patched)} />);
    expect(screen.getByTestId('pf-lane-fix-T1')).toBeTruthy();
    expect(screen.queryByText("Put the lane's fix in my project")).toBeNull();
  });
  it('a lane with no patch says so', () => {
    render(<TicketBoard tickets={foldBoard([...base, ev(2, 'failure', { run_status: 'done', run_reason: 'done_without_patch', lane_said: 'no_patch: cannot tell' })])} />);
    expect(screen.getByTestId('pf-lane-nopatch-T1').textContent).toBe('Lane gave no patch: no_patch: cannot tell');
  });
});

describe('takeLaneFix', () => {
  it('posts the project and returns the written paths, or the server\'s reason', async () => {
    const calls: unknown[] = [];
    const ok: Send = async (method, url, body) => { calls.push({ method, url, body }); return { status: 200, body: { ok: true, taken: { run_id: 'run1', paths: ['src/total.js'] } } }; };
    expect(await takeLaneFix({ ticketId: 'T1', projectId: 'P1' }, ok)).toEqual({ ok: true, taken: ['src/total.js'] });
    expect(calls).toEqual([{ method: 'POST', url: '/api/concord-code/tickets/T1/take-lane-fix', body: { projectId: 'P1' } }]);
    expect(await takeLaneFix({ ticketId: 'T1', projectId: 'P1' }, async () => ({ status: 409, body: { ok: false, error: 'already_taken' } }))).toEqual({ ok: false, error: 'already_taken' });
    expect(await takeLaneFix({ ticketId: 'T1', projectId: 'P1' }, async () => ({ status: 0, body: null }))).toEqual({ ok: false, error: 'unreachable' });
  });
});
