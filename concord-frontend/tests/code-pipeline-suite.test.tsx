/**
 * The project's tests for a lane batch, from the board: the server builds the
 * suite from the project, this device runs it, and a failure names the failing
 * tests so the lane's next try is told. Events and answers are shaped like
 * server/routes/concord-code.js. The runner is injected: this is not proof any
 * code ran (code-runner-isolation.spec.ts covers the real runner).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { foldBoard, type TicketEvent } from '@/components/code/pipeline/board';
import { TicketBoard } from '@/components/code/pipeline/TicketBoard';
import { laneBatches } from '@/components/code/pipeline/BatchSuiteBar';
import { runBatchSuiteOnDevice, type BatchSuiteResult } from '@/components/code/pipeline/deviceSuite';
import type { Send } from '@/components/code/pipeline/pipelineApi';
import type { TestRunReport } from '@/components/code/proof/proofRunner';

afterEach(cleanup);

const ev = (ticketId: string, seq: number, kind: string, data: Record<string, unknown>): TicketEvent => ({ ticketId, seq, kind, data });
const laneTicket = (id: string, seq: number, batch = 'ccb_1') => [
  ev(id, seq, 'opened', { title: `Fix ${id}`, status: 'OPEN' }),
  ev(id, seq + 1, 'batched', { batch_id: batch, tier: 'MID' }),
  ev(id, seq + 2, 'lane_patch', { lane_patch: { run_id: `r${id}`, path: 'src/total.js', content: 'fixed', reason: 'qty' } }),
  ev(id, seq + 3, 'status', { status: 'FIXED_PENDING_VERIFY', run_id: `r${id}` }),
];

describe('runBatchSuiteOnDevice from the project', () => {
  const HASH = 'a'.repeat(64);
  function server(job: { status: number; body: Record<string, unknown> } = { status: 200, body: { ok: true, job: { id: 'j1' }, token: 't', patchHash: HASH, built: { edits: ['src/total.js'], testFiles: ['src/total.test.js'], contextFiles: 2 } } }) {
    const calls: { url: string; body: unknown }[] = [];
    const send: Send = async (_m, url, body) => {
      calls.push({ url, body });
      if (url.endsWith('/suite-job')) return job;
      if (url.endsWith('/redeem')) return { status: 200, body: { ok: true, job: { payload: { edits: [{ path: 'src/total.js', content: 'fixed' }], context: [{ path: 'src/total.test.js', content: 't' }], testFiles: ['src/total.test.js'] } } } };
      return { status: 200, body: { ok: true, status: 'returned', verdict: 'suite_failed', why: 'suite_failed: 1 of 2 tests failed' } };
    };
    return { send, calls };
  }

  it('asks the server to build the suite from the project and reports which tests failed', async () => {
    const { send, calls } = server();
    const failing: TestRunReport = { total: 2, passed: 1, failed: 1, failures: [{ name: 'src/total.test.js › qty', error: 'expected 6, got 2\n  at line 2' }], files: [], output: '' };
    const r = await runBatchSuiteOnDevice({ batchId: 'ccb_1', projectId: 'P1' }, { send, runFiles: async () => failing, now: () => 0 });
    expect(calls[0]).toEqual({ url: '/api/concord-code/batches/ccb_1/suite-job', body: { projectId: 'P1', diff: undefined } });
    expect(r.ok && r.status).toBe('returned');
    if (!r.ok) return;
    expect(r.built).toEqual({ edits: ['src/total.js'], testFiles: ['src/total.test.js'], contextFiles: 2 });
    expect((calls[2].body as { report: unknown }).report).toEqual({
      execution: 'DEVICE_EXECUTED', runner: 'browser', batchId: 'ccb_1', patchHash: HASH, total: 2, passed: 1, failed: 1, elapsedMs: 0,
      failures: [{ name: 'src/total.test.js › qty', error: 'expected 6, got 2\n  at line 2' }],
    });
  });

  it('caps what it reports, and carries the paths of a refusal', async () => {
    const many: TestRunReport = { total: 30, passed: 0, failed: 30, failures: Array.from({ length: 30 }, (_, i) => ({ name: 'n'.repeat(300) + i, error: 'e'.repeat(2000) })), files: [], output: '' };
    const { send, calls } = server();
    await runBatchSuiteOnDevice({ batchId: 'ccb_1', projectId: 'P1' }, { send, runFiles: async () => many, now: () => 0 });
    const sent = (calls[2].body as { report: { failures: { name: string; error: string }[] } }).report.failures;
    expect(sent).toHaveLength(10);
    expect([sent[0].name.length, sent[0].error.length]).toEqual([200, 1000]);
    const refused = server({ status: 409, body: { ok: false, error: 'lane_fix_not_in_project', paths: ['src/total.js'] } });
    expect(await runBatchSuiteOnDevice({ batchId: 'ccb_1', projectId: 'P1' }, { send: refused.send })).toEqual({ ok: false, stage: 'job', error: 'lane_fix_not_in_project', httpStatus: 409, paths: ['src/total.js'] });
  });
});

describe('board', () => {
  it('a kickback that clears batch_id takes the ticket out of its batch', () => {
    const [t] = foldBoard([...laneTicket('T1', 1), ev('T1', 9, 'status', { status: 'OPEN', batch_id: null, held: false })]);
    expect(t.batchId).toBeNull();
  });

  it('offers the suite only for a lane batch whose every ticket has a fix', () => {
    expect(laneBatches(foldBoard([...laneTicket('T1', 1), ...laneTicket('T2', 10)])).map((b) => [b.batchId, b.tickets.length])).toEqual([['ccb_1', 2]]);
    const oneOpen = [...laneTicket('T1', 1), ev('T2', 10, 'opened', { title: 'b', status: 'OPEN' }), ev('T2', 11, 'batched', { batch_id: 'ccb_1' })];
    expect(laneBatches(foldBoard(oneOpen))).toEqual([]);
    const noLane = [ev('T3', 1, 'opened', { title: 'c', status: 'OPEN' }), ev('T3', 2, 'batched', { batch_id: 'ccb_2' }), ev('T3', 3, 'status', { status: 'FIXED_PENDING_VERIFY' })];
    expect(laneBatches(foldBoard(noLane))).toEqual([]);
  });

  const tickets = () => foldBoard([...laneTicket('T1', 1), ...laneTicket('T2', 10)]);
  const ok = (status: 'ready' | 'returned', over: Partial<Extract<BatchSuiteResult, { ok: true }>['report']> = {}): BatchSuiteResult => ({
    ok: true, status, verdict: status === 'ready' ? 'passed' : 'suite_failed', why: null, label: 'ran on your device', run: { total: 2, passed: 2, failed: 0, failures: [], files: [], output: '' },
    report: { execution: 'DEVICE_EXECUTED', runner: 'browser', batchId: 'ccb_1', patchHash: 'h', total: 2, passed: 2, failed: 0, elapsedMs: 1, ...over },
    built: { edits: ['src/total.js'], testFiles: ['src/total.test.js'], contextFiles: 1 },
  });

  it('runs the batch suite and says the fixes can ship only when every test passed', async () => {
    const onRunSuite = vi.fn(async () => ok('ready'));
    render(<TicketBoard tickets={tickets()} onRunSuite={onRunSuite} />);
    expect(screen.getByTestId('pf-suite-ccb_1').textContent).toContain('2 lane fixes wait for the project');
    fireEvent.click(screen.getByTestId('pf-suite-run-ccb_1'));
    await waitFor(() => expect(screen.getByTestId('pf-suite-passed').textContent).toBe('All 2 tests passed, ran on your device. 1 test file. The fixes can be applied or pushed.'));
    expect(onRunSuite).toHaveBeenCalledWith('ccb_1');
  });

  it('a failed run says the tickets went back to the lanes and names the failing tests', async () => {
    const onRunSuite = vi.fn(async () => ok('returned', { passed: 1, failed: 1, failures: [{ name: 'src/total.test.js › qty', error: 'expected 6, got 2\n  at x' }] }));
    render(<TicketBoard tickets={tickets()} onRunSuite={onRunSuite} />);
    fireEvent.click(screen.getByTestId('pf-suite-run-ccb_1'));
    const box = await screen.findByTestId('pf-suite-failed');
    expect(box.textContent).toContain('1 of 2 tests failed, ran on your device. The tickets went back to the lanes');
    expect(box.textContent).toContain('src/total.test.js › qty: expected 6, got 2');
    expect(box.textContent).not.toContain('at x');
  });

  it('a refusal says why, with the paths; without device runs there is no suite bar', async () => {
    const onRunSuite = vi.fn(async (): Promise<BatchSuiteResult> => ({ ok: false, stage: 'job', error: 'lane_fix_not_in_project', paths: ['src/total.js'] }));
    const { unmount } = render(<TicketBoard tickets={tickets()} onRunSuite={onRunSuite} />);
    fireEvent.click(screen.getByTestId('pf-suite-run-ccb_1'));
    expect((await screen.findByTestId('pf-suite-refused')).textContent).toBe("Put the lane's fix in your project first. The tests run on what is in the project. (src/total.js)");
    unmount();
    render(<TicketBoard tickets={tickets()} />);
    expect(screen.queryByTestId('pf-suite-ccb_1')).toBeNull();
  });
});
