/**
 * CC-RV-02 browser half: the device batch-suite client. The server is a fake
 * fetch here and the runner is injected; this checks the client runs the
 * server's copy of the files, reports DEVICE_EXECUTED with the SERVER's hash,
 * and stops honestly at each refusal. It is not proof any code ran: the real
 * runner path is covered by code-runner-isolation.spec.ts, and the server judge
 * by server/tests/concord-code/device-suite-routes.test.js.
 */
import { describe, it, expect, vi } from 'vitest';
import { runBatchSuiteOnDevice, type BatchSuiteInput } from '@/components/code/pipeline/deviceSuite';
import { runTestFiles, type TestRunReport } from '@/components/code/proof/proofRunner';
import type { GeneratedTestRun } from '@/components/code/localExec';

const SERVER_HASH = 'a'.repeat(64);
const input: BatchSuiteInput = {
  batchId: 'ccb_1',
  edits: [{ path: 'src/total.js', content: 'LOCAL COPY' }],
  context: [{ path: 'src/total.test.js', content: 'test' }],
  testFiles: ['src/total.test.js'],
  diff: '--- a\n+++ b\n',
  language: 'javascript',
};
const SERVER_PAYLOAD = { batchId: 'ccb_1', edits: [{ path: 'src/total.js', content: 'SERVER COPY' }], context: [{ path: 'src/total.test.js', content: 'test' }], testFiles: ['src/total.test.js'] };
const passing: TestRunReport = { total: 2, passed: 2, failed: 0, failures: [], files: ['src/total.test.js'], output: '' };

type Answer = { status: number; body: unknown };
function fakeServer(over: Partial<Record<'job' | 'redeem' | 'report', Answer>> = {}) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const answers: Record<string, Answer> = {
    job: { status: 200, body: { ok: true, job: { id: 'ccjob_1', expiresAt: 1 }, token: 'tok', patchHash: SERVER_HASH } },
    redeem: { status: 200, body: { ok: true, job: { id: 'ccjob_1', payload: SERVER_PAYLOAD } } },
    report: { status: 200, body: { ok: true, status: 'ready', verdict: 'passed', why: null } },
    ...over,
  };
  const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init?.body ?? '{}')) });
    const key = url.endsWith('/suite-job') ? 'job' : url.endsWith('/redeem') ? 'redeem' : 'report';
    const a = answers[key];
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

describe('runBatchSuiteOnDevice', () => {
  it('runs the files the server issued and reports DEVICE_EXECUTED with the server hash', async () => {
    const { fetchImpl, calls } = fakeServer();
    const runFiles = vi.fn(async () => passing);
    const r = await runBatchSuiteOnDevice(input, { fetchImpl, runFiles, now: () => 0 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.status).toBe('ready');
    expect(r.label).toBe('ran on your device');
    const [contents, paths, tests] = runFiles.mock.calls[0] as unknown as [Map<string, string>, string[], string[]];
    expect(contents.get('src/total.js')).toBe('SERVER COPY');
    expect(paths).toEqual(['src/total.js', 'src/total.test.js']);
    expect(tests).toEqual(['src/total.test.js']);
    expect(calls.map((c) => c.url)).toEqual([
      '/api/concord-code/batches/ccb_1/suite-job', '/api/concord-code/jobs/ccjob_1/redeem', '/api/concord-code/batches/ccb_1/suite-report',
    ]);
    expect(calls[2].body).toEqual({ jobId: 'ccjob_1', report: { execution: 'DEVICE_EXECUTED', runner: 'browser', batchId: 'ccb_1', patchHash: SERVER_HASH, total: 2, passed: 2, failed: 0, elapsedMs: 0 } });
    expect(JSON.stringify(calls)).not.toMatch(/"execution":"EXECUTED"/);
  });

  it('passes the judge verdict through: a failing suite comes back returned', async () => {
    const { fetchImpl } = fakeServer({ report: { status: 200, body: { ok: true, status: 'returned', verdict: 'suite_failed', why: 'suite_failed: 1 of 2 tests failed' } } });
    const r = await runBatchSuiteOnDevice(input, { fetchImpl, runFiles: async () => ({ ...passing, passed: 1, failed: 1 }) });
    expect(r).toMatchObject({ ok: true, status: 'returned', verdict: 'suite_failed' });
  });

  it('stops before running when the server refuses the job or the token', async () => {
    for (const [over, stage, error] of [
      [{ job: { status: 404, body: { ok: false, error: 'pipeline_off' } } }, 'job', 'pipeline_off'],
      [{ job: { status: 409, body: { ok: false, error: 'runner_off' } } }, 'job', 'runner_off'],
      [{ redeem: { status: 409, body: { ok: false, error: 'token_used' } } }, 'redeem', 'token_used'],
    ] as const) {
      const { fetchImpl, calls } = fakeServer(over);
      const runFiles = vi.fn(async () => passing);
      const r = await runBatchSuiteOnDevice(input, { fetchImpl, runFiles });
      expect(r).toMatchObject({ ok: false, stage, error });
      expect(runFiles).not.toHaveBeenCalled();
      expect(calls.some((c) => c.url.endsWith('/suite-report'))).toBe(false);
    }
  });

  it('a runner that cannot start reports nothing; a refused report is not success', async () => {
    const a = fakeServer();
    const r1 = await runBatchSuiteOnDevice(input, { fetchImpl: a.fetchImpl, runFiles: async () => { throw new Error('no worker'); } });
    expect(r1).toMatchObject({ ok: false, stage: 'run', error: 'runner_failed' });
    expect(a.calls.some((c) => c.url.endsWith('/suite-report'))).toBe(false);
    const b = fakeServer({ report: { status: 409, body: { ok: false, error: 'runner_disabled' } } });
    expect(await runBatchSuiteOnDevice(input, { fetchImpl: b.fetchImpl, runFiles: async () => passing })).toMatchObject({ ok: false, stage: 'report', error: 'runner_disabled' });
  });
});

describe('runTestFiles (the harness the suite shares with Proof)', () => {
  const ran = (total: number, failed: number): GeneratedTestRun => ({
    outcome: { result: { stdout: '', stderr: '', exitCode: 0 }, timedOut: false, ranLocally: true, elapsedMs: 1 } as unknown as GeneratedTestRun['outcome'],
    summary: { total, passed: total - failed, failed, failures: failed ? [{ name: 't', error: 'e' }] : [] },
  });
  it('sums real counts, and counts a test file that cannot run as a failure, never a skip', async () => {
    const contents = new Map([
      ['a.js', 'export const a = 1;'],
      ['a.test.js', "import { a } from './a.js';"],
      ['b.test.js', "import { b } from './missing.js';"],
      ['c.test.js', "import { a } from './a.js';"],
    ]);
    const run = vi.fn(async ({ testCode }: { testCode: string }) => (testCode.includes('a.js') && run.mock.calls.length === 1 ? ran(3, 1) : ({ outcome: { result: { stdout: '', stderr: 'boom', exitCode: 1 }, timedOut: false }, summary: null } as unknown as GeneratedTestRun)));
    const r = await runTestFiles(contents, [...contents.keys()], ['a.test.js', 'b.test.js', 'c.test.js'], undefined, run as never);
    expect(run).toHaveBeenCalledTimes(2);
    expect([r.total, r.passed, r.failed]).toEqual([5, 2, 3]);
    expect(r.failures.map((f) => f.name)).toEqual(['a.test.js › t', 'b.test.js (did not run)', 'c.test.js (did not run)']);
  });
});
