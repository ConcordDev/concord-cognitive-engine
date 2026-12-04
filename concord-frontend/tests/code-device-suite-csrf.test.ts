/**
 * The device batch suite must send the CSRF token. The server's CSRF check
 * refuses a cookie-signed-in POST without X-CSRF-Token, so a bare fetch would
 * get 403 on every suite route. With no sender injected, deviceSuite now goes
 * through the shared axios client; this uses that real client (only its network
 * adapter is replaced) and checks the header on each of the three POSTs.
 */
import { describe, it, expect, afterEach } from 'vitest';
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios';
import { api } from '@/lib/api/client';
import { runBatchSuiteOnDevice } from '@/components/code/pipeline/deviceSuite';
import type { TestRunReport } from '@/components/code/proof/proofRunner';

const SERVER_HASH = 'b'.repeat(64);
const passing: TestRunReport = { total: 1, passed: 1, failed: 0, failures: [], files: ['t.test.js'], output: '' };
const originalAdapter = api.defaults.adapter;

afterEach(() => {
  api.defaults.adapter = originalAdapter;
  document.cookie = 'csrf_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
});

describe('deviceSuite sends the CSRF token', () => {
  it('each POST of a suite run carries X-CSRF-Token from the cookie', async () => {
    document.cookie = 'csrf_token=tok-from-cookie; path=/';
    const seen: { url: string; csrf: unknown }[] = [];
    const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
      const url = String(config.url);
      seen.push({ url, csrf: config.headers?.['X-CSRF-Token'] });
      const data = url.endsWith('/suite-job')
        ? { ok: true, job: { id: 'ccjob_9', expiresAt: 1 }, token: 'one-time', patchHash: SERVER_HASH }
        : url.endsWith('/redeem')
          ? { ok: true, job: { id: 'ccjob_9', payload: { edits: [{ path: 't.js', content: 'x' }], context: [{ path: 't.test.js', content: 'y' }], testFiles: ['t.test.js'] } } }
          : { ok: true, status: 'ready', verdict: 'passed', why: null };
      return { data, status: 200, statusText: 'OK', headers: {}, config };
    };
    api.defaults.adapter = adapter;

    const r = await runBatchSuiteOnDevice(
      { batchId: 'ccb_9', edits: [{ path: 't.js', content: 'x' }], context: [{ path: 't.test.js', content: 'y' }], testFiles: ['t.test.js'] },
      { runFiles: async () => passing, now: () => 0 },
    );

    expect(r.ok).toBe(true);
    expect(seen.map((s) => s.url)).toEqual([
      '/api/concord-code/batches/ccb_9/suite-job',
      '/api/concord-code/jobs/ccjob_9/redeem',
      '/api/concord-code/batches/ccb_9/suite-report',
    ]);
    for (const s of seen) expect(s.csrf, s.url).toBe('tok-from-cookie');
  });

  it('an unreachable server is reported as unreachable, not as a refusal', async () => {
    api.defaults.adapter = async () => { throw new Error('network down'); };
    const r = await runBatchSuiteOnDevice(
      { batchId: 'ccb_9', edits: [{ path: 't.js', content: 'x' }], testFiles: ['t.js'] },
      { runFiles: async () => passing },
    );
    expect(r).toMatchObject({ ok: false, stage: 'job', error: 'unreachable' });
  });
});
